import { NextResponse } from 'next/server';
import { publisher } from '@/server/publish';
import { publishFailure } from '@/server/publish/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// every book and article, and where each stands with the site
export async function GET() {
  try {
    return NextResponse.json({ result: await publisher().overview() });
  } catch (err) {
    return publishFailure(err);
  }
}
