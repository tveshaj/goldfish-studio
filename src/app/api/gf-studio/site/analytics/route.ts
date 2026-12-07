import { NextResponse } from 'next/server';
import { analyticsEnabled, analyticsReport } from '@/server/analytics/store';
import { writeSettings } from '@/server/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  if (params.get('settings') === '1') {
    return NextResponse.json({ result: { enabled: await analyticsEnabled() } });
  }
  const value = params.get('days') || '30';
  if (!['7', '30', '90'].includes(value)) return NextResponse.json({ error: 'Invalid date range.' }, { status: 400 });
  try {
    const [enabled, report] = await Promise.all([analyticsEnabled(), analyticsReport(Number(value))]);
    return NextResponse.json({ result: { enabled, ...report } });
  } catch (error) {
    console.error('Analytics report failed:', error);
    return NextResponse.json({ error: 'Analytics is unavailable. Check the server logs.' }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('enabled' in body) || typeof body.enabled !== 'boolean') {
    return NextResponse.json({ error: 'Invalid setting.' }, { status: 400 });
  }
  await writeSettings({ analytics_enabled: body.enabled ? '1' : '0' });
  return NextResponse.json({ result: { enabled: body.enabled } });
}
