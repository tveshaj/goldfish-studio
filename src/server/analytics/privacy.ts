import { cookies } from 'next/headers';
import { SESSION_COOKIE } from '@/server/session-policy';

// A stale writer cookie is excluded too, so a failed session check never counts the writer.
export async function hasWriterCookie(): Promise<boolean> {
  return Boolean((await cookies()).get(SESSION_COOKIE)?.value);
}
