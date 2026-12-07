import { NextResponse } from 'next/server';
import { mcpEnabled, origin, transportAllowed } from './core';
import { OAuthError } from './oauth';

// Shared by the OAuth endpoints and /api/mcp: off (or on plain HTTP) means not here at all.
export async function gate(): Promise<{ base: string } | { closed: Response }> {
  const base = await origin();
  if (!transportAllowed(base) || !(await mcpEnabled())) return { closed: new NextResponse(null, { status: 404 }) };
  return { base };
}

// Public OAuth endpoints hold no ambient credentials, so any page may call them
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
};

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store', ...CORS, ...headers } });

export function oauthFailure(err: unknown): Response {
  if (err instanceof OAuthError) return json({ error: err.code, error_description: err.message }, err.status);
  console.error('oauth', err);
  return json({ error: 'server_error', error_description: 'Something went wrong. Try again.' }, 500);
}

const MAX_BODY = 64 * 1024;

// OAuth bodies are form-encoded; some apps send JSON
export async function params(req: Request): Promise<Record<string, string | undefined>> {
  const raw = await req.text();
  if (raw.length > MAX_BODY) throw new OAuthError('invalid_request', 'Too large.', 413);
  const type = req.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    let v: unknown;
    try { v = JSON.parse(raw); } catch { throw new OAuthError('invalid_request', 'The body is not JSON.'); }
    if (!v || typeof v !== 'object') return {};
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => typeof x === 'string')) as Record<string, string>;
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

export const preflight = () => new NextResponse(null, { status: 204, headers: CORS });
