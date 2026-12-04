import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearConfiguration, fileInventory, verifyClear } from '@/server/narration/clear-runtime.mjs';
import { cleanRecording, installClear, runClearCommand } from '@/server/narration/clear';

const fixture = vi.hoisted(() => ({ enabled: false }));
vi.mock('@/server/db/client', () => ({ db: () => async () => fixture.enabled ? [
  { key: 'narration_cleanup_enabled', value: '1' },
  { key: 'narration_clear_terms', value: 'https://license.desertant.com/1.2' },
] : [] }));
const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  fixture.enabled = false;
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe('Clear safety gates without licensed downloads', () => {
  it('still requires license acceptance for keyless development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await expect(installClear(new AbortController().signal)).rejects.toThrow('Accept the Clear license');
  });

  it('requires server licensing configuration and does not expose secret values', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DAL_API_KEY', '');
    vi.stubEnv('DAL_DEVICE_ID_SECRET', 'short-secret');
    vi.stubEnv('DAL_APP_ID', '');
    expect(clearConfiguration()).toHaveLength(3);
    expect(clearConfiguration().join()).not.toContain('short-secret');
  });

  it('allows keyless local development without relaxing production or unclassified environments', () => {
    for (const name of ['DAL_API_KEY', 'DAL_DEVICE_ID_SECRET', 'DAL_APP_ID']) vi.stubEnv(name, '');
    vi.stubEnv('NODE_ENV', 'development');
    expect(clearConfiguration()).toEqual([]);
    for (const mode of ['production', 'test', '']) {
      vi.stubEnv('NODE_ENV', mode);
      expect(clearConfiguration()).toHaveLength(3);
    }
  });

  it('refuses missing, changed and truncated model files rather than repairing them silently', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'goldfish-clear-test-'));
    directories.push(directory);
    expect(await verifyClear(directory)).toBe(false);
    await mkdir(path.join(directory, 'weights'));
    await mkdir(path.join(directory, 'node_modules/@desert-ant-labs/clear'), { recursive: true });
    await writeFile(path.join(directory, 'node_modules/@desert-ant-labs/clear/package.json'), '{"version":"6.0.0"}');
    await writeFile(path.join(directory, 'node_modules/@desert-ant-labs/clear/node.js'), 'fixture');
    for (const [name, version] of [['@desert-ant-labs/core', '6.0.0'], ['koffi', '2.16.3']]) {
      await mkdir(path.join(directory, 'node_modules', name), { recursive: true });
      await writeFile(path.join(directory, 'node_modules', name, 'package.json'), JSON.stringify({ version }));
    }
    await writeFile(path.join(directory, 'weights/fixture.bin'), 'test fixture, not a model');
    const files = await fileInventory(path.join(directory, 'weights'));
    await writeFile(path.join(directory, 'ready.json'), JSON.stringify({ version: '6.0.0', files }));
    expect(await verifyClear(directory)).toBe(true);
    await writeFile(path.join(directory, 'weights/fixture.bin'), 'modified');
    expect(await verifyClear(directory)).toBe(false);
  });

  it('terminates cancelled subprocesses and reports failure instead of success', async () => {
    const controller = new AbortController();
    const pending = runClearCommand(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow('cancelled');
  });

  it.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('validates the adapter contract and real audio conversion without licensed inference', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'goldfish-clear-adapter-'));
    directories.push(root);
    const directory = path.join(root, 'clear-6.0.0');
    const sdk = path.join(directory, 'node_modules/@desert-ant-labs/clear');
    await mkdir(sdk, { recursive: true });
    for (const [name, version] of [['@desert-ant-labs/core', '6.0.0'], ['koffi', '2.16.3']]) {
      await mkdir(path.join(directory, 'node_modules', name), { recursive: true });
      await writeFile(path.join(directory, 'node_modules', name, 'package.json'), JSON.stringify({ version }));
    }
    await mkdir(path.join(directory, 'weights'));
    await writeFile(path.join(sdk, 'package.json'), '{"type":"module","version":"6.0.0"}');
    await writeFile(path.join(sdk, 'node.js'), `
      export const DesertAnt = { configure(settings) {
        if (settings.apiKey !== 'fixture-key' || settings.deviceIdSecret.length < 32) throw new Error('Missing configuration');
      } };
      export const Clear = { async load(options) {
        options.onProgress?.(0.25);
        options.onProgress?.(1);
        return {
        isDownloaded() { return true; },
        async enhance(samples, rate, options) {
          if (rate !== 48000 || options.deviceId !== '12345678-1234-1234-1234-123456789abc') throw new Error('Missing device ID');
          return { samples, sampleRate: rate };
        },
        async flushLicenses() { return true; },
        dispose() {},
      }; } };
    `);
    await writeFile(path.join(directory, 'weights/fixture.bin'), 'fixture, not licensed weights');
    const files = await fileInventory(path.join(directory, 'weights'));
    await writeFile(path.join(directory, 'ready.json'), JSON.stringify({ version: '6.0.0', files }));
    await writeFile(path.join(directory, 'input.f32'), Buffer.from(new Float32Array([0, 0.1, -0.1]).buffer));
    vi.stubEnv('DAL_API_KEY', 'fixture-key');
    vi.stubEnv('DAL_DEVICE_ID_SECRET', 'x'.repeat(64));
    vi.stubEnv('DAL_APP_ID', 'fixture-app');
    const progress: number[] = [];
    await runClearCommand(process.execPath, [
      path.join(process.cwd(), 'src/server/narration/clear-worker.mjs'), 'setup', directory, '', '',
    ], new AbortController().signal, { onProgress: (fraction) => progress.push(fraction) });
    expect(progress).toEqual([0.25, 1]);
    await expect(runClearCommand(process.execPath, [
      path.join(process.cwd(), 'src/server/narration/clear-worker.mjs'), 'clean', directory, directory,
      '12345678-1234-1234-1234-123456789abc',
    ], new AbortController().signal)).resolves.toBeUndefined();
    fixture.enabled = true;
    vi.stubEnv('GOLDFISH_MODEL_DIR', root);
    const input = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-f', 'mp3', 'pipe:1']);
    expect(input.status).toBe(0);
    const result = await cleanRecording(input.stdout, '12345678-1234-1234-1234-123456789abc', new AbortController().signal);
    expect(result.length).toBeGreaterThan(0);
    const format = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,channels', '-of', 'json', '-i', 'pipe:0'], { input: result });
    expect(format.status).toBe(0);
    expect(JSON.parse(format.stdout.toString()).streams).toMatchObject([{ codec_name: 'mp3', sample_rate: '48000', channels: 1 }]);
    const long = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono', '-t', '601', '-c:a', 'libmp3lame', '-b:a', '32k', '-f', 'mp3', 'pipe:1'], { maxBuffer: 4 * 1024 * 1024 });
    expect(long.status, long.stderr.toString()).toBe(0);
    await expect(cleanRecording(long.stdout, '12345678-1234-1234-1234-123456789abc', new AbortController().signal)).rejects.toThrow('up to ten minutes');
    vi.stubEnv('NODE_ENV', 'development');
    for (const name of ['DAL_API_KEY', 'DAL_DEVICE_ID_SECRET', 'DAL_APP_ID']) vi.stubEnv(name, '');
    const developmentResult = await cleanRecording(input.stdout, '12345678-1234-1234-1234-123456789abc', new AbortController().signal);
    expect(developmentResult.length).toBeGreaterThan(0);
    await expect(installClear(new AbortController().signal)).resolves.toBeUndefined();
  }, 30_000);
});
