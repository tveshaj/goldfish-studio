import { gate, json, preflight } from '@/server/mcp/http';
import { SCOPES } from '@/server/mcp/core';
import { DEVICE_GRANT } from '@/server/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// RFC 8414
export async function GET() {
  const g = await gate();
  if ('closed' in g) return g.closed;
  const b = g.base;
  return json({
    issuer: b,
    authorization_endpoint: `${b}/oauth/authorize`,
    token_endpoint: `${b}/oauth/token`,
    registration_endpoint: `${b}/oauth/register`,
    revocation_endpoint: `${b}/oauth/revoke`,
    device_authorization_endpoint: `${b}/oauth/device`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token', DEVICE_GRANT],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: SCOPES,
    authorization_response_iss_parameter_supported: true,
  }, 200, { 'Cache-Control': 'public, max-age=300' });
}

export const OPTIONS = preflight;
