import { NextResponse } from 'next/server';
import { db } from '@/server/db/client';
import { createCleanupStore } from '@/server/narration/cleanup';
import { cleanRecording, clearLock } from '@/server/narration/clear';
import { RecordingError } from '@/server/narration/recordings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function target(req: Request) {
  const params = new URL(req.url).searchParams;
  const book = params.get('book');
  const chapter = params.get('chapter');
  const id = params.get('id');
  if (!book || book.length > 200 || chapter === null || chapter.length > 200) throw new RecordingError('Choose a published article or chapter.');
  return { book, chapter, id };
}

function failure(error: unknown) {
  if (error instanceof RecordingError) return NextResponse.json({ error: error.message }, { status: 409 });
  console.error('recording cleanup', error);
  return NextResponse.json({ error: 'Recording cleanup failed. Your original recording is unchanged.' }, { status: 500 });
}

export async function GET(req: Request) {
  try {
    const { book, chapter } = target(req);
    return NextResponse.json({ result: await createCleanupStore(db()).list(book, chapter) });
  } catch (error) { return failure(error); }
}

export async function POST(req: Request) {
  try {
    const { book, chapter, id } = target(req);
    if (!id || id.length > 100) throw new RecordingError('Choose an uploaded recording to clean.');
    const device = req.headers.get('x-goldfish-device-id');
    if (!device || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(device)) throw new RecordingError('A browser device identifier is required for Clear licensing.');
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(900_000)]);
    const store = createCleanupStore(db());
    const candidate = await clearLock(async () => {
      const source = await store.source(book, chapter, id);
      const bytes = await cleanRecording(source.bytes, device, signal);
      signal.throwIfAborted();
      return store.stage(book, chapter, id, source.generation, source.pendingId, bytes, source.epoch);
    });
    return NextResponse.json({ result: candidate });
  } catch (error) { return failure(error); }
}

export async function PUT(req: Request) {
  try {
    const { book, chapter, id } = target(req);
    if (!id || id.length > 100) throw new RecordingError('Choose a cleaned recording to keep.');
    await createCleanupStore(db()).accept(book, chapter, id);
    return NextResponse.json({ result: true });
  } catch (error) { return failure(error); }
}

export async function DELETE(req: Request) {
  try {
    const { book, chapter, id } = target(req);
    if (!id || id.length > 100) throw new RecordingError('Choose a cleaned recording to discard.');
    await createCleanupStore(db()).discard(book, chapter, id);
    return NextResponse.json({ result: true });
  } catch (error) { return failure(error); }
}
