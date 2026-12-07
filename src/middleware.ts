import { sealData, unsealData } from 'iron-session';
import { NextResponse, type NextRequest } from 'next/server';
import { hasAccount } from '@/server/account';
import { NARRATION_UNAVAILABLE, narrationAvailable } from '@/server/narration/available';
import {
  evaluateSession,
  SESSION_ABSOLUTE_TTL,
  SESSION_COOKIE,
  sessionCookieOptions,
  shouldRefreshSession,
  type SessionData,
} from '@/server/session-policy';
import { sessionEpoch } from '@/server/settings';

type AuthCheck =
  | { ok: true; epoch: number; createdAt: number; shouldRefresh: boolean; remainingSeconds: number }
  | { ok: false; hadCookie: boolean };

async function checkSession(req: NextRequest, now: number): Promise<AuthCheck> {
  const seal = req.cookies.get(SESSION_COOKIE)?.value;
  const password = process.env.SESSION_SECRET;
  if (!seal || !password) return { ok: false, hadCookie: false };
  try {
    const data = await unsealData<SessionData>(seal, { password, ttl: SESSION_ABSOLUTE_TTL });
    const epoch = await sessionEpoch();
    const evaluation = evaluateSession(data, epoch, now);
    if (!evaluation.valid) return { ok: false, hadCookie: true };
    return {
      ok: true,
      epoch,
      createdAt: evaluation.createdAt,
      shouldRefresh: evaluation.shouldRefresh,
      remainingSeconds: evaluation.remainingSeconds,
    };
  } catch {
    return { ok: false, hadCookie: true };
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
  const now = Date.now();
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  // (a signed-in session means the studio is installed: the account is only looked up for strangers)
  const auth = await checkSession(req, now);
  if (!auth.ok) {
    if (!(await hasAccount())) {
      if (api) return NextResponse.json({ error: 'The studio has not been installed' }, { status: 503 });
      return NextResponse.redirect(new URL('/install', req.url));
    }
    const res = api
      ? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      : (() => {
          const login = new URL('/login', req.url);
          login.searchParams.set('next', '/studio/');
          if (auth.hadCookie) login.searchParams.set('error', 'expired');
          return NextResponse.redirect(login);
        })();
    if (auth.hadCookie) {
      res.cookies.set(SESSION_COOKIE, '', { ...sessionCookieOptions(host), maxAge: 0 });
    }
    return res;
  }

  let res: NextResponse;
  if (pathname.startsWith('/api/gf-studio/site/narration/') && !narrationAvailable()) {
    res = NextResponse.json({ error: NARRATION_UNAVAILABLE }, { status: 404 });
  } else if (pathname === '/studio') {
    // NEO's page resolves its files against its own address, so it lives at /studio/
    res = NextResponse.redirect(new URL('/studio/', req.url));
  } else if (pathname === '/studio/') {
    res = NextResponse.rewrite(new URL('/studio/index.html', req.url));
  } else {
    res = NextResponse.next();
  }

  if (auth.shouldRefresh && shouldRefreshSession(pathname, req.method)) {
    const password = process.env.SESSION_SECRET;
    if (password) {
      const payload: SessionData = { authed: true, epoch: auth.epoch, createdAt: auth.createdAt, lastActive: now };
      const nextSeal = await sealData(payload, { password, ttl: auth.remainingSeconds });
      res.cookies.set(SESSION_COOKIE, nextSeal, {
        ...sessionCookieOptions(host),
        maxAge: auth.remainingSeconds,
      });
    }
  }
  return res;
}

export const config = {
  // (Node, not the edge: the session epoch is read from the database)
  runtime: 'nodejs',
  matcher: ['/studio', '/studio/:path*', '/preview/:path*', '/api/gf-studio/:path*'],
};
