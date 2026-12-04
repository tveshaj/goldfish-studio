import { NextResponse } from 'next/server';
import { FONTS_PREVIEW_COOKIE, PREVIEW_COOKIE } from '@/server/home';
import { isFont, isTheme } from '@/themes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The site as it would be, for the writer only (an hour at most):
// ?theme=ink in another theme; ?fonts&text=Jost&heading= in other fonts (blank: the default);
// ?stop: as readers see it
export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams;
  // (a relative address: req.url names the server as it calls itself, not as the browser reached it)
  const res = new NextResponse(null, { status: 303, headers: { Location: '/' } });
  const keep = { httpOnly: true, sameSite: 'lax' as const, path: '/', maxAge: 3600 };
  if (q.has('stop')) {
    res.cookies.delete(PREVIEW_COOKIE);
    res.cookies.delete(FONTS_PREVIEW_COOKIE);
    return res;
  }
  if (q.has('fonts')) {
    const pick = (v: string | null) => (isFont(v) ? v : '');
    res.cookies.set(FONTS_PREVIEW_COOKIE, JSON.stringify({ text: pick(q.get('text')), heading: pick(q.get('heading')) }), keep);
    return res;
  }
  const theme = q.get('theme');
  if (isTheme(theme)) res.cookies.set(PREVIEW_COOKIE, theme, keep);
  else res.cookies.delete(PREVIEW_COOKIE);
  return res;
}
