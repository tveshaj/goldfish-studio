import { permanentRedirect } from 'next/navigation';
import { db } from '@/server/db/client';
import { createRedirects } from '@/server/redirects';

export const redirects = () => createRedirects(db());

// for a page with nothing at its address: on to where it went, if it went anywhere
export async function redirectIfMoved(path: string): Promise<void> {
  const to = await redirects().follow(path);
  if (to) permanentRedirect(to);
}

// the same for a route that answers with a file
export async function movedResponse(path: string): Promise<Response> {
  const to = await redirects().follow(path);
  return to ? new Response(null, { status: 308, headers: { Location: to } }) : new Response('Not found', { status: 404 });
}
