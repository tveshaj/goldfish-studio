import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { pgBackend } from '@/server/library/files';
import { createLibrary } from '@/server/library/store';
import { createPublisher } from '@/server/publish/store';
import { createRecordingStore } from '@/server/narration/recordings';
import { createCleanupStore } from '@/server/narration/cleanup';

const sql = process.env.TEST_DATABASE_URL ? postgres(process.env.TEST_DATABASE_URL, { max: 4, onnotice: () => {} }) : null;

describe.skipIf(!sql)('recording cleanup lifecycle (postgres)', () => {
  const db = sql as postgres.Sql;
  const library = createLibrary(pgBackend(db));
  const publisher = createPublisher(db, library);
  const recordings = createRecordingStore(db);
  const cleanups = createCleanupStore(db);
  let book: string;
  let generation: string;
  const original = Buffer.from('original audio');
  const cleaned = Buffer.from('cleaned audio');

  beforeEach(async () => {
    await db`truncate narration_jobs, narration_recordings, library_files, publications, categories, tags cascade`;
    await db`delete from site_settings where key like 'narration_%'`;
    await db`insert into site_settings (key, value) values ('narration_enabled', '1'), ('narration_cleanup_enabled', '1')`;
    const meta = await library.createBook({ title: 'The Shore' });
    book = meta.id as string;
    await library.writeChapter(book, 'one', '<p>The morning began.</p>');
    await library.writeBookMeta(book, { ...meta, chapterOrder: ['one'] });
    generation = (await publisher.publish(book, { publish: ['one'], unpublish: [] })).entries[0].publishedGeneration!;
  });
  afterAll(() => sql?.end());

  async function candidate(published = false) {
    const source = await recordings.stage(book, 'one', generation, 'uploaded', 'audio/mpeg', original);
    if (published) await recordings.publish(book, 'one', source.id);
    const snapshot = await cleanups.source(book, 'one', source.id);
    const result = await cleanups.stage(book, 'one', source.id, generation, snapshot.pendingId, cleaned, snapshot.epoch);
    return { source, result };
  }

  it('keeps the original during preview, discard and replacement acceptance', async () => {
    const { source, result } = await candidate();
    expect(await recordings.previewChunk(source.id, 0, original.length)).toEqual(original);
    expect(await recordings.publicAudio(result.id)).toBeNull();
    expect(await cleanups.previewChunk(result.id, 0, cleaned.length)).toEqual(cleaned);
    await cleanups.discard(book, 'one', result.id);
    expect(await recordings.previewChunk(source.id, 0, original.length)).toEqual(original);
    const again = await cleanups.stage(book, 'one', source.id, generation, source.id, cleaned, null);
    await cleanups.accept(book, 'one', again.id);
    const [pending] = await recordings.list(book, 'one');
    expect(pending.id).not.toBe(source.id);
    expect(await recordings.previewChunk(pending.id, 0, cleaned.length)).toEqual(cleaned);
    expect(await recordings.publicAudio(pending.id)).toBeNull();
    expect(await cleanups.list(book, 'one')).toHaveLength(0);
  });

  it('does not replace published audio until a cleaned recording is separately published', async () => {
    const { source, result } = await candidate(true);
    await cleanups.accept(book, 'one', result.id);
    expect((await recordings.publicAudio(source.id))?.bytes).toEqual(original);
    const pending = (await recordings.list(book, 'one')).find((row) => row.state === 'pending')!;
    expect(await recordings.publicAudio(pending.id)).toBeNull();
    await recordings.publish(book, 'one', pending.id);
    expect(await recordings.publicAudio(source.id)).toBeNull();
    expect((await recordings.publicAudio(pending.id))?.bytes).toEqual(cleaned);
  });

  it('invalidates candidates when the source ID is replaced or published', async () => {
    const { source, result } = await candidate();
    await recordings.publish(book, 'one', source.id);
    expect(await cleanups.previewInfo(result.id)).toBeNull();
    await expect(cleanups.accept(book, 'one', result.id)).rejects.toThrow('no longer available');
    const snapshot = await cleanups.source(book, 'one', source.id);
    const other = await cleanups.stage(book, 'one', source.id, generation, snapshot.pendingId, cleaned, snapshot.epoch);
    await recordings.remove(book, 'one', source.id);
    expect(await cleanups.previewInfo(other.id)).toBeNull();
  });

  it('rejects late results and acceptance after text changes', async () => {
    const { source, result } = await candidate();
    await library.writeChapter(book, 'one', '<p>A different morning.</p>');
    await publisher.publish(book, { publish: ['one'], unpublish: [], acknowledgeNarration: [source.id] });
    await expect(cleanups.stage(book, 'one', source.id, generation, source.id, cleaned, null)).rejects.toThrow('matches the published text');
    await expect(cleanups.accept(book, 'one', result.id)).rejects.toThrow();
    expect(await cleanups.previewInfo(result.id)).toBeNull();
  });

  it('rejects a changed pending recording instead of overwriting it', async () => {
    const { source, result } = await candidate(true);
    const newer = await recordings.stage(book, 'one', generation, 'uploaded', 'audio/mpeg', Buffer.from('new upload'));
    await expect(cleanups.accept(book, 'one', result.id)).rejects.toThrow('changed after cleanup');
    await expect(cleanups.stage(book, 'one', source.id, generation, null, cleaned, null)).rejects.toThrow('changed during cleanup');
    expect((await recordings.list(book, 'one')).some((row) => row.id === newer.id)).toBe(true);
  });

  it('refuses AI audio, disabled cleanup and empty results', async () => {
    const ai = await recordings.stage(book, 'one', generation, 'ai', 'audio/mpeg', original);
    await expect(cleanups.source(book, 'one', ai.id)).rejects.toThrow('uploaded recording');
    const { source } = await candidate();
    await expect(cleanups.stage(book, 'one', source.id, generation, source.id, new Uint8Array(), null)).rejects.toThrow('empty');
    await db`update site_settings set value = '0' where key = 'narration_cleanup_enabled'`;
    await expect(cleanups.source(book, 'one', source.id)).rejects.toThrow('Enable recording cleanup');
    expect(await cleanups.list(book, 'one')).toHaveLength(0);
  });

  it('rejects an in-flight result after cleanup was disabled and enabled again', async () => {
    const { source } = await candidate();
    const snapshot = await cleanups.source(book, 'one', source.id);
    await db`delete from narration_cleanups`;
    await db`insert into site_settings (key, value) values ('narration_cleanup_epoch', 'changed-after-disable')`;
    await expect(cleanups.stage(book, 'one', source.id, generation, snapshot.pendingId, cleaned, snapshot.epoch)).rejects.toThrow('cleanup settings changed');
    expect(await recordings.previewChunk(source.id, 0, original.length)).toEqual(original);
    expect(await cleanups.list(book, 'one')).toHaveLength(0);
  });
});
