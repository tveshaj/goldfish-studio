import { NextResponse } from 'next/server';
import { changeNarrationSetting, narrationSettings } from '@/server/narration/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ result: await narrationSettings() });
}

export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  const values = Object.entries(body);
  if (values.length !== 1 || !['enabled', 'aiEnabled'].includes(values[0][0]) || typeof values[0][1] !== 'boolean') {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  try {
    const [key, value] = values[0];
    return NextResponse.json({ result: await changeNarrationSetting(key as 'enabled' | 'aiEnabled', value) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save narration settings.' }, { status: 409 });
  }
}
