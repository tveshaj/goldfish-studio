import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isWriter } from '@/server/auth';

// The studio's session cookie is SameSite=Strict, so it is not sent when another site
// (claude.ai, chatgpt.com) sends the writer here. Reloading once from this page makes the
// visit same-site and the cookie comes along; only then is it worth asking to sign in.
export async function requireWriter(path: string, query: Record<string, string | undefined>): Promise<null | 'bounce'> {
  if (await isWriter()) return null;
  const site = (await headers()).get('sec-fetch-site');
  if (site === 'cross-site' && query.gf !== '1') return 'bounce';
  const q = new URLSearchParams(Object.entries(query).filter(([k, v]) => k !== 'gf' && typeof v === 'string') as [string, string][]);
  redirect(`/login?next=${encodeURIComponent(`${path}${q.size ? '?' + q : ''}`)}`);
}

export function Bounce({ path, query }: { path: string; query: Record<string, string | undefined> }) {
  const q = new URLSearchParams(Object.entries(query).filter(([, v]) => typeof v === 'string') as [string, string][]);
  q.set('gf', '1');
  const to = `${path}?${q}`;
  return (
    <>
      <meta httpEquiv="refresh" content={`0;url=${to}`} />
      <p className="gs-oauth-hint">Opening your studio… <a href={to}>Continue</a></p>
    </>
  );
}
