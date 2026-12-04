import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import JSZip from 'jszip';
import { pgBackend, pgTransactionBackend } from '@/server/library/files';
import { createLibrary } from '@/server/library/store';
import { createNarrationBackup, importLibraryZip } from '@/server/library/zip';
import { createRecordingStore } from '@/server/narration/recordings';
import { changeNarrationSetting, lockRecordings } from '@/server/narration/settings';
import { byteRange, streamRecording } from '@/server/narration/stream';
import { createPublisher } from '@/server/publish/store';

const sql = process.env.TEST_DATABASE_URL ? postgres(process.env.TEST_DATABASE_URL, { max: 4, onnotice: () => {} }) : null;

describe.skipIf(!sql)('narration recordings (postgres)', () => {
  const db = sql as postgres.Sql;
  const library = createLibrary(pgBackend(db));
  const publisher = createPublisher(db, library);
  const recordings = createRecordingStore(db);
  let bookId: string;
  let generation: string;
  const audio = new Uint8Array([0x49, 0x44, 0x33, 1]);

  beforeEach(async () => {
    await db`truncate narration_jobs, narration_recordings, library_files, publications, categories, tags, backups cascade`;
    await db`delete from site_settings where key in ('narration_enabled', 'narration_ai_enabled')`;
    await db`insert into site_settings (key, value) values ('narration_enabled', '1')`;
    const book = await library.createBook({ title: 'The Shore' });
    bookId = book.id as string;
    await library.writeChapter(bookId, 'one', '<p>First words.</p>');
    await library.writeBookMeta(bookId, { ...book, chapterOrder: ['one'] });
    const panel = await publisher.publish(bookId, { publish: ['one'], unpublish: [] });
    generation = panel.entries[0].publishedGeneration!;
  });

  afterAll(async () => {
    if (sql) await sql`truncate narration_cleanups, narration_recordings`;
    await sql?.end();
  });

  it('reads only the requested published snapshot, not a later draft', async () => {
    await library.writeChapter(bookId, 'one', '<p>Draft changes.</p>');
    expect(await recordings.checkSnapshot(bookId, 'one', generation)).toMatchObject({ html: '<p>First words.</p>' });
    await publisher.publish(bookId, { publish: ['one'], unpublish: [] });
    await expect(recordings.checkSnapshot(bookId, 'one', generation)).rejects.toThrow('still published');
  });

  it('keeps a recording private until the writer publishes it and atomically replaces it', async () => {
    const pending = await recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', audio);
    expect(await recordings.publicAudio(pending.id)).toBeNull();
    expect(await recordings.list(bookId, 'one')).toMatchObject([{ id: pending.id, state: 'pending', size: audio.length }]);
    await recordings.publish(bookId, 'one', pending.id);
    expect(await recordings.publicAudio(pending.id)).toMatchObject({ type: 'audio/mpeg', bytes: Buffer.from(audio) });

    const replacement = await recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', new Uint8Array([1, 2]));
    expect(await recordings.publicAudio(pending.id)).not.toBeNull();
    expect(await recordings.publicAudio(replacement.id)).toBeNull();
    await recordings.publish(bookId, 'one', replacement.id);
    expect(await recordings.publicAudio(pending.id)).toBeNull();
    expect(await recordings.publicAudio(replacement.id)).not.toBeNull();
  });

  it('refuses stale snapshots and never serves a stale published recording', async () => {
    const pending = await recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', audio);
    await recordings.publish(bookId, 'one', pending.id);
    await library.writeChapter(bookId, 'one', '<p>Revised words.</p>');
    await expect(publisher.publish(bookId, { publish: ['one'], unpublish: [], details: { blurb: 'Changed' } })).rejects.toThrow('needs confirmation');
    expect((await publisher.panel(bookId)).details.blurb).toBe('');
    await publisher.publish(bookId, { publish: ['one'], unpublish: [], acknowledgeNarration: [pending.id] });
    expect(await recordings.publicAudio(pending.id)).toBeNull();
    expect(await recordings.list(bookId, 'one')).toEqual([]);
    await expect(recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', audio)).rejects.toThrow('published text has changed');
  });

  it('queues an AI replacement only after confirmed changed-text publication', async () => {
    const pending = await recordings.stage(bookId, 'one', generation, 'ai', 'audio/mpeg', audio);
    await recordings.publish(bookId, 'one', pending.id);
    await library.writeChapter(bookId, 'one', '<p>Revised words.</p>');
    await expect(publisher.publish(bookId, { publish: ['one'], unpublish: [] })).rejects.toThrow('needs confirmation');
    expect(await db`select id from narration_jobs`).toHaveLength(0);
    expect(await recordings.publicAudio(pending.id)).not.toBeNull();
    const result = await publisher.publish(bookId, { publish: ['one'], unpublish: [], acknowledgeNarration: [pending.id] });
    const [job] = await db`select generation, state from narration_jobs where book_id = ${bookId} and chapter_id = 'one'`;
    expect(job).toMatchObject({ state: 'queued', generation: result.entries[0].publishedGeneration });
    expect(await recordings.publicAudio(pending.id)).toBeNull();
  });

  it('refuses to publish a replaced or stale pending recording', async () => {
    const old = await recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', audio);
    const current = await recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', audio);
    await expect(recordings.publish(bookId, 'one', old.id)).rejects.toThrow('no longer available');
    await expect(publisher.publish(bookId, { publish: [], unpublish: ['one'] })).rejects.toThrow('needs confirmation');
    await publisher.publish(bookId, { publish: [], unpublish: ['one'], acknowledgeNarration: [current.id] });
    await publisher.publish(bookId, { publish: ['one'], unpublish: [] });
    await expect(recordings.publish(bookId, 'one', current.id)).rejects.toThrow('no longer available');
    expect(await recordings.publicAudio(current.id)).toBeNull();
  });

  it('deletes live recordings on disable without rewriting backups', async () => {
    const pending = await recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', audio);
    await recordings.publish(bookId, 'one', pending.id);
    const zip = Buffer.from('existing archive');
    await db`insert into backups (day, zip, size) values ('2026-01-01', ${zip}, ${zip.length})`;
    await changeNarrationSetting('enabled', false);
    expect(await recordings.publicAudio(pending.id)).toBeNull();
    expect(await db`select id from narration_recordings`).toHaveLength(0);
    const [backup] = await db`select zip, size from backups`;
    expect(backup.zip).toEqual(zip);
    expect(backup.size).toBe(zip.length);
    await expect(recordings.checkSnapshot(bookId, 'one', generation)).rejects.toThrow('Enable narration');
    await expect(recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', audio)).rejects.toThrow('Enable narration');
  });

  it('streams published audio by range and refuses access after unpublication', async () => {
    const pending = await recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', audio);
    const request = (range?: string, method = 'GET') => new Request('http://localhost/narration/' + pending.id, {
      method, headers: range ? { range } : undefined,
    });

    expect((await streamRecording(request(), recordings, pending.id)).status).toBe(404);
    await recordings.publish(bookId, 'one', pending.id);
    const response = await streamRecording(request('bytes=1-2'), recordings, pending.id);
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 1-2/4');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(audio.slice(1, 3));
    const head = await streamRecording(request(undefined, 'HEAD'), recordings, pending.id);
    expect(head.headers.get('content-length')).toBe('4');
    expect(await head.text()).toBe('');
    expect((await streamRecording(request('bytes=4-'), recordings, pending.id)).status).toBe(416);
    await publisher.publish(bookId, { publish: [], unpublish: ['one'], acknowledgeNarration: [pending.id] });
    expect((await streamRecording(request(), recordings, pending.id)).status).toBe(404);
  });

  it('backs up published audio and restores it privately only for newly imported items', async () => {
    await library.writeLibrary({ shelves: [] });
    const pending = await recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', audio);
    await recordings.publish(bookId, 'one', pending.id);
    await createNarrationBackup(db);
    const [backup] = await db`select zip from backups`;
    const zip = await JSZip.loadAsync(backup.zip);
    const manifestPath = Object.keys(zip.files).find((name) => name.endsWith('/goldfish-narration/manifest.json'));
    expect(manifestPath).toBeDefined();

    const restore = () => db.begin(async (tx) => {
      await lockRecordings(tx);
      return importLibraryZip(pgTransactionBackend(tx), backup.zip, tx);
    });
    expect(await restore()).toEqual({ added: 0, skipped: 1 });
    expect(await recordings.publicAudio(pending.id)).not.toBeNull();
    await db`truncate narration_recordings, library_files, publications, categories, tags cascade`;
    expect(await restore()).toEqual({ added: 1, skipped: 0 });
    const panel = await publisher.publish(bookId, { publish: ['one'], unpublish: [] });
    const nextGeneration = panel.entries[0].publishedGeneration!;
    const [restored] = await recordings.list(bookId, 'one');
    expect(restored.state).toBe('pending');
    expect(restored.generation).toBe(generation);
    expect(await recordings.publicAudio(restored.id)).toBeNull();
    expect(await recordings.previewInfo(restored.id)).not.toBeNull();
    await expect(recordings.publish(bookId, 'one', restored.id)).rejects.toThrow('published text has changed');
    await recordings.attach(bookId, 'one', restored.id, nextGeneration);
    await recordings.publish(bookId, 'one', restored.id);
    expect(await recordings.publicAudio(restored.id)).not.toBeNull();
    const [unchanged] = await db`select zip from backups`;
    expect(unchanged.zip).toEqual(backup.zip);

    zip.file(manifestPath!, '{"version":99,"recordings":[]}');
    const invalid = await zip.generateAsync({ type: 'uint8array' });
    await expect(db.begin(async (tx) => {
      await lockRecordings(tx);
      return importLibraryZip(pgTransactionBackend(tx), invalid, tx);
    })).rejects.toThrow('Invalid narration manifest');
    expect(await recordings.publicAudio(restored.id)).not.toBeNull();
  });

  it('with narration off, leaves archived audio out of an import and trashes or publishes without asking about leftovers', async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    await library.writeLibrary({ shelves: [] });
    const pending = await recordings.stage(bookId, 'one', generation, 'uploaded', 'audio/mpeg', audio);
    await recordings.publish(bookId, 'one', pending.id);
    await createNarrationBackup(db);
    const [backup] = await db`select zip from backups`;
    await db`truncate narration_recordings, library_files, publications, categories, tags cascade`;
    await changeNarrationSetting('enabled', false);

    const restored = await db.begin(async (tx) => {
      await lockRecordings(tx);
      return importLibraryZip(pgTransactionBackend(tx), backup.zip, tx);
    });
    expect(restored).toEqual({ added: 1, skipped: 0, recordingsLeftOut: 1 });
    expect(await db`select id from narration_recordings`).toHaveLength(0);

    // audio an earlier import left behind
    const leftover = async (state = 'pending') => db`insert into narration_recordings (id, book_id, chapter_id, generation, state, source, type, bytes)
      values (gen_random_uuid(), ${bookId}, 'one', ${generation}, ${state}, 'uploaded', 'audio/mpeg', ${Buffer.from(audio)})`;
    await leftover();
    const panel = await publisher.publish(bookId, { publish: ['one'], unpublish: [] });
    expect(panel.entries[0].narration).toEqual([]);
    await leftover('published');
    await publisher.publish(bookId, { publish: [], unpublish: ['one'] });
    expect(await db`select id from narration_recordings`).toHaveLength(0);

    await leftover();
    const { POST } = await import('@/app/api/gf-studio/library/rpc/route');
    const trash = (args: unknown[]) => POST(new Request('http://localhost/api/gf-studio/library/rpc', {
      method: 'POST', body: JSON.stringify({ method: 'deleteBook', args }),
    }));
    const other = (await library.createBook({ title: 'Kept' })).id as string;
    await db`insert into site_settings (key, value) values ('narration_enabled', '1') on conflict (key) do update set value = '1'`;
    await db`insert into narration_recordings (id, book_id, chapter_id, generation, state, source, type, bytes)
      values (gen_random_uuid(), ${other}, 'one', ${generation}, 'pending', 'uploaded', 'audio/mpeg', ${Buffer.from(audio)})`;
    expect((await trash([other])).status).toBe(400);
    await changeNarrationSetting('enabled', false);
    await leftover();
    const response = await trash([bookId]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ result: true });
    expect(await db`select id from narration_recordings where book_id = ${bookId}`).toHaveLength(0);
  });
});

describe('recording byte ranges', () => {
  it('handles open and suffix ranges and ignores malformed or multiple ranges', () => {
    expect(byteRange('bytes=3-', 10)).toEqual({ start: 3, end: 9 });
    expect(byteRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(byteRange('bytes=-30', 10)).toEqual({ start: 0, end: 9 });
    expect(byteRange('bytes=9-3', 10)).toBe('unsatisfiable');
    expect(byteRange('bytes=-0', 10)).toBe('unsatisfiable');
    expect(byteRange('bytes=0-1,4-5', 10)).toBeNull();
  });

  it('stops streaming when access is revoked between chunks', async () => {
    let calls = 0;
    const store = {
      publicInfo: async () => ({ type: 'audio/mpeg', size: 1024 * 1024 + 1 }),
      publicChunk: async () => ++calls === 1 ? new Uint8Array(1024 * 1024) : null,
    };
    const response = await streamRecording(new Request('http://localhost/narration/id'), store, 'id');
    const reader = response.body!.getReader();
    expect((await reader.read()).value?.length).toBe(1024 * 1024);
    expect((await reader.read()).done).toBe(true);
    expect(calls).toBe(2);
  });
});
