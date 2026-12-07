import { NextResponse } from 'next/server';
import { db } from '@/server/db/client';
import { library } from '@/server/library';
import { pgTransactionBackend } from '@/server/library/files';
import { ArticleConversionRequiredError, createLibrary, LibraryError } from '@/server/library/store';
import { redirects } from '@/server/moved';
import { lockRecordings, narrationSettings } from '@/server/narration/settings';
import { pathOf } from '@/server/publish';
import { appEditedChapters, appMetaChanges, keepAppMeta, noteMerge } from '@/server/mcp/notices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY = 8 * 1024 * 1024;

type Args = unknown[];

// The storage half of NEO's window.neo, and nothing else
const METHODS: Record<string, (a: Args) => Promise<unknown>> = {
  readLibrary: () => library().readLibrary(),
  writeLibrary: (a) => library().writeLibrary(a[0]),
  createBook: (a) => library().createBook(a[0]),
  duplicateBook: (a) => library().duplicateBook(a[0], a[1]),
  listBooks: () => library().listBooks(),
  readBookMeta: (a) => library().readBookMeta(a[0]),
  readBookMetas: (a) => library().readBookMetas(a[0]),
  readBookBundle: (a) => library().readBookBundle(a[0]),
  // (a title or cover an app changed while the item was open stays, unless the writer changed it too;
  // the connector's lookups never stand in the way of the writer's own save)
  writeBookMeta: async (a) => {
    if (typeof a[0] === 'string' && a[1] && typeof a[1] === 'object' && !Array.isArray(a[1])) {
      const changes = await appMetaChanges(a[0]).catch(() => new Map());
      if (changes.size) {
        const disk = (await library().readBookMeta(a[0]).catch(() => null)) as Record<string, unknown> | null;
        if (disk) keepAppMeta(a[1] as Record<string, unknown>, disk, changes);
      }
    }
    return library().writeBookMeta(a[0], a[1], a[2]);
  },
  deleteBook: async (a) => db().begin(async (tx) => {
    if (typeof a[0] !== 'string') throw new LibraryError('Choose an item to delete.');
    const bookId = a[0];
    await lockRecordings(tx);
    // (narration off means no recordings: any left behind go with the item, unasked)
    if ((await narrationSettings(tx)).enabled) {
      const rows = await tx`select id::text as id from narration_recordings where book_id = ${bookId} order by id`;
      const acknowledged = Array.isArray(a[1]) && a[1].every((id) => typeof id === 'string') ? [...a[1]].sort() : [];
      if (JSON.stringify(rows.map((row) => row.id)) !== JSON.stringify(acknowledged)) {
        throw new LibraryError('The recordings changed. Open the item and try deleting it again.');
      }
    }
    const [pub] = await tx`select type, slug from publications where book_id = ${bookId}`;
    const former = pub ? await tx`select from_path from redirects where book_id = ${bookId}` : [];
    const addresses = pub ? [pathOf({ type: pub.type, slug: pub.slug }), ...former.map((r) => r.from_path)] : [];
    const gone = await createLibrary(pgTransactionBackend(tx)).deleteBook(bookId, addresses);
    if (gone) {
      await tx`delete from narration_recordings where book_id = ${bookId}`;
      await tx`delete from narration_jobs where book_id = ${bookId}`;
      await tx`delete from publications where book_id = ${bookId}`;
      await tx`delete from tags t where not exists (select 1 from publication_tags p where p.tag_id = t.id)`;
    }
    return gone;
  }),
  listDeleted: () => library().listDeleted(),
  restoreBook: (a) => library().restoreBook(a[0]),
  purgeDeleted: async (a) => {
    const item = (await library().listDeleted()).find((d) => d.name === a[0]);
    const gone = await library().purgeDeleted(a[0]);
    if (gone && item) await redirects().forget(item.addresses);
    return gone;
  },
  chapterStamps: (a) => library().chapterStamps(a[0]),
  // the stamps, and which chapters an app edited lately (web-bridge.js keeps theirs while typed in)
  chapterStampsSeen: async (a) => {
    const [stamps, byApp] = await Promise.all([library().chapterStamps(a[0]), typeof a[0] === 'string' ? appEditedChapters(a[0]).catch((): string[] => []) : []]);
    return { stamps, byApp };
  },
  readChapter: (a) => library().readChapter(a[0], a[1]),
  // a save that crossed an app's edit is merged; what was set aside is the app's to hear about
  // (only an app's edit is merged with; another device's change keeps NEO's own handling)
  writeChapter: async (a) => {
    const byApp = typeof a[0] === 'string' && typeof a[1] === 'string' && typeof a[3] === 'string'
      ? (await appEditedChapters(a[0]).catch((): string[] => [])).includes(a[1]) : false;
    const r = await library().writeChapter(a[0], a[1], a[2], a[3], { merge: byApp });
    if (r && typeof r === 'object' && 'merged' in r) {
      const displaced = r.displaced ?? [];
      if (displaced.length && typeof a[0] === 'string' && typeof a[1] === 'string') await noteMerge(a[0], a[1], displaced).catch((err) => console.error('mcp merge notice', err));
      return { merged: r.merged };
    }
    return r;
  },
  deleteChapter: (a) => library().deleteChapter(a[0], a[1]),
  readAux: (a) => library().readAux(a[0], a[1]),
  writeAux: (a) => library().writeAux(a[0], a[1], a[2], a[3]),
  snapshotList: (a) => library().snapshotList(a[0]),
  snapshotRead: (a) => library().snapshotRead(a[0], a[1], a[2]),
  snapshotWrite: (a) => library().snapshotWrite(a[0], a[1], a[2], a[3]),
  snapshotRemove: (a) => library().snapshotRemove(a[0], a[1]),
  readJSON: (a) => library().readJSON(a[0], a[1], a[2]),
  writeJSON: (a) => library().writeJSON(a[0], a[1], a[2]),
  removeCover: (a) => library().removeCover(a[0]),
  keepInDarlings: (a) => library().keepInDarlings(a[0], a[1], a[2]),
  readCover: async (a) => {
    const c = await library().readCover(a[0], a[1]);
    return c ? { base64: Buffer.from(c.bytes).toString('base64'), mime: c.mime, ext: c.ext } : null;
  },
  logError: async (a) => {
    await db()`insert into error_log (message) values (${String(a[0]).replace(/\u0000/g, '').slice(0, 10000)})`;
    return true;
  },
};

export async function POST(req: Request) {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) {
    return NextResponse.json({ error: 'Too large' }, { status: 413 });
  }
  const raw = await req.text();
  if (raw.length > MAX_BODY) return NextResponse.json({ error: 'Too large' }, { status: 413 });
  let call: { method?: unknown; args?: unknown };
  try { call = JSON.parse(raw); } catch { return NextResponse.json({ error: 'Bad request' }, { status: 400 }); }
  const { method, args } = call ?? {};
  if (typeof method !== 'string' || !Object.hasOwn(METHODS, method) || !Array.isArray(args)) {
    return NextResponse.json({ error: 'Unknown method' }, { status: 400 });
  }
  try {
    const result = await METHODS[method](args);
    return NextResponse.json({ result: result ?? null });
  } catch (err) {
    if (err instanceof ArticleConversionRequiredError) {
      return NextResponse.json({ error: err.message }, { status: 503, headers: { 'X-Goldfish-Error': 'article-conversion' } });
    }
    if (err instanceof LibraryError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error('library rpc', method, err);
    return NextResponse.json({ error: 'The library could not be reached' }, { status: 500 });
  }
}
