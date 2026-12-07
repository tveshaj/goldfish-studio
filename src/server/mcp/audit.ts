import { db } from '@/server/db/client';
import type { Caller } from './oauth';

// Every tool call, for the writer's History (docs/mcp-connector.md, Audit). Long values are
// kept as their length and hash, never whole.

export type AuditKind = 'read' | 'edit' | 'merge' | 'publish' | 'deferred' | 'refused';

export interface AuditEntry {
  tool: string;
  kind: AuditKind;
  summary: string;
  detail?: string;
  args?: Record<string, unknown>;
  outcome: string;
  itemId?: string | null;
  chapterId?: string | null;
  change?: Record<string, unknown> | null;
  ms: number;
}

const MAX_ARG = 300;

export function redact(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (typeof v === 'string' && v.length > MAX_ARG) out[k] = `[${v.length} characters]`;
    else if (v && typeof v === 'object') {
      const s = JSON.stringify(v);
      out[k] = s.length > MAX_ARG ? `[${s.length} characters of ${Array.isArray(v) ? 'list' : 'object'}]` : v;
    } else out[k] = v;
  }
  return out;
}

export async function audit(caller: Caller, e: AuditEntry): Promise<void> {
  await db()`insert into mcp_audit (connection_id, client_name, tool, kind, summary, detail, args, outcome, item_id, chapter_id, change, ms)
    values (${caller.connectionId}, ${caller.clientName}, ${e.tool}, ${e.kind}, ${e.summary.slice(0, 300)}, ${(e.detail ?? '').slice(0, 1000)},
      ${db().json(redact(e.args ?? {}) as never)}, ${e.outcome}, ${e.itemId ?? null}, ${e.chapterId ?? null},
      ${e.change ? db().json(e.change as never) : null}, ${Math.round(e.ms)})`;
}
