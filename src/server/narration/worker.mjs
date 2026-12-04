import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import postgres from 'postgres';
import { KOKORO, KOKORO_ASSETS } from './model-assets.mjs';

const sql = postgres(process.env.DATABASE_URL, { max: 3, prepare: false, onnotice: () => {} });
const directory = process.env.GOLDFISH_MODEL_DIR
  ? resolve(process.env.GOLDFISH_MODEL_DIR) : join(process.cwd(), '.goldfish', 'narration');
const workDirectory = join(directory, '.work', createHash('sha256').update(process.env.DATABASE_URL).digest('hex').slice(0, 24));
const watchdog = setTimeout(() => {
  console.error('narration worker exceeded its two-hour limit');
  process.exit(1);
}, 2 * 60 * 60 * 1000);
watchdog.unref();

async function checkAssets() {
  for (const asset of [KOKORO, ...KOKORO_ASSETS]) {
    const file = join(directory, asset.filename);
    let info;
    try { info = await stat(file); } catch (error) {
      if (error.code === 'ENOENT') throw new Error('The model or voice files are missing. Download them in Settings.');
      throw error;
    }
    if (!info.isFile() || info.size !== asset.bytes) throw new Error('The model or voice files are damaged. Download them again in Settings.');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    if (hash.digest('hex') !== asset.sha256) throw new Error('The model or voice files are damaged. Download them again in Settings.');
  }
}

async function encode(file) {
  const reader = await open(file, 'r');
  try {
    return await new Promise((resolvePromise, reject) => {
      const child = spawn('ffmpeg', [
        '-v', 'error', '-nostdin', '-f', 's16le', '-ar', '24000', '-ac', '1',
        '-i', 'pipe:0', '-map_metadata', '-1', '-codec:a', 'libmp3lame',
        '-b:a', '48k', '-f', 'mp3', 'pipe:1',
      ], { stdio: [reader.fd, 'pipe', 'pipe'] });
      const chunks = [];
      let size = 0;
      let failed;
      let spawnError;
      let killTimer;
      const stop = (message) => {
        failed ??= message;
        child.kill();
        killTimer ??= setTimeout(() => child.kill('SIGKILL'), 5000);
      };
      const timer = setTimeout(() => stop('Encoding the narration took too long.'), 10 * 60 * 1000);
      child.on('error', (error) => { spawnError = error; });
      child.stdout.on('data', (chunk) => {
        size += chunk.length;
        if (size > 50 * 1024 * 1024) stop('The generated recording is too large.');
        else chunks.push(chunk);
      });
      child.stderr.resume();
      child.on('close', (code) => {
        clearTimeout(timer);
        clearTimeout(killTimer);
        if (failed) reject(new Error(failed));
        else if (spawnError) reject(new Error(spawnError.code === 'ENOENT' ? 'Generating narration requires FFmpeg on the server.' : 'Recording encoding could not start.'));
        else if (code !== 0 || !size) reject(new Error('The generated recording could not be encoded.'));
        else resolvePromise(Buffer.concat(chunks, size));
      });
    });
  } finally { await reader.close(); }
}

async function processJob(tx, job) {
  const runId = randomUUID();
  const claimed = await sql`
    update narration_jobs set state = 'running', run_id = ${runId}, attempts = attempts + 1,
      progress = 0, error = null, updated_at = now()
    where id = ${job.id} and state in ('queued', 'running') returning id`;
  if (!claimed.length) return;
  let temporary;
  try {
    const [snapshot] = await sql`
      select c.title, c.html from published_chapters c
      join site_settings n on n.key = 'narration_enabled' and n.value = '1'
      join site_settings a on a.key = 'narration_ai_enabled' and a.value = '1'
      where c.book_id = ${job.book_id} and c.chapter_id = ${job.chapter_id}
        and c.generation = ${job.generation} and c.kind <> 'part'`;
    if (!snapshot) throw new Error('The text changed or AI narration was turned off. Try again.');
    await checkAssets();
    const [{ narrationText }, { synthesize }] = await Promise.all([import('./speech.mjs'), import('./synthesize.mjs')]);
    temporary = await mkdtemp(join(workDirectory, 'job-'));
    const file = join(temporary, 'audio.pcm');
    const output = await open(file, 'wx', 0o600);
    try {
      await synthesize(directory, narrationText(snapshot.title, snapshot.html), async (pcm, progress) => {
        const rows = await sql`
          update narration_jobs set progress = ${Math.floor(progress * 90)}, updated_at = now()
          where id = ${job.id} and run_id = ${runId} and state = 'running' returning id`;
        if (!rows.length) throw new Error('Narration was cancelled.');
        await output.writeFile(pcm);
      });
    } finally { await output.close(); }
    const bytes = await encode(file);
    await tx`select pg_advisory_xact_lock(1320598572, 2)`;
    const [valid] = await tx`
      select j.id from narration_jobs j
      join published_chapters c on c.book_id = j.book_id and c.chapter_id = j.chapter_id and c.generation = j.generation and c.kind <> 'part'
      join site_settings n on n.key = 'narration_enabled' and n.value = '1'
      join site_settings a on a.key = 'narration_ai_enabled' and a.value = '1'
      where j.id = ${job.id} and j.run_id = ${runId} and j.state = 'running' for update of j`;
    if (!valid) return;
    await tx`
      insert into narration_recordings (id, book_id, chapter_id, generation, state, source, type, bytes)
      values (${randomUUID()}, ${job.book_id}, ${job.chapter_id}, ${job.generation}, 'pending', 'ai', 'audio/mpeg', ${bytes})
      on conflict (book_id, chapter_id, state) do update set
        id = excluded.id, generation = excluded.generation, source = excluded.source,
        type = excluded.type, bytes = excluded.bytes, created_at = now()`;
    await tx`update narration_jobs set state = 'completed', progress = 100, updated_at = now() where id = ${job.id} and run_id = ${runId}`;
  } catch (error) {
    console.error('narration generation', error);
    const message = error instanceof Error ? error.message : 'Narration could not be generated.';
    await sql`update narration_jobs set state = 'failed', error = ${message}, updated_at = now()
      where id = ${job.id} and run_id = ${runId} and state = 'running'`;
  } finally {
    if (temporary) await rm(temporary, { recursive: true, force: true });
  }
}

try {
  await sql.begin(async (tx) => {
    const [modelLock] = await tx`select pg_try_advisory_xact_lock(1320598572, 1) as acquired`;
    if (!modelLock.acquired) return;
    const [workerLock] = await tx`select pg_try_advisory_xact_lock(1320598572, 3) as acquired`;
    if (!workerLock.acquired) return;
    await mkdir(workDirectory, { recursive: true, mode: 0o700 });
    for (const entry of await readdir(workDirectory, { withFileTypes: true })) {
      if (entry.isDirectory() && /^job-[A-Za-z0-9]{6}$/.test(entry.name)) {
        await rm(join(workDirectory, entry.name), { recursive: true, force: true });
      }
    }
    await sql`update narration_jobs set state = 'failed', error = 'Narration was interrupted repeatedly. Try again.', updated_at = now()
      where state = 'running' and attempts >= 3`;
    const [job] = await sql`
      select id, book_id, chapter_id, generation from narration_jobs
      where state in ('queued', 'running') order by created_at limit 1`;
    if (job) await processJob(tx, job);
  });
} finally {
  clearTimeout(watchdog);
  await sql.end();
}
