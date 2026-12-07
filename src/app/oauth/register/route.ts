import { clientIpOf } from '@/server/mcp/core';
import { registerClient, RegistrationError } from '@/server/mcp/clients';
import { gate, json, preflight } from '@/server/mcp/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// RFC 7591, public clients only
export async function POST(req: Request) {
  const g = await gate();
  if ('closed' in g) return g.closed;
  const raw = await req.text();
  if (raw.length > 16 * 1024) return json({ error: 'invalid_client_metadata', error_description: 'Too large.' }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json({ error: 'invalid_client_metadata', error_description: 'The body is not JSON.' }, 400); }
  try {
    const c = await registerClient(body, clientIpOf(req));
    return json({
      client_id: c.id, client_name: c.name, redirect_uris: c.redirectUris,
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'],
      response_types: ['code'], client_id_issued_at: Math.floor(Date.now() / 1000),
    }, 201);
  } catch (err) {
    if (err instanceof RegistrationError) return json({ error: err.code, error_description: err.message }, err.code === 'slow_down' ? 429 : 400);
    throw err;
  }
}

export const OPTIONS = preflight;
