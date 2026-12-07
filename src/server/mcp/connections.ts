import { db } from '@/server/db/client';
import { sessionEpoch } from '@/server/settings';
import { slugify } from '@/server/publish/sanitize';
import { siteInfo } from '@/server/site';
import { houseStyle, mcpEnabled, origin, resourceOf, transportAllowed } from './core';

// What Studio → Connected apps shows: the switch, the live connections, the house style
// and the History.

export interface ConnectionView {
  id: string; app: string; via: 'browser' | 'device'; access: 'read' | 'edit' | 'publish';
  connectedAt: string; lastUsedAt: string; endsAt: string;
  last: { kind: string; summary: string; at: string } | null;
}

export interface HistoryEntry {
  id: number; app: string; kind: string; summary: string; detail: string; at: string; itemId: string | null; count: number;
  /** a publish: the review the writer saw, and what they said */
  saw?: { review: string; warnings: string[]; reply: string; preview: string } | null;
}

export async function connectionViews(): Promise<ConnectionView[]> {
  const rows = await db()`
    select c.id, a.name, c.via, c.scope, c.created_at, c.last_used_at, max(t.expires_at) as ends_at,
      (select row_to_json(x) from (select kind, summary, at from mcp_audit where connection_id = c.id and outcome = 'ok' order by at desc limit 1) x) as last
    from mcp_connections c
    join mcp_clients a on a.id = c.client_id
    join mcp_tokens t on t.connection_id = c.id and t.kind = 'refresh' and t.used_at is null and t.expires_at > now()
    where c.revoked_at is null and c.epoch = ${await sessionEpoch()}
    group by c.id, a.name
    order by c.last_used_at desc`;
  return rows.map((r) => ({
    id: r.id as string, app: r.name as string, via: r.via as 'browser' | 'device',
    access: r.scope === 'goldfish:publish' ? 'publish' : r.scope === 'goldfish:draft' ? 'edit' : 'read',
    connectedAt: (r.created_at as Date).toISOString(), lastUsedAt: (r.last_used_at as Date).toISOString(), endsAt: (r.ends_at as Date).toISOString(),
    last: r.last ? { kind: r.last.kind, summary: r.last.summary, at: new Date(r.last.at).toISOString() } : null,
  }));
}

function sawOf(kind: string, change: unknown): HistoryEntry['saw'] {
  if (kind !== 'publish' || !change || typeof change !== 'object') return null;
  const c = change as Record<string, unknown>;
  return {
    review: String(c.review_text ?? ''), warnings: Array.isArray(c.warnings) ? c.warnings.map(String) : [],
    reply: String(c.writer_reply ?? ''), preview: c.preview === 'checked_in_studio' ? 'checked in the studio' : 'shown in the chat',
  };
}

// Newest first. A run of reads of one item by one app is one line, not dozens.
export async function history(limit = 50): Promise<HistoryEntry[]> {
  const rows = await db()`select id, client_name, connection_id, kind, summary, detail, item_id, change, at
    from mcp_audit where outcome = 'ok' or kind = 'refused' order by at desc limit 400`;
  const out: (HistoryEntry & { connection: string | null })[] = [];
  for (const r of rows) {
    const prev = out[out.length - 1];
    const at = (r.at as Date).toISOString();
    if (prev && r.kind === 'read' && prev.kind === 'read' && prev.connection === r.connection_id && prev.itemId === r.item_id
      && new Date(prev.at).getTime() - new Date(at).getTime() < 3600_000) {
      prev.count++;
      continue;
    }
    if (out.length >= limit) break;
    out.push({ id: r.id as number, app: r.client_name as string, connection: r.connection_id as string | null, kind: r.kind as string,
      summary: r.summary as string, detail: r.detail as string, at, itemId: r.item_id as string | null, count: 1, saw: sawOf(r.kind as string, r.change) });
  }
  return out.map(({ connection: _c, ...e }) => e);
}

// What an app calls this studio in its settings: the site's name, so a writer with several
// sites can tell them apart ("amrita-panda-goldfish"). Letters, digits and hyphens only, which
// every client accepts as a server name.
export function serverName(siteTitle: string): string {
  const slug = slugify(siteTitle).replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');
  if (!slug) return 'goldfish';
  return slug.includes('goldfish') ? slug : `${slug}-goldfish`;
}

export async function connectorState() {
  const base = await origin();
  return {
    enabled: await mcpEnabled(),
    secure: transportAllowed(base),
    address: resourceOf(base),
    serverName: serverName((await siteInfo()).title),
    houseStyle: await houseStyle(),
    connections: await connectionViews(),
    history: await history(),
  };
}
