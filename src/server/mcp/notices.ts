import { db } from '@/server/db/client';

// When the writer's save and an app's edit changed the same words, the writer's stand and the
// app's are kept in Darlings (src/server/library/merge.ts). The app that last edited that
// chapter is told on its next call, and the History says so.
export async function noteMerge(bookId: string, chapterId: string, displaced: string[]): Promise<void> {
  if (!displaced.length) return;
  const sql = db();
  const [last] = await sql`select connection_id, client_name, summary from mcp_audit
    where item_id = ${bookId} and chapter_id = ${chapterId} and kind = 'edit' and connection_id is not null and at > now() - interval '1 hour'
    order by at desc limit 1`;
  if (!last) return;
  const where = String(last.summary).replace(/^(Edited|Wrote) /, '');
  await sql`insert into mcp_audit (connection_id, client_name, tool, kind, summary, detail, outcome, item_id, chapter_id)
    values (${last.connection_id}, ${last.client_name}, 'merge', 'merge', ${`Your words kept in ${where}`.slice(0, 300)},
      ${`You and ${last.client_name} changed the same words. Yours stand; ${last.client_name}’s version is in Darlings.`}, 'ok', ${bookId}, ${chapterId})`;
  await sql`insert into mcp_notices (connection_id, text) values (${last.connection_id},
    ${`The writer changed the same words as your edit to ${where} at the same time. The writer’s words stand; yours are kept in the item’s Darlings. Read the chapter again before editing it.`})`;
}

// Notices waiting for an app, handed over once
export async function takeNotices(connectionId: string): Promise<string[]> {
  const rows = await db()`update mcp_notices set delivered_at = now()
    where connection_id = ${connectionId} and delivered_at is null returning text, at`;
  return rows.sort((a, b) => +a.at - +b.at).map((r) => r.text as string);
}

// Chapters of an item an app edited in the last ten minutes: the open editor keeps their stamps
// while the writer types in them, so the save merges (editor-host.js, collab). A change from
// another device is not among them and keeps NEO's own handling.
export async function appEditedChapters(bookId: string): Promise<string[]> {
  const rows = await db()`select distinct chapter_id from mcp_audit
    where item_id = ${bookId} and kind = 'edit' and outcome = 'ok' and chapter_id is not null and at > now() - interval '10 minutes'`;
  return rows.map((r) => r.chapter_id as string);
}

// Title-page and cover fields an app changed in the last hour, each from what to what. The open
// editor holds the item's metadata and saves it whole; a save still carrying the old value of a
// field only the app changed keeps the app's (library/rpc: writeBookMeta).
export const META_FIELDS = ['title', 'subtitle', 'author', 'coverImage', 'coverMode', 'coverSeed'] as const;
export async function appMetaChanges(bookId: string): Promise<Map<string, { from: unknown; to: unknown }>> {
  const rows = await db()`select change from mcp_audit
    where item_id = ${bookId} and kind = 'edit' and outcome = 'ok' and change ? 'meta' and at > now() - interval '1 hour' order by at`;
  const out = new Map<string, { from: unknown; to: unknown }>();
  for (const r of rows) {
    const meta = (r.change as { meta?: Record<string, { from: unknown; to: unknown }> }).meta ?? {};
    for (const [k, v] of Object.entries(meta)) out.set(k, { from: out.get(k)?.from ?? v.from, to: v.to });
  }
  return out;
}

export function keepAppMeta(incoming: Record<string, unknown>, disk: Record<string, unknown>, changes: Map<string, { from: unknown; to: unknown }>) {
  const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  for (const [k, c] of changes) {
    if (same(incoming[k], c.from) && same(disk[k], c.to)) {
      if (c.to === undefined || c.to === null) delete incoming[k]; else incoming[k] = c.to;
    }
  }
  return incoming;
}
