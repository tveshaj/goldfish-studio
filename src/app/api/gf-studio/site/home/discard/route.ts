import { NextResponse } from 'next/server';
import { home } from '@/server/home';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  return NextResponse.json({ result: await home().discard() });
}
