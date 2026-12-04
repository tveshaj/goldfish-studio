import { db } from '@/server/db/client';
import { narrationAvailable } from '@/server/narration/available';
import { createRecordingStore } from '@/server/narration/recordings';
import { streamRecording } from '@/server/narration/stream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  if (!narrationAvailable()) return new Response('Not found', { status: 404 });
  return streamRecording(req, createRecordingStore(db()), (await params).id);
}

export const HEAD = GET;
