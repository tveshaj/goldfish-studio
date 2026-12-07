import { gate, json, preflight } from '@/server/mcp/http';
import { resourceOf, SCOPES } from '@/server/mcp/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// RFC 9728: where /api/mcp's tokens come from (also asked for as …/oauth-protected-resource/api/mcp)
export async function GET() {
  const g = await gate();
  if ('closed' in g) return g.closed;
  return json({
    resource: resourceOf(g.base),
    authorization_servers: [g.base],
    scopes_supported: SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'Goldfish Studio',
  }, 200, { 'Cache-Control': 'public, max-age=300' });
}

export const OPTIONS = preflight;
