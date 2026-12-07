import { clientIpOf, withinLimit } from '@/server/mcp/core';
import { gate, json, oauthFailure, params, preflight } from '@/server/mcp/http';
import { OAuthError, revokeToken } from '@/server/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// RFC 7009: always 200, whether or not the token was known
export async function POST(req: Request) {
  const g = await gate();
  if ('closed' in g) return g.closed;
  try {
    if (!(await withinLimit('revoke', clientIpOf(req), 30, 60))) throw new OAuthError('slow_down', 'Too many requests. Wait a minute.', 429);
    await revokeToken((await params(req)).token);
    return json({});
  } catch (err) {
    return oauthFailure(err);
  }
}

export const OPTIONS = preflight;
