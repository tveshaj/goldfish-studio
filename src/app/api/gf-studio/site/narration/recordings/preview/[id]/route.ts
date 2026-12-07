import { db } from '@/server/db/client';
import { createRecordingStore } from '@/server/narration/recordings';
import { streamRecording } from '@/server/narration/stream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const store = createRecordingStore(db());
  return streamRecording(req, { publicInfo: store.previewInfo, publicChunk: store.previewChunk }, (await params).id);
}

export const HEAD = GET;
