import { NextResponse } from 'next/server';
import { MAX_COVER } from '@/server/images';
import { gate } from '@/server/mcp/http';
import { linkFor, receive, UploadError } from '@/server/mcp/tools/pictures';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// An upload link's picture: PUT as the body by an app that can read the file, or POSTed from
// the upload page (/upload/<token>) by the writer
async function take(token: string, bytes: () => Promise<Uint8Array | null>) {
  const link = /^[\w-]{20,80}$/.test(token) ? await linkFor(token) : null;
  if (!link) return { status: 404, code: 'not_found' };
  if (link.state !== 'open') return { status: 410, code: link.state === 'used' ? 'upload_used' : 'expired' };
  const b = await bytes();
  if (!b || !b.length) return { status: 400, code: 'missing' };
  try { await receive(link.id, b); } catch (err) {
    if (err instanceof UploadError) return { status: err.code === 'upload_used' ? 410 : 415, code: err.code };
    throw err;
  }
  return { status: 200, code: 'ok' };
}

const tooBig = (req: Request) => Number(req.headers.get('content-length') ?? 0) > MAX_COVER + 64 * 1024;

export async function PUT(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const g = await gate();
  if ('closed' in g) return g.closed;
  if (tooBig(req)) return NextResponse.json({ error: 'image_not_allowed', message: 'A picture can be 5 MB at most.' }, { status: 413 });
  const r = await take((await params).token, async () => new Uint8Array(await req.arrayBuffer()));
  return NextResponse.json(r.code === 'ok' ? { ok: true } : { error: r.code }, { status: r.status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const g = await gate();
  if ('closed' in g) return g.closed;
  const { token } = await params;
  const back = (q: string) => NextResponse.redirect(`${g.base}/upload/${encodeURIComponent(token)}?${q}`, 303);
  if (tooBig(req)) return back('failed=image_not_allowed');
  const r = await take(token, async () => {
    const file = (await req.formData()).get('picture');
    return file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : null;
  });
  if (r.code === 'ok' || r.code === 'upload_used' || r.code === 'expired' || r.code === 'not_found') return back(r.code === 'ok' ? 'done=1' : 'gone=1');
  return back(`failed=${r.code}`);
}
