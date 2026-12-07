import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { db } from '@/server/db/client';
import { lockRecordings } from './settings';
import { MAX_RECORDING_BYTES, RecordingError } from './recordings';
import { CLEAR_TERMS, CLEAR_VERSION, CLEANUP_SECONDS, clearConfiguration, clearDirectory, clearSupported, directorySize, verifyClear } from './clear-runtime.mjs';

export { CLEAR_TERMS };

export async function cleanupSettings() {
  const rows = await db()`select key, value from site_settings where key in ('narration_cleanup_enabled', 'narration_clear_terms')`;
  const values = new Map(rows.map((row) => [row.key, row.value]));
  return { enabled: values.get('narration_cleanup_enabled') === '1', accepted: values.get('narration_clear_terms') === CLEAR_TERMS };
}

export async function cleanupStatus() {
  const directory = clearDirectory();
  const [settings, ready, installedSize, partialSize, previousSize] = await Promise.all([
    cleanupSettings(), verifyClear(directory), directorySize(directory), directorySize(directory + '.setup'), directorySize(directory + '.previous'),
  ]);
  return { ...settings, ready, size: installedSize + previousSize, partialSize, version: CLEAR_VERSION, supported: clearSupported(), missing: clearConfiguration(), development: process.env.NODE_ENV === 'development', terms: CLEAR_TERMS, maxSeconds: CLEANUP_SECONDS };
}

export async function cleanupEnabled(enabled: boolean) {
  await db().begin(async (tx) => {
    await lockRecordings(tx);
    if (enabled) {
      const [terms] = await tx`select value from site_settings where key = 'narration_clear_terms'`;
      if (terms?.value !== CLEAR_TERMS || !(await verifyClear()) || !clearSupported() || clearConfiguration().length) {
        throw new RecordingError('Accept the Clear terms, configure the server and download the cleanup model first.');
      }
    } else {
      await tx`delete from narration_cleanups`;
      await tx`insert into site_settings (key, value) values ('narration_cleanup_epoch', ${randomUUID()})
        on conflict (key) do update set value = excluded.value`;
    }
    await tx`insert into site_settings (key, value) values ('narration_cleanup_enabled', ${enabled ? '1' : '0'})
      on conflict (key) do update set value = excluded.value`;
  });
}

export async function acceptClearTerms(terms: string) {
  if (terms !== CLEAR_TERMS) throw new RecordingError('Read and accept the supported Clear license first.');
  await db()`insert into site_settings (key, value) values ('narration_clear_terms', ${terms})
    on conflict (key) do update set value = excluded.value`;
}

export async function clearLock<T>(work: () => Promise<T>) {
  return db().begin(async (tx) => {
    // Same order as Kokoro management: model operations, then audio processing.
    for (const key of [1, 3]) {
      const [lock] = await tx`select pg_try_advisory_xact_lock(1320598572, ${key}) as acquired`;
      if (!lock.acquired) throw new RecordingError('Another model or recording operation is in progress. Try again when it finishes.');
    }
    return work();
  }) as Promise<T>;
}

export function runClearCommand(command: string, args: string[], signal: AbortSignal, options: { input?: number; onProgress?: (fraction: number) => void } = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawn(command, args, { stdio: [options.input ?? 'ignore', 'ignore', 'pipe', options.onProgress ? 'ipc' : 'ignore'], env: process.env });
    let output = '';
    let error: Error | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const abort = () => {
      child.kill();
      killTimer = setTimeout(() => child.kill('SIGKILL'), 30_000);
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    child.stderr!.on('data', (chunk: Buffer) => { output = (output + chunk.toString()).slice(-16_384); });
    child.on('message', (message) => {
      if (message && typeof message === 'object' && 'progress' in message && typeof message.progress === 'number') {
        options.onProgress?.(message.progress);
      }
    });
    child.on('error', (err) => { error = err; });
    child.on('close', (code) => {
      clearTimeout(killTimer);
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(new RecordingError('The operation was cancelled or took too long. Your original recording is unchanged.'));
      else if (error) reject(new RecordingError(`Could not start ${command === process.execPath ? 'Clear' : command}. Make sure it is installed on the server.`));
      else if (code !== 0) {
        console.error('Clear operation failed', { command, code, output });
        reject(new RecordingError('Clear could not complete the operation. Check the server logs and try again. Your original recording is unchanged.'));
      } else resolve();
    });
  });
}

function worker(operation: string, directory: string, workspace: string, deviceId: string, signal: AbortSignal, onProgress?: (fraction: number) => void) {
  return runClearCommand(process.execPath, ['--max-old-space-size=768', path.join(process.cwd(), 'src/server/narration/clear-worker.mjs'), operation, directory, workspace, deviceId], signal, { onProgress });
}

export type ClearSetupProgress = { stage: 'runtime' | 'download' | 'verify'; progress?: number };

export async function installClear(signal: AbortSignal, onProgress?: (event: ClearSetupProgress) => void) {
  if (!(await cleanupSettings()).accepted) throw new RecordingError('Accept the Clear license before downloading.');
  if (!clearSupported()) throw new RecordingError('Clear requires Apple silicon macOS or x64/arm64 Linux.');
  const missing = clearConfiguration();
  if (missing.length) throw new RecordingError('Configure ' + missing.join(', ') + ' on the server first.');
  if (await verifyClear()) return;
  const directory = clearDirectory();
  const staging = directory + '.setup';
  const previous = directory + '.previous';
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true, mode: 0o700 });
  try {
    onProgress?.({ stage: 'runtime' });
    await runClearCommand('npm', [
      'install', '--prefix', staging, '--ignore-scripts', '--no-audit', '--no-fund',
      '--save-exact', '--registry=https://registry.npmjs.org',
      '@desert-ant-labs/clear@6.0.0', '@desert-ant-labs/core@6.0.0', 'koffi@2.16.3',
    ], signal);
    onProgress?.({ stage: 'download' });
    await worker('setup', staging, '', '', signal, (progress) => onProgress?.({ stage: 'download', progress }));
    onProgress?.({ stage: 'verify' });
    if (!(await verifyClear(staging))) throw new RecordingError('Clear did not pass its installation checks.');
    await rm(previous, { recursive: true, force: true });
    let moved = false;
    try { await rename(directory, previous); moved = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    try { await rename(staging, directory); }
    catch (error) { if (moved) await rename(previous, directory); throw error; }
    await rm(previous, { recursive: true, force: true });
  } finally { await rm(staging, { recursive: true, force: true }); }
}

export async function deleteClear() {
  await cleanupEnabled(false);
  for (const suffix of ['', '.setup', '.previous']) await rm(clearDirectory() + suffix, { recursive: true, force: true });
}

export async function cleanRecording(input: Uint8Array, deviceId: string, signal: AbortSignal) {
  if (!input.length || input.length > MAX_RECORDING_BYTES) throw new RecordingError('The recording is empty or too large.');
  const settings = await cleanupSettings();
  if (!settings.accepted || !settings.enabled) throw new RecordingError('Enable recording cleanup in Settings first.');
  if (!(await verifyClear())) throw new RecordingError('Download the Clear model again in Settings.');
  if (!/^[0-9a-f-]{36}$/i.test(deviceId)) throw new RecordingError('A browser device identifier is required for Clear licensing.');
  const workspace = await mkdtemp(path.join(tmpdir(), 'goldfish-cleanup-'));
  try {
    const original = path.join(workspace, 'original.mp3');
    const file = await open(original, 'wx', 0o600);
    try { await file.writeFile(input); } finally { await file.close(); }
    const raw = path.join(workspace, 'input.f32');
    const reader = await open(original, 'r');
    try {
      await runClearCommand('ffmpeg', ['-v', 'error', '-nostdin', '-protocol_whitelist', 'fd,pipe', '-fd', '0', '-i', 'fd:',
        '-map', '0:a:0', '-vn', '-sn', '-dn', '-t', String(CLEANUP_SECONDS + 1), '-ac', '1', '-ar', '48000', '-f', 'f32le', raw], signal, { input: reader.fd });
    } finally { await reader.close(); }
    if ((await stat(raw)).size > CLEANUP_SECONDS * 48_000 * 4) throw new RecordingError('Recording cleanup supports recordings up to ten minutes. Your upload can still be published without cleanup.');
    await worker('clean', clearDirectory(), workspace, deviceId, signal);
    const output = path.join(workspace, 'cleaned.mp3');
    await runClearCommand('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'f32le', '-ar', '48000', '-ac', '1',
      '-i', path.join(workspace, 'output.f32'), '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '48k', output], signal);
    const size = (await stat(output)).size;
    if (!size || size > MAX_RECORDING_BYTES) throw new RecordingError('The cleaned recording is empty or too large.');
    return readFile(output);
  } finally { await rm(workspace, { recursive: true, force: true }); }
}
