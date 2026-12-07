import { db } from '@/server/db/client';
import { createCleanupStore } from '@/server/narration/cleanup';
import { streamRecording } from '@/server/narration/stream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const store = createCleanupStore(db());
  return streamRecording(req, { publicInfo: store.previewInfo, publicChunk: store.previewChunk }, (await params).id);
}

export const HEAD = GET;
