import { clientIpOf, withinLimit } from '@/server/mcp/core';
import { gate, json, oauthFailure, params, preflight } from '@/server/mcp/http';
import { OAuthError, startDevice } from '@/server/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// RFC 8628 device authorization: for apps whose browser can't reach them
export async function POST(req: Request) {
  const g = await gate();
  if ('closed' in g) return g.closed;
  try {
    if (!(await withinLimit('device', clientIpOf(req), 10, 60))) throw new OAuthError('slow_down', 'Too many requests. Wait a minute.', 429);
    return json(await startDevice(await params(req), g.base));
  } catch (err) {
    return oauthFailure(err);
  }
}

export const OPTIONS = preflight;
