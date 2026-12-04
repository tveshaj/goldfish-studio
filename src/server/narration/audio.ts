import { spawn } from 'node:child_process';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_RECORDING_BYTES, RecordingError } from './recordings';

const MAX_SECONDS = 2 * 60 * 60;
const TIMEOUT = 10 * 60 * 1000;

export async function readRecording(req: Request): Promise<Uint8Array> {
  const declared = req.headers.get('content-length');
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_RECORDING_BYTES)) {
    throw new RecordingError('A recording can be 50 MB at most.');
  }
  if (!req.body) throw new RecordingError('Choose a recording to upload.');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_RECORDING_BYTES) {
        await reader.cancel();
        throw new RecordingError('A recording can be 50 MB at most.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!total) throw new RecordingError('Choose a recording to upload.');
  return Buffer.concat(chunks, total);
}

export async function compressRecording(input: Uint8Array, signal?: AbortSignal, quality: 32 | 48 | 64 = 48): Promise<Uint8Array> {
  if (!input.length || input.length > MAX_RECORDING_BYTES) throw new RecordingError('A recording can be 50 MB at most.');
  if (signal?.aborted) throw new RecordingError('The upload was cancelled.');
  const directory = await mkdtemp(join(tmpdir(), 'goldfish-audio-'));
  try {
    const file = join(directory, 'input');
    const writer = await open(file, 'wx', 0o600);
    try { await writer.writeFile(input); } finally { await writer.close(); }
    const reader = await open(file, 'r');
    try {
      return await new Promise((resolve, reject) => {
        const child = spawn('ffmpeg', [
          '-v', 'error', '-nostdin', '-protocol_whitelist', 'fd,pipe', '-fd', '0', '-i', 'fd:',
          '-map', '0:a:0', '-vn', '-sn', '-dn', '-t', String(MAX_SECONDS + 1),
          '-map_metadata', '-1', '-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame',
          '-b:a', `${quality}k`, '-f', 'mp3', '-progress', 'pipe:2', 'pipe:1',
        ], { stdio: [reader.fd, 'pipe', 'pipe'] });
        const chunks: Buffer[] = [];
        let size = 0;
        let output = '';
        let failed: string | null = null;
        let spawnError: NodeJS.ErrnoException | null = null;
        let killTimer: ReturnType<typeof setTimeout> | undefined;
        const stop = (message: string) => {
          failed ??= message;
          child.kill();
          killTimer ??= setTimeout(() => child.kill('SIGKILL'), 5000);
        };
        const timer = setTimeout(() => stop('Processing the recording took too long.'), TIMEOUT);
        const abort = () => stop('The upload was cancelled.');
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
        child.on('error', (error: NodeJS.ErrnoException) => { spawnError = error; });
        child.stdout!.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RECORDING_BYTES) { stop('The processed recording is too large.'); return; }
          chunks.push(chunk);
        });
        child.stderr!.on('data', (chunk: Buffer) => { output = (output + chunk.toString()).slice(-16_384); });
        child.on('close', (code) => {
          clearTimeout(timer);
          clearTimeout(killTimer);
          signal?.removeEventListener('abort', abort);
          if (failed) return reject(new RecordingError(failed));
          if (spawnError) return reject(new RecordingError(spawnError.code === 'ENOENT'
            ? 'Recording processing requires FFmpeg on the server.' : 'Recording processing could not start.'));
          if (code !== 0 || !size) return reject(new RecordingError('That recording could not be decoded. Try a different audio file.'));
          const times = [...output.matchAll(/out_time_us=(\d+)/g)];
          const micros = times.length ? Number(times[times.length - 1][1]) : NaN;
          if (!Number.isFinite(micros)) return reject(new RecordingError('Could not determine the recording duration.'));
          if (micros > MAX_SECONDS * 1_000_000) return reject(new RecordingError('A recording can be two hours at most.'));
          resolve(Buffer.concat(chunks, size));
        });
      });
    } finally { await reader.close(); }
  } finally { await rm(directory, { recursive: true, force: true }); }
}
