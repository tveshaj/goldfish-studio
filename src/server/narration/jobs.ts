import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { lockRecordings, narrationSettings } from './settings';
import { RecordingError } from './recordings';

type Sql = postgres.Sql;
type Tx = postgres.TransactionSql;

export async function queueReplacement(tx: Tx, bookId: string, chapterId: string, generation: string) {
  const [count] = await tx`select count(*)::int as n from narration_jobs where state in ('queued', 'running')`;
  const full = count.n >= 20;
  await tx`
    insert into narration_jobs (id, book_id, chapter_id, generation, state, error)
    values (${randomUUID()}, ${bookId}, ${chapterId}, ${generation}, ${full ? 'failed' : 'queued'},
      ${full ? 'Too many narrations are waiting. Try again later.' : null})
    on conflict (book_id, chapter_id) do update set
      id = excluded.id, generation = excluded.generation, state = excluded.state, progress = 0, attempts = 0,
      error = excluded.error, run_id = null, created_at = now(), updated_at = now()`;
}

export function createJobStore(sql: Sql) {
  async function get(bookId: string, chapterId: string) {
    const [row] = await sql`
      select id, generation, state, progress, error from narration_jobs
      where book_id = ${bookId} and chapter_id = ${chapterId}`;
    return row ?? null;
  }

  async function queue(bookId: string, chapterId: string, generation: string, pendingId: string | null) {
    await sql.begin(async (tx) => {
      await lockRecordings(tx);
      const settings = await narrationSettings(tx);
      if (!settings.enabled || !settings.aiEnabled) throw new RecordingError('Enable narration and AI narration in Settings first.');
      const [snapshot] = await tx`select generation, kind from published_chapters where book_id = ${bookId} and chapter_id = ${chapterId}`;
      if (!snapshot || snapshot.kind === 'part' || snapshot.generation !== generation) {
        throw new RecordingError('The published text has changed. Open narration again and try once more.');
      }
      const [pending] = await tx`select id from narration_recordings where book_id = ${bookId} and chapter_id = ${chapterId} and state = 'pending'`;
      if ((pending?.id ?? null) !== pendingId) throw new RecordingError('The recording waiting for review has changed. Open narration again.');
      const [current] = await tx`select state from narration_jobs where book_id = ${bookId} and chapter_id = ${chapterId}`;
      if (current && (current.state === 'queued' || current.state === 'running')) {
        throw new RecordingError('Narration is already being generated for this text.');
      }
      await queueReplacement(tx, bookId, chapterId, generation);
    });
    return get(bookId, chapterId);
  }

  async function cancel(bookId: string, chapterId: string, id: string) {
    await sql.begin(async (tx) => {
      await lockRecordings(tx);
      const rows = await tx`delete from narration_jobs where book_id = ${bookId} and chapter_id = ${chapterId} and id::text = ${id} returning id`;
      if (!rows.length) throw new RecordingError('That narration job is no longer available.');
    });
  }

  return { get, queue, cancel };
}
