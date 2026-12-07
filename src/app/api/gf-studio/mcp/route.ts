import { NextResponse } from 'next/server';
import { connectorState } from '@/server/mcp/connections';
import { setHouseStyle, setMcpEnabled } from '@/server/mcp/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Studio → Connected apps: the switch, the connections, the house style and the History
export async function GET() {
  return NextResponse.json({ result: await connectorState() });
}

export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 16 * 1024) return NextResponse.json({ error: 'Too large' }, { status: 413 });
  let body: { enabled?: unknown; houseStyle?: unknown };
  try { body = JSON.parse(raw) ?? {}; } catch { return NextResponse.json({ error: 'Bad request' }, { status: 400 }); }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') return NextResponse.json({ error: 'enabled is true or false' }, { status: 400 });
    await setMcpEnabled(body.enabled);
  }
  if (body.houseStyle !== undefined) {
    if (typeof body.houseStyle !== 'string') return NextResponse.json({ error: 'The house style is text' }, { status: 400 });
    await setHouseStyle(body.houseStyle);
  }
  return NextResponse.json({ result: await connectorState() });
}
