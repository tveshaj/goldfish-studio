'use server';

import { redirect } from 'next/navigation';
import { createAccount, normalizeUsername, validUsername } from '@/server/account';
import { getSession, stampNewSession } from '@/server/auth';
import { hashPassword, MIN_PASSWORD } from '@/server/password';
import { nextSessionEpoch } from '@/server/settings';

export async function install(form: FormData) {
  const name = typeof form.get('name') === 'string' ? String(form.get('name')).trim() : '';
  const username = normalizeUsername(typeof form.get('username') === 'string' ? String(form.get('username')) : '');
  const password = form.get('password');
  const confirmation = form.get('confirmation');

  if (!name || name.length > 100 || !validUsername(username)) redirect('/install?error=details');
  if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 200 || password !== confirmation) {
    redirect('/install?error=password');
  }

  const session = await getSession();
  if (!(await createAccount({ name, username }, hashPassword(password)))) redirect('/install?error=complete');
  Object.assign(session, stampNewSession(await nextSessionEpoch()));
  await session.save();
  redirect('/studio/');
}
