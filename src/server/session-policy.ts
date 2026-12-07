export const SESSION_COOKIE = 'goldfish_session';
export const SESSION_IDLE_TTL = 60 * 30;
export const SESSION_ABSOLUTE_TTL = 60 * 60 * 24 * 14;
export const SESSION_REFRESH_INTERVAL = 60 * 5;

export const SESSION_IDLE_TTL_MS = SESSION_IDLE_TTL * 1000;
export const SESSION_ABSOLUTE_TTL_MS = SESSION_ABSOLUTE_TTL * 1000;
export const SESSION_REFRESH_INTERVAL_MS = SESSION_REFRESH_INTERVAL * 1000;

const THIS_COMPUTER = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export interface SessionData {
  authed?: boolean;
  epoch?: number;
  createdAt?: number;
  lastActive?: number;
}

export type SessionEvaluation =
  | {
      valid: true;
      createdAt: number;
      lastActive: number;
      shouldRefresh: boolean;
      remainingSeconds: number;
    }
  | {
      valid: false;
      reason: 'invalid' | 'epoch' | 'idle' | 'absolute';
    };

export function sessionCookieOptions(host: string | null) {
  // Secure on every real host; a production build tried on this computer is plain http
  const secure = process.env.NODE_ENV === 'production' && !THIS_COMPUTER.test(host ?? '');
  return { httpOnly: true, secure, sameSite: 'strict' as const, path: '/' };
}

export function stampNewSession(epoch: number, now = Date.now()): Required<SessionData> {
  return { authed: true, epoch, createdAt: now, lastActive: now };
}

export function evaluateSession(
  data: SessionData | null | undefined,
  currentEpoch: number,
  now = Date.now(),
): SessionEvaluation {
  if (!data || data.authed !== true) return { valid: false, reason: 'invalid' };
  // (a new password moves the epoch on: sessions from before it are over)
  if ((data.epoch ?? 0) !== currentEpoch) return { valid: false, reason: 'epoch' };
  if (
    typeof data.createdAt !== 'number' || !Number.isFinite(data.createdAt) ||
    typeof data.lastActive !== 'number' || !Number.isFinite(data.lastActive)
  ) {
    return { valid: false, reason: 'invalid' };
  }
  const expiresAt = data.createdAt + SESSION_ABSOLUTE_TTL_MS;
  if (now >= expiresAt) return { valid: false, reason: 'absolute' };
  if (now - data.lastActive >= SESSION_IDLE_TTL_MS) return { valid: false, reason: 'idle' };
  return {
    valid: true,
    createdAt: data.createdAt,
    lastActive: data.lastActive,
    shouldRefresh: now - data.lastActive >= SESSION_REFRESH_INTERVAL_MS,
    remainingSeconds: Math.max(1, Math.ceil((expiresAt - now) / 1000)),
  };
}

// Background heartbeats, status polls, and static studio assets require a valid session
// but must not extend the idle timer (otherwise an open tab stays signed in forever).
export function shouldRefreshSession(pathname: string, method: string): boolean {
  if (pathname === '/api/gf-studio/presence' || pathname === '/api/gf-studio/logout') return false;
  if (pathname === '/api/gf-studio/site/narration/jobs' && method === 'GET') return false;
  if (pathname.startsWith('/studio/') && pathname !== '/studio/') return false;
  return true;
}
