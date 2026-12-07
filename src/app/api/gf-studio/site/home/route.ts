import { NextResponse } from 'next/server';
import { home, publicItems } from '@/server/home';
import { SECTION_TYPES, SectionError } from '@/server/home/sections';
import { categoryTree } from '@/server/publish';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// the draft, the kinds of section there are, what can be featured, and the categories there are
export async function GET() {
  const items = (await publicItems()).map((i) => ({ bookId: i.bookId, title: i.title, type: i.type }));
  return NextResponse.json({ result: { ...(await home().state()), types: SECTION_TYPES, items, categories: await categoryTree() } });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  try {
    return NextResponse.json({ result: await home().save(body?.sections) });
  } catch (err) {
    if (err instanceof SectionError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
