import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { lockRecordings, narrationSettings } from './settings';

export const MAX_RECORDING_BYTES = 50 * 1024 * 1024;
export type RecordingSource = 'uploaded' | 'ai';
export type RecordingState = 'pending' | 'published';

export class RecordingError extends Error {}

export interface Recording {
  id: string;
  generation: string;
  state: RecordingState;
  source: RecordingSource;
  type: string;
  size: number;
}

type Row = {
  id: string;
  generation: string;
  state: RecordingState;
  source: RecordingSource;
  type: string;
  size: number;
};

const recording = (row: Row): Recording => ({
  id: row.id, generation: row.generation, state: row.state,
  source: row.source, type: row.type, size: row.size,
});

export function createRecordingStore(sql: postgres.Sql) {
  async function checkSnapshot(bookId: string, chapterId: string, generation: string): Promise<{ title: string; html: string }> {
    const [row] = await sql`
      select c.generation, c.title, c.html from published_chapters c
      join site_settings s on s.key = 'narration_enabled' and s.value = '1'
      where c.book_id = ${bookId} and c.chapter_id = ${chapterId} and c.kind <> 'part'`;
    if (!row || row.generation !== generation) {
      throw new RecordingError('Enable narration and make sure this text is still published, then try again.');
    }
    return { title: row.title, html: row.html };
  }

  async function snapshot(tx: postgres.TransactionSql, bookId: string, chapterId: string, generation: string) {
    const [row] = await tx`
      select generation, kind from published_chapters
      where book_id = ${bookId} and chapter_id = ${chapterId} for update`;
    if (!row || row.kind === 'part' || row.generation !== generation) {
      throw new RecordingError('The published text has changed. Open narration again and try once more.');
    }
    if (!(await narrationSettings(tx)).enabled) throw new RecordingError('Enable narration in Settings first.');
  }

  async function stage(bookId: string, chapterId: string, generation: string, source: RecordingSource, type: string, bytes: Uint8Array): Promise<Recording> {
    if (!bytes.length || bytes.length > MAX_RECORDING_BYTES) throw new RecordingError('The recording is empty or too large.');
    if (!['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/webm'].includes(type)) {
      throw new RecordingError('That recording format is not supported.');
    }
    if (source !== 'uploaded' && source !== 'ai') throw new RecordingError('That recording source is not supported.');
    return sql.begin(async (tx) => {
      await lockRecordings(tx);
      await snapshot(tx, bookId, chapterId, generation);
      await tx`delete from narration_jobs where book_id = ${bookId} and chapter_id = ${chapterId}`;
      const [row] = await tx<Row[]>`
        insert into narration_recordings (id, book_id, chapter_id, generation, state, source, type, bytes)
        values (${randomUUID()}, ${bookId}, ${chapterId}, ${generation}, 'pending', ${source}, ${type}, ${Buffer.from(bytes)})
        on conflict (book_id, chapter_id, state) do update set
          id = excluded.id, generation = excluded.generation, source = excluded.source,
          type = excluded.type, bytes = excluded.bytes, created_at = now()
        returning id, generation, state, source, type, octet_length(bytes)::int as size`;
      return recording(row);
    }) as Promise<Recording>;
  }

  async function publish(bookId: string, chapterId: string, id: string): Promise<Recording> {
    return sql.begin(async (tx) => {
      await lockRecordings(tx);
      const [pending] = await tx<Row[]>`
        select id, generation, state, source, type, octet_length(bytes)::int as size
        from narration_recordings
        where book_id = ${bookId} and chapter_id = ${chapterId} and state = 'pending' and id::text = ${id}
        for update`;
      if (!pending) throw new RecordingError('That recording is no longer available for review.');
      await snapshot(tx, bookId, chapterId, pending.generation);
      await tx`delete from narration_jobs where book_id = ${bookId} and chapter_id = ${chapterId}`;
      await tx`delete from narration_recordings where book_id = ${bookId} and chapter_id = ${chapterId} and state = 'published'`;
      const [row] = await tx<Row[]>`
        update narration_recordings set state = 'published' where id = ${pending.id}
        returning id, generation, state, source, type, octet_length(bytes)::int as size`;
      return recording(row);
    }) as Promise<Recording>;
  }

  async function list(bookId: string, chapterId: string): Promise<Recording[]> {
    const rows = await sql<Row[]>`
      select r.id, r.generation, r.state, r.source, r.type, octet_length(r.bytes)::int as size
      from narration_recordings r
      join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id
      where r.book_id = ${bookId} and r.chapter_id = ${chapterId} and c.kind <> 'part'
        and (r.state = 'pending' or c.generation = r.generation)`;
    return rows.map(recording);
  }

  async function attach(bookId: string, chapterId: string, id: string, generation: string): Promise<void> {
    await sql.begin(async (tx) => {
      await lockRecordings(tx);
      await snapshot(tx, bookId, chapterId, generation);
      await tx`delete from narration_jobs where book_id = ${bookId} and chapter_id = ${chapterId}`;
      const rows = await tx`
        update narration_recordings set generation = ${generation}
        where book_id = ${bookId} and chapter_id = ${chapterId} and id::text = ${id} and state = 'pending'
        returning id`;
      if (!rows.length) throw new RecordingError('That recording is no longer available for review.');
    });
  }

  async function remove(bookId: string, chapterId: string, id: string): Promise<void> {
    await sql.begin(async (tx) => {
      await lockRecordings(tx);
      const rows = await tx`
        delete from narration_recordings
        where book_id = ${bookId} and chapter_id = ${chapterId} and id::text = ${id}
        returning id`;
      if (!rows.length) throw new RecordingError('That recording no longer exists.');
      await tx`delete from narration_jobs where book_id = ${bookId} and chapter_id = ${chapterId}`;
    });
  }

  async function publicAudio(id: string): Promise<{ type: string; bytes: Uint8Array } | null> {
    const [row] = await sql`
      select r.type, r.bytes from narration_recordings r
      join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id and c.generation = r.generation
      join site_settings s on s.key = 'narration_enabled' and s.value = '1'
      where r.id::text = ${id} and r.state = 'published' and c.kind <> 'part'`;
    return row ? { type: row.type as string, bytes: row.bytes as Uint8Array } : null;
  }

  async function publicInfo(id: string): Promise<{ type: string; size: number } | null> {
    const [row] = await sql`
      select r.type, octet_length(r.bytes)::int as size from narration_recordings r
      join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id and c.generation = r.generation
      join site_settings s on s.key = 'narration_enabled' and s.value = '1'
      where r.id::text = ${id} and r.state = 'published' and c.kind <> 'part'`;
    return row ? { type: row.type as string, size: row.size as number } : null;
  }

  async function publicChunk(id: string, start: number, length: number): Promise<Uint8Array | null> {
    const [row] = await sql`
      select substring(r.bytes from ${start + 1} for ${length}) as bytes from narration_recordings r
      join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id and c.generation = r.generation
      join site_settings s on s.key = 'narration_enabled' and s.value = '1'
      where r.id::text = ${id} and r.state = 'published' and c.kind <> 'part'`;
    return row ? row.bytes as Uint8Array : null;
  }

  async function previewInfo(id: string): Promise<{ type: string; size: number } | null> {
    const [row] = await sql`
      select r.type, octet_length(r.bytes)::int as size from narration_recordings r
      join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id
      join site_settings s on s.key = 'narration_enabled' and s.value = '1'
      where r.id::text = ${id} and c.kind <> 'part' and (r.state = 'pending' or c.generation = r.generation)`;
    return row ? { type: row.type as string, size: row.size as number } : null;
  }

  async function previewChunk(id: string, start: number, length: number): Promise<Uint8Array | null> {
    const [row] = await sql`
      select substring(r.bytes from ${start + 1} for ${length}) as bytes from narration_recordings r
      join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id
      join site_settings s on s.key = 'narration_enabled' and s.value = '1'
      where r.id::text = ${id} and c.kind <> 'part' and (r.state = 'pending' or c.generation = r.generation)`;
    return row ? row.bytes as Uint8Array : null;
  }

  return { checkSnapshot, stage, publish, list, attach, remove, publicAudio, publicInfo, publicChunk, previewInfo, previewChunk };
}
