import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { randomBytes } from 'node:crypto';
import { db } from '@/server/db/client';
import { withinLimit } from './core';

// Dynamic client registration (RFC 7591), hardened as Novamira hardens it:
// public clients only, checked redirect addresses, caps per address and per site.

export class RegistrationError extends Error {
  constructor(public code: 'invalid_redirect_uri' | 'invalid_client_metadata' | 'slow_down', message: string) { super(message); }
}

export const MAX_REDIRECT_URIS = 10;
export const MAX_REDIRECT_URI_LENGTH = 2048;
export const MAX_CLIENTS_PER_IP = 10;
export const MAX_CLIENTS = 50;
const REGISTRATIONS_PER_HOUR = 10;

// desktop apps that come back through a scheme of their own
const APP_SCHEMES = ['cursor', 'vscode', 'vscode-insiders', 'claude', 'windsurf', 'antigravity'];
const NEVER = ['javascript', 'data', 'file', 'about', 'blob', 'vbscript', 'ftp', 'ws', 'wss'];
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;

export interface Client { id: string; name: string; redirectUris: string[] }

export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === '::' || s === '::1') return true;
    if (s.startsWith('::ffff:')) return isBlockedIp(s.slice(7));
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
  }
  return true;
}

type Resolve = (host: string) => Promise<string[]>;
const resolveHost: Resolve = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

// Where an app may be sent back to after the writer says yes
export async function allowedRedirect(uri: unknown, resolve: Resolve = resolveHost): Promise<boolean> {
  if (typeof uri !== 'string' || !uri || uri.length > MAX_REDIRECT_URI_LENGTH || uri.includes('#')) return false;
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  const scheme = u.protocol.slice(0, -1).toLowerCase();
  if (NEVER.includes(scheme)) return false;
  if (scheme === 'http') return LOOPBACK.test(u.hostname) || LOOPBACK.test(`[${u.hostname}]`);
  if (scheme === 'https') {
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!host || u.username || u.password) return false;
    if (isIP(host)) return !isBlockedIp(host);
    try {
      const ips = await resolve(host);
      return ips.length > 0 && ips.every((ip) => !isBlockedIp(ip));
    } catch {
      return false;
    }
  }
  // a private-use scheme (RFC 8252): reverse-domain style, or a known desktop app
  return APP_SCHEMES.includes(scheme) || /^[a-z][a-z0-9+.-]*\.[a-z0-9+.-]+$/.test(scheme);
}

export async function registerClient(body: unknown, ip: string): Promise<Client> {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
  if (!uris.length || uris.length > MAX_REDIRECT_URIS) {
    throw new RegistrationError('invalid_redirect_uri', `Give between 1 and ${MAX_REDIRECT_URIS} redirect_uris.`);
  }
  for (const uri of uris) {
    if (!(await allowedRedirect(uri))) throw new RegistrationError('invalid_redirect_uri', `This redirect address is not allowed: ${String(uri).slice(0, 200)}`);
  }
  const auth = b.token_endpoint_auth_method;
  if (auth !== undefined && auth !== 'none') {
    throw new RegistrationError('invalid_client_metadata', 'Only public clients (token_endpoint_auth_method "none") can register.');
  }
  const grants = Array.isArray(b.grant_types) ? b.grant_types : ['authorization_code'];
  const known = ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'];
  if (grants.some((g) => !known.includes(g as string))) throw new RegistrationError('invalid_client_metadata', 'Unsupported grant type.');
  const name = String(b.client_name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80) || 'An AI app';

  if (!(await withinLimit('register', ip, REGISTRATIONS_PER_HOUR, 3600))) throw new RegistrationError('slow_down', 'Too many registrations from this address. Try again in an hour.');
  const sql = db();
  const [counts] = await sql`select count(*)::int as everyone, count(*) filter (where registered_ip = ${ip})::int as mine from mcp_clients`;
  if (counts.mine >= MAX_CLIENTS_PER_IP || counts.everyone >= MAX_CLIENTS) {
    throw new RegistrationError('slow_down', 'This studio has as many connected apps as it allows. Remove one in Studio → Connected apps.');
  }
  const id = 'app-' + randomBytes(12).toString('base64url');
  await sql`insert into mcp_clients (id, name, redirect_uris, registered_ip) values (${id}, ${name}, ${sql.json(uris as string[])}, ${ip})`;
  return { id, name, redirectUris: uris as string[] };
}

export async function getClient(id: unknown): Promise<Client | null> {
  if (typeof id !== 'string' || !id || id.length > 100) return null;
  const [row] = await db()`select id, name, redirect_uris from mcp_clients where id = ${id}`;
  return row ? { id: row.id as string, name: row.name as string, redirectUris: row.redirect_uris as string[] } : null;
}
