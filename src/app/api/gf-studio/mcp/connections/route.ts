import { NextResponse } from 'next/server';
import { connectorState } from '@/server/mcp/connections';
import { revokeAll } from '@/server/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Disconnect all
export async function DELETE() {
  await revokeAll();
  return NextResponse.json({ result: await connectorState() });
}
