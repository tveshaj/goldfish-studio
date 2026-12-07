import { diff3Merge, diffIndices } from 'node-diff3';
import { blocks } from '@/server/mcp/markup';

// A save that crossed another change to the same chapter, merged as Git would merge it but by
// paragraph, then by word inside a paragraph both sides changed (docs/mcp-connector.md,
// Editing alongside the writer). `ours` is the save arriving now (the writer, in the studio);
// `theirs` is what is stored (an app's edit, or another device's save).
//
// What can't be merged is never spliced: our paragraph stands whole, and theirs goes to
// Darlings whole. Words are merged only when the two sides' changes are at least three
// unchanged words apart: closer than that, a word merge can make nonsense ("reach to the boil").

export interface Merged { html: string; displaced: string[] }

const tokens = (html: string) => html.match(/<[^>]+>|\s+|[^\s<]+/g) ?? [];
const GAP = 6; // tokens: three words and the spaces between

const hunks = (a: string[], b: string[]) => diffIndices(a, b).map((d) => [d.buffer1[0], d.buffer1[0] + d.buffer1[1]] as const);

// One paragraph both sides changed: their words, if they keep their distance; else null
export function mergeParagraph(base: string, ours: string, theirs: string): string | null {
  if (ours === theirs) return ours;
  const B = tokens(base);
  const O = tokens(ours);
  const T = tokens(theirs);
  const near = hunks(B, O).some(([s1, e1]) => hunks(B, T).some(([s2, e2]) => s1 < e2 + GAP && s2 < e1 + GAP));
  if (near) return null;
  const regions = diff3Merge(O, B, T, { excludeFalseConflicts: true });
  if (regions.some((r) => !r.ok)) return null;
  return regions.map((r) => r.ok!.join('')).join('');
}

// A change one side made: base paragraphs [s, e) became `lines` (s === e is an insertion)
interface Hunk { side: 'a' | 'b'; s: number; e: number; lines: string[] }

function changes(base: string[], side: string[], tag: 'a' | 'b'): Hunk[] {
  return diffIndices(base, side).map((d) => ({
    side: tag, s: d.buffer1[0], e: d.buffer1[0] + d.buffer1[1], lines: side.slice(d.buffer2[0], d.buffer2[0] + d.buffer2[1]),
  }));
}

// Two changes meet when they touch the same paragraphs, or one adds paragraphs inside the
// other's span. Adding paragraphs beside a changed one is not meeting it.
function meet(x: Hunk, y: Hunk): boolean {
  if (x.s === x.e && y.s === y.e) return x.s === y.s;
  if (x.s === x.e) return y.s < x.s && x.s < y.e;
  if (y.s === y.e) return x.s < y.s && y.s < x.e;
  return x.s < y.e && y.s < x.e;
}

// One side's version of base paragraphs [s, e)
function sideOf(base: string[], hunks: Hunk[], s: number, e: number): string[] {
  const out: string[] = [];
  let i = s;
  for (const h of hunks) {
    out.push(...base.slice(i, h.s), ...h.lines);
    i = h.e;
  }
  out.push(...base.slice(i, e));
  return out;
}

export function mergeChapter(base: string, ours: string, theirs: string): Merged {
  const B = blocks(base).map((b) => b.html);
  const O = blocks(ours).map((b) => b.html);
  const T = blocks(theirs).map((b) => b.html);
  const all = [...changes(B, O, 'a'), ...changes(B, T, 'b')].sort((x, y) => x.s - y.s || x.e - y.e);

  // changes that meet, directly or through another, are settled together
  const groups: Hunk[][] = [];
  for (const h of all) {
    const hit = groups.filter((g) => g.some((m) => meet(m, h)));
    const into = hit[0] ?? [];
    if (!hit.length) groups.push(into);
    for (const g of hit.slice(1)) { into.push(...g); groups.splice(groups.indexOf(g), 1); }
    into.push(h);
  }
  groups.sort((g1, g2) => Math.min(...g1.map((h) => h.s)) - Math.min(...g2.map((h) => h.s)) || Math.max(...g1.map((h) => h.e)) - Math.max(...g2.map((h) => h.e)));

  const out: string[] = [];
  const displaced: string[] = [];
  let i = 0;
  for (const g of groups) {
    const s = Math.min(...g.map((h) => h.s));
    const e = Math.max(...g.map((h) => h.e));
    out.push(...B.slice(i, s));
    i = e;
    const a = g.filter((h) => h.side === 'a').sort((x, y) => x.s - y.s);
    const b = g.filter((h) => h.side === 'b').sort((x, y) => x.s - y.s);
    const mine = sideOf(B, a, s, e);
    const their = sideOf(B, b, s, e);
    const was = B.slice(s, e);
    if (!a.length || !b.length || mine.join('\u0000') === their.join('\u0000')) { out.push(...(a.length ? mine : their)); continue; }
    // both added paragraphs at the same place: both stay, the writer's first
    if (s === e) { out.push(...mine, ...their); continue; }
    if (mine.length === was.length && their.length === was.length) {
      was.forEach((p, k) => {
        const merged = mergeParagraph(p, mine[k], their[k]);
        if (merged !== null) out.push(merged);
        else { out.push(mine[k]); displaced.push(their[k]); }
      });
      continue;
    }
    // shapes differ (paragraphs added or removed on both sides): ours stands, theirs is kept aside
    out.push(...mine);
    displaced.push(...their.filter((p) => !mine.includes(p) && !was.includes(p)));
  }
  out.push(...B.slice(i));
  return { html: out.join(''), displaced };
}
