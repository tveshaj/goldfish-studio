import { NextResponse } from 'next/server';
import { db } from '@/server/db/client';
import { libName, LibraryError } from '@/server/library/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let input: { bookId?: unknown; instanceId?: unknown; action?: unknown };
  try {
    const raw = await req.text();
    if (raw.length > 2048) return NextResponse.json({ error: 'Too large' }, { status: 413 });
    input = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  try {
    const bookId = libName(input?.bookId);
    const { instanceId, action } = input;
    if (typeof instanceId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(instanceId) ||
        typeof action !== 'string' || !['enter', 'renew', 'leave'].includes(action)) {
      return NextResponse.json({ error: 'Invalid presence request' }, { status: 400 });
    }
    const sql = db();
    const other = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended('goldfish-editor-presence', 0))`;
      await tx`delete from editor_presence where expires_at <= now()`;
      if (action === 'leave') {
        await tx`delete from editor_presence where book_id = ${bookId} and instance_id = ${instanceId}`;
        return false;
      }
      const rows = await tx`select 1 from editor_presence where book_id = ${bookId} and instance_id <> ${instanceId} limit 1`;
      await tx`
        insert into editor_presence (book_id, instance_id, expires_at)
        values (${bookId}, ${instanceId}, now() + interval '90 seconds')
        on conflict (book_id, instance_id) do update set expires_at = excluded.expires_at`;
      return rows.length > 0;
    });
    return NextResponse.json({ other });
  } catch (err) {
    if (err instanceof LibraryError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error('editor presence', err);
    return NextResponse.json({ error: 'Could not check whether this item is open elsewhere.' }, { status: 500 });
  }
}
