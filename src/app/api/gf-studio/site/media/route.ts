import { NextResponse } from 'next/server';
import { home } from '@/server/home';
import { MAX_COVER, sniffImage } from '@/server/images';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_COVER) {
    return NextResponse.json({ error: 'A picture can be 5 MB at most' }, { status: 413 });
  }
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_COVER) return NextResponse.json({ error: 'A picture can be 5 MB at most' }, { status: 413 });
  const type = sniffImage(bytes);
  if (!type) return NextResponse.json({ error: 'A picture is a PNG, JPEG or WebP file' }, { status: 415 });
  const id = await home().addMedia(bytes, type);
  return NextResponse.json({ result: { id, url: '/media/' + id } });
}
