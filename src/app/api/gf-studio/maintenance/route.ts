import { NextResponse } from 'next/server';
import { applyMigrations, availableUpdate, CURRENT_VERSION, pendingMigrations } from '@/server/maintenance';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function state() {
  const [pending, update] = await Promise.all([pendingMigrations(), availableUpdate()]);
  return { version: CURRENT_VERSION, database: { pending }, update };
}

export async function GET() {
  try {
    return NextResponse.json({ result: await state() }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('Checking for recommended actions failed:', error);
    return NextResponse.json({ error: 'Could not check for recommended actions.' }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('action' in body) || body.action !== 'migrate') {
    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
  }
  try {
    await applyMigrations();
  } catch (error) {
    console.error('Database update failed:', error);
    const detail = error instanceof Error && error.message ? ` ${error.message}` : '';
    return NextResponse.json({ error: `The database could not be updated.${detail}`.slice(0, 500) }, { status: 500 });
  }
  return NextResponse.json({ result: await state() }, { headers: { 'cache-control': 'no-store' } });
}
