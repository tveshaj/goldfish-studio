import { createRequire } from 'node:module';
import { Parser } from 'htmlparser2';
import { misakiEnglish } from '@titan-design/speech-g2p';

const { phonemize } = createRequire(import.meta.url)('phonemize');
const fallback = (token) => phonemize(token.text.normalize('NFKD').replace(/\p{M}/gu, ''), { affricates: 'ligature' })
  .replaceAll('aɪ', 'I').replaceAll('eɪ', 'A').replaceAll('aʊ', 'W')
  .replaceAll('oʊ', 'O').replaceAll('ɔɪ', 'Y').replaceAll('ɝ', 'ɜɹ').replaceAll('ɚ', 'əɹ')
  .replaceAll('ɫ', 'l').replaceAll('r', 'ɹ');
const g2p = misakiEnglish({ fallback });
const blocks = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'li', 'blockquote']);

export function narrationText(title, html) {
  const parts = [];
  if (title.trim()) parts.push(title.trim(), '\n');
  let decorative = 0;
  const parser = new Parser({
    onopentag(name, attributes) {
      if (decorative) { decorative++; return; }
      if (name === 'p' && (attributes.class || '').split(/\s+/).includes('scene-break')) {
        decorative = 1;
        parts.push('\n');
      } else if (blocks.has(name)) parts.push('\n');
      else if (name === 'sup' || name === 'sub') parts.push(' ');
    },
    ontext(text) { if (!decorative) parts.push(text); },
    onclosetag(name) {
      if (decorative) { decorative--; return; }
      if (blocks.has(name)) parts.push('\n');
      else if (name === 'sup' || name === 'sub') parts.push(' ');
    },
  }, { decodeEntities: true });
  parser.end(html);
  return parts.join('').split('\n').map((line) => line.replace(/\s+/gu, ' ').trim()).filter(Boolean).join('\n');
}

export function speechChunks(text) {
  if (!text.trim()) throw new Error('The published text has no words to narrate.');
  if (text.length > 100_000) throw new Error('The published text is too long to narrate in one recording.');
  const segments = new Intl.Segmenter('en', { granularity: 'sentence' });
  const chunks = [];
  for (const paragraph of text.split('\n')) {
    for (const { segment } of segments.segment(paragraph)) {
      let chunk = '';
      for (const word of segment.trim().split(/\s+/u)) {
        if (word.length > 180) throw new Error('A word in the published text is too long to narrate.');
        if (chunk && chunk.length + word.length + 1 > 180) { chunks.push(chunk); chunk = ''; }
        chunk += (chunk ? ' ' : '') + word;
      }
      if (chunk) chunks.push(chunk);
    }
  }
  return chunks;
}

export function phonemeIds(text, vocab) {
  if (/(?:https?:\/\/|www\.|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|\b[\w-]+\.[a-z]{2,}\b)/iu.test(text)) {
    throw new Error('Links and email addresses cannot be reliably narrated. Review the published text.');
  }
  if (/\d\s*[/–—-]\s*\d/u.test(text)) {
    throw new Error('Number ranges and fractions cannot be reliably narrated. Review the published text.');
  }
  const { phonemes, tokens } = g2p.phonemize(text);
  if (tokens.some((token) => token.phonemes === null || (!token.phonemes && /[\p{L}\p{N}\p{S}]/u.test(token.text)))
    || tokens.map((token) => token.text + token.whitespace).join('') !== text) {
    throw new Error('Some of the published text could not be read. Review it for unsupported characters.');
  }
  const ids = [];
  for (const character of phonemes) {
    if (!Object.hasOwn(vocab, character)) throw new Error('Some of the published text could not be read. Review it for unsupported characters.');
    ids.push(BigInt(vocab[character]));
  }
  if (!ids.length || ids.length > 509) throw new Error('A passage could not be prepared for narration.');
  return BigInt64Array.from([0n, ...ids, 0n]);
}
