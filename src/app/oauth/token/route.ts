import { clientIpOf, sweep, withinLimit } from '@/server/mcp/core';
import { gate, json, oauthFailure, params, preflight } from '@/server/mcp/http';
import { DEVICE_GRANT, exchangeCode, OAuthError, pollDevice, refresh } from '@/server/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const g = await gate();
  if ('closed' in g) return g.closed;
  try {
    if (!(await withinLimit('token', clientIpOf(req), 30, 60))) throw new OAuthError('slow_down', 'Too many requests. Wait a minute.', 429);
    const p = await params(req);
    await sweep();
    if (p.grant_type === 'authorization_code') return json(await exchangeCode(p, g.base));
    if (p.grant_type === 'refresh_token') return json(await refresh(p, g.base));
    if (p.grant_type === DEVICE_GRANT) return json(await pollDevice(p));
    throw new OAuthError('unsupported_grant_type', 'Use authorization_code, refresh_token or the device code grant.');
  } catch (err) {
    return oauthFailure(err);
  }
}

export const OPTIONS = preflight;
