import { NextResponse } from 'next/server';
import { publisher } from '@/server/publish';
import type { Panel } from '@/server/publish/store';
import { publishFailure } from '@/server/publish/http';
import { siteInfo } from '@/server/site';
import { startNarrationWorker } from '@/server/narration/runner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY = 8 * 1024 * 1024;

type Params = { params: Promise<{ bookId: string }> };

// (the Search & sharing previews show what the site falls back on)
async function withSite(panel: Panel) {
  const s = await siteInfo();
  return { ...panel, site: { title: s.title, description: s.description, image: s.image, noindex: s.noindex, blockAi: s.blockAi } };
}

export async function GET(_req: Request, { params }: Params) {
  try {
    return NextResponse.json({ result: await withSite(await publisher().panel((await params).bookId)) });
  } catch (err) {
    return publishFailure(err);
  }
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export async function POST(req: Request, { params }: Params) {
  const raw = await req.text();
  if (raw.length > MAX_BODY) return NextResponse.json({ error: 'Too large' }, { status: 413 });
  let body: { details?: unknown; publish?: unknown; unpublish?: unknown; cover?: unknown; acknowledgeNarration?: unknown; passwords?: unknown };
  try { body = JSON.parse(raw) ?? {}; } catch { return NextResponse.json({ error: 'Bad request' }, { status: 400 }); }
  const given = body.details && typeof body.details === 'object' ? (body.details as Record<string, unknown>) : null;
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const details = given && {
    blurb: text(given.blurb), slug: text(given.slug),
    description: text(given.description), shareImage: text(given.shareImage), shareAlt: text(given.shareAlt),
    noindex: typeof given.noindex === 'boolean' ? given.noindex : undefined,
    blockAi: typeof given.blockAi === 'boolean' ? given.blockAi : undefined,
    categories: Array.isArray(given.categories) ? given.categories : undefined,
    tags: Array.isArray(given.tags) ? given.tags : undefined,
  };
  // cover: a picture as base64, null for none, left out to keep what is there
  const cover = typeof body.cover === 'string' ? new Uint8Array(Buffer.from(body.cover, 'base64')) : body.cover === null ? null : undefined;
  // passwords: { [chapter id]: password, or null to make it public }
  const passwords = body.passwords && typeof body.passwords === 'object' && !Array.isArray(body.passwords)
    ? Object.fromEntries(Object.entries(body.passwords as Record<string, unknown>)
      .filter((p): p is [string, string | null] => p[1] === null || typeof p[1] === 'string'))
    : undefined;
  try {
    const result = await publisher().publish((await params).bookId, {
      details: details ?? undefined, publish: strings(body.publish), unpublish: strings(body.unpublish), cover,
      acknowledgeNarration: strings(body.acknowledgeNarration), passwords,
    });
    startNarrationWorker();
    return NextResponse.json({ result: await withSite(result) });
  } catch (err) {
    return publishFailure(err);
  }
}
