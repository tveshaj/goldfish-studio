import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { synthesize } from '@/server/narration/synthesize.mjs';

describe('local narration synthesis', () => {
  it('rejects a damaged voice before loading the model', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'goldfish-synthesis-test-'));
    try {
      await writeFile(path.join(directory, 'tokenizer.json'), JSON.stringify({ model: { vocab: { h: 1, ə: 2, l: 3, 'ˈ': 4, O: 5 } } }));
      await writeFile(path.join(directory, 'af_heart.bin'), 'damaged');
      await expect(synthesize(directory, 'Hello', async () => {})).rejects.toThrow('voice file is incomplete or damaged');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it.skipIf(!process.env.TEST_KOKORO_DIRECTORY)('produces finite, non-silent audio from the pinned runtime', async () => {
    const directory = process.env.TEST_KOKORO_DIRECTORY!;
    const buffers: Buffer[] = [];
    const progress: number[] = [];
    await synthesize(directory, 'At dawn, the rain stopped. The garden was quiet.', async (pcm, value) => {
      buffers.push(pcm);
      progress.push(value);
    });
    expect(progress).toEqual([0.5, 1]);
    const audio = Buffer.concat(buffers);
    expect(audio.length).toBeGreaterThan(24000 * 2);
    expect(audio.some((byte) => byte !== 0)).toBe(true);
  }, 60_000);
});
