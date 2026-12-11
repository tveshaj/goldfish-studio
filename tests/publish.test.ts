import { beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { pgBackend } from '@/server/library/files';
import { createLibrary } from '@/server/library/store';
import { excerptOf, publicHtml, slugify, wordsOf } from '@/server/publish/sanitize';
import { createPublisher, PublishError } from '@/server/publish/store';
import { cleanPrivatePassword, createPrivacy, NO_ACCESS, openKeys, opens, PrivacyError, sealKeys } from '@/server/publish/private';
import { entriesOf, isArticle } from '@/server/publish/structure';
import { createRedirects, RedirectError } from '@/server/redirects';
import { createTaxonomy, inOrder, TaxonomyError, termSlug, within } from '@/server/taxonomy';

describe('what readers get of a chapter', () => {
  it('keeps the prose and its formatting', () => {
    const html = '<p>It was <i>late</i>, and <b>cold</b>.</p><p class="scene-break">***</p><p class="poetry">A line</p><p style="text-align:center">Centered</p>';
    expect(publicHtml(html)).toBe(html);
  });

  it('drops notes to self whole: placeholders, outline ghosts and the breaks planted for them', () => {
    const html = '<p>She met <span class="ph-mark" data-id="s1">NAME?</span> at the pier.</p>'
      + '<p class="scene-break" data-sec-brk="sec-9">***</p><p class="ghost" data-sec-id="sec-9">Then the storm arrives</p>'
      + '<p>Kept.<span class="darling-anchor" data-id="d1"></span></p>';
    expect(publicHtml(html)).toBe('<p>She met  at the pier.</p><p>Kept.</p>');
  });

  it('lets nothing through that could run or track', () => {
    const html = '<p onclick="steal()">Safe <a href="javascript:alert(1)">words</a><script>alert(1)</script><img src=x onerror=alert(1)></p>'
      + '<p style="text-align:center;background:url(https://evil.example/x)">Centered</p><iframe src="https://evil.example"></iframe>';
    expect(publicHtml(html)).toBe('<p>Safe words</p><p style="text-align:center">Centered</p>');
  });

  it('numbers footnotes and sets them below', () => {
    const html = '<p>The cyclone<span class="fn" data-note="October 1999 &amp; after" contenteditable="false">\u200B</span> came.</p>';
    expect(publicHtml(html)).toBe('<p>The cyclone<sup>1</sup> came.</p><p class="footnote"><sup>1</sup> October 1999 &amp; after</p>');
  });

  it('trims leading and trailing empty lines, keeps interior blank lines for stanza breaks, and counts and excerpts the words', () => {
    expect(publicHtml('<p><br></p><p>One two</p><p>&nbsp;</p>')).toBe('<p>One two</p>');
    expect(publicHtml('<p><br></p><p>&nbsp;</p>')).toBe('');
    expect(publicHtml('<p class="poetry"><i>First stanza</i></p><p class="poetry"><i><br></i></p><p class="poetry"><i>Second stanza</i></p>'))
      .toBe('<p class="poetry"><i>First stanza</i></p><p class="blank">&nbsp;</p><p class="poetry"><i>Second stanza</i></p>');
    expect(publicHtml('<p>Line one</p><p><br></p><p><br></p><p>Line two</p>'))
      .toBe('<p>Line one</p><p class="blank">&nbsp;</p><p class="blank">&nbsp;</p><p>Line two</p>');
    expect(publicHtml('<p>  Indented verse</p>')).toBe('<p>  Indented verse</p>');
    expect(publicHtml('<p>Text<span class="fn" data-note="Note" contenteditable="false">\u200B</span>.</p><p><br></p>'))
      .toBe('<p>Text<sup>1</sup>.</p><p class="footnote"><sup>1</sup> Note</p>');
    expect(wordsOf('<p>One two</p><p class="blank">&nbsp;</p><p>three &amp; four</p>')).toBe(5);
    expect(excerptOf('<p>' + 'word '.repeat(80) + '</p>', 30)).toBe('word word word word word word…');
    expect(slugify('Red Pill, Blue Pill — The Agony')).toBe('red-pill-blue-pill-the-agony');
  });
});

describe('a book\'s entries, named as NEO names them', () => {
  it('numbers chapters, and parts on their own, and names the rest', () => {
    const meta = {
      chapterOrder: ['d', 'p', 'pt1', 'a', 'b', 'pt2', 'c', 'u', 'toc', 'e'],
      chapterKinds: { d: 'dedication', p: 'prologue', pt1: 'part', pt2: 'part', u: 'unnumbered', toc: 'contents', e: 'epilogue' },
      chapterTitles: { a: ' The Pier ', u: 'Interlude' },
    };
    expect(entriesOf(meta).map((e) => [e.id, e.label, e.title])).toEqual([
      ['d', 'Dedication', ''], ['p', 'Prologue', ''], ['pt1', 'Part I', ''], ['a', 'Chapter 1', 'The Pier'], ['b', 'Chapter 2', ''],
      ['pt2', 'Part II', ''], ['c', 'Chapter 3', ''], ['u', '', 'Interlude'], ['e', 'Epilogue', ''],
    ]);
    expect(entriesOf({ ...meta, restartNumbering: true }).find((e) => e.id === 'c')?.label).toBe('Chapter 1');
  });

  it('gives a lone chapter no number, and reads NEO 1.0 roles', () => {
    expect(entriesOf({ chapterOrder: ['only'] })).toEqual([{ id: 'only', kind: 'chapter', label: '', title: '' }]);
    expect(entriesOf({ chapterOrder: ['x', 'y'], prologue: 'x' }).map((e) => e.label)).toEqual(['Prologue', 'Chapter 1']);
    expect(isArticle({ goldfish: { type: 'article' } })).toBe(true);
    expect(isArticle({})).toBe(false);
  });
});

const sql = process.env.TEST_DATABASE_URL ? postgres(process.env.TEST_DATABASE_URL, { max: 4, onnotice: () => {} }) : null;

describe('a private chapter’s password, and the cookie that remembers it', () => {
  const secret = 'a-test-secret-a-test-secret-a-test-secret';

  it('opens only the keys it was sealed with, and nothing once tampered with or sealed elsewhere', () => {
    const sealed = sealKeys(['k1', 'k2', 'k1'], secret);
    expect(openKeys(sealed, secret)).toEqual(['k1', 'k2']);
    const [payload, mac] = sealed.split('.');
    const forged = Buffer.from(JSON.stringify(['k1', 'k2', 'k3'])).toString('base64url');
    expect(openKeys(`${forged}.${mac}`, secret)).toEqual([]);
    expect(openKeys(`${payload}.${mac}x`, secret)).toEqual([]);
    expect(openKeys(sealed, secret.replace('a', 'b'))).toEqual([]);
    expect(openKeys('', secret)).toEqual([]);
  });

  it('keeps the newest unlocks when there are too many to carry', () => {
    const keys = Array.from({ length: 80 }, (_, i) => `k${i}`);
    expect(openKeys(sealKeys(keys, secret), secret)).toEqual(keys.slice(0, 64));
  });

  it('opens a locked page for the writer and for a reader holding its key, and a public one for anyone', () => {
    expect(opens(NO_ACCESS, null)).toBe(true);
    expect(opens(NO_ACCESS, 'k1')).toBe(false);
    expect(opens({ writer: false, keys: ['k2'] }, 'k1')).toBe(false);
    expect(opens({ writer: false, keys: ['k1'] }, 'k1')).toBe(true);
    expect(opens({ writer: true, keys: [] }, 'k1')).toBe(true);
  });

  it('takes a password of one line, trimmed, between 4 and 200 characters', () => {
    expect(cleanPrivatePassword('  tide-amber ')).toBe('tide-amber');
    for (const bad of ['abc', '    ', 'x'.repeat(201), 'two\nlines', 42]) expect(() => cleanPrivatePassword(bad)).toThrow(PrivacyError);
  });
});

describe.skipIf(!sql)('private chapters (postgres)', () => {
  const db = sql as postgres.Sql;
  const lib = createLibrary(pgBackend(db));
  const pub = createPublisher(db, lib);
  const privacy = createPrivacy(db);
  const keyOf = async (bookId: string, chapterId: string) =>
    (await db`select key from private_passwords where book_id = ${bookId} and chapter_id = ${chapterId}`)[0]?.key as string | undefined;
  let bookId: string;
  // visibility goes out with a publish, as the details do
  const setPassword = (chapterId: string, password: string | null) => pub.publish(bookId, { publish: [], unpublish: [], passwords: { [chapterId]: password } });

  beforeEach(async () => {
    await db`truncate library_files, publications, private_passwords, unlock_attempts, login_attempts cascade`;
    const meta = await lib.createBook({ title: 'The Tide Keeper', author: 'Mira Sen' });
    for (const [id, html] of Object.entries({ one: '<p>Arrival.</p>', two: '<p>The river.</p>', three: '<p>Night.</p>' })) await lib.writeChapter(meta.id, id, html);
    await lib.writeBookMeta(meta.id, { ...meta, chapterOrder: ['one', 'two', 'three'] });
    bookId = meta.id as string;
  });

  it('goes out with a publish, can come before the text does, and is kept through publishing again and unpublishing', async () => {
    await setPassword('two', ' morning-tide ');
    expect((await pub.panel(bookId)).entries.map((e) => [e.id, e.password])).toEqual([['one', null], ['two', 'morning-tide'], ['three', null]]);
    const key = await keyOf(bookId, 'two');
    await pub.publish(bookId, { publish: ['one', 'two'], unpublish: [] });
    await lib.writeChapter(bookId, 'two', '<p>The river, revised.</p>');
    await pub.publish(bookId, { publish: ['two'], unpublish: [] });
    await pub.publish(bookId, { publish: [], unpublish: ['two'] });
    expect(await keyOf(bookId, 'two')).toBe(key);
    expect((await pub.overview())[0]).toMatchObject({ published: 1, private: 0 });
    await pub.publish(bookId, { publish: ['two'], unpublish: [] });
    expect((await pub.overview())[0]).toMatchObject({ published: 2, private: 1 });
  });

  it('ends every unlock when the password changes, and not when the same one is saved again', async () => {
    await setPassword('two', 'morning-tide');
    const key = await keyOf(bookId, 'two');
    await setPassword('two', 'morning-tide');
    expect(await keyOf(bookId, 'two')).toBe(key);
    await setPassword('two', 'amber-wren');
    expect(await keyOf(bookId, 'two')).not.toBe(key);
    await setPassword('two', null);
    expect(await keyOf(bookId, 'two')).toBeUndefined();
  });

  it('opens a lock and its siblings that share the password, and nothing for a wrong one', async () => {
    await setPassword('one', 'morning-tide');
    await setPassword('two', 'morning-tide');
    await setPassword('three', 'amber-wren');
    expect(await privacy.unlock(bookId, 'two', 'Morning-tide')).toBeNull();
    expect(await privacy.unlock(bookId, 'three', 'morning-tide')).toBeNull();
    expect((await privacy.unlock(bookId, 'two', ' morning-tide '))?.sort()).toEqual([await keyOf(bookId, 'one'), await keyOf(bookId, 'two')].sort());
    expect(await privacy.unlock(bookId, 'three', 'amber-wren')).toEqual([await keyOf(bookId, 'three')]);
  });

  it('refuses a part, a chapter that is not in the book and a password too short, and is forgotten with the book', async () => {
    await lib.writeBookMeta(bookId, { ...(await lib.readBookMeta(bookId)), chapterKinds: { one: 'part' } });
    await expect(setPassword('one', 'morning-tide')).rejects.toThrow(PublishError);
    await expect(setPassword('gone', 'morning-tide')).rejects.toThrow(PublishError);
    await expect(setPassword('two', 'abc')).rejects.toThrow(PrivacyError);
    // a bad password stops the whole publish: the chapter does not go out either
    await expect(pub.publish(bookId, { publish: ['three'], unpublish: [], passwords: { three: 'abc' } })).rejects.toThrow(PrivacyError);
    expect((await pub.panel(bookId)).entries.find((e) => e.id === 'three')?.state).toBe('new');
    await setPassword('two', 'morning-tide');
    await pub.remove(bookId);
    expect(await keyOf(bookId, 'two')).toBeUndefined();
  });

  it('holds back a reader after too many wrong passwords, apart from the writer’s sign-in', async () => {
    for (let i = 0; i < 9; i++) await privacy.recordFailure('203.0.113.7');
    expect(await privacy.tooManyTries('203.0.113.7')).toBe(false);
    await privacy.recordFailure('203.0.113.7');
    expect(await privacy.tooManyTries('203.0.113.7')).toBe(true);
    expect(await privacy.tooManyTries('198.51.100.2')).toBe(false);
    expect((await db`select count(*)::int as n from login_attempts`)[0].n).toBe(0);
  });
});

describe.skipIf(!sql)('publishing (postgres)', () => {
  const db = sql as postgres.Sql;
  const lib = createLibrary(pgBackend(db));
  const pub = createPublisher(db, lib);
  let bookId: string;

  async function book(title: string, chapters: Record<string, string>, extra: Record<string, unknown> = {}) {
    const meta = await lib.createBook({ title, author: 'Amrita Panda', type: (extra.goldfish as { type?: string } | undefined)?.type });
    for (const [id, html] of Object.entries(chapters)) await lib.writeChapter(meta.id, id, html);
    await lib.writeBookMeta(meta.id, { ...meta, chapterOrder: Object.keys(chapters), ...extra });
    return meta.id as string;
  }
  const states = async (id = bookId) => Object.fromEntries((await pub.panel(id)).entries.map((e) => [e.id, e.state]));
  const publicCopy = async (chapterId: string, id = bookId) =>
    (await db`select html, revision, generation, slug, label, position from published_chapters where book_id = ${id} and chapter_id = ${chapterId}`)[0];

  beforeEach(async () => {
    await db`truncate narration_recordings, library_files, publications, categories, tags cascade`;
    bookId = await book('The Salt Road', { one: '<p>First words.</p>', two: '<p>Second words.</p>', three: '<p>Third words.</p>' }, { chapterTitles: { two: 'The Pier' } });
  });

  it('starts with nothing public, and suggests an address', async () => {
    const p = await pub.panel(bookId);
    expect(p).toMatchObject({ type: 'book', published: false, path: null, formerSlugs: [], details: { title: 'The Salt Road', author: 'Amrita Panda', slug: 'the-salt-road' } });
    expect(await states()).toEqual({ one: 'new', two: 'new', three: 'new' });
    expect((await pub.overview())[0]).toMatchObject({ bookId, type: 'book', published: 0, total: 3, changed: [], path: null });
  });

  it('publishes only the chapters chosen, each frozen as it was', async () => {
    const p = await pub.publish(bookId, { details: { blurb: 'A walk home.' }, publish: ['one', 'two'], unpublish: [] });
    expect(p).toMatchObject({ published: true, path: '/books/the-salt-road', details: { blurb: 'A walk home.' } });
    expect(await states()).toEqual({ one: 'published', two: 'published', three: 'new' });
    expect(await publicCopy('two')).toMatchObject({ html: '<p>Second words.</p>', revision: 1, slug: 'the-pier', label: 'Chapter 2', position: 1 });
    expect(await publicCopy('three')).toBeUndefined();

    // the draft moves on; the public copy does not, until it is published again
    await lib.writeChapter(bookId, 'one', '<p>First words, revised.</p>');
    expect(await states()).toEqual({ one: 'changed', two: 'published', three: 'new' });
    expect((await publicCopy('one')).html).toBe('<p>First words.</p>');
    expect((await pub.overview())[0]).toMatchObject({ published: 2, changed: ['one'] });
    await pub.publish(bookId, { details: {}, publish: ['one'], unpublish: [] });
    expect(await publicCopy('one')).toMatchObject({ html: '<p>First words, revised.</p>', revision: 2, slug: 'chapter-1' });
    // publishing what has not changed is not a new revision
    await pub.publish(bookId, { details: {}, publish: ['one'], unpublish: [] });
    expect((await publicCopy('one')).revision).toBe(2);
  });

  it('gives each published text snapshot a distinct generation', async () => {
    await pub.publish(bookId, { publish: ['one'], unpublish: [] });
    const first = await publicCopy('one');
    expect((await pub.panel(bookId)).entries.find((entry) => entry.id === 'one')?.publishedGeneration).toBe(first.generation);
    expect((await pub.panel(bookId)).entries.find((entry) => entry.id === 'two')?.publishedGeneration).toBeNull();
    await pub.publish(bookId, { publish: ['one'], unpublish: [] });
    expect((await publicCopy('one')).generation).toBe(first.generation);

    await lib.writeChapter(bookId, 'one', '<p>Revised.</p>');
    await pub.publish(bookId, { publish: ['one'], unpublish: [] });
    const revised = await publicCopy('one');
    expect(revised.generation).not.toBe(first.generation);

    await lib.writeChapter(bookId, 'one', '<p>First words.</p>');
    await pub.publish(bookId, { publish: ['one'], unpublish: [] });
    const restored = await publicCopy('one');
    expect(restored.generation).not.toBe(first.generation);
    expect(restored.generation).not.toBe(revised.generation);

    await pub.publish(bookId, { publish: [], unpublish: ['one'] });
    await pub.publish(bookId, { publish: ['one'], unpublish: [] });
    const republished = await publicCopy('one');
    expect(republished.revision).toBe(1);
    expect(republished.generation).not.toBe(restored.generation);
  });

  it('keeps a chapter\'s address, and follows the draft\'s order and numbering', async () => {
    await pub.publish(bookId, { details: {}, publish: ['one', 'three'], unpublish: [] });
    const meta = (await lib.readBookMeta(bookId))!;
    await lib.writeBookMeta(bookId, { ...meta, chapterOrder: ['three', 'two', 'one'] });
    await pub.publish(bookId, { details: {}, publish: [], unpublish: [] });
    expect(await publicCopy('three')).toMatchObject({ slug: 'chapter-3', label: 'Chapter 1', position: 0 });
    expect(await publicCopy('one')).toMatchObject({ slug: 'chapter-1', label: 'Chapter 3', position: 2 });
  });

  it('says when a public chapter has left the draft, and unpublishes on request', async () => {
    await pub.publish(bookId, { details: {}, publish: ['one', 'two'], unpublish: [] });
    const meta = (await lib.readBookMeta(bookId))!;
    await lib.writeBookMeta(bookId, { ...meta, chapterOrder: ['one', 'three'] });
    expect(await states()).toEqual({ one: 'published', three: 'new', two: 'removed' });
    const p = await pub.publish(bookId, { details: {}, publish: [], unpublish: ['two', 'one'] });
    expect(p).toMatchObject({ published: false, path: null });
  });

  it('refuses an empty chapter, a chapter that is gone, a taken address and a cover that is not a picture', async () => {
    await lib.writeChapter(bookId, 'three', '<p><br></p>');
    await expect(pub.publish(bookId, { details: {}, publish: ['three'], unpublish: [] })).rejects.toThrow('Chapter 3 has no words yet');
    await expect(pub.publish(bookId, { details: {}, publish: ['nope'], unpublish: [] })).rejects.toBeInstanceOf(PublishError);
    await expect(pub.publish(bookId, { details: {}, publish: ['one'], unpublish: [], cover: new Uint8Array([1, 2, 3]) })).rejects.toThrow('picture');
    await pub.publish(bookId, { details: {}, publish: ['one'], unpublish: [] });
    const other = await book('The Salt Road', { a: '<p>Another.</p>' });
    await expect(pub.publish(other, { details: { slug: 'The Salt Road' }, publish: ['a'], unpublish: [] })).rejects.toThrow('already used');
    // with no address asked for, the next free one is taken
    expect((await pub.publish(other, { details: {}, publish: ['a'], unpublish: [] })).path).toBe('/books/the-salt-road-2');
    await expect(pub.panel('book-missing')).rejects.toBeInstanceOf(PublishError);
    await expect(pub.panel('../etc')).rejects.toThrow();
  });

  it('publishes a article whole, under one address', async () => {
    const articleId = await book('On Waiting', { a: '<p>Opening.</p>', b: '<p>Later.</p>' }, { goldfish: { type: 'article' }, chapterTitles: { b: 'Afterword' } });
    expect((await pub.panel(articleId)).entries).toMatchObject([{ id: '', kind: 'article', state: 'new', draftHtml: '<p>Opening.</p><h2>Afterword</h2><p>Later.</p>' }]);
    const p = await pub.publish(articleId, { details: {}, publish: [''], unpublish: [], cover: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]) });
    expect(p).toMatchObject({ type: 'article', published: true, path: '/articles/on-waiting', hasCover: true, coverVersion: 1 });
    await lib.writeChapter(articleId, 'a', '<p>Opening, again.</p>');
    expect(await states(articleId)).toEqual({ '': 'changed' });
    expect((await pub.publish(articleId, { details: {}, publish: [], unpublish: [], cover: null })).hasCover).toBe(false);
  });

  it('takes a book off the site whole, and frees its address', async () => {
    await pub.publish(bookId, { details: {}, publish: ['one', 'two'], unpublish: [] });
    await pub.remove(bookId);
    expect(await db`select 1 from published_chapters`).toHaveLength(0);
    expect(await pub.panel(bookId)).toMatchObject({ published: false, path: null });
    const other = await book('The Salt Road', { a: '<p>Another.</p>' });
    expect((await pub.publish(other, { details: {}, publish: ['a'], unpublish: [] })).path).toBe('/books/the-salt-road');
  });

  it('moves to a new address and leaves a redirect at the old one, which holds it until it is deleted', async () => {
    const moves = createRedirects(db);
    await pub.publish(bookId, { details: {}, publish: ['one', 'two'], unpublish: [] });
    const moved = await pub.publish(bookId, { details: { slug: 'Salt Road' }, publish: [], unpublish: [] });
    expect(moved).toMatchObject({ path: '/books/salt-road', formerSlugs: ['the-salt-road'] });
    // chapter for chapter, with the feed and the cover
    expect((await moves.resolve('/books/the-salt-road'))?.to).toBe('/books/salt-road');
    expect((await moves.resolve('/Books/The-Salt-Road/the-pier/'))?.to).toBe('/books/salt-road/the-pier');
    expect((await moves.resolve('/books/the-salt-road/feed.xml'))?.to).toBe('/books/salt-road/feed.xml');
    expect((await moves.resolve('/covers/the-salt-road'))?.to).toBe('/covers/salt-road');
    expect(await moves.list()).toMatchObject([{ from: '/books/the-salt-road/*', to: '/books/salt-road/*', kind: 'moved', title: 'The Salt Road', hits: 0 }]);
    expect(await publicCopy('two')).toMatchObject({ slug: 'the-pier' });

    // moved again: both old addresses go straight to where it is now
    await pub.publish(bookId, { details: { slug: 'road' }, publish: [], unpublish: [] });
    expect((await moves.resolve('/books/the-salt-road/the-pier'))?.to).toBe('/books/road/the-pier');
    expect((await moves.follow('/books/salt-road'))).toBe('/books/road');
    expect((await moves.list()).find((r) => r.key === '/books/salt-road')).toMatchObject({ hits: 1 });

    // an address a redirect starts from is not given to anything else, asked for or not
    const other = await book('The Salt Road', { a: '<p>Another.</p>' }, { goldfish: { type: 'article' } });
    await expect(pub.publish(other, { details: { slug: 'salt-road' }, publish: [''], unpublish: [] })).rejects.toThrow('is a redirect');
    expect((await pub.publish(other, { details: {}, publish: [''], unpublish: [] })).path).toBe('/articles/the-salt-road-2');
    // until the redirect is deleted
    expect(await moves.remove('/books/salt-road')).toBe(true);
    expect((await pub.publish(other, { details: { slug: 'salt-road' }, publish: [], unpublish: [] })).path).toBe('/articles/salt-road');
    expect((await moves.resolve('/articles/the-salt-road-2'))?.to).toBe('/articles/salt-road');
    expect(await moves.resolve('/articles/the-salt-road-2/anything')).toBeNull();

    // back at an address it had before: that redirect goes
    const back = await pub.publish(bookId, { details: { slug: 'the-salt-road' }, publish: [], unpublish: [] });
    expect(back).toMatchObject({ path: '/books/the-salt-road', formerSlugs: ['road'] });
    expect(await moves.resolve('/books/the-salt-road')).toBeNull();
    // off the site, it sends nobody anywhere; in the Trash, its redirects go with it
    await pub.publish(bookId, { publish: [], unpublish: ['one', 'two'] });
    expect(await moves.resolve('/books/road')).toBeNull();
    await pub.remove(bookId);
    expect((await moves.list()).map((r) => r.key)).toEqual(['/articles/the-salt-road-2']);
  });

  it('takes redirects added by hand, and refuses the ones that could not work', async () => {
    const moves = createRedirects(db);
    await pub.publish(bookId, { details: {}, publish: ['one'], unpublish: [] });
    await moves.add('/Old-Essay/', '/books/the-salt-road');
    await moves.add('/journal/*', '/articles/*');
    await moves.add('/journal/2019/*', 'https://example.com/archive');
    await moves.add('/journal/about', '/#books');
    await moves.add('/books/*', '/');
    const to = async (path: string) => (await moves.resolve(path))?.to ?? null;
    expect(await to('/old-essay')).toBe('/books/the-salt-road');
    expect(await to('/old-essay/more')).toBeNull();
    // the rest of the address is carried only where To ends in /* too
    expect(await to('/journal/on-leaving')).toBe('/articles/on-leaving');
    expect(await to('/journal')).toBe('/articles');
    // the longest /* answers, and an exact address before any
    expect(await to('/journal/2019/may/first')).toBe('https://example.com/archive');
    expect(await to('/journal/about')).toBe('/#books');
    expect(await to('/books/gone/chapter-1')).toBe('/');
    expect(await to('/nothing')).toBeNull();
    expect(await to('/has space')).toBeNull();

    const refused: [string, string, string][] = [
      ['/*', '/', 'whole site'], ['/', '/articles', 'home page'], ['old', '/', 'path on this site'], ['/a b', '/', 'path on this site'],
      ['/studio/x', '/', 'site itself'], ['/api/*', '/', 'site itself'], ['/feed.xml', '/', 'site itself'], ['/covers/x', '/', 'site itself'],
      ['/x', 'javascript:alert(1)', 'full address'], ['/x', '//evil.example', 'full address'], ['/x', '/y/*', 'only when From does'],
      ['/x', '/x', 'circle'], ['/x/*', '/x/y', 'circle'], ['/x', '/old-essay', 'itself redirected'], ['/x', '/journal/deep', 'itself redirected'],
      ['/articles', '/x', 'chain'], ['/old-essay', '/x', 'already a redirect'],
      ['/books/the-salt-road', '/x', 'page is live'], ['/books/the-salt-road/chapter-1', '/x', 'page is live'], ['/books/the-salt-road/feed.xml', '/x', 'page is live'],
    ];
    for (const [from, target, why] of refused) await expect(moves.add(from, target), `${from} → ${target}`).rejects.toThrow(why);
    await expect(moves.add('/x', 7)).rejects.toBeInstanceOf(RedirectError);
    expect(await moves.list()).toHaveLength(5);
    expect(await moves.remove('/journal')).toBe(true);
    expect(await moves.remove('/journal')).toBe(false);
    expect(await to('/journal/on-leaving')).toBeNull();
  });

  it('forgets the redirects that led to a book erased for good, unless something else lives there now', async () => {
    const moves = createRedirects(db);
    await pub.publish(bookId, { details: {}, publish: ['one'], unpublish: [] });
    await pub.publish(bookId, { details: { slug: 'inland' }, publish: [], unpublish: [] });
    await moves.add('/old-essay', '/books/inland/chapter-1');
    await moves.add('/older/*', '/books/inland/*');
    await moves.add('/away', 'https://example.com/books/inland');
    const was = await pub.addresses(bookId);
    expect(was).toEqual(['/books/inland', '/books/the-salt-road']);
    expect(await pub.addresses('book-never-published')).toEqual([]);
    // in the Trash: its own redirects are gone, the writer's still stand
    await pub.remove(bookId);
    expect((await moves.list()).map((r) => r.key).sort()).toEqual(['/away', '/old-essay', '/older']);
    // another book takes one of the addresses before the first is erased
    const other = await book('The Salt Road', { a: '<p>Another.</p>' });
    expect((await pub.publish(other, { details: {}, publish: ['a'], unpublish: [] })).path).toBe('/books/the-salt-road');
    await moves.add('/third', '/books/the-salt-road');
    expect(await moves.forget(was)).toBe(2);
    expect((await moves.list()).map((r) => r.key).sort()).toEqual(['/away', '/third']);
  });

  it('keeps the draft a chapter was published from, to go back to', async () => {
    const raw = '<p>First <span class="ph-mark" data-id="s1">NAME?</span> words.</p>';
    await lib.writeChapter(bookId, 'one', raw);
    await pub.publish(bookId, { details: {}, publish: ['one', 'two'], unpublish: [] });
    expect((await pub.panel(bookId)).entries[0].restore).toBeNull();

    await lib.writeChapter(bookId, 'one', '<p>A mistake.</p>');
    const meta = (await lib.readBookMeta(bookId))!;
    await lib.writeBookMeta(bookId, { ...meta, chapterTitles: { two: 'The Dock' } });
    const [one, two] = (await pub.panel(bookId)).entries;
    expect(one).toMatchObject({ state: 'changed', restore: [{ id: 'one', title: '', html: raw }] });
    expect(two).toMatchObject({ state: 'changed', restore: [{ id: 'two', title: 'The Pier', html: '<p>Second words.</p>' }] });
    // one published before drafts were kept goes back to its public text
    await db`update published_chapters set source = null where book_id = ${bookId}`;
    expect((await pub.panel(bookId)).entries[0].restore).toEqual([{ id: 'one', title: '', html: '<p>First  words.</p>' }]);
  });

  it('takes the title page and the cover from the manuscript, and says when they have moved on', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
    await pub.publish(bookId, { details: { blurb: 'A walk home.' }, publish: ['one'], unpublish: [], cover: png });
    expect(await pub.panel(bookId)).toMatchObject({ detailsChanged: [], live: { title: 'The Salt Road' }, coverPath: '/covers/the-salt-road?v=1' });

    const meta = (await lib.readBookMeta(bookId))!;
    await lib.writeBookMeta(bookId, { ...meta, title: 'The Salt Roads', coverSeed: 'another' });
    expect(await pub.panel(bookId)).toMatchObject({
      detailsChanged: ['title', 'cover'], live: { title: 'The Salt Road' },
      details: { title: 'The Salt Roads', blurb: 'A walk home.', slug: 'the-salt-road' },
    });
    expect((await pub.overview())[0]).toMatchObject({ changed: [], detailsChanged: true });
    // with the details left out, the site keeps the ones it has
    await pub.publish(bookId, { publish: ['two'], unpublish: [] });
    await pub.publish(bookId, { publish: [], unpublish: ['two'] });
    expect((await pub.panel(bookId)).detailsChanged).toEqual(['title', 'cover']);

    const after = await pub.publish(bookId, { details: {}, publish: [], unpublish: [], cover: png });
    expect(after).toMatchObject({
      detailsChanged: [], live: { title: 'The Salt Roads' }, details: { blurb: 'A walk home.' }, coverVersion: 2, path: '/books/the-salt-road',
    });
    expect((await pub.overview())[0]).toMatchObject({ title: 'The Salt Roads', detailsChanged: false });
  });

  it('keeps what search engines and shared links are told, each part left alone unless given', async () => {
    const pic = 'b'.repeat(32);
    await pub.publish(bookId, { details: { description: ' A walk\nhome. ', shareImage: pic, shareAlt: 'The sea', noindex: true, blockAi: true }, publish: ['one'], unpublish: [] });
    expect((await pub.panel(bookId)).details).toMatchObject({ description: 'A walk home.', shareImage: pic, shareAlt: 'The sea', noindex: true, blockAi: true });
    await pub.publish(bookId, { details: { blurb: 'Blurb.' }, publish: [], unpublish: [] });
    expect((await pub.panel(bookId)).details).toMatchObject({ blurb: 'Blurb.', description: 'A walk home.', shareImage: pic, noindex: true, blockAi: true });
    await pub.publish(bookId, { details: { shareImage: 'not-a-picture', noindex: false, blockAi: false }, publish: [], unpublish: [] });
    expect((await pub.panel(bookId)).details).toMatchObject({ shareImage: '', noindex: false, blockAi: false });
  });

  it('files a book under categories and tags, as it is published', async () => {
    const tax = createTaxonomy(db);
    const { created: essays } = await tax.addCategory('Essays', null);
    const { created: personal } = await tax.addCategory(' Personal ', essays.id);
    await expect(tax.addCategory('personal', essays.id)).rejects.toBeInstanceOf(TaxonomyError);
    await expect(tax.addCategory('', null)).rejects.toThrow('needs a name');
    await expect(tax.addCategory('Orphan', 99999)).rejects.toBeInstanceOf(TaxonomyError);
    const { created: other } = await tax.addCategory('Personal', null);
    expect([personal.path, other.path]).toEqual(['/category/essays/personal', '/category/personal']);
    expect((await tax.categories()).map((c) => [c.name, c.depth])).toEqual([['Essays', 0], ['Personal', 1], ['Personal', 0]]);

    await pub.publish(bookId, { details: { categories: [personal.id], tags: ['Grief', 'the sea', 'grief', '  '] }, publish: ['one'], unpublish: [] });
    expect((await pub.panel(bookId)).details).toMatchObject({ categories: [personal.id], tags: ['Grief', 'the sea'] });
    // a tag keeps its first spelling; one no longer carried goes
    const article = await book('On Leaving', { a: '<p>Words.</p>' });
    await pub.publish(article, { details: { tags: ['GRIEF', 'Odisha'] }, publish: ['a'], unpublish: [] });
    expect((await pub.panel(article)).details.tags).toEqual(['Grief', 'Odisha']);
    await pub.publish(article, { details: { tags: [] }, publish: [], unpublish: [] });
    expect((await tax.tags()).map((t) => t.name)).toEqual(['Grief', 'the sea']);
    await expect(pub.publish(bookId, { details: { categories: [99999] }, publish: [], unpublish: [] })).rejects.toBeInstanceOf(TaxonomyError);
    // leaving the site takes its tags with it; categories stay, empty
    await pub.remove(bookId);
    expect(await tax.tags()).toEqual([]);
    expect(await tax.categories()).toHaveLength(3);
  });

  it('saves category order and structure, promoting children and unlinking only deleted categories', async () => {
    const tax = createTaxonomy(db);
    const a = (await tax.addCategory('A', null)).created;
    const b = (await tax.addCategory('B', null)).created;
    const child = (await tax.addCategory('Child', a.id)).created;
    const leaf = (await tax.addCategory('Leaf', child.id)).created;
    await pub.publish(bookId, { details: { categories: [a.id, child.id], tags: [] }, publish: ['one'], unpublish: [] });
    const before = await tax.categories();
    const original = before.map(({ id, name, parentId, position }) => ({ id, name, parentId, position }));
    const next = await tax.manage(original, [
      { id: b.id, parentId: null }, { id: child.id, parentId: null }, { id: leaf.id, parentId: child.id },
    ]);
    expect(next.map((c) => [c.name, c.path])).toEqual([
      ['B', '/category/b'], ['Child', '/category/child'], ['Leaf', '/category/child/leaf'],
    ]);
    expect((await pub.panel(bookId)).details.categories).toEqual([child.id]);
    expect((await db`select count(*)::int as n from published_chapters where book_id = ${bookId}`)[0].n).toBe(1);
    expect((await tax.addCategory('Later', null)).categories.map((c) => c.name)).toEqual(['B', 'Child', 'Leaf', 'Later']);
    await expect(tax.manage(original, [])).rejects.toThrow('changed elsewhere');
  });

  it('rejects invalid trees and sibling conflicts without changing anything', async () => {
    const tax = createTaxonomy(db);
    const a = (await tax.addCategory('A', null)).created;
    const b = (await tax.addCategory('B', null)).created;
    const child = (await tax.addCategory('B', a.id)).created;
    const before = await tax.categories();
    const original = before.map(({ id, name, parentId, position }) => ({ id, name, parentId, position }));
    await expect(tax.manage(original, [
      { id: a.id, parentId: child.id }, { id: child.id, parentId: a.id }, { id: b.id, parentId: null },
    ])).rejects.toThrow('descendants');
    await expect(tax.manage(original, [
      { id: b.id, parentId: null }, { id: child.id, parentId: null },
    ])).rejects.toThrow('conflicts');
    await expect(tax.manage(original, [{ id: child.id, parentId: a.id }])).rejects.toThrow('deleted');
    await expect(tax.manage(original, [{ id: child.id, parentId: a.id }, { id: a.id, parentId: 99999 }])).rejects.toThrow('deleted');
    await expect(tax.manage(original, [{ id: a.id, parentId: null }, { id: a.id, parentId: null }])).rejects.toThrow('invalid');
    expect(await tax.categories()).toEqual(before);
  });

  it('renames categories without changing their addresses and rejects invalid or stale names', async () => {
    const tax = createTaxonomy(db);
    const a = (await tax.addCategory('Essays', null)).created;
    const b = (await tax.addCategory('Poetry', null)).created;
    const tree = await tax.categories();
    const original = tree.map(({ id, name, parentId, position }) => ({ id, name, parentId, position }));
    for (const name of ['', ' ', 'x'.repeat(81), 'poetry']) {
      await expect(tax.manage(original, [{ id: a.id, name, parentId: null }, { id: b.id, parentId: null }])).rejects.toBeInstanceOf(TaxonomyError);
      expect(await tax.categories()).toEqual(tree);
    }
    const next = await tax.manage(original, [{ id: a.id, name: '  Personal   essays ', parentId: null }, { id: b.id, parentId: null }]);
    expect(next[0]).toMatchObject({ id: a.id, name: 'Personal essays', slug: 'essays', path: '/category/essays' });
    await expect(tax.manage(original, [])).rejects.toThrow('changed elsewhere');
  });
});

describe('the tree of categories', () => {
  const rows = [
    { id: 3, name: 'Poetry', slug: 'poetry', parentId: null }, { id: 1, name: 'Essays', slug: 'essays', parentId: null },
    { id: 2, name: 'Personal', slug: 'personal', parentId: 1 }, { id: 4, name: 'Grief', slug: 'grief', parentId: 2 },
  ];
  it('reads in order, each under its parent, with its address', () => {
    expect(inOrder(rows).map((c) => `${'  '.repeat(c.depth)}${c.path}`)).toEqual([
      '/category/essays', '  /category/essays/personal', '    /category/essays/personal/grief', '/category/poetry',
    ]);
  });
  it('keeps alphabetical order for migrated siblings with equal positions', () => {
    const migrated = rows.map((row) => ({ ...row, position: 0 }));
    expect(inOrder(migrated).map((c) => c.name)).toEqual(['Essays', 'Personal', 'Grief', 'Poetry']);
  });
  it('takes in the ones under a category', () => {
    expect(within(inOrder(rows), 1).sort()).toEqual([1, 2, 4]);
    expect(within(inOrder(rows), 3)).toEqual([3]);
  });
  it('gives a name in another script an address of its own', () => {
    expect(termSlug('The Sea', 'tag')).toBe('the-sea');
    expect(termSlug('ସମୁଦ୍ର', 'tag')).toMatch(/^tag-[a-f0-9]{8}$/);
    expect(termSlug('ସମୁଦ୍ର', 'tag')).not.toBe(termSlug('ନଦୀ', 'tag'));
  });
});
