import { describe, expect, it } from 'vitest';
import { narrationText, phonemeIds, speechChunks } from '@/server/narration/speech.mjs';

describe('speech preparation', () => {
  it('keeps published prose, headings, footnotes and line breaks while omitting decorative breaks', () => {
    expect(narrationText('The Road', '<p>First &amp; <em>second</em>.<br>Third.</p><p class="scene-break">***</p><h2>After</h2><p>Final<sup>1</sup>.</p><p class="footnote"><sup>1</sup> Note.</p>'))
      .toBe('The Road\nFirst & second.\nThird.\nAfter\nFinal 1 .\n1 Note.');
  });

  it('splits long prose without truncating words', () => {
    const text = Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ');
    const chunks = speechChunks(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 180)).toBe(true);
    expect(chunks.join(' ')).toBe(text);
    expect(() => speechChunks('a'.repeat(181))).toThrow('too long');
  });

  it('rejects phonemes that a voice tokenizer would silently discard', () => {
    expect(() => phonemeIds('Æ', { '$': 0 })).toThrow('unsupported characters');
    expect(() => phonemeIds('Hello.', { '$': 0 })).toThrow('unsupported characters');
    expect(() => phonemeIds('www.example.com', {})).toThrow('Links and email');
    expect(() => phonemeIds('😀', {})).toThrow('unsupported characters');
    expect(() => phonemeIds('+', {})).toThrow('unsupported characters');
    expect(() => phonemeIds('3/4', {})).toThrow('fractions');
    expect(() => phonemeIds('2020–2021', {})).toThrow('ranges');
  });
});
