import { NextResponse } from 'next/server';
import { db } from '@/server/db/client';
import { mcpEnabled } from '@/server/mcp/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// What apps edited in the open book since the editor last looked (editor-host.js, collab):
// the editor looks again now, and says which app is at work where
export async function GET(req: Request) {
  if (!(await mcpEnabled())) return NextResponse.json({ result: { enabled: false, recent: false, edits: [] } });
  const q = new URL(req.url).searchParams;
  const book = q.get('book') ?? '';
  const since = new Date(q.get('since') ?? '');
  if (!book || book.length > 200 || Number.isNaN(since.getTime())) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const rows = await db()`select client_name, chapter_id, summary, at from mcp_audit
    where item_id = ${book} and kind = 'edit' and outcome = 'ok' and at > ${since} order by at desc limit 20`;
  const [recent] = await db()`select exists (select 1 from mcp_audit where item_id = ${book} and kind = 'edit' and at > now() - interval '10 minutes') as yes`;
  return NextResponse.json({
    result: {
      enabled: true,
      recent: !!recent.yes,
      edits: rows.map((r) => ({
        app: r.client_name as string, chapterId: r.chapter_id as string | null,
        where: String(r.summary).split(' › ')[1]?.replace(/^Chapter/, 'chapter') ?? 'this book',
        at: (r.at as Date).toISOString(),
      })),
    },
  });
}
