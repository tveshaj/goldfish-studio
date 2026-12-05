import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assetsStatus, deleteAssets, deleteModel, downloadAssets, downloadModel, KOKORO, modelStatus } from '@/server/narration/model';

const contents = Buffer.from('a verified model');
const model = {
  version: 'test',
  filename: 'model.onnx',
  url: 'https://example.test/model',
  bytes: contents.length,
  sha256: createHash('sha256').update(contents).digest('hex'),
};
const directories: string[] = [];
async function directory() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'goldfish-model-test-'));
  directories.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('narration model file', () => {
  it('verifies all voice assets and retains existing assets on a failed download', async () => {
    const dir = await directory();
    const second = { ...model, filename: 'voice.bin' };
    const assets = [model, second];
    await writeFile(path.join(dir, model.filename), contents);
    const fetcher: typeof fetch = async () => new Response(Buffer.alloc(contents.length));
    await expect(downloadAssets(dir, () => {}, undefined, assets, fetcher)).rejects.toThrow('integrity check');
    expect(await assetsStatus(dir, assets)).toEqual({ ready: false, size: contents.length });
    expect(await readFile(path.join(dir, model.filename))).toEqual(contents);
    const progress: number[] = [];
    await downloadAssets(dir, (value) => progress.push(value), undefined, assets, async () => new Response(contents));
    expect(progress.at(-1)).toBe(contents.length * 2);
    expect(await assetsStatus(dir, assets)).toEqual({ ready: true, size: contents.length * 2 });
    await deleteAssets(dir, assets);
    expect(await readdir(dir)).toEqual([]);
  });

  it('downloads, verifies, reports progress and deletes the file', async () => {
    const dir = await directory();
    const progress: number[] = [];
    const fetcher: typeof fetch = async () => new Response(contents);
    expect((await modelStatus(dir, model)).state).toBe('missing');
    await downloadModel(dir, model, (bytes) => progress.push(bytes), undefined, fetcher);
    expect(progress.at(-1)).toBe(contents.length);
    expect(await modelStatus(dir, model)).toEqual({ state: 'downloaded', size: contents.length, partialSize: 0 });
    await deleteModel(dir, model);
    expect((await modelStatus(dir, model)).state).toBe('missing');
  });

  it('preserves the existing file when a replacement fails verification', async () => {
    const dir = await directory();
    await writeFile(path.join(dir, model.filename), contents);
    const fetcher: typeof fetch = async () => new Response(Buffer.alloc(contents.length));
    await expect(downloadModel(dir, model, () => {}, undefined, fetcher)).rejects.toThrow('integrity check');
    expect(await readFile(path.join(dir, model.filename))).toEqual(contents);
    expect(await readdir(dir)).toEqual([model.filename]);
  });

  it('rejects an oversized download and identifies a damaged file', async () => {
    const dir = await directory();
    const fetcher: typeof fetch = async () => new Response(Buffer.alloc(contents.length + 1));
    await expect(downloadModel(dir, model, () => {}, undefined, fetcher)).rejects.toThrow('larger than expected');
    await writeFile(path.join(dir, model.filename), Buffer.alloc(contents.length));
    expect((await modelStatus(dir, model)).state).toBe('invalid');
  });

  it('surfaces download failures without replacing an installed file', async () => {
    const dir = await directory();
    await writeFile(path.join(dir, model.filename), contents);
    const fetcher: typeof fetch = async () => new Response(null, { status: 503 });
    await expect(downloadModel(dir, model, () => {}, undefined, fetcher)).rejects.toThrow('HTTP 503');
    expect(await readFile(path.join(dir, model.filename))).toEqual(contents);
  });

  it('exposes and removes a partial file left by an interrupted process', async () => {
    const dir = await directory();
    await writeFile(path.join(dir, '.kokoro-download.partial'), 'partial');
    expect(await modelStatus(dir, model)).toEqual({ state: 'missing', size: 0, partialSize: 7 });
    await deleteModel(dir, model);
    expect(await readdir(dir)).toEqual([]);
  });

  it.skipIf(process.env.TEST_KOKORO_DOWNLOAD !== '1')('downloads the pinned model and voice assets from their source', async () => {
    const dir = await directory();
    await downloadModel(dir, KOKORO, () => {}, AbortSignal.timeout(600_000));
    await downloadAssets(dir, () => {}, AbortSignal.timeout(600_000));
    expect(await modelStatus(dir)).toMatchObject({ state: 'downloaded', size: KOKORO.bytes });
    expect((await assetsStatus(dir)).ready).toBe(true);
    await deleteModel(dir);
    await deleteAssets(dir);
    expect((await modelStatus(dir)).state).toBe('missing');
    expect((await assetsStatus(dir)).size).toBe(0);
  }, 620_000);
});
