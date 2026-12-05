import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { convertItemIds } from '../scripts/upgrades/convert-item-ids.mjs';

const sql = process.env.TEST_DATABASE_URL ? postgres(process.env.TEST_DATABASE_URL, { max: 1 }) : null;

describe.skipIf(!sql)('compact item ID conversion', () => {
  const db = sql as postgres.Sql;
  const now = new Date('2026-11-23T09:00:00Z');
  const stringify = JSON.stringify;
  async function file(path: string, value: unknown) {
    const content = typeof value === 'string' ? value : stringify(value);
    await db`insert into library_files (path, content, size, mtime)
      values (${path}, ${content}, ${Buffer.byteLength(content)}, 1)`;
  }
  beforeEach(async () => {
    await db`truncate library_files, editor_presence, published_chapters, publication_categories,
      publication_tags, redirects, publications, categories, tags, site_settings, backups cascade`;
    await file('library.json', { shelves: [{ bookIds: ['book-old', 'article-old'], binding: { parked: [{ id: 'book-old', before: 'article-old' }] } }] });
    await file('book-old/book.json', { id: 'book-old', created: '2026-11-01T00:00:00Z', title: 'Book' });
    await file('book-old/book.json.bak', { id: 'book-old', title: 'Book' });
    await file('book-old/chapters/ch.html', 'words');
    await file('Deleted Books/book-old-extra/book.json', { id: 'book-old', created: '2026-11-01T00:00:00Z' });
    await file('article-old/article.json', { id: 'article-old', created: '2026-11-02T00:00:00Z', goldfish: { type: 'article' } });
    await file('Deleted Books/article-trash/article.json', { id: 'article-trash', goldfish: { type: 'article' } });
    await db`insert into publications (book_id, type, slug, title) values ('article-old', 'article', 'readable-slug', 'Article')`;
    await db`insert into published_chapters (book_id, chapter_id, slug, position, kind, label, title, html, words)
      values ('article-old', '', '', 0, 'article', '', '', '<p>words</p>', 1)`;
    const [category] = await db`insert into categories (name, slug) values ('Essays', 'essays') returning id`;
    const [tag] = await db`insert into tags (name, slug) values ('Tag', 'tag') returning id`;
    await db`insert into publication_categories (book_id, category_id) values ('article-old', ${category.id})`;
    await db`insert into publication_tags (book_id, tag_id) values ('article-old', ${tag.id})`;
    await db`insert into redirects (from_path, wildcard, book_id) values ('/articles/old-slug', false, 'article-old')`;
    await db`insert into editor_presence (book_id, instance_id, expires_at) values ('article-old', 'tab', now())`;
    await db`insert into site_settings (key, value) values ('home_published',
      ${stringify({ sections: [{ type: 'featured', data: { item: 'article-old', buttonLink: '/articles/readable-slug' } }] })})`;
    await db`insert into backups (day, zip, size) values ('2026-01-01', ${Buffer.from('backup')}, 6)`;
  });
  afterAll(async () => { if (sql) await sql.end(); });

  it('rolls back dry runs and migrates folders, references, counters and public records', async () => {
    expect(await convertItemIds(db, { now })).toEqual({ items: 3, folders: 4, missingDates: 1 });
    expect(await db`select path from library_files where path = 'book-old/book.json'`).toHaveLength(1);
    expect(await convertItemIds(db, { dryRun: false, now })).toEqual({ items: 3, folders: 4, missingDates: 1 });
    const rows = await db`select path, content from library_files`;
    const files = Object.fromEntries(rows.map((row) => [row.path, row.content]));
    expect(JSON.parse(files['book-1ABaa/book.json'])).toMatchObject({ id: 'book-1ABaa', title: 'Book' });
    expect(JSON.parse(files['book-1ABaa/book.json.bak']).id).toBe('book-1ABaa');
    expect(JSON.parse(files['Deleted Books/book-1ABaa-extra/book.json']).id).toBe('book-1ABaa');
    expect(JSON.parse(files['article-1ABab/article.json']).id).toBe('article-1ABab');
    expect(JSON.parse(files['Deleted Books/article-1ABac/article.json']).id).toBe('article-1ABac');
    expect(files['book-1ABaa/chapters/ch.html']).toBe('words');
    expect(JSON.parse(files['goldfish-id-counters.json'])).toEqual({ '1AB': 'ac' });
    expect(JSON.parse(files['goldfish-retired-article-ids.json'])).toEqual(expect.arrayContaining(['book-old', 'article-old', 'article-trash']));
    expect(JSON.parse(files['library.json']).shelves[0]).toMatchObject({
      bookIds: ['book-1ABaa', 'article-1ABab'], binding: { parked: [{ id: 'book-1ABaa', before: 'article-1ABab' }] },
    });
    expect((await db`select book_id, slug from publications`)[0]).toMatchObject({ book_id: 'article-1ABab', slug: 'readable-slug' });
    for (const table of ['published_chapters', 'publication_categories', 'publication_tags', 'redirects']) {
      expect((await db`select book_id from ${db(table)}`)[0].book_id).toBe('article-1ABab');
    }
    expect(await db`select book_id from editor_presence`).toHaveLength(0);
    const [home] = await db`select value from site_settings where key = 'home_published'`;
    expect(JSON.parse(home.value).sections[0].data).toEqual({ item: 'article-1ABab', buttonLink: '/articles/readable-slug' });
    expect(await db`select day from backups`).toHaveLength(1);
    expect(await convertItemIds(db, { dryRun: false, now })).toMatchObject({ items: 0, folders: 0 });
  });

  it('fails atomically when a metadata backup has another identity', async () => {
    await db`update library_files set content = ${stringify({ id: 'book-other' })} where path = 'book-old/book.json.bak'`;
    await expect(convertItemIds(db, { dryRun: false, now })).rejects.toThrow('Conflicting metadata identity');
    expect(await db`select path from library_files where path = 'book-old/book.json'`).toHaveLength(1);
    expect((await db`select book_id from publications`)[0].book_id).toBe('article-old');
    expect(await db`select path from library_files where path = 'goldfish-id-counters.json'`).toHaveLength(0);
  });

  it('rejects conflicting compact IDs without changing existing items', async () => {
    await file('book-1ABaa/book.json', { id: 'book-1ABaa' });
    await file('article-1ABaa/article.json', { id: 'article-1ABaa' });
    await expect(convertItemIds(db, { dryRun: false, now })).rejects.toThrow('Item ID collision');
    expect(await db`select path from library_files where path = 'book-old/book.json'`).toHaveLength(1);
    expect((await db`select book_id from publications`)[0].book_id).toBe('article-old');
  });

  it('rolls back when a shelf references a missing item', async () => {
    await db`update library_files set content = ${stringify({ shelves: [{ bookIds: ['book-missing'] }] })} where path = 'library.json'`;
    await expect(convertItemIds(db, { dryRun: false, now })).rejects.toThrow('Library references a missing item');
    expect(await db`select path from library_files where path = 'book-old/book.json'`).toHaveLength(1);
  });
});
