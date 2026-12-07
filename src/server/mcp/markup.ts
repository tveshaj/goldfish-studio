import { createHash } from 'node:crypto';
import { Parser } from 'htmlparser2';

// A chapter as the connector shows it (docs/mcp-connector.md, Markup and Paragraph refs):
// a list of paragraphs, each with a ref (its position and a hash of its HTML), as HTML or
// as Markdown. Markdown covers the prose; everything else the editor writes (placeholders,
// footnotes, outline ghosts, a paragraph's own class or style) is carried in markers,
// <!--gf:{…}-->…<!--/gf-->, so that writing a paragraph back never loses it.

export interface Block { ref: string; html: string }

const VOID = new Set(['br', 'hr', 'img', 'wbr']);

// The chapter's top-level elements, as they are stored. Text between them is only whitespace.
export function blocks(html: string): Block[] {
  const out: Block[] = [];
  let depth = 0;
  let start = -1;
  const parser = new Parser({
    onopentag(name) {
      if (depth === 0) start = parser.startIndex;
      if (!VOID.has(name)) depth++;
      else if (depth === 0) out.push(block(out.length, html.slice(start, parser.endIndex + 1)));
    },
    onclosetag(name, implied) {
      if (VOID.has(name)) return;
      depth--;
      if (depth === 0 && start >= 0) {
        out.push(block(out.length, html.slice(start, implied ? parser.endIndex : parser.endIndex + 1)));
        start = -1;
      }
    },
  }, { decodeEntities: false, lowerCaseTags: true });
  parser.write(html);
  parser.end();
  return out;
}

export const hash6 = (html: string) => createHash('sha256').update(html).digest('hex').slice(0, 6);
const block = (i: number, html: string): Block => ({ ref: `p${i + 1}~${hash6(html)}`, html });

// ---- HTML → Markdown ----

const INLINE: Record<string, [string, string]> = {
  em: ['*', '*'], i: ['*', '*'], strong: ['**', '**'], b: ['**', '**'],
  s: ['~~', '~~'], strike: ['~~', '~~'], sup: ['^', '^'], sub: ['~', '~'],
};
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', '#39': "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : m;
  }
  return ENTITY[e.toLowerCase()] ?? m;
});
const escapeMd = (s: string) => s.replace(/([\\*_~^`[\]])/g, '\\$1');
const marker = (tag: string, attrs: Record<string, string>) => `<!--gf:${JSON.stringify(Object.keys(attrs).length ? { t: tag, a: attrs } : { t: tag })}-->`;

export const SCENE_BREAK = '***';

export function toMarkdown(paragraphHtml: string): string {
  let out = '';
  let lead = '';
  const stack: string[] = [];
  let depth = 0;
  const parser = new Parser({
    onopentag(name, attrs) {
      depth++;
      if (depth === 1) {
        // the paragraph itself: its own attributes, if any, ride in front
        if (name !== 'p' || Object.keys(attrs).length) lead = marker(name, attrs);
        stack.push('');
        return;
      }
      if (name === 'br') { out += '\n'; stack.push(''); return; }
      const md = INLINE[name];
      if (md && !Object.keys(attrs).length) { out += md[0]; stack.push(md[1]); return; }
      out += marker(name, attrs);
      stack.push('<!--/gf-->');
    },
    ontext(t) { if (depth > 0) out += escapeMd(decode(t)); },
    onclosetag(name) {
      const close = stack.pop() ?? '';
      if (name !== 'br') out += close;
      depth--;
    },
  }, { decodeEntities: false, lowerCaseTags: true });
  parser.write(paragraphHtml);
  parser.end();
  if (lead === marker('p', { class: 'scene-break' }) && out.trim() === '\\*\\*\\*') return SCENE_BREAK;
  return lead + out;
}

export const plainText = (html: string) => decode(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).replace(/\u00a0/g, ' ');
export const wordCount = (html: string) => plainText(html).split(/\s+/).filter(Boolean).length;

// ---- Markdown or HTML → the chapter's paragraphs (docs/mcp-connector.md, Markup) ----
// Refused, never quietly cleaned: the agent learns what isn't allowed and nothing is half-applied.

export class MarkupError extends Error {
  constructor(public found: string[]) { super(`Not allowed in a chapter: ${found.slice(0, 6).join(', ')}.`); }
}

type Attrs = Record<string, string>;

const INLINE_TAGS = new Set(['i', 'em', 'b', 'strong', 'u', 's', 'strike', 'sub', 'sup', 'br', 'span']);
const P_CLASSES = new Set(['scene-break', 'poetry', 'flush', 'litrpg']);
const SPAN_CLASSES = new Set(['ph-mark', 'fn']);
const ALIGN = /^text-align:\s*(left|right|center|justify);?$/;

// Is this element allowed? Anything the chapter already holds, exactly, always is: the
// writer's notes go back as they came. New markup is held to the prose allowlist.
function allowed(tag: string, attrs: Attrs, known: Set<string>, top: boolean): string | null {
  if (known.has(signature(tag, attrs))) return null;
  for (const [k, v] of Object.entries(attrs)) {
    if (/^on/i.test(k) || /(href|src|action|srcset|xlink)/i.test(k)) return `${tag}[${k}]`;
    if (/^\s*(javascript|data|vbscript):/i.test(v)) return `${tag}[${k}=${v.slice(0, 20)}]`;
  }
  if (top) {
    if (tag !== 'p') return `<${tag}>`;
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class' && v.split(/\s+/).every((c) => P_CLASSES.has(c))) continue;
      if (k === 'style' && ALIGN.test(v.trim())) continue;
      return `p[${k}]`;
    }
    return null;
  }
  if (!INLINE_TAGS.has(tag)) return `<${tag}>`;
  if (tag !== 'span') return Object.keys(attrs).length ? `${tag}[${Object.keys(attrs)[0]}]` : null;
  const cls = attrs.class ?? '';
  if (!SPAN_CLASSES.has(cls)) return `span.${cls || '(no class)'}`;
  for (const k of Object.keys(attrs)) {
    if (k === 'class' || (cls === 'fn' && (k === 'data-note' || k === 'contenteditable'))) continue;
    return `span[${k}]`;
  }
  return null;
}

const signature = (tag: string, attrs: Attrs) => JSON.stringify([tag, Object.keys(attrs).sort().map((k) => [k, attrs[k]])]);

// The elements a chapter already holds, by tag and attributes
export function knownMarkup(html: string): Set<string> {
  const known = new Set<string>();
  const parser = new Parser({ onopentag(name, attrs) { known.add(signature(name, attrs)); } }, { decodeEntities: true, lowerCaseTags: true });
  parser.write(html);
  parser.end();
  return known;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');
const open = (tag: string, attrs: Attrs) => `<${tag}${Object.entries(attrs).map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('')}>`;

// HTML in: top-level <p>s, each checked
function htmlParagraphs(html: string, known: Set<string>): string[] {
  const found: string[] = [];
  let depth = 0;
  let stray = false;
  const parser = new Parser({
    onopentag(name, attrs) {
      const bad = allowed(name, attrs, known, depth === 0);
      if (bad) found.push(bad);
      if (name !== 'br') depth++;
    },
    onclosetag(name) { if (name !== 'br') depth--; },
    ontext(t) { if (depth === 0 && t.trim()) stray = true; },
    oncomment() { found.push('<!-- comment -->'); },
  }, { decodeEntities: true, lowerCaseTags: true });
  parser.write(html);
  parser.end();
  if (stray) found.push('text outside a <p>');
  if (found.length) throw new MarkupError([...new Set(found)]);
  return blocks(html).map((b) => b.html);
}

const MARKER = /^<!--gf:(\{.*?\})-->/;
const DELIMS = ['**', '~~', '*', '^', '~'] as const;
const TAG_FOR: Record<string, string> = { '**': 'strong', '~~': 's', '*': 'em', '^': 'sup', '~': 'sub' };

function parseMarker(json: string): { t: string; a: Attrs } {
  let v: unknown;
  try { v = JSON.parse(json); } catch { throw new MarkupError(['a broken <!--gf:…--> marker']); }
  const m = v as { t?: unknown; a?: unknown };
  if (typeof m.t !== 'string' || (m.a !== undefined && (typeof m.a !== 'object' || m.a === null))) throw new MarkupError(['a broken <!--gf:…--> marker']);
  const a: Attrs = {};
  for (const [k, x] of Object.entries((m.a ?? {}) as Record<string, unknown>)) {
    if (typeof x !== 'string') throw new MarkupError(['a broken <!--gf:…--> marker']);
    a[k.toLowerCase()] = x;
  }
  return { t: m.t.toLowerCase(), a };
}

// One Markdown paragraph → one <p>
function markdownParagraph(md: string, known: Set<string>): string {
  if (md.trim() === SCENE_BREAK) return '<p class="scene-break">***</p>';
  let rest = md;
  let pTag = 'p';
  let pAttrs: Attrs = {};
  const lead = MARKER.exec(rest);
  if (lead) {
    const m = parseMarker(lead[1]);
    pTag = m.t === 'div' && known.has(signature('div', m.a)) ? 'div' : m.t;
    pAttrs = m.a;
    rest = rest.slice(lead[0].length);
  }
  const bad = allowed(pTag, pAttrs, known, true);
  if (bad) throw new MarkupError([bad]);
  const found: string[] = [];
  if (/^\s*(#{1,6}\s|>\s|[-+]\s|\d+\.\s|```)/.test(rest)) found.push('a heading, quote, list or code block');
  let out = '';
  const stack: { kind: 'md' | 'gf'; d: string; tag: string }[] = [];
  let i = 0;
  while (i < rest.length) {
    const ch = rest[i];
    if (ch === '\\' && i + 1 < rest.length) { out += escapeHtml(rest[i + 1]); i += 2; continue; }
    if (rest.startsWith('<!--/gf-->', i)) {
      const top = stack.pop();
      if (!top || top.kind !== 'gf') { found.push('a <!--/gf--> without its opening marker'); break; }
      out += `</${top.tag}>`;
      i += 10;
      continue;
    }
    const marker = MARKER.exec(rest.slice(i));
    if (marker) {
      const m = parseMarker(marker[1]);
      const why = allowed(m.t, m.a, known, false);
      if (why) found.push(why);
      if (m.t === 'br') out += '<br>';
      else { out += open(m.t, m.a); stack.push({ kind: 'gf', d: '', tag: m.t }); }
      i += marker[0].length;
      continue;
    }
    if (ch === '<') { found.push('raw HTML in Markdown (use format: html)'); break; }
    if (ch === '`') { found.push('code'); break; }
    if (ch === '[' && /^\[[^\]]*\]\([^)]*\)/.test(rest.slice(i))) { found.push('a link'); break; }
    if (ch === '!' && rest[i + 1] === '[') { found.push('an image'); break; }
    if (ch === '\n') { out += '<br>'; i++; continue; }
    const d = DELIMS.find((x) => rest.startsWith(x, i));
    if (d) {
      const top = stack[stack.length - 1];
      if (top && top.kind === 'md' && top.d === d) { stack.pop(); out += `</${top.tag}>`; } else { stack.push({ kind: 'md', d, tag: TAG_FOR[d] }); out += `<${TAG_FOR[d]}>`; }
      i += d.length;
      continue;
    }
    out += escapeHtml(ch);
    i++;
  }
  if (!found.length && stack.length) found.push(stack[stack.length - 1].kind === 'gf' ? 'an unclosed <!--gf:…--> marker' : `an unclosed ${stack[stack.length - 1].d}`);
  if (found.length) throw new MarkupError([...new Set(found)]);
  return `${open(pTag, pAttrs)}${out}</${pTag}>`;
}

export const MAX_CONTENT = 512 * 1024;

// The agent's content as paragraphs of chapter HTML. `known` is the markup the chapter
// already holds, which may come back as it is.
export function toParagraphs(content: string, format: 'markdown' | 'html', known: Set<string>): string[] {
  if (content.length > MAX_CONTENT) throw new MarkupError(['more than 512 KB']);
  const text = content.replace(/\r\n?/g, '\n');
  if (format === 'html') return htmlParagraphs(text.trim(), known);
  return text.split(/\n\s*\n/).map((p) => p.replace(/^\n+|\n+$/g, '')).filter((p) => p.trim()).map((p) => markdownParagraph(p, known));
}
