import { NextResponse } from 'next/server';
import { connectorState } from '@/server/mcp/connections';
import { revokeConnection } from '@/server/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

// Revoke one connection
export async function DELETE(_req: Request, { params }: Params) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'No such connection' }, { status: 404 });
  await revokeConnection(id);
  return NextResponse.json({ result: await connectorState() });
}
