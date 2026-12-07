import { getIronSession, type SessionOptions } from 'iron-session';
import { cookies, headers } from 'next/headers';
import { db } from '@/server/db/client';
import { normalizeUsername, readAccount } from '@/server/account';
import { checkPassword } from '@/server/password';
import { sessionEpoch } from '@/server/settings';
import {
  evaluateSession,
  SESSION_ABSOLUTE_TTL,
  SESSION_COOKIE,
  sessionCookieOptions,
  type SessionData,
} from '@/server/session-policy';

export {
  SESSION_ABSOLUTE_TTL,
  SESSION_COOKIE,
  SESSION_IDLE_TTL,
  SESSION_REFRESH_INTERVAL,
  stampNewSession,
  type SessionData,
} from '@/server/session-policy';
export const SESSION_TTL = SESSION_ABSOLUTE_TTL;

export function sessionOptions(host: string | null): SessionOptions {
  const password = process.env.SESSION_SECRET;
  if (!password || password.length < 32) throw new Error('SESSION_SECRET must be 32 or more characters');
  return {
    cookieName: SESSION_COOKIE,
    password,
    ttl: SESSION_ABSOLUTE_TTL,
    cookieOptions: sessionCookieOptions(host),
  };
}

export async function getSession() {
  const host = (await headers()).get('host');
  return getIronSession<SessionData>(await cookies(), sessionOptions(host));
}

export async function verifyPassword(password: string): Promise<boolean> {
  const account = await readAccount();
  return !!account && checkPassword(password, account.passwordHash);
}

export async function verifyCredentials(username: string, password: string): Promise<boolean> {
  const account = await readAccount();
  return !!account && account.username === normalizeUsername(username) && checkPassword(password, account.passwordHash);
}

export async function clientIp(): Promise<string> {
  return ((await headers()).get('x-forwarded-for') ?? '').split(',')[0].trim() || 'local';
}

// the writer, signed in: a public page may show them what readers do not see yet
export async function isWriter(): Promise<boolean> {
  try {
    const s = await getSession();
    return evaluateSession(s, await sessionEpoch()).valid;
  } catch {
    return false;
  }
}

const WINDOW_MINUTES = 15;
const MAX_ATTEMPTS = 5;
// (an address can be made up where no proxy sets it: the door also has a limit of its own)
const MAX_ATTEMPTS_ALL = 20;

export async function tooManyAttempts(ip: string): Promise<boolean> {
  const sql = db();
  const [row] = await sql`
    select count(*) filter (where ip = ${ip})::int as mine, count(*)::int as everyone from login_attempts
    where at > now() - make_interval(mins => ${WINDOW_MINUTES})`;
  return row.mine >= MAX_ATTEMPTS || row.everyone >= MAX_ATTEMPTS_ALL;
}

export async function recordFailedAttempt(ip: string): Promise<void> {
  const sql = db();
  await sql`insert into login_attempts (ip) values (${ip})`;
  await sql`delete from login_attempts where at < now() - interval '1 day'`;
}
