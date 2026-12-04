import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { KOKORO, KOKORO_ASSETS, type ModelAsset } from './model-assets.mjs';

export { KOKORO, KOKORO_ASSETS };
type Model = ModelAsset;

export function modelDirectory() {
  return process.env.GOLDFISH_MODEL_DIR
    ? path.resolve(process.env.GOLDFISH_MODEL_DIR)
    : path.join(process.cwd(), '.goldfish', 'narration');
}

async function removeFile(file: string) {
  try { await unlink(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export async function modelStatus(directory = modelDirectory(), model: Model = KOKORO) {
  const file = path.join(directory, model.filename);
  let partialSize = 0;
  try { partialSize = (await stat(path.join(directory, '.kokoro-download.partial'))).size; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  let info;
  try { info = await stat(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'missing' as const, size: 0, partialSize };
    throw error;
  }
  if (!info.isFile() || info.size !== model.bytes) return { state: 'invalid' as const, size: info.size, partialSize };
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { state: hash.digest('hex') === model.sha256 ? 'downloaded' as const : 'invalid' as const, size: info.size, partialSize };
}

export async function downloadModel(
  directory: string,
  model: Model,
  progress: (bytes: number) => void,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
) {
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, model.filename);
  const temporary = path.join(directory, '.kokoro-download.partial');
  await removeFile(temporary);
  try {
    const response = await fetcher(model.url, { signal });
    if (!response.ok || !response.body) throw new Error(`Model download failed (HTTP ${response.status}).`);
    const handle = await open(temporary, 'wx', 0o600);
    const reader = response.body.getReader();
    let received = 0;
    const hash = createHash('sha256');
    try {
      while (true) {
        const { value: chunk, done } = await reader.read();
        if (done) break;
        received += chunk.byteLength;
        if (received > model.bytes) throw new Error('The downloaded model is larger than expected.');
        hash.update(chunk);
        await handle.writeFile(chunk);
        progress(received);
      }
      if (received !== model.bytes || hash.digest('hex') !== model.sha256) {
        throw new Error('The model failed its integrity check. Try downloading it again.');
      }
      await handle.sync();
    } finally {
      try { await reader.cancel(); } finally { await handle.close(); }
    }
    await rename(temporary, file);
  } finally {
    await removeFile(temporary);
  }
}

export async function deleteModel(directory = modelDirectory(), model: Model = KOKORO) {
  await removeFile(path.join(directory, model.filename));
  await removeFile(path.join(directory, '.kokoro-download.partial'));
}

export async function assetsStatus(directory = modelDirectory(), assets: Model[] = KOKORO_ASSETS) {
  const statuses = await Promise.all(assets.map((asset) => modelStatus(directory, asset)));
  return {
    ready: statuses.every((status) => status.state === 'downloaded'),
    size: statuses.reduce((total, status) => total + status.size, 0),
  };
}

export async function downloadAssets(
  directory: string,
  progress: (bytes: number) => void,
  signal?: AbortSignal,
  assets: Model[] = KOKORO_ASSETS,
  fetcher: typeof fetch = fetch,
) {
  let completed = 0;
  for (const asset of assets) {
    if ((await modelStatus(directory, asset)).state !== 'downloaded') {
      await downloadModel(directory, asset, (bytes) => progress(completed + bytes), signal, fetcher);
    }
    completed += asset.bytes;
    progress(completed);
  }
}

export async function deleteAssets(directory = modelDirectory(), assets: Model[] = KOKORO_ASSETS) {
  for (const asset of assets) await deleteModel(directory, asset);
}
