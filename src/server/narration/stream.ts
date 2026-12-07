import type { createRecordingStore } from './recordings';

type Store = Pick<ReturnType<typeof createRecordingStore>, 'publicInfo' | 'publicChunk'>;
type Range = { start: number; end: number } | 'unsatisfiable' | null;
const CHUNK = 1024 * 1024;

export function byteRange(header: string | null, size: number): Range {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ((first !== null && !Number.isSafeInteger(first)) || (last !== null && !Number.isSafeInteger(last))) return 'unsatisfiable';
  if (first === null) {
    if (last === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - last!), end: size - 1 };
  }
  if (first >= size || (last !== null && last < first)) return 'unsatisfiable';
  return { start: first, end: Math.min(last ?? size - 1, size - 1) };
}

export async function streamRecording(req: Request, store: Store, id: string): Promise<Response> {
  const info = await store.publicInfo(id);
  if (!info) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const range = req.headers.has('if-range') ? null : byteRange(req.headers.get('range'), info.size);
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Content-Type': info.type,
    'X-Content-Type-Options': 'nosniff',
  });
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${info.size}`);
    return new Response(null, { status: 416, headers });
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? info.size - 1;
  headers.set('Content-Length', String(end - start + 1));
  if (range) headers.set('Content-Range', `bytes ${start}-${end}/${info.size}`);
  if (req.method === 'HEAD') return new Response(null, { status: range ? 206 : 200, headers });
  let position = start;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (position > end) { controller.close(); return; }
      const length = Math.min(CHUNK, end - position + 1);
      try {
        const bytes = await store.publicChunk(id, position, length);
        if (cancelled) return;
        if (!bytes) { controller.close(); return; }
        if (bytes.length !== length) throw new Error('The recording has an unexpected length.');
        position += bytes.length;
        controller.enqueue(bytes);
      } catch (error) {
        if (!cancelled) controller.error(error);
      }
    },
    cancel() { cancelled = true; },
  });
  return new Response(body, { status: range ? 206 : 200, headers });
}
