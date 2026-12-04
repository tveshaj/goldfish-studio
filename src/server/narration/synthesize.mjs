import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { phonemeIds, speechChunks } from './speech.mjs';

const ort = createRequire(import.meta.url)('onnxruntime-node');
const SAMPLE_RATE = 24000;
const MAX_SAMPLES = 2 * 60 * 60 * SAMPLE_RATE;

export async function synthesize(directory, text, onChunk, signal) {
  const [tokenizer, voiceBytes] = await Promise.all([
    readFile(join(directory, 'tokenizer.json'), 'utf8'),
    readFile(join(directory, 'af_heart.bin')),
  ]);
  const vocab = JSON.parse(tokenizer).model.vocab;
  const chunks = speechChunks(text);
  const inputs = chunks.map((chunk) => phonemeIds(chunk, vocab));
  if (voiceBytes.length !== 510 * 256 * 4) throw new Error('The Kokoro voice file is incomplete or damaged.');
  if (signal?.aborted) throw new Error('Narration was cancelled.');
  const session = await ort.InferenceSession.create(join(directory, 'kokoro-1.0-q8.onnx'), { executionProviders: ['cpu'] });
  let samples = 0;
  try {
    for (let i = 0; i < inputs.length; i++) {
      if (signal?.aborted) throw new Error('Narration was cancelled.');
      const ids = inputs[i];
      const style = new Float32Array(256);
      for (let j = 0; j < style.length; j++) style[j] = voiceBytes.readFloatLE(((ids.length - 2) * 256 + j) * 4);
      const result = await session.run({
        input_ids: new ort.Tensor('int64', ids, [1, ids.length]),
        style: new ort.Tensor('float32', style, [1, 256]),
        speed: new ort.Tensor('float32', Float32Array.of(1), [1]),
      });
      if (signal?.aborted) throw new Error('Narration was cancelled.');
      const waveform = result.waveform?.data;
      if (!(waveform instanceof Float32Array) || !waveform.length) throw new Error('The voice model returned no audio.');
      samples += waveform.length;
      if (samples > MAX_SAMPLES) throw new Error('A recording can be two hours at most.');
      const pcm = Buffer.allocUnsafe(waveform.length * 2);
      for (let j = 0; j < waveform.length; j++) {
        if (!Number.isFinite(waveform[j])) throw new Error('The voice model returned invalid audio.');
        pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, waveform[j])) * 32767), j * 2);
      }
      await onChunk(pcm, (i + 1) / inputs.length);
    }
  } finally {
    await session.release();
  }
}
