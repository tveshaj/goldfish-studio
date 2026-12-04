import { NextResponse } from 'next/server';
import { home } from '@/server/home';
import { SectionError } from '@/server/home/sections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    return NextResponse.json({ result: await home().publish() });
  } catch (err) {
    if (err instanceof SectionError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
