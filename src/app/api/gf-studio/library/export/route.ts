import brand from '@/brand.json';
import { db } from '@/server/db/client';
import { LibraryError } from '@/server/library/store';
import { exportLibraryZip } from '@/server/library/zip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  let zip: Uint8Array;
  try { ({ zip } = await exportLibraryZip(db(), true)); }
  catch (error) {
    if (error instanceof LibraryError) return new Response(error.message, { status: 400 });
    throw error;
  }
  const day = new Date().toISOString().slice(0, 10);
  return new Response(Buffer.from(zip), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${brand.name} Library ${day}.zip"`,
      'Cache-Control': 'no-store',
    },
  });
}
