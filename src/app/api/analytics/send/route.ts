import { isbot } from 'isbot';
import { NextResponse } from 'next/server';
import { clientAddress, collectionPayload } from '@/server/analytics/collection';
import { hasWriterCookie } from '@/server/analytics/privacy';
import { analyticsEnabled, recordEvent } from '@/server/analytics/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function readBody(req: Request): Promise<string> {
  if (!req.body) throw new Error('Empty request.');
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) throw new Error('Request too large.');
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally { reader.releaseLock(); }
}

const skipped = () => NextResponse.json({ disabled: true }, { headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  const origin = req.headers.get('origin');
  try {
    if (!host || !origin || new URL(origin).host !== host) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  } catch { return NextResponse.json({ error: 'Forbidden' }, { status: 403 }); }
  let raw: unknown;
  try { raw = JSON.parse(await readBody(req)) as unknown; }
  catch { return NextResponse.json({ error: 'Invalid event' }, { status: 400 }); }
  const event = collectionPayload(raw, host);
  if (!event) return NextResponse.json({ error: 'Invalid event' }, { status: 400 });
  const userAgent = (req.headers.get('user-agent') || '').slice(0, 512);
  if (!userAgent || isbot(userAgent) || req.headers.get('dnt') === '1' || req.headers.get('sec-gpc') === '1') return skipped();
  try {
    if (!(await analyticsEnabled()) || await hasWriterCookie()) return skipped();
    await recordEvent(event, { ip: clientAddress(req.headers.get('x-forwarded-for')), userAgent });
    return NextResponse.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('Analytics collection failed:', error);
    return NextResponse.json({ error: 'Analytics is unavailable.' }, { status: 503 });
  }
}
