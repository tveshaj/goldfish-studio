import { createHash, randomBytes } from 'node:crypto';
import { db } from '@/server/db/client';
import { siteUrl } from '@/server/site';

// The connector's ground rules (docs/mcp-connector.md): one switch, opaque tokens kept
// only as hashes, limits counted in Postgres so they hold across instances.

// Each includes the ones before it: read, then edit drafts, then publish with the writer's yes
export const SCOPES = ['goldfish:read', 'goldfish:draft', 'goldfish:publish'] as const;
export type Scope = (typeof SCOPES)[number];
export const scopeRank = (s: Scope) => SCOPES.indexOf(s);
export const within = (s: Scope, limit: Scope): Scope => (scopeRank(s) <= scopeRank(limit) ? s : limit);

export const TTL = {
  consent: 10 * 60,
  code: 60,
  device: 10 * 60,
  access: 60 * 60,
  refresh: 14 * 24 * 60 * 60,
} as const;

export const newToken = (prefix: string) => prefix + randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const later = (seconds: number) => new Date(Date.now() + seconds * 1000);

export async function mcpEnabled(): Promise<boolean> {
  const [row] = await db()`select value from site_settings where key = 'mcp_enabled'`;
  return row?.value === '1';
}

export async function setMcpEnabled(on: boolean): Promise<void> {
  await db()`insert into site_settings (key, value) values ('mcp_enabled', ${on ? '1' : '0'})
    on conflict (key) do update set value = excluded.value`;
}

export const HOUSE_STYLE_MAX = 2000;

export async function houseStyle(): Promise<string> {
  const [row] = await db()`select value from site_settings where key = 'mcp_house_style'`;
  return (row?.value as string | undefined) ?? '';
}

export async function setHouseStyle(text: unknown): Promise<string> {
  const value = String(text ?? '').replace(/\r\n?/g, '\n').slice(0, HOUSE_STYLE_MAX);
  await db()`insert into site_settings (key, value) values ('mcp_house_style', ${value})
    on conflict (key) do update set value = excluded.value`;
  return value;
}

// ---- where the connector lives ----

const THIS_COMPUTER = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export async function origin(): Promise<string> {
  return siteUrl();
}

export const resourceOf = (base: string) => `${base}/api/mcp`;

// Never over plain HTTP on a real host: codes and tokens would travel in the clear
export function transportAllowed(base: string): boolean {
  try {
    const u = new URL(base);
    return u.protocol === 'https:' || THIS_COMPUTER.test(u.host);
  } catch {
    return false;
  }
}

// a `resource` names this server, or is absent (RFC 8707); a trailing slash is ignored
export function namesResource(requested: unknown, base: string): boolean {
  if (requested === undefined || requested === null || requested === '') return true;
  return typeof requested === 'string' && requested.replace(/\/+$/, '') === resourceOf(base);
}

export function normalizeScope(requested: unknown): Scope | null {
  const parts = typeof requested === 'string' ? requested.split(/\s+/).filter(Boolean) : [];
  if (!parts.length) return 'goldfish:read';
  if (parts.some((p) => !(SCOPES as readonly string[]).includes(p))) return null;
  return [...SCOPES].reverse().find((s) => parts.includes(s)) ?? 'goldfish:read';
}

// ---- limits ----

export async function withinLimit(bucket: string, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const sql = db();
  const [row] = await sql`
    select count(*)::int as n from mcp_rate_hits
    where bucket = ${bucket} and key = ${key} and at > now() - make_interval(secs => ${windowSeconds})`;
  if (row.n >= limit) return false;
  await sql`insert into mcp_rate_hits (bucket, key) values (${bucket}, ${key})`;
  return true;
}

// Old codes, tokens, counters and history go when the token endpoint is used: no scheduler
export async function sweep(): Promise<void> {
  const sql = db();
  await sql`delete from mcp_tokens where expires_at < now() - interval '1 day'`;
  await sql`delete from mcp_rate_hits where at < now() - interval '1 day'`;
  await sql`delete from mcp_audit where at < now() - interval '90 days'`;
  await sql`delete from mcp_publish_tokens where expires_at < now() - interval '1 day'`;
  await sql`delete from mcp_notices where delivered_at < now() - interval '1 day'`;
  await sql`delete from mcp_kept_media where until < now()`;
  // (a cover's bytes are let go once it is set or the hour is up; the row stays a day for get_upload)
  await sql`update mcp_uploads set bytes = null where bytes is not null and (used_at is not null or uploaded_at < now() - interval '1 hour')`;
  await sql`delete from mcp_uploads where greatest(expires_at, coalesce(uploaded_at, expires_at)) < now() - interval '1 day'`;
  // an app that registered and never finished signing in, and apps whose every grant has lapsed
  await sql`delete from mcp_clients c where c.last_token_at is null and c.created_at < now() - interval '1 day'`;
  await sql`delete from mcp_clients c where c.last_token_at < now() - interval '14 days'
    and not exists (select 1 from mcp_tokens t where t.client_id = c.id and t.kind = 'refresh' and t.used_at is null and t.expires_at > now())`;
}

export function clientIpOf(req: Request): string {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'local';
}
