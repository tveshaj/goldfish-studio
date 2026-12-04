import { NextResponse } from 'next/server';
import { db } from '@/server/db/client';
import { pgTransactionBackend } from '@/server/library/files';
import { LibraryError } from '@/server/library/store';
import { importLibraryZip } from '@/server/library/zip';
import { lockRecordings } from '@/server/narration/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_ZIP = 100 * 1024 * 1024;

export async function POST(req: Request) {
  const declared = req.headers.get('content-length');
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_ZIP)) {
    return NextResponse.json({ error: 'That zip is too large' }, { status: 413 });
  }
  if (!req.body) return NextResponse.json({ error: 'Choose a zip to import' }, { status: 400 });
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_ZIP) {
        await reader.cancel();
        return NextResponse.json({ error: 'That zip is too large' }, { status: 413 });
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = Buffer.concat(chunks, size);
  try {
    const result = await db().begin(async (tx) => {
      await lockRecordings(tx);
      return importLibraryZip(pgTransactionBackend(tx), bytes, tx);
    });
    return NextResponse.json({ result });
  } catch (err) {
    if (err instanceof LibraryError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error('library import', err);
    return NextResponse.json({ error: 'The library could not be reached' }, { status: 500 });
  }
}
