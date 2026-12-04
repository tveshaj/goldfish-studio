import { notFound } from 'next/navigation';
import { redirectIfMoved } from '@/server/moved';

export const dynamic = 'force-dynamic';

// any address with no page of its own: a redirect may start from it (Site → Redirects)
export default async function Elsewhere({ params }: { params: Promise<{ path: string[] }> }) {
  await redirectIfMoved('/' + (await params).path.join('/'));
  notFound();
}
