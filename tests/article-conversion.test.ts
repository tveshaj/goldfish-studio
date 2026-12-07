import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { convertArticles } from '../scripts/upgrades/convert-articles.mjs';

const sql = process.env.TEST_DATABASE_URL ? postgres(process.env.TEST_DATABASE_URL, { max: 1 }) : null;

describe.skipIf(!sql)('one-off article conversion', () => {
  const db = sql as postgres.Sql;
  const oldId = 'book-salt-123';
  const newId = 'article-salt-123';
  const bookId = 'book-novel-456';
  const json = (value: unknown) => JSON.stringify(value);

  async function file(path: string, content: string) {
    await db`insert into library_files (path, content, size, mtime)
      values (${path}, ${content}, ${Buffer.byteLength(content)}, 1)`;
  }

  beforeEach(async () => {
    await db`truncate library_files, editor_presence, published_chapters, publication_categories,
      publication_tags, redirects, publications, categories, tags, site_settings, backups cascade`;
    await file('library.json', json({ shelves: [{ bookIds: [oldId, bookId], binding: { parked: [{ id: bookId, before: oldId }] } }] }));
    await file(`${oldId}/book.json`, json({ id: oldId, title: 'Salt', goldfish: { type: 'post' }, chapterOrder: ['ch'] }));
    await file(`${oldId}/book.json.bak`, json({ id: oldId, title: 'Salt' }));
    await file(`${oldId}/chapters/ch.html`, '<p>See /posts/old.</p>');
    await file(`${oldId}/snapshots/s/snapshot.json`, '{"chapterOrder":["ch"]}');
    await file(`${bookId}/book.json`, json({ id: bookId, title: 'Novel' }));
    await file(`Deleted Books/book-gone-1/book.json`, json({ id: 'book-gone-1', title: 'Gone', goldfish: { type: 'post', trashed: { addresses: ['/posts/gone'] } } }));
    await db`insert into publications (book_id, type, slug, title) values (${oldId}, 'post', 'salt', 'Salt')`;
    await db`insert into published_chapters (book_id, chapter_id, slug, position, kind, label, title, html, words)
      values (${oldId}, '', '', 0, 'post', '', '', '<p>See /posts/old.</p>', 2)`;
    const [category] = await db`insert into categories (name, slug) values ('Essays', 'essays') returning id`;
    const [tag] = await db`insert into tags (name, slug) values ('Sea', 'sea') returning id`;
    await db`insert into publication_categories (book_id, category_id) values (${oldId}, ${category.id})`;
    await db`insert into publication_tags (book_id, tag_id) values (${oldId}, ${tag.id})`;
    await db`insert into redirects (from_path, wildcard, book_id) values ('/posts/previous', false, ${oldId})`;
    await db`insert into site_settings (key, value) values ('home_published',
      ${json({ sections: [{ type: 'posts', data: {} }, { type: 'featured', data: { item: oldId, buttonLink: '/posts/salt' } }] })})`;
    await db`insert into backups (day, zip, size) values ('2026-01-01', ${Buffer.from('backup')}, 6)`;
  });

  afterAll(async () => { if (sql) await sql.end(); });

  it('rolls back a dry run and converts references without altering writing or backups', async () => {
    expect(await convertArticles(db)).toMatchObject({ articles: 2, folders: 2, contentLinks: 1, publishedLinks: 1 });
    expect((await db`select type from publications where book_id = ${oldId}`)[0].type).toBe('post');
    expect((await db`select path from library_files where path = ${`${oldId}/book.json`}`)).toHaveLength(1);

    expect(await convertArticles(db, { dryRun: false })).toMatchObject({ articles: 2 });
    const rows = await db`select path, content from library_files order by path`;
    const files = Object.fromEntries(rows.map((r) => [r.path, r.content]));
    expect(JSON.parse(files[`${newId}/article.json`])).toMatchObject({ id: newId, goldfish: { type: 'article' } });
    expect(JSON.parse(files[`${newId}/article.json.bak`])).toMatchObject({ id: newId, goldfish: { type: 'article' } });
    expect(JSON.parse(files['Deleted Books/article-gone-1/article.json'])).toMatchObject({
      id: 'article-gone-1', goldfish: { type: 'article', trashed: { addresses: ['/articles/gone'] } }
    });
    expect(files[`${newId}/chapters/ch.html`]).toBe('<p>See /posts/old.</p>');
    expect(files[`${newId}/snapshots/s/snapshot.json`]).toBe('{"chapterOrder":["ch"]}');
    expect(files[`${bookId}/book.json`]).toBeDefined();
    expect(JSON.parse(files['goldfish-retired-article-ids.json'])).toEqual(expect.arrayContaining([oldId, 'book-gone-1']));
    expect(JSON.parse(files['library.json']).shelves[0]).toMatchObject({
      bookIds: [newId, bookId], binding: { parked: [{ id: bookId, before: newId }] }
    });
    expect((await db`select book_id, type, slug from publications`)[0]).toMatchObject({ book_id: newId, type: 'article', slug: 'salt' });
    for (const table of ['published_chapters', 'publication_categories', 'publication_tags', 'redirects']) {
      expect((await db`select book_id from ${db(table)}`)[0].book_id).toBe(newId);
    }
    expect((await db`select from_path from redirects`)[0].from_path).toBe('/articles/previous');
    expect((await db`select kind from published_chapters`)[0].kind).toBe('article');
    const [home] = await db`select value from site_settings where key = 'home_published'`;
    expect(JSON.parse(home.value).sections).toMatchObject([
      { type: 'articles' }, { data: { item: newId, buttonLink: '/articles/salt' } }
    ]);
    expect(await db`select day from backups`).toHaveLength(1);
    expect(await convertArticles(db, { dryRun: false })).toMatchObject({ articles: 0, folders: 0 });
  });

  it('rejects a destination collision without changing anything', async () => {
    await file(`${newId}/article.json`, '{}');
    await expect(convertArticles(db, { dryRun: false })).rejects.toThrow('Destination already exists');
    expect((await db`select book_id, type from publications`)[0]).toMatchObject({ book_id: oldId, type: 'post' });
    expect((await db`select path from library_files where path = ${`${oldId}/book.json`}`)).toHaveLength(1);
  });

  it('refuses to guess the type of an orphaned folder, even when a backup exists', async () => {
    await file('book-orphan/book.json.bak', json({ id: 'book-orphan', goldfish: { type: 'post' } }));
    await expect(convertArticles(db, { dryRun: false })).rejects.toThrow('Missing metadata in book-orphan');
    expect((await db`select type from publications where book_id = ${oldId}`)[0].type).toBe('post');
  });

  it('refuses conflicting legacy and current item types', async () => {
    await db`update library_files set content = ${json({ id: bookId, goldfish: { type: 'book' }, sunheri: { type: 'post' } })}
      where path = ${`${bookId}/book.json`}`;
    await expect(convertArticles(db, { dryRun: false })).rejects.toThrow('Conflicting item types');
    expect((await db`select type from publications where book_id = ${oldId}`)[0].type).toBe('post');
  });

  it('recognizes legacy article type when current metadata has no type', async () => {
    await db`update library_files set content = ${json({ id: oldId, goldfish: {}, sunheri: { type: 'post', extra: 'preserved' } })}
      where path = ${`${oldId}/book.json`}`;
    await convertArticles(db, { dryRun: false });
    const [row] = await db`select content from library_files where path = ${`${newId}/article.json`}`;
    expect(JSON.parse(row.content).goldfish).toMatchObject({ type: 'article', extra: 'preserved' });
  });

  it('rolls back changes when redirect paths collide', async () => {
    await db`insert into redirects (from_path, wildcard, to_target) values ('/articles/previous', false, '/')`;
    await expect(convertArticles(db, { dryRun: false })).rejects.toThrow('Redirect collision');
    expect((await db`select book_id, type from publications`)[0]).toMatchObject({ book_id: oldId, type: 'post' });
    expect((await db`select path from library_files where path = ${`${oldId}/book.json`}`)).toHaveLength(1);
    expect(await db`select path from library_files where path = ${`${newId}/article.json`}`).toHaveLength(0);
  });
});
