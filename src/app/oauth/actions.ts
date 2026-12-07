'use server';

import { redirect } from 'next/navigation';
import { isWriter } from '@/server/auth';
import { gate } from '@/server/mcp/http';
import { decide, OAuthError } from '@/server/mcp/oauth';

// The writer's answer on a sign-in page. Server actions refuse other origins, and only
// the signed-in writer can answer.
export async function decideAction(form: FormData) {
  const g = await gate();
  if ('closed' in g || !(await isWriter())) redirect('/oauth/authorize?error=session');
  let to: string;
  try {
    const result = await decide(form.get('consent'), form.get('decision') === 'allow', form.get('access'), g.base);
    to = result.kind === 'redirect'
      ? result.to
      : `/oauth/device/verify?done=${result.approved ? 'approved' : 'denied'}&app=${encodeURIComponent(result.clientName)}`;
  } catch (err) {
    if (err instanceof OAuthError) redirect('/oauth/authorize?error=expired');
    throw err;
  }
  redirect(to);
}
