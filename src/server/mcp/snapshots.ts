import { library } from '@/server/library';
import { withinLimit } from './core';
import { wordCount } from './markup';

// Snapshots in NEO's own format (vendor/neo/app/saving.js), so an app's edits can be undone
// from the editor's history: <UTC>Z-a-<changed>-<words>-<rand>/, the chapters, then
// snapshot.json last. Kind 'a' (an app) has no label of NEO's and is thinned after 30 days
// like NEO's own day snapshots.

// NEO's textHash (cyrb53 and the length), so its "unchanged since" check agrees with ours
export function textHash(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + ':' + str.length;
}

export function snapName(ms: number, changed: number, words: number): string {
  const when = new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 15);
  return `${when}Z-a-${changed}-${words}-${Math.random().toString(36).slice(2, 6).replace(/[^a-z0-9]/g, '') || 'x'}`;
}

export const SNAPSHOT_EVERY = 10 * 60;

// Before an app's first edit to a chapter, then at most every ten minutes while it keeps
// editing: the whole item as it stands, every chapter written so the snapshot stands alone.
export async function snapshotBefore(connectionId: string, itemId: string, chapterId: string, by: string): Promise<string | null> {
  if (!(await withinLimit('snapshot', `${connectionId}:${itemId}:${chapterId}`, 1, SNAPSHOT_EVERY))) return null;
  const lib = library();
  const meta = (await lib.readBookMeta(itemId)) as Record<string, unknown> | null;
  if (!meta) return null;
  const order = Array.isArray(meta.chapterOrder) ? (meta.chapterOrder as string[]) : [];
  const texts = (await lib.readChapters(itemId, order)) as Record<string, string>;
  const hashes: Record<string, string> = {};
  const words: Record<string, number> = {};
  let total = 0;
  for (const c of order) {
    hashes[c] = textHash(texts[c] ?? '');
    words[c] = wordCount(texts[c] ?? '');
    total += words[c];
  }
  const now = Date.now();
  const name = snapName(now, order.length, total);
  for (const c of order) await lib.snapshotWrite(itemId, name, `${c}.html`, texts[c] ?? '');
  const snapshot = {
    v: 1, at: new Date(now).toISOString(), kind: 'a', by, title: meta.title ?? '', chapterOrder: order,
    chapterTitles: meta.chapterTitles ?? {}, chapterKinds: meta.chapterKinds ?? {}, hashes, words, changed: order, total,
  };
  await lib.snapshotWrite(itemId, name, 'snapshot.json', JSON.stringify(snapshot, null, 1));
  return name;
}
