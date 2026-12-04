import { NextResponse } from 'next/server';
import { db } from '@/server/db/client';
import { assetsStatus, deleteAssets, deleteModel, downloadAssets, downloadModel, KOKORO, KOKORO_ASSETS, modelDirectory, modelStatus } from '@/server/narration/model';
import { lockRecordings, locked, setNarrationSetting } from '@/server/narration/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const [model, assets] = await Promise.all([modelStatus(), assetsStatus()]);
  const state = model.state === 'downloaded' && !assets.ready ? 'incomplete' : model.state;
  return NextResponse.json({ result: {
    state, size: model.size + assets.size, partialSize: model.partialSize,
    version: KOKORO.version, expectedSize: KOKORO.bytes + KOKORO_ASSETS.reduce((total, asset) => total + asset.bytes, 0),
  } });
}

export async function POST(req: Request) {
  const encoder = new TextEncoder();
  const cancelled = new AbortController();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: object) => controller.enqueue(encoder.encode(JSON.stringify(data) + '\n'));
      try {
        await locked(async () => {
          const directory = modelDirectory();
          const signal = AbortSignal.any([req.signal, cancelled.signal, AbortSignal.timeout(600_000)]);
          if ((await modelStatus(directory)).state !== 'downloaded') {
            await downloadModel(directory, KOKORO, (bytes) => send({ bytes }), signal);
          }
          send({ bytes: KOKORO.bytes });
          await downloadAssets(directory, (bytes) => send({ bytes: KOKORO.bytes + bytes }), signal);
        });
        if (!cancelled.signal.aborted) send({ done: true });
      } catch (error) {
        if (!cancelled.signal.aborted) send({ error: error instanceof Error ? error.message : 'Model download failed.' });
      } finally {
        if (!cancelled.signal.aborted) controller.close();
      }
    },
    cancel() { cancelled.abort(); },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
}

export async function DELETE() {
  try {
    await locked(async (tx) => {
      await setNarrationSetting(db(), 'narration_ai_enabled', false);
      await lockRecordings(tx);
      await tx`delete from narration_jobs`;
      await deleteModel();
      await deleteAssets();
    });
    return NextResponse.json({ result: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not delete the model.' }, { status: 409 });
  }
}
