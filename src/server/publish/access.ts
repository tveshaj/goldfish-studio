import { cookies, headers } from 'next/headers';
import { isWriter } from '@/server/auth';
import { sessionCookieOptions } from '@/server/session-policy';
import { openKeys, UNLOCK_COOKIE, type Access } from './private';

export function unlockSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must be 32 or more characters');
  return secret;
}

/** what this request may read of private chapters and articles */
export async function readerAccess(): Promise<Access> {
  const writer = await isWriter();
  const raw = (await cookies()).get(UNLOCK_COOKIE)?.value;
  return { writer, keys: raw ? openKeys(raw, unlockSecret()) : [] };
}

/** the unlock cookie: no expiry, so it ends when the browser closes; Lax, so a link from a message still carries it */
export async function unlockCookieOptions() {
  return { ...sessionCookieOptions((await headers()).get('host')), sameSite: 'lax' as const };
}
