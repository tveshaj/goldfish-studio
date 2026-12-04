import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { createJobStore } from '@/server/narration/jobs';
import { createRecordingStore } from '@/server/narration/recordings';
import { changeNarrationSetting } from '@/server/narration/settings';

const sql = process.env.TEST_DATABASE_URL ? postgres(process.env.TEST_DATABASE_URL, { max: 5, onnotice: () => {} }) : null;

function worker(directory = process.env.TEST_KOKORO_DIRECTORY) {
  const child = spawn(process.execPath, [path.join(process.cwd(), 'src/server/narration/worker.mjs')], {
    env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, GOLDFISH_MODEL_DIR: directory },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (data: Buffer) => { output += data.toString(); });
  child.stderr.on('data', (data: Buffer) => { output += data.toString(); });
  const finished = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(`Worker exited ${code}: ${output}`)));
  });
  return { finished };
}

describe.skipIf(!sql)('narration jobs (postgres)', () => {
  const db = sql as postgres.Sql;
  const jobs = createJobStore(db);
  const recordings = createRecordingStore(db);
  let generation: string;

  beforeEach(async () => {
    await db`truncate narration_jobs, narration_recordings, published_chapters, publications cascade`;
    await db`delete from site_settings where key in ('narration_enabled', 'narration_ai_enabled')`;
    await db`insert into site_settings (key, value) values ('narration_enabled', '1'), ('narration_ai_enabled', '1')`;
    await db`insert into publications (book_id, type, slug, title) values ('job-test', 'article', 'job-test', 'The Shore')`;
    const [row] = await db`
      insert into published_chapters (book_id, chapter_id, slug, position, kind, label, title, html, words)
      values ('job-test', '', '', 0, 'article', '', 'The Shore', '<p>At dawn, the rain stopped.</p>', 5)
      returning generation`;
    generation = row.generation as string;
  });
  afterAll(async () => { await sql?.end(); });

  it('requires the current pending recording and cancels jobs on recording changes', async () => {
    const pending = await recordings.stage('job-test', '', generation, 'uploaded', 'audio/mpeg', Buffer.from('audio'));
    await expect(jobs.queue('job-test', '', generation, null)).rejects.toThrow('recording waiting for review has changed');
    const job = await jobs.queue('job-test', '', generation, pending.id);
    expect(job?.state).toBe('queued');
    await expect(jobs.queue('job-test', '', generation, pending.id)).rejects.toThrow('already being generated');
    expect((await recordings.list('job-test', ''))[0].id).toBe(pending.id);
    await recordings.remove('job-test', '', pending.id);
    expect(await jobs.get('job-test', '')).toBeNull();
  });

  it('rejects stale snapshots and permits an explicit retry of a failed job', async () => {
    const job = await jobs.queue('job-test', '', generation, null);
    await db`update narration_jobs set state = 'failed', error = 'failed' where id = ${job!.id}`;
    const retry = await jobs.queue('job-test', '', generation, null);
    expect(retry).toMatchObject({ state: 'queued', error: null, progress: 0 });
    expect(retry?.id).not.toBe(job?.id);
    await db`update published_chapters set generation = gen_random_uuid() where book_id = 'job-test'`;
    await expect(jobs.queue('job-test', '', generation, null)).rejects.toThrow('published text has changed');
    await jobs.cancel('job-test', '', retry!.id as string);
    expect(await jobs.get('job-test', '')).toBeNull();
  });

  it('reports a missing model without destroying the existing recording', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'goldfish-job-test-'));
    try {
      const pending = await recordings.stage('job-test', '', generation, 'uploaded', 'audio/mpeg', Buffer.from('audio'));
      await jobs.queue('job-test', '', generation, pending.id);
      await worker(directory).finished;
      expect(await jobs.get('job-test', '')).toMatchObject({ state: 'failed', error: expect.stringContaining('missing') });
      expect((await recordings.list('job-test', ''))[0].id).toBe(pending.id);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it.skipIf(!process.env.TEST_KOKORO_DIRECTORY)('generates privately from the actual pinned model', async () => {
    await jobs.queue('job-test', '', generation, null);
    await worker().finished;
    expect(await jobs.get('job-test', '')).toMatchObject({ state: 'completed', progress: 100 });
    const [recording] = await recordings.list('job-test', '');
    expect(recording).toMatchObject({ state: 'pending', source: 'ai', type: 'audio/mpeg' });
    expect(recording.size).toBeGreaterThan(1000);
    expect(await recordings.publicAudio(recording.id)).toBeNull();
    await recordings.publish('job-test', '', recording.id);
    expect(await recordings.publicAudio(recording.id)).not.toBeNull();
  }, 60_000);

  it.skipIf(!process.env.TEST_KOKORO_DIRECTORY)('recovers interrupted jobs and cannot save after cancellation', async () => {
    const job = await jobs.queue('job-test', '', generation, null);
    await db`update narration_jobs set state = 'running', attempts = 1 where id = ${job!.id}`;
    await worker().finished;
    const [recovered] = await db`select state, attempts from narration_jobs where id = ${job!.id}`;
    expect(recovered).toMatchObject({ state: 'completed', attempts: 2 });
    const [pending] = await recordings.list('job-test', '');
    const next = await jobs.queue('job-test', '', generation, pending.id);
    const running = worker();
    await expect.poll(async () => (await jobs.get('job-test', ''))?.state, { timeout: 10_000 }).toBe('running');
    await jobs.cancel('job-test', '', next!.id as string);
    await running.finished;
    expect(await jobs.get('job-test', '')).toBeNull();
    expect((await recordings.list('job-test', ''))[0].id).toBe(pending.id);
  }, 60_000);

  it.skipIf(!process.env.TEST_KOKORO_DIRECTORY || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL)(
    'turns AI off during generation without permitting a late recording', async () => {
      await jobs.queue('job-test', '', generation, null);
      const running = worker();
      await expect.poll(async () => (await jobs.get('job-test', ''))?.state, { timeout: 10_000 }).toBe('running');
      await changeNarrationSetting('aiEnabled', false);
      await running.finished;
      expect(await jobs.get('job-test', '')).toBeNull();
      expect(await recordings.list('job-test', '')).toEqual([]);
    }, 60_000);
});
