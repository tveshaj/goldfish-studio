'use server';

import { redirect } from 'next/navigation';
import { createAccount, normalizeUsername, validEmail, validUsername } from '@/server/account';
import { getSession } from '@/server/auth';
import { hashPassword, MIN_PASSWORD } from '@/server/password';
import { nextSessionEpoch } from '@/server/settings';

export async function install(form: FormData) {
  const name = typeof form.get('name') === 'string' ? String(form.get('name')).trim() : '';
  const username = normalizeUsername(typeof form.get('username') === 'string' ? String(form.get('username')) : '');
  const email = typeof form.get('email') === 'string' ? String(form.get('email')).trim().toLowerCase() : '';
  const password = form.get('password');
  const confirmation = form.get('confirmation');

  if (!name || name.length > 100 || !validUsername(username) || !validEmail(email)) redirect('/install?error=details');
  if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 200 || password !== confirmation) {
    redirect('/install?error=password');
  }

  const session = await getSession();
  if (!(await createAccount({ name, username, email }, hashPassword(password)))) redirect('/install?error=complete');
  session.authed = true;
  session.epoch = await nextSessionEpoch();
  await session.save();
  redirect('/studio/');
}
