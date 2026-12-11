'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { clientIp } from '@/server/auth';
import { db } from '@/server/db/client';
import { privateLock } from '@/server/publish';
import { unlockCookieOptions, unlockSecret } from '@/server/publish/access';
import { createPrivacy, openKeys, sealKeys, UNLOCK_COOKIE } from '@/server/publish/private';

// A reader's password for a private chapter or article. Right, and its key (with the keys of the
// book's other locks that share the password) joins the reader's cookie; either way, back to the page.
export async function unlock(form: FormData) {
  const type = form.get('type');
  const slug = form.get('slug');
  const chapter = form.get('chapter') ?? '';
  if ((type !== 'book' && type !== 'article') || typeof slug !== 'string' || typeof chapter !== 'string') redirect('/');
  const lock = await privateLock(type, slug, chapter);
  if (!lock) redirect('/');
  const privacy = createPrivacy(db());
  const ip = await clientIp();
  if (await privacy.tooManyTries(ip)) redirect(`${lock.path}?unlock=wait`);
  const password = form.get('password');
  const keys = typeof password === 'string' && password.trim() ? await privacy.unlock(lock.bookId, lock.chapterId, password) : null;
  if (!keys) {
    if (typeof password === 'string' && password.trim()) await privacy.recordFailure(ip);
    redirect(`${lock.path}?unlock=wrong`);
  }
  const jar = await cookies();
  const secret = unlockSecret();
  jar.set(UNLOCK_COOKIE, sealKeys([...keys, ...openKeys(jar.get(UNLOCK_COOKIE)?.value, secret)], secret), await unlockCookieOptions());
  redirect(lock.path);
}
