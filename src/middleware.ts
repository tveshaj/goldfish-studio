import { unsealData } from 'iron-session';
import { NextResponse, type NextRequest } from 'next/server';
import { hasAccount } from '@/server/account';
import { NARRATION_UNAVAILABLE, narrationAvailable } from '@/server/narration/available';
import { sessionEpoch } from '@/server/settings';

const COOKIE = 'goldfish_session';
const TTL = 60 * 60 * 24 * 30;

async function authed(req: NextRequest): Promise<boolean> {
  const seal = req.cookies.get(COOKIE)?.value;
  const password = process.env.SESSION_SECRET;
  if (!seal || !password) return false;
  try {
    const data = await unsealData<{ authed?: boolean; epoch?: number }>(seal, { password, ttl: TTL });
    // (a new password moves the epoch on: sessions from before it are over)
    return data.authed === true && (data.epoch ?? 0) === (await sessionEpoch());
  } catch {
    return false;
  }
}

function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const api = pathname.startsWith('/api/');
  if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  // (a signed-in session means the studio is installed: the account is only looked up for strangers)
  if (!(await authed(req))) {
    if (!(await hasAccount())) {
      if (api) return NextResponse.json({ error: 'The studio has not been installed' }, { status: 503 });
      return NextResponse.redirect(new URL('/install', req.url));
    }
    if (api) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const login = new URL('/login', req.url);
    login.searchParams.set('next', '/studio/');
    return NextResponse.redirect(login);
  }
  if (pathname.startsWith('/api/gf-studio/site/narration/') && !narrationAvailable()) {
    return NextResponse.json({ error: NARRATION_UNAVAILABLE }, { status: 404 });
  }
  // NEO's page resolves its files against its own address, so it lives at /studio/
  if (pathname === '/studio') return NextResponse.redirect(new URL('/studio/', req.url));
  if (pathname === '/studio/') return NextResponse.rewrite(new URL('/studio/index.html', req.url));
  return NextResponse.next();
}

export const config = {
  // (Node, not the edge: the session epoch is read from the database)
  runtime: 'nodejs',
  matcher: ['/studio', '/studio/:path*', '/preview/:path*', '/api/gf-studio/:path*'],
};
