import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { lockRecordings } from './settings';
import { MAX_RECORDING_BYTES, RecordingError } from './recordings';

export function createCleanupStore(sql: postgres.Sql) {
  async function check(tx: postgres.Sql | postgres.TransactionSql, book: string, chapter: string, id: string) {
    const [row] = await tx`
      select r.id, r.generation, r.bytes,
        (select value from site_settings where key = 'narration_cleanup_epoch') as cleanup_epoch,
        (select id from narration_recordings where book_id = r.book_id and chapter_id = r.chapter_id and state = 'pending') as pending_id
      from narration_recordings r
      join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id and c.generation = r.generation
      where r.book_id = ${book} and r.chapter_id = ${chapter} and r.id::text = ${id}
        and r.source = 'uploaded' and c.kind <> 'part'
        and exists(select 1 from site_settings where key = 'narration_enabled' and value = '1')
        and exists(select 1 from site_settings where key = 'narration_cleanup_enabled' and value = '1')`;
    if (!row) throw new RecordingError('Enable recording cleanup and choose an uploaded recording that matches the published text.');
    return { id: row.id as string, generation: row.generation as string, bytes: row.bytes as Uint8Array, pendingId: row.pending_id as string | null, epoch: row.cleanup_epoch as string | null };
  }

  async function source(book: string, chapter: string, id: string) {
    return check(sql, book, chapter, id);
  }

  async function stage(book: string, chapter: string, id: string, generation: string, pendingId: string | null, bytes: Uint8Array, epoch: string | null) {
    if (!bytes.length || bytes.length > MAX_RECORDING_BYTES) throw new RecordingError('The cleaned recording is empty or too large.');
    return sql.begin(async (tx) => {
      await lockRecordings(tx);
      const current = await check(tx, book, chapter, id);
      if (current.generation !== generation || current.pendingId !== pendingId || current.epoch !== epoch) {
        throw new RecordingError('The recording or cleanup settings changed during cleanup. Open narration again.');
      }
      const [row] = await tx`
        insert into narration_cleanups (id, recording_id, generation, pending_id, bytes)
        values (${randomUUID()}, ${id}, ${generation}, ${pendingId}, ${Buffer.from(bytes)})
        on conflict (recording_id) do update set
          id = excluded.id, generation = excluded.generation, pending_id = excluded.pending_id, bytes = excluded.bytes, created_at = now()
        returning id, recording_id as "recordingId"`;
      return row;
    });
  }

  async function list(book: string, chapter: string) {
    return sql`
      select x.id, x.recording_id as "recordingId" from narration_cleanups x
      join narration_recordings r on r.id = x.recording_id
      join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id and c.generation = x.generation
      where r.book_id = ${book} and r.chapter_id = ${chapter}
        and exists(select 1 from site_settings where key = 'narration_enabled' and value = '1')
        and exists(select 1 from site_settings where key = 'narration_cleanup_enabled' and value = '1')`;
  }

  async function accept(book: string, chapter: string, id: string) {
    await sql.begin(async (tx) => {
      await lockRecordings(tx);
      const [candidate] = await tx`select * from narration_cleanups where id::text = ${id}`;
      if (!candidate) throw new RecordingError('That cleaned recording is no longer available.');
      const current = await check(tx, book, chapter, candidate.recording_id);
      if (current.generation !== candidate.generation || current.pendingId !== candidate.pending_id) {
        throw new RecordingError('The recording changed after cleanup. Discard the cleaned version and try again.');
      }
      await tx`delete from narration_jobs where book_id = ${book} and chapter_id = ${chapter}`;
      await tx`
        insert into narration_recordings (id, book_id, chapter_id, generation, state, source, type, bytes)
        values (${randomUUID()}, ${book}, ${chapter}, ${current.generation}, 'pending', 'uploaded', 'audio/mpeg', ${candidate.bytes})
        on conflict (book_id, chapter_id, state) do update set
          id = excluded.id, generation = excluded.generation, source = excluded.source, type = excluded.type,
          bytes = excluded.bytes, created_at = now()`;
      await tx`delete from narration_cleanups where id::text = ${id}`;
    });
  }

  async function discard(book: string, chapter: string, id: string) {
    const rows = await sql`
      delete from narration_cleanups x using narration_recordings r
      where x.recording_id = r.id and r.book_id = ${book} and r.chapter_id = ${chapter} and x.id::text = ${id} returning x.id`;
    if (!rows.length) throw new RecordingError('That cleaned recording is no longer available.');
  }

  async function previewInfo(id: string) {
    const [row] = await sql`
      select octet_length(x.bytes)::int as size from narration_cleanups x
      join narration_recordings r on r.id = x.recording_id
      join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id and c.generation = x.generation
      where x.id::text = ${id}
        and exists(select 1 from site_settings where key = 'narration_enabled' and value = '1')
        and exists(select 1 from site_settings where key = 'narration_cleanup_enabled' and value = '1')`;
    return row ? { type: 'audio/mpeg', size: row.size as number } : null;
  }

  async function previewChunk(id: string, start: number, length: number) {
    const [row] = await sql`
      select substring(x.bytes from ${start + 1} for ${length}) as bytes from narration_cleanups x
      join narration_recordings r on r.id = x.recording_id
      join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id and c.generation = x.generation
      where x.id::text = ${id}
        and exists(select 1 from site_settings where key = 'narration_enabled' and value = '1')
        and exists(select 1 from site_settings where key = 'narration_cleanup_enabled' and value = '1')`;
    return row ? row.bytes as Uint8Array : null;
  }
  return { source, stage, list, accept, discard, previewInfo, previewChunk };
}
