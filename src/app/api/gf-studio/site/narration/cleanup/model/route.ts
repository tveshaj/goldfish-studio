import { NextResponse } from 'next/server';
import { acceptClearTerms, cleanupEnabled, cleanupStatus, clearLock, deleteClear, installClear } from '@/server/narration/clear';
import { RecordingError } from '@/server/narration/recordings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function failure(error: unknown) {
  if (error instanceof RecordingError) return NextResponse.json({ error: error.message }, { status: 409 });
  console.error('Clear model operation', error);
  return NextResponse.json({ error: 'The Clear model operation failed. Check the server logs and try again.' }, { status: 500 });
}

export async function GET() {
  try { return NextResponse.json({ result: await cleanupStatus() }); }
  catch (error) { return failure(error); }
}

export async function POST(req: Request) {
  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== 'object' || !('acceptTerms' in body) || typeof body.acceptTerms !== 'string') {
      throw new RecordingError('Explicit acceptance of the Clear license is required.');
    }
    await acceptClearTerms(body.acceptTerms);
    const cancelled = new AbortController();
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: object) => {
          if (!cancelled.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        };
        try {
          const signal = AbortSignal.any([req.signal, cancelled.signal, AbortSignal.timeout(900_000)]);
          await clearLock(() => installClear(signal, send));
          send({ done: true });
        } catch (error) {
          if (!(error instanceof RecordingError)) console.error('Clear setup', error);
          send({ error: error instanceof RecordingError ? error.message : 'Clear setup failed. Check the server logs and try again.' });
        } finally {
          if (!cancelled.signal.aborted) controller.close();
        }
      },
      cancel() { cancelled.abort(); },
    });
    return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
  } catch (error) { return failure(error); }
}

export async function PATCH(req: Request) {
  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== 'object' || !('enabled' in body) || typeof body.enabled !== 'boolean') {
      throw new RecordingError('Choose whether to enable recording cleanup.');
    }
    await cleanupEnabled(body.enabled);
    return NextResponse.json({ result: await cleanupStatus() });
  } catch (error) { return failure(error); }
}

export async function DELETE() {
  try {
    await clearLock(deleteClear);
    return NextResponse.json({ result: await cleanupStatus() });
  } catch (error) { return failure(error); }
}
