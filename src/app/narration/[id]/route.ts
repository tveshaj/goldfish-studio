import { db } from '@/server/db/client';
import { narrationAvailable } from '@/server/narration/available';
import { createRecordingStore } from '@/server/narration/recordings';
import { streamRecording } from '@/server/narration/stream';
import { narrationOpens } from '@/server/publish';
import { readerAccess } from '@/server/publish/access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  if (!narrationAvailable()) return new Response('Not found', { status: 404 });
  const { id } = await params;
  // (a private chapter's recording is heard only by those who unlocked it)
  if (!(await narrationOpens(id, await readerAccess()))) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return streamRecording(req, createRecordingStore(db()), id);
}

export const HEAD = GET;
