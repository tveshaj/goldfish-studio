import { handleMcp } from '@/server/mcp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The MCP endpoint (docs/mcp-connector.md). Outside src/middleware.ts on purpose: it takes
// only a bearer token, never the studio's cookie.
export const POST = handleMcp;
export const GET = handleMcp;
export const DELETE = handleMcp;
