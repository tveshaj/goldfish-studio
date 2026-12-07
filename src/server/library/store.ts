import type { Backend, Files } from './files';
import { COUNTERS, nextItemId, parseItemId, validCounters } from './item-ids.mjs';
import { mergeChapter } from './merge';

// NEO's disk rules (vendor/neo/main.js, the "IPC" section), kept on rows
// instead of files. The window's saves depend on every answer here being
// the one the desktop gives.

export class LibraryError extends Error {}
export class ArticleConversionRequiredError extends LibraryError {}

type Json = Record<string, unknown>;

const LIBRARY = 'library.json';
const RETIRED_ARTICLES = 'goldfish-retired-article-ids.json';
const DELETED = 'Deleted Books';
const COVER_EXTS = ['png', 'jpg', 'jpeg', 'webp'];
const COVER_FILE = /^(cover|art)-\d+\.(png|jpg|webp)$/;
const OWN_COVER = /^cover-\d+\./;
const SNAPSHOT_NAME = /^[A-Za-z0-9-]+$/;
const SNAPSHOT_FILE = /^[\w-][\w.-]*\.(html|json)$/;

// one plain name inside the library: ".", ".." and separators never get in
export function libName(name: unknown): string {
  if (typeof name !== 'string' || !name || name.length > 200 || name === '.' || name === '..' || /[\\/\0]/.test(name)) {
    throw new LibraryError('Invalid library name');
  }
  return name;
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new LibraryError(`${what} must be text`);
  return value;
}

// the stored copy is not what this device last knew, is not already the new
// text, and holds words: another device wrote it since
export function chapterDiverged(cur: string, expected: string, html: string): boolean {
  if (cur === expected || cur === html) return false;
  return cur.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim() !== '';
}

const parse = (s: string | null | undefined): unknown => {
  if (typeof s !== 'string') return undefined;
  let v: unknown;
  try { v = JSON.parse(s); } catch { return undefined; }
  // a book kept before the studio was named Goldfish has its marks under the old name
  if (v && typeof v === 'object' && !Array.isArray(v) && 'sunheri' in v && !('goldfish' in v)) {
    const { sunheri, ...rest } = v as Json;
    v = { ...rest, goldfish: sunheri };
  }
  return v;
};
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const bookPath = (bookId: unknown, ...rest: string[]) => [libName(bookId), ...rest].join('/');
const isArticleId = (id: string) => id.startsWith('article-');
const metaFile = (id: string) => isArticleId(id) ? 'article.json' : 'book.json';
const metaPath = (id: unknown) => {
  const name = libName(id);
  return bookPath(name, metaFile(name));
};
async function newBookId(f: Files, date: Date, article: boolean): Promise<string> {
  const row = await f.read(COUNTERS);
  if (!row && ((await f.list('book-')).length || (await f.list('article-')).length ||
      (await f.list(`${DELETED}/`)).length || [...await retiredArticleIds(f)].some((id) => parseItemId(id)))) {
    throw new LibraryError('Item ID counter is missing; convert or recover the library before creating an item');
  }
  const counters: unknown = row ? parse(row.content) : {};
  if (!validCounters(counters)) throw new LibraryError('Item ID counter could not be read');
  const id = nextItemId(counters, date, article ? 'article' : 'book');
  const other = (article ? 'book-' : 'article-') + id.slice(id.indexOf('-') + 1);
  if ((await f.list(id + '/')).length || (await f.list(other + '/')).length ||
      (await f.list(`${DELETED}/${id}/`)).length || (await f.list(`${DELETED}/${other}/`)).length ||
      (await f.list(`${DELETED}/${id}-`)).length || (await f.list(`${DELETED}/${other}-`)).length) {
    throw new LibraryError('Item ID counter conflicts with an existing item');
  }
  await f.write(COUNTERS, JSON.stringify(counters));
  return id;
}

// a JSON read falls back on .bak, the last version that read whole
async function readJSONFile(f: Files, path: string, fallback: unknown, validate?: (value: unknown) => void): Promise<unknown> {
  const main = parse((await f.read(path))?.content);
  if (main !== undefined) {
    validate?.(main);
    return main;
  }
  const spare = parse((await f.read(path + '.bak'))?.content);
  if (spare === undefined) return fallback;
  validate?.(spare);
  await f.write(path, JSON.stringify(spare, null, 2));
  return spare;
}

async function writeJSONFile(f: Files, path: string, data: unknown): Promise<void> {
  const old = (await f.read(path))?.content;
  if (parse(old) !== undefined) await f.write(path + '.bak', old as string);
  await f.write(path, JSON.stringify(data, null, 2));
}

async function bookIds(f: Files): Promise<string[]> {
  const ids = new Set<string>();
  for (const prefix of ['book-', 'article-']) {
    for (const { path } of await f.list(prefix)) {
      const end = path.indexOf('/');
      if (end > 0) ids.add(path.slice(0, end));
    }
  }
  return [...ids].sort();
}

const seedLibrary = (ids: string[]): Json => ({
  authorName: '', penNames: [], firstRunDone: ids.length > 0, pageTheme: 'night',
  shelves: [{ id: 'shelf-1', name: 'Works in Progress', bookIds: ids }],
});

async function retiredArticleIds(f: Files): Promise<Set<string>> {
  const marker = await f.read(RETIRED_ARTICLES);
  if (!marker) return new Set();
  const ids = parse(marker.content);
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
    throw new Error('Retired article IDs could not be read');
  }
  return new Set(ids);
}

async function rejectRetiredItem(f: Files, id: string): Promise<void> {
  if ((await retiredArticleIds(f)).has(id)) {
    throw new ArticleConversionRequiredError('This item ID was retired during conversion; refresh before saving');
  }
}

function rejectUnconvertedMeta(id: string, value: unknown): void {
  if (!id.startsWith('book-') || !isObject(value)) return;
  if ((isObject(value.goldfish) && value.goldfish.type === 'post') ||
      (isObject(value.sunheri) && value.sunheri.type === 'post')) {
    throw new ArticleConversionRequiredError('This item has old post metadata; run article conversion before opening or saving it');
  }
}

// stored metadata as the window is given it: under its own id, an article marked as one
function asItemMeta(bookId: string, meta: Json): Json {
  meta.id = bookId;
  if (isArticleId(bookId)) meta.goldfish = { ...(isObject(meta.goldfish) ? meta.goldfish : {}), type: 'article' };
  return meta;
}

async function readBookMeta(f: Files, bookId: string): Promise<Json | null> {
  await rejectRetiredItem(f, bookId);
  const path = metaPath(bookId);
  const meta = await readJSONFile(f, path, null, (value) => rejectUnconvertedMeta(bookId, value));
  if (isObject(meta)) return asItemMeta(bookId, meta);
  // Metadata gone for good: the item comes back from its chapters
  const dir = bookPath(bookId, 'chapters') + '/';
  const order = (await f.list(dir)).map((s) => s.path.slice(dir.length)).filter((n) => n.endsWith('.html')).map((n) => n.slice(0, -5));
  if (!order.length) return null;
  const now = new Date().toISOString();
  const rebuilt: Json = {
    id: bookId, title: 'Untitled', subtitle: '', series: '', author: 'Anonymous', wordGoal: 0,
    created: now, modified: now, chapterOrder: order, tabNames: { notes: 'Notes', outline: 'Outline' },
  };
  if (isArticleId(bookId)) rebuilt.goldfish = { type: 'article' };
  await writeJSONFile(f, path, rebuilt);
  return rebuilt;
}

// each chapter's words, a missing one as empty, as readChapter gives them
async function readChapters(f: Files, bookId: unknown, chIds: unknown): Promise<Record<string, string>> {
  if (!Array.isArray(chIds) || chIds.length > 5000) throw new LibraryError('Choose the chapters to read');
  const ids = [...new Set(chIds.map(libName))];
  const rows = await f.readAll(ids.map((c) => bookPath(bookId, 'chapters', c + '.html')));
  return Object.fromEntries(ids.map((c) => [c, rows.get(bookPath(bookId, 'chapters', c + '.html'))?.content ?? '']));
}

// Lock the metadata before an item write so a deleted or migrated item cannot be recreated.
async function requireItem(f: Files, bookId: unknown): Promise<string> {
  const id = libName(bookId);
  await f.lock(LIBRARY);
  await f.lock(metaPath(id));
  if (!(await readBookMeta(f, id))) throw new LibraryError('That item is no longer in the library');
  return id;
}

// the displaced text is kept as <page>.bak, or .bak2 … when that name holds other words
async function keepAuxBackup(f: Files, file: string, text: string): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const bak = file + (n === 1 ? '.bak' : '.bak' + n);
    const have = (await f.read(bak))?.content ?? null;
    if (have === text) return bak;
    if (have === null) { await f.write(bak, text); return bak; }
  }
  throw new LibraryError('too many kept copies of ' + file);
}

// Two libraries become one (main.js mergeLibraries): what `into` says stays
export function mergeLibraries(into: Json | null, from: Json | null): Json | null {
  if (!into) return from;
  if (!from) return into;
  type Shelf = { id: string; bookIds?: string[] };
  type Author = { id: string; name?: string };
  const out: Json = { ...from, ...into };
  const shelves = ((into.shelves as Shelf[]) || []).map((sh) => ({ ...sh, bookIds: [...(sh.bookIds || [])] }));
  for (const sh of (from.shelves as Shelf[]) || []) {
    const same = shelves.find((x) => x.id === sh.id);
    if (same) { for (const b of sh.bookIds || []) if (!same.bookIds.includes(b)) same.bookIds.push(b); }
    else shelves.push({ ...sh, bookIds: [...(sh.bookIds || [])] });
  }
  out.shelves = shelves;
  const authors = ((into.authors as Author[]) || []).map((a) => ({ ...a }));
  for (const a of (from.authors as Author[]) || []) {
    const same = authors.find((x) => x.id === a.id);
    if (!same) authors.push({ ...a });
    else if ((!same.name || same.name === 'Anonymous') && a.name) same.name = a.name;
  }
  if (authors.length) out.authors = authors;
  out.penNames = [...new Set([...((into.penNames as string[]) || []), ...((from.penNames as string[]) || [])])];
  out.authorName = into.authorName || from.authorName || '';
  out.firstRunDone = !!(into.firstRunDone || from.firstRunDone);
  return out;
}

export function createLibrary(backend: Backend) {
  const tx = backend.tx.bind(backend);
  return {
    readLibrary: () => tx(async (f) => {
      await f.lock(LIBRARY);
      const lib = await readJSONFile(f, LIBRARY, null);
      if (lib) return lib;
      // none, or lost with no spare: every item in the library goes onto one shelf
      const seed = seedLibrary(await bookIds(f));
      await writeJSONFile(f, LIBRARY, seed);
      return seed;
    }),

    writeLibrary: (data: unknown) => tx(async (f) => {
      if (!isObject(data)) throw new LibraryError('library must be an object');
      await f.lock(LIBRARY);
      const retired = await retiredArticleIds(f);
      const shelves = Array.isArray(data.shelves) ? data.shelves : [];
      for (const shelf of shelves) {
        if (!isObject(shelf)) continue;
        const bookIds = Array.isArray(shelf.bookIds) ? shelf.bookIds : [];
        const binding = isObject(shelf.binding) ? shelf.binding : {};
        const parked = Array.isArray(binding.parked) ? binding.parked : [];
        if (bookIds.some((id) => typeof id === 'string' && retired.has(id)) || parked.some((page) =>
          isObject(page) && ((typeof page.id === 'string' && retired.has(page.id)) ||
            (typeof page.before === 'string' && retired.has(page.before))))) {
          throw new ArticleConversionRequiredError('Library contains a retired article ID; refresh before saving');
        }
      }
      await writeJSONFile(f, LIBRARY, data);
      return true;
    }),

    createBook: (meta: unknown) => tx(async (f) => {
      const m = isObject(meta) ? meta : {};
      const article = m.type === 'article';
      await f.lock(LIBRARY);
      const date = new Date();
      const id = await newBookId(f, date, article);
      const now = date.toISOString();
      const book: Json = {
        id, title: m.title || 'Untitled', subtitle: '', series: '', author: m.author || 'Anonymous', wordGoal: 0,
        created: now, modified: now, chapterOrder: [], tabNames: { notes: 'Notes', outline: 'Outline' },
      };
      if (article) book.goldfish = { type: 'article' };
      await writeJSONFile(f, metaPath(id), book);
      await f.write(bookPath(id, 'notes.html'), '');
      await f.write(bookPath(id, 'outline.html'), '');
      await writeJSONFile(f, bookPath(id, 'darlings.json'), []);
      await writeJSONFile(f, bookPath(id, 'stickies.json'), []);
      return book;
    }),

    // every file of the item under a new id and title; spares stay behind
    duplicateBook: (bookId: unknown, title: unknown) => tx(async (f) => {
      const sourceId = await requireItem(f, bookId);
      const src = bookPath(sourceId) + '/';
      const meta = (await readBookMeta(f, sourceId))!;
      const date = new Date();
      const id = await newBookId(f, date, isArticleId(sourceId));
      for (const { path } of await f.list(src)) {
        const rel = path.slice(src.length);
        if (rel === metaFile(sourceId) || /\.(tmp|bak\d*)$/.test(rel)) continue;
        const row = await f.read(path);
        if (row) await f.write(id + '/' + rel, row.content ?? row.bytes ?? '');
      }
      const now = date.toISOString();
      const copy: Json = { ...meta, id, title: title || meta.title, created: now, modified: now };
      delete copy.uuid;
      await writeJSONFile(f, metaPath(id), copy);
      return copy;
    }),

    listBooks: () => tx(async (f) => {
      await f.lock(LIBRARY);
      const out = [];
      for (const id of await bookIds(f)) {
        await f.lock(metaPath(id));
        const m = await readBookMeta(f, id);
        if (isObject(m) && m.id) out.push({ id, title: m.title || 'Untitled', author: m.author || '', modified: m.modified || '', kind: m.kind || '' });
      }
      return out;
    }),

    readBookMeta: (bookId: unknown) => tx(async (f) => {
      const id = libName(bookId);
      await f.lock(LIBRARY);
      await f.lock(metaPath(id));
      return readBookMeta(f, id);
    }),

    // The shelf's items in one go, each as readBookMeta gives it. One that needs more
    // than a plain read (missing or damaged metadata, a retired or unconverted item)
    // is left out, for readBookMeta to answer on its own.
    readBookMetas: (bookIds: unknown) => tx(async (f) => {
      if (!Array.isArray(bookIds) || bookIds.length > 1000) throw new LibraryError('Choose the items to read');
      const ids = [...new Set(bookIds.map(libName))];
      await f.lock(LIBRARY);
      await f.lockAll(ids.map(metaPath));
      const retired = await retiredArticleIds(f);
      const rows = await f.readAll(ids.map(metaPath));
      const out: Record<string, Json> = {};
      for (const id of ids) {
        const meta = parse(rows.get(metaPath(id))?.content);
        if (retired.has(id) || !isObject(meta)) continue;
        try { rejectUnconvertedMeta(id, meta); } catch { continue; }
        out[id] = asItemMeta(id, meta);
      }
      return out;
    }),

    // `known` is every chapter the window holds or has held: one the stored
    // metadata lists beyond those was added on another device, and is taken
    // in before the list that names it is written over
    writeBookMeta: (bookId: unknown, meta: unknown, known?: unknown) => tx(async (f) => {
      if (!isObject(meta)) throw new LibraryError('Item metadata must be an object');
      const id = await requireItem(f, bookId);
      const path = metaPath(id);
      if (Array.isArray(known)) {
        const disk = parse((await f.read(path))?.content);
        const order = isObject(disk) && Array.isArray(disk.chapterOrder) ? disk.chapterOrder : [];
        const unseen = order.filter((c) => typeof c === 'string' && !known.includes(c));
        if (unseen.length) return { unseen };
      }
      if (isArticleId(id)) meta.goldfish = { ...(isObject(meta.goldfish) ? meta.goldfish : {}), type: 'article' };
      meta.modified = new Date().toISOString();
      await writeJSONFile(f, path, meta);
      return meta.modified;
    }),

    // nothing is erased: the item moves to Deleted Books inside the library (the Trash),
    // its metadata saying when it left, which shelf it left, and where it was on the site
    deleteBook: (bookId: unknown, addresses?: unknown) => tx(async (f) => {
      const id = libName(bookId);
      await f.lock(LIBRARY);
      await f.lock(metaPath(id));
      await rejectRetiredItem(f, id);
      const src = id + '/';
      if (!(await f.list(src)).length) return false;
      const meta = await readBookMeta(f, id);
      if (isObject(meta)) {
        const lib = parse((await f.read(LIBRARY))?.content);
        const shelves: unknown[] = isObject(lib) && Array.isArray(lib.shelves) ? lib.shelves : [];
        const shelf = shelves.find((s) => isObject(s) && Array.isArray(s.bookIds) && s.bookIds.includes(id));
        const trashed = {
          at: new Date().toISOString(), shelf: isObject(shelf) && typeof shelf.id === 'string' ? shelf.id : null,
          addresses: Array.isArray(addresses) ? addresses.filter((a) => typeof a === 'string') : [],
        };
        meta.goldfish = { ...(isObject(meta.goldfish) ? meta.goldfish : {}), trashed };
        await f.write(metaPath(id), JSON.stringify(meta, null, 2));
      }
      let dest = `${DELETED}/${id}`;
      if ((await f.list(dest + '/')).length) dest += '-' + Date.now().toString(36);
      await f.move(src, dest + '/');
      return true;
    }),

    // what waits in the Trash, the latest to arrive first
    listDeleted: () => tx(async (f) => {
      const root = DELETED + '/';
      const names = new Set<string>();
      for (const { path } of await f.list(root)) names.add(path.slice(root.length).split('/')[0]);
      const out: { name: string; title: string; type: string; words: number; deletedAt: string | null; addresses: string[] }[] = [];
      for (const name of names) {
        const read = await readJSONFile(f, `${root}${name}/${metaFile(name)}`, null);
        const meta: Json = isObject(read) ? read : {};
        const own: Json = isObject(meta.goldfish) ? meta.goldfish : {};
        const trashed: Json = isObject(own.trashed) ? own.trashed : {};
        out.push({
          name, title: String(meta.title || 'Untitled'),
          type: meta.kind ? 'page' : meta.format === 'screenplay' ? 'script' : isArticleId(name) ? 'article' : 'book',
          words: typeof meta.wordCount === 'number' ? meta.wordCount : 0,
          deletedAt: typeof trashed.at === 'string' ? trashed.at : null,
          addresses: Array.isArray(trashed.addresses) ? trashed.addresses.filter((a): a is string => typeof a === 'string') : [],
        });
      }
      return out.sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''));
    }),

    // back into the library under its own id; the window puts it on a shelf
    restoreBook: (name: unknown) => tx(async (f) => {
      const folder = libName(name);
      const src = `${DELETED}/${folder}/`;
      if (!(await f.list(src)).length) throw new LibraryError('That is no longer in the Trash');
      const meta = await readJSONFile(f, src + metaFile(folder), null, (value) => rejectUnconvertedMeta(folder, value));
      // A folder that met its own name in the Trash carries a suffix; metadata has the id.
      const id = libName(isObject(meta) && typeof meta.id === 'string' ? meta.id : name);
      if ((!id.startsWith('book-') && !isArticleId(id)) || isArticleId(id) !== isArticleId(folder)) throw new LibraryError('That is not a book or article');
      await f.lock(metaPath(id));
      if ((await f.list(id + '/')).length) throw new LibraryError('A book with the same folder is already in your library');
      let shelf: string | null = null;
      let kind = '';
      if (isObject(meta)) {
        const own: Json = { ...(isObject(meta.goldfish) ? meta.goldfish : {}) };
        if (isObject(own.trashed) && typeof own.trashed.shelf === 'string') shelf = own.trashed.shelf;
        delete own.trashed;
        if (Object.keys(own).length) meta.goldfish = own; else delete meta.goldfish;
        if (typeof meta.kind === 'string') kind = meta.kind;
        if (isArticleId(id)) meta.goldfish = { ...(isObject(meta.goldfish) ? meta.goldfish : {}), type: 'article' };
        await f.write(src + metaFile(folder), JSON.stringify(meta, null, 2));
      }
      await f.move(src, id + '/');
      return { id, shelf, kind };
    }),

    // erased for good, with its notes, its covers and its snapshots
    purgeDeleted: (name: unknown) => tx(async (f) => {
      const dir = `${DELETED}/${libName(name)}/`;
      if (!(await f.list(dir)).length) return false;
      await f.removeAll(dir);
      return true;
    }),

    chapterStamps: (bookId: unknown) => tx(async (f) => {
      const dir = bookPath(bookId, 'chapters') + '/';
      const out: Record<string, string> = {};
      for (const s of await f.list(dir)) {
        const name = s.path.slice(dir.length);
        if (name.endsWith('.html')) out[name.slice(0, -5)] = s.mtime + ':' + s.size;
      }
      return out;
    }),

    readChapter: (bookId: unknown, chId: unknown) =>
      tx(async (f) => (await f.read(bookPath(bookId, 'chapters', libName(chId) + '.html')))?.content ?? ''),

    // readChapter for each, in one go
    readChapters: (bookId: unknown, chIds: unknown) => tx(async (f) => readChapters(f, bookId, chIds)),

    // what opening a book reads (its metadata, chapters, stickies and darlings), in one go.
    // null when the item needs readBookMeta's own answer: gone, or refused for conversion.
    readBookBundle: (bookId: unknown) => tx(async (f) => {
      const id = libName(bookId);
      await f.lock(LIBRARY);
      await f.lock(metaPath(id));
      let meta: Json | null;
      try { meta = await readBookMeta(f, id); } catch (err) {
        if (err instanceof ArticleConversionRequiredError) return null;
        throw err;
      }
      if (!meta) return null;
      const order = Array.isArray(meta.chapterOrder) ? meta.chapterOrder.filter((c): c is string => typeof c === 'string') : [];
      return {
        meta,
        chapters: await readChapters(f, id, order),
        stickies: await readJSONFile(f, bookPath(id, 'stickies.json'), []),
        darlings: await readJSONFile(f, bookPath(id, 'darlings.json'), []),
      };
    }),

    // `expected` is the text the window last read or wrote. When the stored
    // chapter holds something else, nothing is written and that text goes
    // back, so the window keeps it as a chapter of its own first.
    // A save that crossed another change merges with it (./merge.ts): what both changed goes
    // ours, and theirs is kept in Darlings. `merge: false` (an app's own edits) refuses instead,
    // handing the stored text back to apply the edits to again.
    writeChapter: (bookId: unknown, chId: unknown, html: unknown, expected?: unknown, opts: { merge?: boolean } = {}) => tx(async (f) => {
      await requireItem(f, bookId);
      const file = bookPath(bookId, 'chapters', libName(chId) + '.html');
      const body = text(html, 'chapter');
      await f.lock(file);
      if (typeof expected === 'string') {
        const cur = (await f.read(file))?.content ?? null;
        if (cur !== null && chapterDiverged(cur, expected, body)) {
          if (opts.merge === false) return { conflict: cur };
          const merged = mergeChapter(expected, body, cur);
          await f.write(file, merged.html);
          if (merged.displaced.length) {
            await addDarling(f, bookId, chId, merged.displaced.join(''), 'Kept when your edit and another change met');
          }
          return { merged: merged.html, displaced: merged.displaced };
        }
      }
      await f.write(file, body);
      return true;
    }),

    deleteChapter: (bookId: unknown, chId: unknown) => tx(async (f) => {
      const id = libName(bookId);
      await f.lock(LIBRARY);
      await rejectRetiredItem(f, id);
      await f.remove(bookPath(bookId, 'chapters', libName(chId) + '.html'));
      return true;
    }),

    readAux: (bookId: unknown, name: unknown) =>
      tx(async (f) => (await f.read(bookPath(bookId, libName(name) + '.html')))?.content ?? ''),

    // a stale save keeps the stored words as a .bak beside the page first, and says so
    writeAux: (bookId: unknown, name: unknown, html: unknown, expected?: unknown) => tx(async (f) => {
      await requireItem(f, bookId);
      const file = bookPath(bookId, libName(name) + '.html');
      const body = text(html, 'page');
      await f.lock(file);
      let kept: string | null = null;
      if (typeof expected === 'string') {
        const cur = (await f.read(file))?.content ?? null;
        if (cur !== null && chapterDiverged(cur, expected, body)) kept = await keepAuxBackup(f, file, cur);
      }
      await f.write(file, body);
      return kept ? { kept: kept.split('/').pop() } : true;
    }),

    snapshotList: (bookId: unknown) => tx(async (f) => {
      const root = bookPath(bookId, 'snapshots') + '/';
      const byName = new Map<string, string[]>();
      for (const s of await f.list(root)) {
        const [name, file, more] = s.path.slice(root.length).split('/');
        if (!SNAPSHOT_NAME.test(name) || !file || more !== undefined) continue;
        if (!byName.has(name)) byName.set(name, []);
        if (/\.(html|json)$/.test(file)) byName.get(name)!.push(file);
      }
      return [...byName].map(([name, files]) => ({ name, files }));
    }),

    // a file that isn't there is an error: only an empty chapter reads as ''
    snapshotRead: (bookId: unknown, name: unknown, file: unknown) => tx(async (f) => {
      const row = await f.read(snapshotFile(bookId, name, file));
      if (!row || row.content === null) throw new LibraryError('No such snapshot file');
      return row.content;
    }),

    // written once: false when the file is already there
    snapshotWrite: (bookId: unknown, name: unknown, file: unknown, body: unknown) => tx(async (f) => {
      await requireItem(f, bookId);
      const target = snapshotFile(bookId, name, file);
      await f.lock(target);
      if (await f.read(target)) return false;
      await f.write(target, text(body, 'snapshot'));
      return true;
    }),

    snapshotRemove: (bookId: unknown, name: unknown) => tx(async (f) => {
      const id = libName(bookId);
      await f.lock(LIBRARY);
      await rejectRetiredItem(f, id);
      await f.removeAll(snapshotDir(bookId, name) + '/');
      return true;
    }),

    readJSON: (bookId: unknown, name: unknown, fallback: unknown = null) => tx(async (f) => {
      await f.lock(metaPath(bookId));
      return readJSONFile(f, bookPath(bookId, libName(name) + '.json'), fallback);
    }),

    writeJSON: (bookId: unknown, name: unknown, data: unknown) => tx(async (f) => {
      await requireItem(f, bookId);
      const path = bookPath(bookId, libName(name) + '.json');
      await f.lock(path);
      await writeJSONFile(f, path, data ?? null);
      return true;
    }),

    readCover: (bookId: unknown, fname: unknown) => tx(async (f) => {
      if (typeof fname !== 'string' || !COVER_FILE.test(fname)) return null;
      const row = await f.read(bookPath(bookId, fname));
      if (!row?.bytes) return null;
      const ext = fname.split('.').pop() as string;
      const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      return { bytes: row.bytes, mime, ext };
    }),

    // the new cover goes in before the old ones go
    setCover: (bookId: unknown, ext: unknown, bytes: Uint8Array) => tx(async (f) => {
      const e = String(ext).toLowerCase();
      if (!COVER_EXTS.includes(e)) return null;
      const id = libName(bookId);
      await f.lock(LIBRARY);
      await f.lock(metaPath(id));
      if (!(await readBookMeta(f, id))) return null;
      const dir = bookPath(id) + '/';
      const fname = 'cover-' + Date.now() + '.' + (e === 'jpeg' ? 'jpg' : e);
      await f.write(dir + fname, bytes);
      for (const s of await f.list(dir + 'cover-')) {
        const name = s.path.slice(dir.length);
        if (OWN_COVER.test(name) && name !== fname) await f.remove(s.path);
      }
      return fname;
    }),

    removeCover: (bookId: unknown) => tx(async (f) => {
      const dir = bookPath(bookId) + '/';
      for (const s of await f.list(dir + 'cover-')) if (OWN_COVER.test(s.path.slice(dir.length))) await f.remove(s.path);
      return true;
    }),

    // Words a browser held but could not save over another device's newer
    // chapter: they go to the book's Darlings rather than nowhere
    keepInDarlings: (bookId: unknown, chId: unknown, html: unknown) => tx(async (f) => {
      await requireItem(f, bookId);
      await addDarling(f, bookId, chId, text(html, 'chapter'), 'Unsaved words from another browser');
      return true;
    }),
  };
}

// Words kept aside in the item's Darlings, newest first
async function addDarling(f: Files, bookId: unknown, chId: unknown, body: string, label: string) {
  const path = bookPath(bookId, 'darlings.json');
  await f.lock(path);
  const list = await readJSONFile(f, path, []);
  const entry = {
    id: 'd-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    html: body,
    text: body.replace(/<\/p>/g, '\n\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim().slice(0, 2000),
    chapterId: libName(chId),
    chapterLabel: label,
    date: new Date().toISOString(),
  };
  await writeJSONFile(f, path, [entry, ...(Array.isArray(list) ? list : [])]);
}

function snapshotDir(bookId: unknown, name: unknown): string {
  if (!SNAPSHOT_NAME.test(libName(name))) throw new LibraryError('Invalid snapshot name');
  return bookPath(bookId, 'snapshots', name as string);
}

function snapshotFile(bookId: unknown, name: unknown, file: unknown): string {
  if (!SNAPSHOT_FILE.test(libName(file))) throw new LibraryError('Invalid snapshot file');
  return snapshotDir(bookId, name) + '/' + file;
}

export type Library = ReturnType<typeof createLibrary>;
