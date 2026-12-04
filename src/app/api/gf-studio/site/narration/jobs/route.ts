import { NextResponse } from 'next/server';
import { db } from '@/server/db/client';
import { createJobStore } from '@/server/narration/jobs';
import { RecordingError } from '@/server/narration/recordings';
import { kickNarrationWorker, startNarrationWorker } from '@/server/narration/runner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function target(req: Request) {
  const params = new URL(req.url).searchParams;
  const bookId = params.get('book');
  const chapterId = params.get('chapter');
  if (!bookId || bookId.length > 200 || chapterId === null || chapterId.length > 200) {
    throw new RecordingError('Choose a published article or chapter.');
  }
  return { bookId, chapterId };
}

function failure(error: unknown) {
  if (error instanceof RecordingError) return NextResponse.json({ error: error.message }, { status: 400 });
  console.error('narration jobs', error);
  return NextResponse.json({ error: 'The narration job could not be updated.' }, { status: 500 });
}

export async function GET(req: Request) {
  try {
    const { bookId, chapterId } = target(req);
    return NextResponse.json({ result: await createJobStore(db()).get(bookId, chapterId) });
  } catch (error) { return failure(error); }
}

export async function POST(req: Request) {
  try {
    const { bookId, chapterId } = target(req);
    const body: unknown = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) || !('generation' in body) ||
      typeof body.generation !== 'string' || !uuid.test(body.generation) ||
      !('pendingId' in body) || (body.pendingId !== null && (typeof body.pendingId !== 'string' || !uuid.test(body.pendingId)))) {
      throw new RecordingError('Choose a published text and confirm the recording waiting for review.');
    }
    const result = await createJobStore(db()).queue(bookId, chapterId, body.generation, body.pendingId);
    startNarrationWorker();
    void kickNarrationWorker();
    return NextResponse.json({ result });
  } catch (error) { return failure(error); }
}

export async function DELETE(req: Request) {
  try {
    const { bookId, chapterId } = target(req);
    const id = new URL(req.url).searchParams.get('id');
    if (!id || !uuid.test(id)) throw new RecordingError('Choose a narration job.');
    await createJobStore(db()).cancel(bookId, chapterId, id);
    return NextResponse.json({ result: true });
  } catch (error) { return failure(error); }
}
