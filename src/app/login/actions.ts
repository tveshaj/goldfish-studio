'use server';

import { redirect } from 'next/navigation';
import { hasAccount } from '@/server/account';
import { clientIp, getSession, recordFailedAttempt, stampNewSession, tooManyAttempts, verifyCredentials } from '@/server/auth';
import { sessionEpoch } from '@/server/settings';

// only a path on this site: never an address someone put in the link
function safeNext(next: FormDataEntryValue | null): string {
  const s = typeof next === 'string' ? next : '';
  return s.startsWith('/') && !s.startsWith('//') && !s.includes('\\') ? s : '/studio/';
}

export async function login(form: FormData) {
  if (!(await hasAccount())) redirect('/install');
  const next = safeNext(form.get('next'));
  const back = (error: string): never => redirect(`/login?error=${error}&next=${encodeURIComponent(next)}`);
  const ip = await clientIp();
  if (await tooManyAttempts(ip)) back('wait');
  const username = form.get('username');
  const password = form.get('password');
  if (typeof username !== 'string' || typeof password !== 'string' || !(await verifyCredentials(username, password))) {
    await recordFailedAttempt(ip);
    back('wrong');
  }
  const session = await getSession();
  Object.assign(session, stampNewSession(await sessionEpoch()));
  await session.save();
  redirect(next);
}
