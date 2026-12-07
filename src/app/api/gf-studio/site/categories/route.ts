import { NextResponse } from 'next/server';
import { db } from '@/server/db/client';
import { createTaxonomy, TaxonomyError } from '@/server/taxonomy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const t = createTaxonomy(db());
  return NextResponse.json({ result: { categories: await t.categories(), tags: await t.tags() } });
}

// a new category, at once (as WordPress does): which books and articles are in it goes with Publish
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  try {
    return NextResponse.json({ result: await createTaxonomy(db()).addCategory(body?.name, body?.parent) });
  } catch (err) {
    if (err instanceof TaxonomyError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}

export async function PUT(req: Request) {
  const body = await req.json().catch(() => null);
  try {
    return NextResponse.json({ result: await createTaxonomy(db()).manage(body?.original, body?.categories) });
  } catch (err) {
    if (err instanceof TaxonomyError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
