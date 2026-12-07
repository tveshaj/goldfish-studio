import { NextResponse } from 'next/server';
import { redirects } from '@/server/moved';
import { RedirectError } from '@/server/redirects';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ result: await redirects().list() });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  try {
    await redirects().add(body?.from, body?.to);
  } catch (err) {
    if (err instanceof RedirectError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  return NextResponse.json({ result: await redirects().list() });
}

export async function DELETE(req: Request) {
  await redirects().remove(new URL(req.url).searchParams.get('from'));
  return NextResponse.json({ result: await redirects().list() });
}
