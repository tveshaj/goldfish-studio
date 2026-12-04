import { home } from '@/server/home';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const found = await home().media((await params).id);
  if (!found) return new Response('Not found', { status: 404 });
  return new Response(Buffer.from(found.bytes), {
    headers: {
      'Content-Type': found.type,
      // (a picture is never changed under its name: a new one gets a new name)
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
