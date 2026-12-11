import sanitizeHtml from 'sanitize-html';

// A chapter as readers get it: the writer's prose and nothing else. Notes to
// self (placeholders, outline ghosts, Darlings anchors) are dropped whole.
const PRIVATE = ['ghost', 'ph-mark', 'darling-anchor'];
const FOOTNOTE = /<span class="fn" data-note="([^"]*)"[^>]*>[^<]*<\/span>/g;
const EMPTY_PARAGRAPH = /<p(?: [^>]*)?>(?:\s|&nbsp;|&#160;|<br\s*\/?>|<\/?(?:i|em|b|strong|u|s|strike)>)*<\/p>/g;
const BLANK_PARAGRAPH = '<p class="blank">&nbsp;</p>';
const LEADING_BLANKS = /^(?:<p class="blank">&nbsp;<\/p>\s*)+/;
const TRAILING_BLANKS = /(?:\s*<p class="blank">&nbsp;<\/p>)+$/;
const BLANKS_BEFORE_FOOTNOTES = /(?:\s*<p class="blank">&nbsp;<\/p>)+(?=\s*<p class="footnote">)/;

export function publicHtml(raw: string): string {
  const src = String(raw ?? '').replace(/\u200B/g, '');
  // an unwritten outline section is a ghost plus the scene break planted for it
  const ghostSections = new Set<string>();
  for (const [tag] of src.matchAll(/<p\b[^>]*>/g)) {
    const id = /\bclass="[^"]*\bghost\b/.test(tag) && /\bdata-sec-id="([^"]*)"/.exec(tag);
    if (id) ghostSections.add(id[1]);
  }
  // a footnote travels in its sentence as an attribute: it becomes a number there and a line below
  const notes: string[] = [];
  const body = src.replace(FOOTNOTE, (_m, note: string) => `<sup>${notes.push(note)}</sup>`);
  const withNotes = body + notes.map((note, i) => `<p class="footnote"><sup>${i + 1}</sup> ${note}</p>`).join('');

  const tags = ['p', 'i', 'em', 'b', 'strong', 'u', 's', 'strike', 'sub', 'sup', 'br'];
  // first the private parts go, words and all; then only prose markup is kept
  const open = sanitizeHtml(withNotes, {
    allowedTags: [...tags, 'span'],
    allowedAttributes: { '*': ['class', 'style', 'data-sec-brk'] },
    exclusiveFilter: (frame) =>
      (frame.attribs.class ?? '').split(/\s+/).some((c) => PRIVATE.includes(c)) || ghostSections.has(frame.attribs['data-sec-brk'] ?? '\0'),
  });
  const clean = sanitizeHtml(open, {
    allowedTags: tags,
    allowedAttributes: { p: ['class', 'style'] },
    allowedClasses: { p: ['scene-break', 'poetry', 'flush', 'litrpg', 'footnote', 'blank'] },
    allowedStyles: { p: { 'text-align': [/^(left|right|center|justify)$/] } },
  });
  return clean
    .replace(EMPTY_PARAGRAPH, BLANK_PARAGRAPH)
    .replace(LEADING_BLANKS, '')
    .replace(TRAILING_BLANKS, '')
    .replace(BLANKS_BEFORE_FOOTNOTES, '')
    .trim();
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

export function textOf(html: string): string {
  return html.replace(/<\/p>/g, ' ').replace(/<[^>]*>/g, '').replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e]).replace(/\s+/g, ' ').trim();
}

export function wordsOf(html: string): number {
  const text = textOf(html);
  return text ? text.split(' ').length : 0;
}

export function excerptOf(html: string, max = 220): string {
  const text = textOf(html.replace(/<p class="scene-break">[^<]*<\/p>/g, ''));
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function slugify(s: string): string {
  return String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
}
