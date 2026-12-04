import { NextResponse } from 'next/server';
import { home } from '@/server/home';
import { SectionError } from '@/server/home/sections';
import { SITE_FONTS, THEMES } from '@/themes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const answer = async () => ({
  themes: THEMES, active: await home().theme(), fonts: await home().fonts(),
  fontNames: Object.keys(SITE_FONTS), fontStacks: SITE_FONTS,
});

export async function GET() {
  return NextResponse.json({ result: await answer() });
}

// { theme } activates a theme; { fonts: { text, heading } } sets the fonts (null: the default)
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  try {
    if (body && 'fonts' in body) await home().setFonts(body.fonts);
    else await home().setTheme(body?.theme);
    return NextResponse.json({ result: await answer() });
  } catch (err) {
    if (err instanceof SectionError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
