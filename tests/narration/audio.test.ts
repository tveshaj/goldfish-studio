import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compressRecording, readRecording } from '@/server/narration/audio';

function wave(): Buffer {
  const samples = 24000;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(24000, 24);
  bytes.writeUInt32LE(48000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(6000 * Math.sin(i * 2 * Math.PI * 440 / 24000)), 44 + i * 2);
  return bytes;
}

describe('recording upload', () => {
  it('rejects empty or oversized uploads before processing', async () => {
    await expect(readRecording(new Request('http://localhost', { method: 'POST' }))).rejects.toThrow('Choose a recording');
    await expect(readRecording(new Request('http://localhost', {
      method: 'POST', headers: { 'content-length': String(51 * 1024 * 1024) }, body: 'x',
    }))).rejects.toThrow('50 MB');
    const data = wave();
    expect(await readRecording(new Request('http://localhost', { method: 'POST', body: Uint8Array.from(data) }))).toEqual(data);
  });

  it.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('compresses valid audio and rejects invalid input', async () => {
    const compressed = await compressRecording(wave());
    expect(compressed.length).toBeGreaterThan(0);
    expect(compressed.length).toBeLessThan(wave().length);
    const smaller = await compressRecording(wave(), undefined, 32);
    const higherQuality = await compressRecording(wave(), undefined, 64);
    expect(smaller.length).toBeLessThan(compressed.length);
    expect(compressed.length).toBeLessThan(higherQuality.length);
    await expect(compressRecording(Buffer.from('not an audio file'))).rejects.toThrow('could not be decoded');
  });

  it.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('accepts a seek-dependent M4A recording', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'goldfish-audio-test-'));
    try {
      const file = join(directory, 'voice.m4a');
      const made = spawnSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-c:a', 'aac', file], { input: wave() });
      expect(made.status, made.stderr.toString()).toBe(0);
      const input = readFileSync(file);
      expect(input.indexOf('moov')).toBeGreaterThan(input.indexOf('mdat'));
      expect((await compressRecording(input)).length).toBeGreaterThan(0);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
