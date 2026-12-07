import { createHash, randomInt } from 'node:crypto';
import { db } from '@/server/db/client';
import { sessionEpoch } from '@/server/settings';
import { getClient } from './clients';
import { hashToken, later, mcpEnabled, namesResource, newToken, normalizeScope, resourceOf, SCOPES, TTL, within, withinLimit, type Scope } from './core';

// The authorization server (docs/mcp-connector.md, Authentication): authorization code
// with PKCE, refresh with rotation and reuse detection, the device code grant, and
// revocation. Every grant ends in a connection the writer can see and revoke.

export const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const DEVICE_INTERVAL = 5;
const USER_CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';

export class OAuthError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}

type Json = Record<string, unknown>;

export interface AuthorizeRequest {
  clientId: string;
  clientName: string;
  redirectUri: string;
  state: string;
  challenge: string;
  scope: Scope;
  resource: string;
}

// The parts of an /oauth/authorize request that decide whether it can even be shown.
// `fatal` errors are shown on the page; the rest go back to the app.
export async function checkAuthorize(q: Record<string, string | undefined>, base: string):
  Promise<{ ok: true; request: AuthorizeRequest } | { ok: false; fatal: boolean; error: string; description: string; redirectUri?: string; state?: string }> {
  const client = await getClient(q.client_id);
  if (!client) return { ok: false, fatal: true, error: 'invalid_client', description: 'This app is not registered here. Ask it to connect again.' };
  const redirectUri = q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : '');
  if (!client.redirectUris.includes(redirectUri)) {
    return { ok: false, fatal: true, error: 'invalid_request', description: 'The address this app asked to return to is not one it registered.' };
  }
  const back = { fatal: false, redirectUri, state: q.state } as const;
  if (q.response_type !== 'code') return { ok: false, ...back, error: 'unsupported_response_type', description: 'Only response_type=code is supported.' };
  if (!q.code_challenge || q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge)) {
    return { ok: false, ...back, error: 'invalid_request', description: 'PKCE with S256 is required.' };
  }
  const scope = normalizeScope(q.scope);
  if (!scope) return { ok: false, ...back, error: 'invalid_scope', description: 'Ask for goldfish:read, goldfish:draft or goldfish:publish.' };
  if (!namesResource(q.resource, base)) return { ok: false, ...back, error: 'invalid_target', description: 'This server only grants access to its own /api/mcp.' };
  return {
    ok: true,
    request: { clientId: client.id, clientName: client.name, redirectUri, state: q.state ?? '', challenge: q.code_challenge, scope, resource: resourceOf(base) },
  };
}

export function errorRedirect(redirectUri: string, error: string, description: string, state: string | undefined, base: string): string {
  const u = new URL(redirectUri);
  u.searchParams.set('error', error);
  u.searchParams.set('error_description', description);
  if (state) u.searchParams.set('state', state);
  u.searchParams.set('iss', base);
  return u.toString();
}

// ---- consent: what the sign-in page holds while the writer decides ----

export async function startConsent(data: Json & { clientId: string }): Promise<string> {
  const token = newToken('gfk_');
  await db()`insert into mcp_tokens (hash, kind, client_id, data, expires_at)
    values (${hashToken(token)}, 'consent', ${data.clientId}, ${db().json(data as never)}, ${later(TTL.consent)})`;
  return token;
}

async function takeConsent(token: unknown): Promise<Json | null> {
  if (typeof token !== 'string' || !token.startsWith('gfk_')) return null;
  const [row] = await db()`update mcp_tokens set used_at = now()
    where hash = ${hashToken(token)} and kind = 'consent' and used_at is null and expires_at > now()
    returning data`;
  return row ? (row.data as Json) : null;
}

async function openConnection(clientId: string, scope: Scope, via: 'browser' | 'device'): Promise<string> {
  const [row] = await db()`insert into mcp_connections (client_id, scope, via, epoch)
    values (${clientId}, ${scope}, ${via}, ${await sessionEpoch()}) returning id`;
  return row.id as string;
}

// The writer's answer on the sign-in page. Less than was asked for can be chosen; never more.
export async function decide(token: unknown, allow: boolean, access: unknown, base: string):
  Promise<{ kind: 'redirect'; to: string } | { kind: 'device'; approved: boolean; clientName: string }> {
  const consent = await takeConsent(token);
  if (!consent) throw new OAuthError('expired', 'This sign-in page has expired. Go back to the app and connect again.');
  const clientId = consent.clientId as string;
  const asked = consent.scope as Scope;
  const chosen = SCOPES.find((s) => s === `goldfish:${String(access)}`) ?? 'goldfish:read';
  const scope: Scope = within(chosen, asked);

  if (consent.mode === 'device') {
    const hash = consent.deviceHash as string;
    if (!allow) {
      await db()`update mcp_tokens set data = data || '{"status":"denied"}'::jsonb where hash = ${hash} and kind = 'device'`;
      return { kind: 'device', approved: false, clientName: consent.clientName as string };
    }
    const connection = await openConnection(clientId, scope, 'device');
    const [row] = await db()`update mcp_tokens set connection_id = ${connection}, data = data || ${db().json({ status: 'approved', scope })}
      where hash = ${hash} and kind = 'device' and expires_at > now() and data->>'status' = 'pending' returning hash`;
    if (!row) throw new OAuthError('expired', 'That code has expired. Start again in the app.');
    return { kind: 'device', approved: true, clientName: consent.clientName as string };
  }

  const redirectUri = consent.redirectUri as string;
  const state = (consent.state as string) || undefined;
  if (!allow) return { kind: 'redirect', to: errorRedirect(redirectUri, 'access_denied', 'The writer said no.', state, base) };
  const connection = await openConnection(clientId, scope, 'browser');
  const code = newToken('gfc_');
  await db()`insert into mcp_tokens (hash, kind, client_id, connection_id, data, expires_at)
    values (${hashToken(code)}, 'code', ${clientId}, ${connection},
      ${db().json({ redirectUri, challenge: consent.challenge, resource: consent.resource } as never)}, ${later(TTL.code)})`;
  const u = new URL(redirectUri);
  u.searchParams.set('code', code);
  if (state) u.searchParams.set('state', state);
  u.searchParams.set('iss', base);
  return { kind: 'redirect', to: u.toString() };
}

// ---- tokens ----

export interface TokenResponse { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: Scope }

async function liveConnection(id: string | null): Promise<{ id: string; scope: Scope; clientId: string } | null> {
  if (!id) return null;
  const [row] = await db()`select id, scope, client_id, epoch, revoked_at from mcp_connections where id = ${id}`;
  if (!row || row.revoked_at || row.epoch !== (await sessionEpoch())) return null;
  return { id: row.id as string, scope: row.scope as Scope, clientId: row.client_id as string };
}

async function issue(connectionId: string, clientId: string, scope: Scope, resource: string): Promise<TokenResponse> {
  const sql = db();
  const access = newToken('gfa_');
  const refresh = newToken('gfr_');
  await sql.begin(async (tx) => {
    await tx`insert into mcp_tokens (hash, kind, client_id, connection_id, data, expires_at) values
      (${hashToken(access)}, 'access', ${clientId}, ${connectionId}, ${tx.json({ resource })}, ${later(TTL.access)}),
      (${hashToken(refresh)}, 'refresh', ${clientId}, ${connectionId}, ${tx.json({ resource })}, ${later(TTL.refresh)})`;
    await tx`update mcp_clients set last_token_at = now() where id = ${clientId}`;
    await tx`update mcp_connections set last_used_at = now() where id = ${connectionId}`;
  });
  return { access_token: access, token_type: 'Bearer', expires_in: TTL.access, refresh_token: refresh, scope };
}

const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

export async function exchangeCode(p: Record<string, string | undefined>, base: string): Promise<TokenResponse> {
  if (!p.code || !p.code_verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(p.code_verifier)) throw new OAuthError('invalid_request', 'code and code_verifier are required.');
  const [row] = await db()`update mcp_tokens set used_at = now()
    where hash = ${hashToken(p.code)} and kind = 'code' and used_at is null and expires_at > now()
    returning client_id, connection_id, data`;
  if (!row) throw new OAuthError('invalid_grant', 'The code is not valid, has expired, or was already used.');
  const data = row.data as Json;
  if (p.client_id && p.client_id !== row.client_id) throw new OAuthError('invalid_grant', 'The code was issued to another app.');
  if (p.redirect_uri && p.redirect_uri !== data.redirectUri) throw new OAuthError('invalid_grant', 'redirect_uri does not match.');
  if (s256(p.code_verifier) !== data.challenge) throw new OAuthError('invalid_grant', 'The code verifier does not match.');
  if (!namesResource(p.resource, base)) throw new OAuthError('invalid_target', 'This server only grants access to its own /api/mcp.');
  const connection = await liveConnection(row.connection_id as string);
  if (!connection) throw new OAuthError('invalid_grant', 'This connection has ended.');
  return issue(connection.id, connection.clientId, connection.scope, data.resource as string);
}

export async function refresh(p: Record<string, string | undefined>, base: string): Promise<TokenResponse> {
  if (!p.refresh_token) throw new OAuthError('invalid_request', 'refresh_token is required.');
  const sql = db();
  const [row] = await sql`select client_id, connection_id, data, used_at, expires_at from mcp_tokens
    where hash = ${hashToken(p.refresh_token)} and kind = 'refresh'`;
  if (!row || (row.expires_at as Date) < new Date()) throw new OAuthError('invalid_grant', 'The refresh token is not valid.');
  if (p.client_id && p.client_id !== row.client_id) throw new OAuthError('invalid_grant', 'The refresh token was issued to another app.');
  if (row.used_at) {
    // a refresh token used twice was copied: the connection ends
    await revokeConnection(row.connection_id as string);
    throw new OAuthError('invalid_grant', 'This refresh token was already used, so the connection has been ended. Connect again.');
  }
  if (!namesResource(p.resource, base)) throw new OAuthError('invalid_target', 'This server only grants access to its own /api/mcp.');
  const [taken] = await sql`update mcp_tokens set used_at = now() where hash = ${hashToken(p.refresh_token)} and used_at is null returning hash`;
  if (!taken) throw new OAuthError('invalid_grant', 'The refresh token was just used.');
  const connection = await liveConnection(row.connection_id as string);
  if (!connection || !(await mcpEnabled())) throw new OAuthError('invalid_grant', 'This connection has ended.');
  return issue(connection.id, connection.clientId, connection.scope, (row.data as Json).resource as string);
}

// ---- device code (RFC 8628) ----

export function newUserCode(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += USER_CODE_LETTERS[randomInt(USER_CODE_LETTERS.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export const normalizeUserCode = (code: unknown) => {
  const letters = String(code ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  return letters.length === 8 ? `${letters.slice(0, 4)}-${letters.slice(4)}` : '';
};

export async function startDevice(p: Record<string, string | undefined>, base: string) {
  const client = await getClient(p.client_id);
  if (!client) throw new OAuthError('invalid_client', 'This app is not registered here.', 401);
  const scope = normalizeScope(p.scope);
  if (!scope) throw new OAuthError('invalid_scope', 'Ask for goldfish:read, goldfish:draft or goldfish:publish.');
  if (!namesResource(p.resource, base)) throw new OAuthError('invalid_target', 'This server only grants access to its own /api/mcp.');
  const device = newToken('gfd_');
  let userCode = newUserCode();
  for (let i = 0; i < 5; i++) {
    const [taken] = await db()`select 1 from mcp_tokens where user_code = ${userCode}`;
    if (!taken) break;
    userCode = newUserCode();
  }
  await db()`insert into mcp_tokens (hash, kind, client_id, user_code, data, expires_at)
    values (${hashToken(device)}, 'device', ${client.id}, ${userCode},
      ${db().json({ scope, status: 'pending', resource: resourceOf(base), lastPoll: 0 })}, ${later(TTL.device)})`;
  const verify = `${base}/oauth/device/verify`;
  return {
    device_code: device, user_code: userCode, verification_uri: verify,
    verification_uri_complete: `${verify}?code=${encodeURIComponent(userCode)}`,
    expires_in: TTL.device, interval: DEVICE_INTERVAL,
  };
}

// The writer typed a code on the verify page: which app is asking, if any
export async function findDevice(userCode: unknown, ip: string) {
  const code = normalizeUserCode(userCode);
  const [failures] = await db()`select count(*)::int as n from mcp_rate_hits where bucket = 'device-miss' and key = ${ip} and at > now() - interval '15 minutes'`;
  if (failures.n >= 5) throw new OAuthError('slow_down', 'Too many wrong codes. Wait fifteen minutes and try again.', 429);
  const [row] = code ? await db()`select t.hash, t.data, c.name, c.id as client_id from mcp_tokens t join mcp_clients c on c.id = t.client_id
    where t.user_code = ${code} and t.kind = 'device' and t.expires_at > now() and t.data->>'status' = 'pending'` : [];
  if (!row) {
    await db()`insert into mcp_rate_hits (bucket, key) values ('device-miss', ${ip})`;
    throw new OAuthError('invalid_code', 'That code is not right, or has expired. Check the code your app shows.');
  }
  return { deviceHash: row.hash as string, clientId: row.client_id as string, clientName: row.name as string, scope: (row.data as Json).scope as Scope };
}

export async function pollDevice(p: Record<string, string | undefined>): Promise<TokenResponse> {
  if (!p.device_code) throw new OAuthError('invalid_request', 'device_code is required.');
  const sql = db();
  const hash = hashToken(p.device_code);
  const [row] = await sql`select client_id, connection_id, data, expires_at, used_at from mcp_tokens where hash = ${hash} and kind = 'device'`;
  if (!row) throw new OAuthError('invalid_grant', 'The device code is not valid.');
  if (p.client_id && p.client_id !== row.client_id) throw new OAuthError('invalid_grant', 'The device code was issued to another app.');
  if (row.used_at) throw new OAuthError('invalid_grant', 'The device code was already used.');
  if ((row.expires_at as Date) < new Date()) throw new OAuthError('expired_token', 'The device code has expired. Start again.');
  const data = row.data as Json;
  const now = Date.now();
  const tooSoon = now - Number(data.lastPoll ?? 0) < DEVICE_INTERVAL * 1000;
  await sql`update mcp_tokens set data = data || ${sql.json({ lastPoll: now })} where hash = ${hash}`;
  if (data.status === 'denied') throw new OAuthError('access_denied', 'The writer said no.');
  if (data.status !== 'approved') {
    if (tooSoon) throw new OAuthError('slow_down', 'Poll less often.');
    throw new OAuthError('authorization_pending', 'Waiting for the writer to approve.');
  }
  const [taken] = await sql`update mcp_tokens set used_at = now() where hash = ${hash} and used_at is null returning hash`;
  if (!taken) throw new OAuthError('invalid_grant', 'The device code was already used.');
  const connection = await liveConnection(row.connection_id as string);
  if (!connection) throw new OAuthError('invalid_grant', 'This connection has ended.');
  return issue(connection.id, connection.clientId, connection.scope, data.resource as string);
}

// ---- ending things ----

export async function revokeConnection(id: string | null | undefined): Promise<void> {
  if (!id) return;
  const sql = db();
  await sql.begin(async (tx) => {
    await tx`update mcp_connections set revoked_at = coalesce(revoked_at, now()) where id = ${id}`;
    await tx`delete from mcp_tokens where connection_id = ${id} and kind in ('access', 'refresh', 'code')`;
  });
}

export async function revokeAll(): Promise<number> {
  const sql = db();
  return sql.begin(async (tx) => {
    const rows = await tx`update mcp_connections set revoked_at = now() where revoked_at is null returning id`;
    await tx`delete from mcp_tokens where kind in ('access', 'refresh', 'code', 'consent', 'device')`;
    return rows.length;
  });
}

// RFC 7009: either token ends its connection; an unknown token is not an error
export async function revokeToken(token: unknown): Promise<void> {
  if (typeof token !== 'string' || !token) return;
  const [row] = await db()`select connection_id from mcp_tokens where hash = ${hashToken(token)} and kind in ('access', 'refresh')`;
  if (row) await revokeConnection(row.connection_id as string);
}

// ---- the bearer on /api/mcp ----

export interface Caller { connectionId: string; clientId: string; clientName: string; scope: Scope }

export async function authenticate(header: string | null, base: string): Promise<Caller | { error: 'invalid_token'; description: string }> {
  const m = /^Bearer\s+(gfa_[A-Za-z0-9_-]{20,100})$/.exec(header ?? '');
  if (!m) return { error: 'invalid_token', description: 'A Goldfish access token is required.' };
  const [row] = await db()`
    select t.connection_id, t.data, c.scope, c.epoch, c.revoked_at, c.client_id, a.name
    from mcp_tokens t join mcp_connections c on c.id = t.connection_id join mcp_clients a on a.id = c.client_id
    where t.hash = ${hashToken(m[1])} and t.kind = 'access' and t.expires_at > now()`;
  if (!row || row.revoked_at || row.epoch !== (await sessionEpoch())) return { error: 'invalid_token', description: 'The access token is not valid or has expired.' };
  if ((row.data as Json).resource !== resourceOf(base)) return { error: 'invalid_token', description: 'The access token is for another server.' };
  await db()`update mcp_connections set last_used_at = now() where id = ${row.connection_id} and last_used_at < now() - interval '1 minute'`;
  return { connectionId: row.connection_id as string, clientId: row.client_id as string, clientName: row.name as string, scope: row.scope as Scope };
}

export async function callAllowed(connectionId: string): Promise<boolean> {
  return withinLimit('calls', connectionId, 600, 3600);
}
