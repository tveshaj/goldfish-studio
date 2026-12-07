import { NextResponse } from 'next/server';
import { db } from '@/server/db/client';
import { compressRecording, readRecording } from '@/server/narration/audio';
import { createRecordingStore, RecordingError } from '@/server/narration/recordings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
  console.error('narration recordings', error);
  return NextResponse.json({ error: 'The recording could not be saved.' }, { status: 500 });
}

export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    if (params.get('forDeletion') === '1') {
      const bookId = params.get('book');
      if (!bookId || bookId.length > 200) throw new RecordingError('Choose an item to delete.');
      const rows = await db()`select id::text as id from narration_recordings where book_id = ${bookId} order by id`;
      return NextResponse.json({ result: rows.map((row) => row.id) });
    }
    const { bookId, chapterId } = target(req);
    return NextResponse.json({ result: await createRecordingStore(db()).list(bookId, chapterId) });
  } catch (error) { return failure(error); }
}

export async function POST(req: Request) {
  try {
    const { bookId, chapterId } = target(req);
    const params = new URL(req.url).searchParams;
    const generation = params.get('generation');
    const selected = params.get('quality') ?? '48';
    const quality = selected === '32' ? 32 : selected === '48' ? 48 : selected === '64' ? 64 : null;
    if (quality === null) throw new RecordingError('Choose a supported recording quality.');
    if (!generation || generation.length > 100) throw new RecordingError('The published text could not be identified.');
    const store = createRecordingStore(db());
    await store.checkSnapshot(bookId, chapterId, generation);
    const bytes = await db().begin(async (tx) => {
      const [lock] = await tx`select pg_try_advisory_xact_lock(1320598572, 3) as acquired`;
      if (!lock.acquired) throw new RecordingError('Another recording is being processed. Try again when it finishes.');
      const input = await readRecording(req);
      return compressRecording(input, req.signal, quality);
    });
    return NextResponse.json({ result: await store.stage(bookId, chapterId, generation, 'uploaded', 'audio/mpeg', bytes) });
  } catch (error) { return failure(error); }
}

export async function PUT(req: Request) {
  try {
    const { bookId, chapterId } = target(req);
    const id = new URL(req.url).searchParams.get('id');
    if (!id || id.length > 100) throw new RecordingError('Choose a recording to publish.');
    return NextResponse.json({ result: await createRecordingStore(db()).publish(bookId, chapterId, id) });
  } catch (error) { return failure(error); }
}

export async function PATCH(req: Request) {
  try {
    const { bookId, chapterId } = target(req);
    const params = new URL(req.url).searchParams;
    const id = params.get('id');
    const generation = params.get('generation');
    if (!id || id.length > 100 || !generation || generation.length > 100) throw new RecordingError('Choose a recording and published text.');
    await createRecordingStore(db()).attach(bookId, chapterId, id, generation);
    return NextResponse.json({ result: true });
  } catch (error) { return failure(error); }
}

export async function DELETE(req: Request) {
  try {
    const { bookId, chapterId } = target(req);
    const id = new URL(req.url).searchParams.get('id');
    if (!id || id.length > 100) throw new RecordingError('Choose a recording to delete.');
    await createRecordingStore(db()).remove(bookId, chapterId, id);
    return NextResponse.json({ result: true });
  } catch (error) { return failure(error); }
}
