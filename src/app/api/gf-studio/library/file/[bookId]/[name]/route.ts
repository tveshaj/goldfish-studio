import { library } from '@/server/library';
import { LibraryError } from '@/server/library/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A book's cover picture, at the address NEO builds from libraryPath()
export async function GET(_req: Request, { params }: { params: Promise<{ bookId: string; name: string }> }) {
  const { bookId, name } = await params;
  try {
    const cover = await library().readCover(bookId, name);
    if (!cover) return new Response('Not found', { status: 404 });
    return new Response(Buffer.from(cover.bytes), {
      headers: {
        'Content-Type': cover.mime,
        // a cover's name carries its timestamp: the same name is the same picture
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    if (err instanceof LibraryError) return new Response('Not found', { status: 404 });
    throw err;
  }
}
