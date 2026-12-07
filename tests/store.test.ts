import { beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import JSZip from 'jszip';
import { memoryBackend, pgBackend, type Backend } from '@/server/library/files';
import { ArticleConversionRequiredError, chapterDiverged, createLibrary, libName, LibraryError, mergeLibraries } from '@/server/library/store';
import { createBackup, importLibraryZip, libraryZip } from '@/server/library/zip';

// The same rules against rows in memory and, when TEST_DATABASE_URL is set, against Postgres
const sql = process.env.TEST_DATABASE_URL ? postgres(process.env.TEST_DATABASE_URL, { max: 4, onnotice: () => {} }) : null;
const backends: [string, () => Promise<Backend>][] = [['memory', async () => memoryBackend()]];
if (sql) backends.push(['postgres', async () => { await sql`truncate library_files`; return pgBackend(sql); }]);

describe.each(backends)('library store (%s)', (_name, make) => {
  let backend: Backend;
  let lib: ReturnType<typeof createLibrary>;
  let bookId: string;

  beforeEach(async () => {
    backend = await make();
    lib = createLibrary(backend);
    bookId = (await lib.createBook({ title: 'Red Pill, Blue Pill', author: 'Amrita Panda' })).id as string;
  });

  it('seeds an empty library, and puts found books on a shelf when library.json is lost', async () => {
    const fresh = createLibrary(memoryBackend());
    expect(await fresh.readLibrary()).toMatchObject({ firstRunDone: false, shelves: [{ id: 'shelf-1', bookIds: [] }] });
    expect(await lib.readLibrary()).toMatchObject({ firstRunDone: true, shelves: [{ bookIds: [bookId] }] });
  });

  it('rejects retired article IDs in shelves and parked page references without changing the library', async () => {
    const retired = 'book-old-article';
    const initial = { shelves: [{ bookIds: [bookId] }] };
    await lib.writeLibrary(initial);
    await backend.tx((f) => f.write('goldfish-retired-article-ids.json', JSON.stringify([retired])));
    const stale = [
      { shelves: [{ bookIds: [retired] }] },
      { shelves: [{ bookIds: [], binding: { parked: [{ id: retired }] } }] },
      { shelves: [{ bookIds: [], binding: { parked: [{ id: bookId, before: retired }] } }] },
    ];
    for (const data of stale) {
      await expect(lib.writeLibrary(data)).rejects.toBeInstanceOf(ArticleConversionRequiredError);
      expect(await lib.readLibrary()).toEqual(initial);
    }
    const missing = { shelves: [{ bookIds: ['book-not-present'], binding: { parked: [{ id: 'book-other', before: 'book-not-present' }] } }] };
    expect(await lib.writeLibrary(missing)).toBe(true);
    expect(await lib.readLibrary()).toEqual(missing);
    await backend.tx((f) => f.write('goldfish-retired-article-ids.json', '{ broken'));
    await expect(lib.writeLibrary(initial)).rejects.toThrow('Retired article IDs could not be read');
    expect(await lib.readLibrary()).toEqual(missing);
  });

  it('creates a book with its sidecars and a compact ID', async () => {
    expect(bookId).toMatch(/^book-[0-9A-F]{2}[1-9ABC][a-z]{2,}$/);
    expect(await lib.readBookMeta(bookId)).toMatchObject({ id: bookId, title: 'Red Pill, Blue Pill', author: 'Amrita Panda', chapterOrder: [] });
    expect(await lib.readJSON(bookId, 'darlings', null)).toEqual([]);
    expect(await lib.readAux(bookId, 'notes')).toBe('');
    expect(await lib.listBooks()).toMatchObject([{ id: bookId, title: 'Red Pill, Blue Pill' }]);
  });

  it('creates articles separately without changing NEO books or shelf pages', async () => {
    const article = await lib.createBook({ title: 'A Note', author: 'Amrita', type: 'article' });
    const id = article.id as string;
    expect(id).toMatch(/^article-[0-9A-F]{2}[1-9ABC][a-z]{2,}$/);
    expect(id.slice('article-'.length, -2)).toBe(bookId.slice('book-'.length, -2));
    expect(id.slice(-2)).toBe('ab');
    expect(article.goldfish).toEqual({ type: 'article' });
    expect(await backend.tx((f) => f.read(`${id}/book.json`))).toBeNull();
    expect(await backend.tx((f) => f.read(`${id}/article.json`))).not.toBeNull();
    expect(await lib.readBookMeta(id)).toMatchObject({ id, goldfish: { type: 'article' } });
    expect((await lib.listBooks()).map((b) => b.id)).toEqual(expect.arrayContaining([bookId, id]));
    const shelfPage = await lib.createBook({ title: 'Shelf cover' });
    await lib.writeBookMeta(shelfPage.id, { ...shelfPage, kind: 'cover' });
    expect(await lib.listBooks()).toContainEqual(expect.objectContaining({ id: shelfPage.id, kind: 'cover' }));
    expect(shelfPage.id).toMatch(/^book-/);
  });

  it('allocates a shared sequence safely for simultaneous books and articles', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) =>
      lib.createBook({ title: `Item ${i}`, type: i % 2 ? 'article' : 'book' })));
    const ids = results.map((item) => String(item.id));
    expect(new Set(ids.map((id) => id.split('-')[1])).size).toBe(12);
    expect(ids.every((id) => /^(book|article)-[0-9A-F]{2}[1-9ABC][a-z]{2,}$/.test(id))).toBe(true);
  });

  it('recovers, edits and duplicates article metadata and content', async () => {
    const article = await lib.createBook({ title: 'Dispatch', type: 'article' });
    const id = article.id as string;
    await lib.writeChapter(id, 'ch-1', '<p>article</p>');
    await lib.writeBookMeta(id, { ...article, chapterOrder: ['ch-1'] }, []);
    expect(await lib.writeBookMeta(id, { ...article, chapterOrder: [] }, [])).toEqual({ unseen: ['ch-1'] });
    await lib.writeBookMeta(id, { ...article, chapterOrder: ['ch-1'], goldfish: { type: 'article', extra: 1 } }, ['ch-1']);
    expect((await lib.readBookMeta(id))?.goldfish).toEqual({ type: 'article', extra: 1 });
    const copy = await lib.duplicateBook(id, 'Copy');
    expect(copy.id).toMatch(/^article-[0-9A-F]{2}[1-9ABC][a-z]{2,}$/);
    expect(await lib.readChapter(copy.id, 'ch-1')).toBe('<p>article</p>');
    expect(await backend.tx((f) => f.read(`${copy.id}/article.json`))).not.toBeNull();
    expect(await backend.tx((f) => f.read(`${copy.id}/book.json`))).toBeNull();
    expect(await lib.setCover(id, 'png', new Uint8Array([1, 2, 3]))).toMatch(/^cover-\d+\.png$/);
    await backend.tx((f) => f.write(`${id}/article.json`, '{ broken'));
    expect(await lib.readBookMeta(id)).toMatchObject({ id, goldfish: { type: 'article' } });
    await backend.tx(async (f) => { await f.remove(`${id}/article.json`); await f.remove(`${id}/article.json.bak`); });
    expect(await lib.listBooks()).toContainEqual(expect.objectContaining({ id }));
    expect(await lib.readBookMeta(id)).toMatchObject({ id, chapterOrder: ['ch-1'], goldfish: { type: 'article' } });
    expect(await backend.tx((f) => f.read(`${id}/article.json`))).not.toBeNull();
  });

  it('trashes and restores articles, including duplicate trash folder names', async () => {
    const article = await lib.createBook({ title: 'News', type: 'article' });
    const id = article.id as string;
    await lib.readLibrary();
    await lib.writeChapter(id, 'ch-1', 'words');
    await lib.writeBookMeta(id, { ...article, wordCount: 2 });
    await lib.deleteBook(id, ['/articles/news']);
    expect(await lib.listDeleted()).toContainEqual(expect.objectContaining({ name: id, type: 'article', addresses: ['/articles/news'] }));
    await backend.tx((f) => f.write(`${id}/article.json`, JSON.stringify(article)));
    await lib.deleteBook(id);
    const names = (await lib.listDeleted()).map((item) => item.name);
    const suffixed = names.find((name) => name !== id)!;
    expect(suffixed.startsWith(id + '-')).toBe(true);
    expect(await lib.restoreBook(suffixed)).toMatchObject({ id });
    expect((await lib.readBookMeta(id))?.goldfish).toEqual({ type: 'article' });
    await expect(lib.restoreBook(id)).rejects.toThrow('same folder');
    await lib.deleteBook(id);
    await lib.purgeDeleted(id);
  });

  it('rejects stale item writes without recreating missing folders, while allowing metadata recovery', async () => {
    const missing = 'book-migrated-away';
    const writes = [
      () => lib.writeBookMeta(missing, { id: missing }),
      () => lib.writeChapter(missing, 'ch-1', 'words'),
      () => lib.writeAux(missing, 'notes', 'words'),
      () => lib.writeJSON(missing, 'stickies', []),
      () => lib.snapshotWrite(missing, 'snapshot-1', 'ch-1.html', 'words'),
      () => lib.keepInDarlings(missing, 'ch-1', 'words'),
    ];
    for (const write of writes) await expect(write()).rejects.toThrow('no longer in the library');
    expect(await backend.tx((f) => f.list(`${missing}/`))).toEqual([]);
    await expect(lib.writeBookMeta('article-missing', { id: 'article-missing' })).rejects.toThrow('no longer in the library');
    await lib.writeChapter(bookId, 'ch-1', 'surviving words');
    await backend.tx(async (f) => { await f.remove(`${bookId}/book.json`); await f.remove(`${bookId}/book.json.bak`); });
    await lib.writeAux(bookId, 'notes', 'recovered');
    expect(await lib.readBookMeta(bookId)).toMatchObject({ id: bookId, chapterOrder: ['ch-1'] });
    await lib.deleteBook(bookId);
    await expect(lib.writeChapter(bookId, 'ch-1', 'late save')).rejects.toThrow('no longer in the library');
    expect(await backend.tx((f) => f.list(`${bookId}/`))).toEqual([]);
  });

  it('refuses to open or write unconverted posts, including legacy metadata and backups', async () => {
    for (const metadata of [
      { goldfish: { type: 'post' } },
      { sunheri: { type: 'post' } },
      { goldfish: { type: 'book' }, sunheri: { type: 'post' } },
    ]) {
      const old = JSON.stringify({ id: bookId, title: 'Old post', ...metadata });
      await backend.tx((f) => f.write(`${bookId}/book.json`, old));
      await expect(lib.readBookMeta(bookId)).rejects.toBeInstanceOf(ArticleConversionRequiredError);
      await expect(lib.writeChapter(bookId, 'ch-1', 'new words')).rejects.toBeInstanceOf(ArticleConversionRequiredError);
      await expect(lib.writeBookMeta(bookId, { id: bookId })).rejects.toBeInstanceOf(ArticleConversionRequiredError);
      expect((await backend.tx((f) => f.read(`${bookId}/book.json`)))?.content).toBe(old);
    }
    await backend.tx(async (f) => {
      await f.write(`${bookId}/book.json`, '{ broken');
      await f.write(`${bookId}/book.json.bak`, JSON.stringify({ sunheri: { type: 'post' } }));
    });
    await expect(lib.readBookMeta(bookId)).rejects.toThrow('run article conversion');
    expect((await backend.tx((f) => f.read(`${bookId}/book.json`)))?.content).toBe('{ broken');
    await backend.tx((f) => f.write('Deleted Books/book-old/book.json', JSON.stringify({
      id: 'book-old', goldfish: { type: 'post' },
    })));
    await expect(lib.restoreBook('book-old')).rejects.toBeInstanceOf(ArticleConversionRequiredError);
  });

  it('rejects retired item saves and deletions before recovering old files', async () => {
    const retired = 'book-old-article';
    await backend.tx(async (f) => {
      await f.write('goldfish-retired-article-ids.json', JSON.stringify([retired]));
      await f.write(`${retired}/chapters/ch-1.html`, 'surviving words');
      await f.write(`${retired}/snapshots/snapshot-1/ch-1.html`, 'old snapshot');
    });
    const calls = [
      () => lib.readBookMeta(retired),
      () => lib.writeBookMeta(retired, { id: retired }),
      () => lib.writeChapter(retired, 'ch-1', 'new words'),
      () => lib.writeAux(retired, 'notes', 'new notes'),
      () => lib.writeJSON(retired, 'stickies', []),
      () => lib.snapshotWrite(retired, 'snapshot-1', 'ch-2.html', 'new snapshot'),
      () => lib.keepInDarlings(retired, 'ch-1', 'unsaved words'),
      () => lib.deleteChapter(retired, 'ch-1'),
      () => lib.snapshotRemove(retired, 'snapshot-1'),
      () => lib.deleteBook(retired),
    ];
    for (const call of calls) await expect(call()).rejects.toBeInstanceOf(ArticleConversionRequiredError);
    expect(await backend.tx((f) => f.read(`${retired}/book.json`))).toBeNull();
    expect(await lib.readChapter(retired, 'ch-1')).toBe('surviving words');
    expect(await lib.snapshotRead(retired, 'snapshot-1', 'ch-1.html')).toBe('old snapshot');
    await backend.tx((f) => f.removeAll(`${retired}/`));
    await expect(lib.deleteBook(retired)).rejects.toBeInstanceOf(ArticleConversionRequiredError);
    await lib.deleteBook(bookId);
    expect(await lib.deleteChapter(bookId, 'ch-1')).toBe(true);
    expect(await lib.snapshotRemove(bookId, 'snapshot-1')).toBe(true);
    await expect(lib.writeChapter(bookId, 'ch-1', 'words')).rejects.toBeInstanceOf(LibraryError);
  });

  it('merges a save with a change it crossed, and keeps in Darlings what both changed', async () => {
    const base = '<p>one</p><p>two</p><p>three</p>';
    expect(await lib.writeChapter(bookId, 'ch-1', base)).toBe(true);
    // another device (or an app) changes the first paragraph
    expect(await lib.writeChapter(bookId, 'ch-1', '<p>one, theirs</p><p>two</p><p>three</p>', base)).toBe(true);
    // this device still thinks the chapter holds the base, and changes the last one: both stand
    expect(await lib.writeChapter(bookId, 'ch-1', '<p>one</p><p>two</p><p>three, mine</p>', base)).toEqual({
      merged: '<p>one, theirs</p><p>two</p><p>three, mine</p>', displaced: [],
    });
    expect(await lib.readChapter(bookId, 'ch-1')).toBe('<p>one, theirs</p><p>two</p><p>three, mine</p>');

    // both change the same words: this save's paragraph stands whole, theirs goes to Darlings whole
    const now = '<p>one, theirs</p><p>two</p><p>three, mine</p>';
    expect(await lib.writeChapter(bookId, 'ch-1', '<p>one, theirs</p><p>two, theirs</p><p>three, mine</p>', now)).toBe(true);
    expect(await lib.writeChapter(bookId, 'ch-1', '<p>one, theirs</p><p>two, mine</p><p>three, mine</p>', now)).toEqual({
      merged: '<p>one, theirs</p><p>two, mine</p><p>three, mine</p>', displaced: ['<p>two, theirs</p>'],
    });
    const darlings = await lib.readJSON(bookId, 'darlings', []) as { html: string; chapterId: string }[];
    expect(darlings[0]).toMatchObject({ html: '<p>two, theirs</p>', chapterId: 'ch-1' });

    // an app's own edit never merges: it is handed the stored text to apply its edit to again
    expect(await lib.writeChapter(bookId, 'ch-1', '<p>app</p>', base, { merge: false })).toEqual({ conflict: '<p>one, theirs</p><p>two, mine</p><p>three, mine</p>' });
  });

  it('takes a repeated save, and a save over a wordless chapter, without calling it a conflict', async () => {
    await lib.writeChapter(bookId, 'ch-1', '<p>same</p>');
    expect(await lib.writeChapter(bookId, 'ch-1', '<p>same</p>', '<p>older</p>')).toBe(true);
    await lib.writeChapter(bookId, 'ch-2', '<p><br></p>');
    expect(await lib.writeChapter(bookId, 'ch-2', '<p>words</p>', '')).toBe(true);
    expect(chapterDiverged('<p>&nbsp;</p>', 'x', 'y')).toBe(false);
  });

  it('stamps a chapter anew on every write, and reads a missing one as empty', async () => {
    await lib.writeChapter(bookId, 'ch-1', '<p>a</p>');
    const before = (await lib.chapterStamps(bookId))['ch-1'];
    await lib.writeChapter(bookId, 'ch-1', '<p>b</p>');
    const after = (await lib.chapterStamps(bookId))['ch-1'];
    expect(after).not.toBe(before);
    expect(after).toMatch(/^\d+:8$/);
    expect(await lib.readChapter(bookId, 'nope')).toBe('');
    await lib.deleteChapter(bookId, 'ch-1');
    expect(await lib.chapterStamps(bookId)).toEqual({});
  });

  it('names the chapters a stale book.json save has never seen', async () => {
    const meta = (await lib.readBookMeta(bookId))!;
    expect(typeof (await lib.writeBookMeta(bookId, { ...meta, chapterOrder: ['ch-1', 'ch-2'] }, []))).toBe('string');
    expect(await lib.writeBookMeta(bookId, { ...meta, chapterOrder: ['ch-1'] }, ['ch-1'])).toEqual({ unseen: ['ch-2'] });
    expect((await lib.readBookMeta(bookId))!.chapterOrder).toEqual(['ch-1', 'ch-2']);
    expect(typeof (await lib.writeBookMeta(bookId, { ...meta, chapterOrder: ['ch-1'] }, ['ch-1', 'ch-2']))).toBe('string');
    expect((await lib.readBookMeta(bookId))!.chapterOrder).toEqual(['ch-1']);
  });

  it('keeps the other device\'s notes beside the page as .bak, then .bak2', async () => {
    await lib.writeAux(bookId, 'notes', '<p>base</p>');
    await lib.writeAux(bookId, 'notes', '<p>theirs</p>', '<p>base</p>');
    expect(await lib.writeAux(bookId, 'notes', '<p>mine</p>', '<p>base</p>')).toEqual({ kept: 'notes.html.bak' });
    expect(await lib.readAux(bookId, 'notes')).toBe('<p>mine</p>');
    expect((await backend.tx((f) => f.read(`${bookId}/notes.html.bak`)))?.content).toBe('<p>theirs</p>');
    await lib.writeAux(bookId, 'notes', '<p>theirs again</p>', '<p>mine</p>');
    expect(await lib.writeAux(bookId, 'notes', '<p>mine again</p>', '<p>mine</p>')).toEqual({ kept: 'notes.html.bak2' });
  });

  it('writes a snapshot file once', async () => {
    expect(await lib.snapshotWrite(bookId, '20261120T101500Z-k-1-200-ab12', 'ch-1.html', '<p>then</p>')).toBe(true);
    expect(await lib.snapshotWrite(bookId, '20261120T101500Z-k-1-200-ab12', 'ch-1.html', '<p>now</p>')).toBe(false);
    expect(await lib.snapshotRead(bookId, '20261120T101500Z-k-1-200-ab12', 'ch-1.html')).toBe('<p>then</p>');
    await lib.snapshotWrite(bookId, '20261120T101500Z-k-1-200-ab12', 'snapshot.json', '{}');
    expect(await lib.snapshotList(bookId)).toEqual([{ name: '20261120T101500Z-k-1-200-ab12', files: ['ch-1.html', 'snapshot.json'] }]);
    await expect(lib.snapshotRead(bookId, '20261120T101500Z-k-1-200-ab12', 'gone.html')).rejects.toBeInstanceOf(LibraryError);
    await lib.snapshotRemove(bookId, '20261120T101500Z-k-1-200-ab12');
    expect(await lib.snapshotList(bookId)).toEqual([]);
  });

  it('recovers a JSON file that no longer reads from its .bak', async () => {
    await lib.writeJSON(bookId, 'stickies', [{ id: 's1' }]);
    await lib.writeJSON(bookId, 'stickies', [{ id: 's1' }, { id: 's2' }]);
    await backend.tx((f) => f.write(`${bookId}/stickies.json`, '{ cut sho'));
    expect(await lib.readJSON(bookId, 'stickies', [])).toEqual([{ id: 's1' }]);
    expect(await lib.readJSON(bookId, 'never-written', ['fallback'])).toEqual(['fallback']);
  });

  it('rebuilds book.json from the chapters when it is lost with no spare', async () => {
    await lib.writeChapter(bookId, 'ch-b', '<p>two</p>');
    await lib.writeChapter(bookId, 'ch-a', '<p>one</p>');
    await backend.tx(async (f) => { await f.remove(`${bookId}/book.json`); await f.remove(`${bookId}/book.json.bak`); });
    expect(await lib.readBookMeta(bookId)).toMatchObject({ id: bookId, chapterOrder: ['ch-a', 'ch-b'] });
  });

  it('reads many items at once as readBookMeta does, leaving out the ones that need their own read', async () => {
    const article = (await lib.createBook({ type: 'article', title: 'A note' })).id as string;
    const lost = (await lib.createBook({ title: 'Lost' })).id as string;
    const broken = (await lib.createBook({ title: 'Broken' })).id as string;
    const post = (await lib.createBook({ title: 'Old post' })).id as string;
    const retired = 'book-old-article';
    await lib.writeChapter(lost, 'ch-1', '<p>words</p>');
    await lib.writeBookMeta(broken, { ...(await lib.readBookMeta(broken)), title: 'Broken again' });
    await backend.tx(async (f) => {
      await f.remove(`${lost}/book.json`);
      await f.remove(`${lost}/book.json.bak`);
      await f.write(`${broken}/book.json`, '{ cut sho');
      await f.write(`${post}/book.json`, JSON.stringify({ id: post, goldfish: { type: 'post' } }));
      await f.write(`${retired}/book.json`, JSON.stringify({ id: retired, title: 'Gone' }));
      await f.write('goldfish-retired-article-ids.json', JSON.stringify([retired]));
    });
    const all = await lib.readBookMetas([bookId, article, bookId, lost, broken, post, retired, 'book-never']);
    expect(Object.keys(all).sort()).toEqual([article, bookId].sort());
    expect(all[bookId]).toEqual(await lib.readBookMeta(bookId));
    expect(all[article]).toEqual(await lib.readBookMeta(article));
    // (each left out still reads on its own: rebuilt, recovered, or refused)
    expect(await lib.readBookMeta(lost)).toMatchObject({ id: lost, chapterOrder: ['ch-1'] });
    expect(await lib.readBookMeta(broken)).toMatchObject({ id: broken, title: 'Broken' });
    await expect(lib.readBookMeta(post)).rejects.toBeInstanceOf(ArticleConversionRequiredError);
    expect(await lib.readBookMetas([])).toEqual({});
    await expect(lib.readBookMetas(['../escape'])).rejects.toThrow(LibraryError);
  });

  it('reads a whole book in one go as its single reads do, or null when it needs their own answer', async () => {
    await lib.writeChapter(bookId, 'ch-1', '<p>one</p>');
    await lib.writeChapter(bookId, 'ch-2', '<p>two</p>');
    await lib.writeBookMeta(bookId, { ...(await lib.readBookMeta(bookId)), chapterOrder: ['ch-1', 'ch-2', 'ch-none'] });
    await lib.writeJSON(bookId, 'stickies', [{ id: 's1' }]);
    await lib.writeJSON(bookId, 'stickies', [{ id: 's1' }, { id: 's2' }]);
    await backend.tx((f) => f.write(`${bookId}/stickies.json`, '{ cut sho'));
    expect(await lib.readChapters(bookId, ['ch-1', 'ch-none'])).toEqual({ 'ch-1': '<p>one</p>', 'ch-none': '' });
    const whole = await lib.readBookBundle(bookId);
    expect(whole).toEqual({
      meta: await lib.readBookMeta(bookId),
      chapters: { 'ch-1': await lib.readChapter(bookId, 'ch-1'), 'ch-2': await lib.readChapter(bookId, 'ch-2'), 'ch-none': '' },
      stickies: [{ id: 's1' }],
      darlings: await lib.readJSON(bookId, 'darlings', []),
    });
    const post = (await lib.createBook({ title: 'Old post' })).id as string;
    await backend.tx((f) => f.write(`${post}/book.json`, JSON.stringify({ id: post, goldfish: { type: 'post' } })));
    expect(await lib.readBookBundle(post)).toBeNull();
    expect(await lib.readBookBundle('book-never')).toBeNull();
    await expect(lib.readChapters(bookId, ['../x'])).rejects.toThrow(LibraryError);
  });

  it('never lets a name leave the library', async () => {
    for (const bad of ['..', '.', '', 'a/b', 'a\\b', 'a\0b', 42, null, undefined]) expect(() => libName(bad)).toThrow(LibraryError);
    await expect(lib.readChapter('../other', 'ch-1')).rejects.toBeInstanceOf(LibraryError);
    await expect(lib.writeChapter(bookId, '../../library', '<p>x</p>')).rejects.toBeInstanceOf(LibraryError);
    await expect(lib.readJSON(bookId, '../library', null)).rejects.toBeInstanceOf(LibraryError);
    await expect(lib.snapshotWrite(bookId, 'has space', 'ch-1.html', '')).rejects.toBeInstanceOf(LibraryError);
    await expect(lib.snapshotWrite(bookId, 'ok', 'evil.exe', '')).rejects.toBeInstanceOf(LibraryError);
    await expect(lib.writeChapter(bookId, 'ch-1', { not: 'text' })).rejects.toBeInstanceOf(LibraryError);
  });

  it('moves a deleted book to Deleted Books, erasing nothing', async () => {
    await lib.writeChapter(bookId, 'ch-1', '<p>kept</p>');
    expect(await lib.deleteBook(bookId)).toBe(true);
    expect(await lib.listBooks()).toEqual([]);
    expect(await lib.readBookMeta(bookId)).toBeNull();
    const rows = await backend.tx((f) => f.list('Deleted Books/'));
    expect(rows.map((r) => r.path)).toContain(`Deleted Books/${bookId}/chapters/ch-1.html`);
    expect(await lib.deleteBook(bookId)).toBe(false);
  });

  it('lists an article in the Trash, restores it for its shelf, and erases it for good', async () => {
    const article = await lib.createBook({ title: 'Red Pill, Blue Pill', type: 'article' });
    const id = article.id as string;
    await lib.writeChapter(id, 'ch-1', '<p>kept</p>');
    const meta = (await lib.readBookMeta(id))!;
    await lib.writeBookMeta(id, { ...meta, wordCount: 1 });
    const { shelves } = (await lib.readLibrary()) as { shelves: { id: string }[] };
    await lib.deleteBook(id, ['/articles/red-pill', 7]);
    const [gone] = await lib.listDeleted();
    expect(gone).toMatchObject({ name: id, title: 'Red Pill, Blue Pill', type: 'article', words: 1, addresses: ['/articles/red-pill'] });
    expect(Date.parse(gone.deletedAt!)).not.toBeNaN();

    expect(await lib.restoreBook(id)).toEqual({ id, shelf: shelves[0].id, kind: '' });
    expect(await lib.listDeleted()).toEqual([]);
    expect(await lib.readChapter(id, 'ch-1')).toBe('<p>kept</p>');
    expect((await lib.readBookMeta(id))!.goldfish).toEqual({ type: 'article' });
    await expect(lib.restoreBook(id)).rejects.toBeInstanceOf(LibraryError);

    // (kept before the studio was named Goldfish: read under the new name)
    const { goldfish: _, ...plain } = (await lib.readBookMeta(id))!;
    await backend.tx((f) => f.write(`${id}/article.json`, JSON.stringify({ ...plain, sunheri: { type: 'article', note: 'kept' } })));
    const read = (await lib.readBookMeta(id))!;
    expect([read.goldfish, 'sunheri' in read]).toEqual([{ type: 'article', note: 'kept' }, false]);

    await lib.deleteBook(id);
    expect(await lib.purgeDeleted(id)).toBe(true);
    expect(await backend.tx((f) => f.list('Deleted Books/'))).toEqual([]);
    expect(await lib.purgeDeleted(id)).toBe(false);
    await expect(lib.purgeDeleted('../library.json')).rejects.toBeInstanceOf(LibraryError);
    await expect(lib.restoreBook('..')).rejects.toBeInstanceOf(LibraryError);
  });

  it('copies a book whole under a new id, without its spares', async () => {
    await lib.writeChapter(bookId, 'ch-1', '<p>words</p>');
    await lib.writeJSON(bookId, 'darlings', [{ id: 'd1' }]);
    const copy = await lib.duplicateBook(bookId, 'Red Pill (copy)');
    expect(copy.id).not.toBe(bookId);
    expect(copy.title).toBe('Red Pill (copy)');
    expect(await lib.readChapter(copy.id, 'ch-1')).toBe('<p>words</p>');
    expect(await lib.readJSON(copy.id, 'darlings', null)).toEqual([{ id: 'd1' }]);
    const paths = (await backend.tx((f) => f.list(`${copy.id}/`))).map((r) => r.path);
    expect(paths.filter((p) => p.endsWith('.bak') && !p.endsWith('book.json.bak'))).toEqual([]);
  });

  it('keeps one cover at a time, and serves only cover files', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const first = (await lib.setCover(bookId, 'png', png))!;
    expect(first).toMatch(/^cover-\d+\.png$/);
    await new Promise((r) => setTimeout(r, 2));
    const second = (await lib.setCover(bookId, 'jpeg', png))!;
    expect(second).toMatch(/^cover-\d+\.jpg$/);
    expect(await lib.readCover(bookId, first)).toBeNull();
    expect((await lib.readCover(bookId, second))!.mime).toBe('image/jpeg');
    expect(await lib.readCover(bookId, 'book.json')).toBeNull();
    expect(await lib.setCover(bookId, 'svg', png)).toBeNull();
    expect(await lib.setCover('book-missing', 'png', png)).toBeNull();
    await lib.removeCover(bookId);
    expect(await lib.readCover(bookId, second)).toBeNull();
  });

  it('puts words a browser could not save into Darlings', async () => {
    await lib.keepInDarlings(bookId, 'ch-1', '<p>one</p><p>two</p>');
    const [entry] = (await lib.readJSON(bookId, 'darlings', [])) as { html: string; text: string; chapterId: string }[];
    expect(entry).toMatchObject({ html: '<p>one</p><p>two</p>', text: 'one\n\ntwo', chapterId: 'ch-1' });
  });

  it('round-trips through a NEO Library zip, adding only the books that are new', async () => {
    await lib.writeChapter(bookId, 'ch-1', '<p>words</p>');
    await lib.writeLibrary({ authorName: 'Amrita', firstRunDone: true, shelves: [{ id: 'shelf-1', name: 'Novels', bookIds: [bookId] }] });
    const { zip, books } = await libraryZip(backend, { snapshots: true });
    expect(books).toBe(1);

    const other = memoryBackend();
    const there = createLibrary(other);
    expect(await importLibraryZip(other, zip)).toEqual({ added: 1, skipped: 0 });
    expect(await there.readChapter(bookId, 'ch-1')).toBe('<p>words</p>');
    expect(await there.readLibrary()).toMatchObject({ authorName: 'Amrita', shelves: [{ name: 'Novels', bookIds: [bookId] }] });
    // a second time, the book is already there and stays as it is
    await there.writeChapter(bookId, 'ch-1', '<p>newer</p>');
    expect(await importLibraryZip(other, zip)).toEqual({ added: 0, skipped: 1 });
    expect(await there.readChapter(bookId, 'ch-1')).toBe('<p>newer</p>');
    await expect(importLibraryZip(other, new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });

  it('archives articles alongside books, including snapshots and catalog, and skips existing copies', async () => {
    const article = await lib.createBook({ title: 'Dispatch', type: 'article' });
    const id = article.id as string;
    await lib.writeChapter(id, 'ch-1', '<p>article</p>');
    await lib.snapshotWrite(id, 'snapshot-1', 'ch-1.html', 'snapshot');
    const deleted = await lib.createBook({ title: 'Deleted', type: 'article' });
    await lib.snapshotWrite(deleted.id, 'snapshot-1', 'ch-1.html', 'deleted snapshot');
    await lib.deleteBook(deleted.id);
    await lib.readLibrary();
    const { zip, books } = await libraryZip(backend, { snapshots: true });
    expect(books).toBe(2);
    const archive = await JSZip.loadAsync(zip);
    const paths = Object.keys(archive.files);
    expect(paths.some((path) => path.endsWith(`${id}/article.json`))).toBe(true);
    expect(paths.some((path) => path.endsWith(`${id}/snapshots/snapshot-1/ch-1.html`))).toBe(true);
    expect(paths.some((path) => path.includes(`Deleted Books/${deleted.id}/snapshots/`))).toBe(true);
    const catalog = paths.find((path) => path.endsWith('_catalog.txt'))!;
    expect(await archive.file(catalog)!.async('string')).toContain(`Dispatch  —  ${id}`);
    const noSnapshots = await JSZip.loadAsync((await libraryZip(backend, { snapshots: false })).zip);
    expect(Object.keys(noSnapshots.files).some((path) => path.includes('/snapshots/'))).toBe(false);
    const other = memoryBackend();
    expect(await importLibraryZip(other, zip)).toEqual({ added: 2, skipped: 0 });
    const there = createLibrary(other);
    expect(await there.readBookMeta(id)).toMatchObject({ goldfish: { type: 'article' } });
    expect(await there.snapshotRead(id, 'snapshot-1', 'ch-1.html')).toBe('snapshot');
    expect(await importLibraryZip(other, zip)).toEqual({ added: 0, skipped: 2 });
    const next = await there.createBook({ type: 'article' });
    expect(String(next.id).slice(-2)).toBe('ad');
  });

  it('rejects shared-suffix collisions across item types before importing', async () => {
    const other = memoryBackend();
    const there = createLibrary(other);
    const article = await there.createBook({ type: 'article' });
    expect(String(article.id).slice('article-'.length)).toBe(bookId.slice('book-'.length));
    await there.readLibrary();
    await lib.readLibrary();
    const archive = (await libraryZip(backend, { snapshots: true })).zip;
    await expect(importLibraryZip(other, archive)).rejects.toThrow('Item ID collision');
    expect(await there.readBookMeta(article.id)).not.toBeNull();
    expect(await there.readBookMeta(bookId)).toBeNull();
  });

  it('keeps purged IDs reserved in exports and does not roll counters backwards on import', async () => {
    const retired = await lib.createBook({ type: 'article' });
    await lib.deleteBook(retired.id);
    await lib.purgeDeleted(retired.id);
    await lib.readLibrary();
    const archive = (await libraryZip(backend, { snapshots: true })).zip;
    const other = memoryBackend();
    await importLibraryZip(other, archive);
    const there = createLibrary(other);
    const next = await there.createBook({ type: 'article' });
    expect(String(next.id).slice(-2)).toBe('ac');
    await importLibraryZip(other, archive);
    const later = await there.createBook({ type: 'book' });
    expect(String(later.id).slice(-2)).toBe('ad');
  });

  it('rejects older archive IDs before importing anything', async () => {
    const old = 'book-old-post';
    for (const [file, field] of [['book.json', 'goldfish'], ['book.json.bak', 'sunheri']] as const) {
      const archive = new JSZip();
      archive.file('Library/library.json', JSON.stringify({ shelves: [{ id: 's1', bookIds: [old] }] }));
      archive.file(`Library/book-ordinary/book.json`, JSON.stringify({ id: 'book-ordinary', title: 'Novel' }));
      archive.file(`Library/${old}/${file}`, JSON.stringify({ id: old, [field]: { type: 'post' } }));
      const before = await backend.tx((f) => f.list(''));
      await expect(importLibraryZip(backend, await archive.generateAsync({ type: 'uint8array' }))).rejects.toThrow('older item IDs');
      expect(await backend.tx((f) => f.list(''))).toEqual(before);
    }
    const neo = new JSZip();
    neo.file('library.json', JSON.stringify({ shelves: [{ id: 's1', bookIds: ['book-ordinary'] }] }));
    neo.file('book-ordinary/book.json', JSON.stringify({ id: 'book-ordinary', title: 'Novel' }));
    await expect(importLibraryZip(backend, await neo.generateAsync({ type: 'uint8array' }))).rejects.toThrow('older item IDs');
  });
});

it('creates manual backups of an article-only library without snapshots', async () => {
  const backend = memoryBackend();
  const lib = createLibrary(backend);
  const article = await lib.createBook({ title: 'Only article', type: 'article' });
  await lib.snapshotWrite(article.id, 'snapshot-1', 'ch-1.html', 'snapshot');
  const calls: unknown[][] = [];
  const sql = (async (_strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push(values);
    return [];
  }) as unknown as postgres.Sql;
  await createBackup(sql, backend);
  await createBackup(sql, backend);
  expect(calls).toHaveLength(2);
  const archive = await JSZip.loadAsync(calls[0][1] as Buffer);
  expect(Object.keys(archive.files).some((path) => path.endsWith(`${article.id}/article.json`))).toBe(true);
  expect(Object.keys(archive.files).some((path) => path.includes('/snapshots/'))).toBe(false);
});

describe('mergeLibraries', () => {
  it('joins shelves and pen names, and lets what is here stand', () => {
    const merged = mergeLibraries(
      { authorName: 'Here', shelves: [{ id: 's1', name: 'A', bookIds: ['b1'] }], penNames: ['x'] },
      { authorName: 'There', shelves: [{ id: 's1', name: 'A', bookIds: ['b1', 'b2'] }, { id: 's2', name: 'B', bookIds: ['b3'] }], penNames: ['y'], firstRunDone: true },
    )!;
    expect(merged.authorName).toBe('Here');
    expect(merged.firstRunDone).toBe(true);
    expect(merged.penNames).toEqual(['x', 'y']);
    expect(merged.shelves).toEqual([{ id: 's1', name: 'A', bookIds: ['b1', 'b2'] }, { id: 's2', name: 'B', bookIds: ['b3'] }]);
  });
});
