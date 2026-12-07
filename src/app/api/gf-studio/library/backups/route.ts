import { NextResponse } from 'next/server';
import brand from '@/brand.json';
import { db } from '@/server/db/client';
import { LibraryError } from '@/server/library/store';
import { createNarrationBackup } from '@/server/library/zip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function backupId(req: Request): number | null {
  const value = new URL(req.url).searchParams.get('id');
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id <= 2147483647 ? id : null;
}

export async function GET(req: Request) {
  const sql = db();
  if (!new URL(req.url).searchParams.has('id')) {
    const rows = await sql`select id, size, created_at from backups order by created_at desc, id desc`;
    return NextResponse.json({ result: rows.map((r) => ({ id: r.id, size: r.size, createdAt: r.created_at })) });
  }
  const id = backupId(req);
  if (id === null) return NextResponse.json({ error: 'Invalid backup' }, { status: 400 });
  const [row] = await sql`select zip from backups where id = ${id}`;
  if (!row) return NextResponse.json({ error: 'Backup not found' }, { status: 404 });
  return new Response(Buffer.from(row.zip), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${brand.name.toLowerCase().replace(/\s+/g, '-')}-backup-${id}.zip"`,
      'Cache-Control': 'no-store',
    },
  });
}

export async function POST() {
  try {
    await createNarrationBackup(db());
    return NextResponse.json({ result: true });
  } catch (error) {
    if (error instanceof LibraryError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}

export async function DELETE(req: Request) {
  const id = backupId(req);
  if (id === null) return NextResponse.json({ error: 'Invalid backup' }, { status: 400 });
  const [row] = await db()`delete from backups where id = ${id} returning id`;
  if (!row) return NextResponse.json({ error: 'Backup not found' }, { status: 404 });
  return NextResponse.json({ result: true });
}
