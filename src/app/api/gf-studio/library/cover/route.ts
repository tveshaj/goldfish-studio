import { NextResponse } from 'next/server';
import { MAX_COVER, sniffImage } from '@/server/images';
import { library } from '@/server/library';
import { LibraryError } from '@/server/library/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export async function POST(req: Request) {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_COVER) {
    return NextResponse.json({ error: 'A cover can be 5 MB at most' }, { status: 413 });
  }
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_COVER) return NextResponse.json({ error: 'A cover can be 5 MB at most' }, { status: 413 });
  const type = sniffImage(bytes);
  if (!type) return NextResponse.json({ error: 'A cover is a PNG, JPEG or WebP picture' }, { status: 415 });
  try {
    const fname = await library().setCover(new URL(req.url).searchParams.get('book'), EXT[type], bytes);
    return NextResponse.json({ result: fname });
  } catch (err) {
    if (err instanceof LibraryError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error('cover', err);
    return NextResponse.json({ error: 'The library could not be reached' }, { status: 500 });
  }
}
