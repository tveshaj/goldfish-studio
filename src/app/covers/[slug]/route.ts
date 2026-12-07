import { movedResponse } from '@/server/moved';
import { getCover } from '@/server/publish';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const cover = await getCover(slug);
  if (!cover) return movedResponse(`/covers/${slug}`);
  return new Response(Buffer.from(cover.bytes), {
    headers: {
      'Content-Type': cover.type,
      // (the address carries the cover's version, so a new cover is a new address)
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
