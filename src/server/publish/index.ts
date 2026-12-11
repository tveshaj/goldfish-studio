import { db } from '@/server/db/client';
import { narrationAvailable } from '@/server/narration/available';
import { library } from '@/server/library';
import { inOrder, type Category, type Tag } from '@/server/taxonomy';
import { NO_ACCESS, opens, type Access } from './private';
import { createPublisher, PublishError, type DraftPreview, type ItemType, type Publisher } from './store';
import { excerptOf } from './sanitize';

export const publisher = (): Publisher => createPublisher(db(), library());

// ---- what the public pages read: published copies only, never the library ----
// A private chapter's or article's text (and anything made from it: excerpts, feeds, narration)
// is read only for an Access that opens it. Left out, the access is a stranger's.

export interface PublicItem {
  bookId: string;
  type: ItemType;
  slug: string;
  title: string;
  subtitle: string;
  author: string;
  blurb: string;
  cover: string | null;
  chapters: number;
  words: number;
  firstAt: Date;
  lastAt: Date;
  /** an article's opening words, where it has no summary of its own */
  excerpt: string;
  /** search & sharing: description, the picture a shared link shows (a path), hidden from search engines */
  description: string;
  shareImage: string | null;
  shareAlt: string;
  noindex: boolean;
  /** an article readers open with a password */
  locked: boolean;
  categories: Category[];
  tags: Tag[];
}

export interface PublicChapter {
  slug: string;
  kind: string;
  label: string;
  title: string;
  words: number;
  firstAt: Date;
  publishedAt: Date;
  /** readers open it with a password */
  locked: boolean;
}

export const pathOf = (item: { type: ItemType; slug: string }, chapter?: { slug: string }) =>
  `/${item.type === 'article' ? 'articles' : 'books'}/${item.slug}${chapter ? `/${chapter.slug}` : ''}`;

type Row = Record<string, unknown>;

const item = (r: Row): PublicItem => ({
  bookId: r.book_id as string,
  type: r.type as ItemType, slug: r.slug as string, title: r.title as string, subtitle: r.subtitle as string,
  author: r.author as string, blurb: r.blurb as string,
  cover: r.has_cover ? `/covers/${r.slug}?v=${r.cover_version}` : null,
  chapters: r.chapters as number, words: r.words as number, firstAt: r.first_at as Date, lastAt: r.last_at as Date,
  excerpt: (r.blurb as string) || (r.html ? excerptOf(r.html as string) : ''),
  description: r.description as string, shareImage: r.share_image ? `/media/${r.share_image}` : null,
  shareAlt: r.share_alt as string, noindex: r.noindex as boolean, locked: !!r.locked, categories: [], tags: [],
});

const chapter = (r: Row): PublicChapter => ({
  slug: r.slug as string, kind: r.kind as string, label: r.label as string, title: r.title as string,
  words: r.words as number, firstAt: r.first_published_at as Date, publishedAt: r.published_at as Date, locked: !!r.lock_key,
});

export async function listPublic(): Promise<PublicItem[]> {
  const sql = db();
  // (a private article's text is never read here: its excerpt is its summary or nothing)
  const rows = await sql`
    select p.book_id, p.type, p.slug, p.title, p.subtitle, p.author, p.blurb, (p.cover is not null) as has_cover, p.cover_version,
      p.description, p.share_image, p.share_alt, p.noindex,
      count(*) filter (where c.kind <> 'part')::int as chapters, sum(c.words)::int as words,
      min(c.first_published_at) as first_at, max(c.published_at) as last_at,
      bool_or(x.key is not null) filter (where p.type = 'article') as locked,
      max(c.html) filter (where p.type = 'article' and x.key is null) as html
    from publications p join published_chapters c on c.book_id = p.book_id
    left join private_passwords x on x.book_id = c.book_id and x.chapter_id = c.chapter_id
    group by p.book_id order by min(c.first_published_at) desc`;
  const items = rows.map(item);
  const tree = await categoryTree();
  const byId = new Map(items.map((i) => [i.bookId, i]));
  for (const r of await sql`select book_id, category_id from publication_categories`) {
    const c = tree.find((x) => x.id === r.category_id);
    if (c) byId.get(r.book_id as string)?.categories.push(c);
  }
  for (const r of await sql`select p.book_id, t.name, t.slug from publication_tags p join tags t on t.id = p.tag_id order by lower(t.name)`) {
    byId.get(r.book_id as string)?.tags.push({ name: r.name as string, slug: r.slug as string });
  }
  for (const i of items) i.categories.sort((a, b) => tree.indexOf(a) - tree.indexOf(b));
  return items;
}

export async function categoryTree(): Promise<Category[]> {
  const rows = await db()`select id, name, slug, parent_id, position from categories`;
  return inOrder(rows.map((r) => ({ id: r.id as number, name: r.name as string, slug: r.slug as string, parentId: (r.parent_id as number | null) ?? null, position: r.position as number })));
}

export interface PublicReading {
  /** empty where the access does not open it */
  html: string;
  generation: string | null;
  locked: boolean;
  /** the access opens it: always, where it is not locked */
  open: boolean;
  /** what the writer shares, for the writer only */
  password: string | null;
}

const reading = (r: Row, access: Access): PublicReading => {
  const open = opens(access, r.lock_key as string | null);
  return {
    html: open ? r.html as string : '', generation: open ? r.generation as string : null, locked: !!r.lock_key, open,
    password: r.lock_key && access.writer ? r.password as string : null,
  };
};

export async function getPublic(type: ItemType, slug: string, access: Access = NO_ACCESS): Promise<(PublicItem & PublicReading & { list: PublicChapter[] }) | null> {
  const all = await listPublic();
  const found = all.find((p) => p.type === type && p.slug === slug);
  if (!found) return null;
  const rows = await db()`
    select c.slug, c.kind, c.label, c.title, c.words, c.first_published_at, c.published_at, c.html, c.generation, x.key as lock_key, x.password
    from published_chapters c join publications p on p.book_id = c.book_id
    left join private_passwords x on x.book_id = c.book_id and x.chapter_id = c.chapter_id
    where p.slug = ${slug} order by c.position, c.first_published_at`;
  const text: PublicReading = type === 'article' ? reading(rows[0], access)
    : { html: '', generation: null, locked: false, open: true, password: null };
  return { ...found, ...text, list: rows.map(chapter) };
}

export async function getChapterReading(bookSlug: string, chapterSlug: string, access: Access = NO_ACCESS): Promise<PublicReading | null> {
  const [row] = await db()`
    select c.html, c.generation, x.key as lock_key, x.password
    from published_chapters c join publications p on p.book_id = c.book_id
    left join private_passwords x on x.book_id = c.book_id and x.chapter_id = c.chapter_id
    where p.slug = ${bookSlug} and p.type = 'book' and c.slug = ${chapterSlug}`;
  return row ? reading(row, access) : null;
}

/** a published private chapter or article, found by the addresses readers see, and where it is read; or null */
export async function privateLock(type: ItemType, slug: string, chapterSlug: string): Promise<{ bookId: string; chapterId: string; path: string } | null> {
  const [row] = await db()`
    select x.book_id, x.chapter_id from private_passwords x
    join published_chapters c on c.book_id = x.book_id and c.chapter_id = x.chapter_id
    join publications p on p.book_id = x.book_id
    where p.type = ${type} and p.slug = ${slug} and c.kind <> 'part' and (${type} = 'article' or c.slug = ${chapterSlug})`;
  if (!row) return null;
  return { bookId: row.book_id as string, chapterId: row.chapter_id as string, path: pathOf({ type, slug }, type === 'article' ? undefined : { slug: chapterSlug }) };
}

/** a recording readers may hear: not one of a private chapter, unless the access opens it */
export async function narrationOpens(recordingId: string, access: Access): Promise<boolean> {
  const [row] = await db()`
    select x.key from narration_recordings r
    left join private_passwords x on x.book_id = r.book_id and x.chapter_id = r.chapter_id
    where r.id::text = ${recordingId}`;
  return !row || opens(access, row.key as string | null);
}

export async function getPublicNarration(bookId: string, generation: string | null): Promise<string | null> {
  if (!generation || !narrationAvailable()) return null;
  const [row] = await db()`
    select r.id from narration_recordings r
    join published_chapters c on c.book_id = r.book_id and c.chapter_id = r.chapter_id and c.generation = r.generation
    join site_settings s on s.key = 'narration_enabled' and s.value = '1'
    where r.book_id = ${bookId} and r.generation::text = ${generation} and r.state = 'published' and c.kind <> 'part'`;
  return row ? row.id as string : null;
}

// ---- the writer's preview: the draft, in the site's pages (never for readers: src/app/preview) ----

export interface Draft extends DraftPreview {
  /** what the site holds of it now, if anything: its cover, dates and terms */
  live: PublicItem | null;
  /** where the item and each of its public chapters are on the site */
  livePath: string | null;
  livePages: Record<string, string>;
}

export async function getDraft(bookId: string): Promise<Draft | null> {
  let draft: DraftPreview;
  try {
    draft = await publisher().preview(bookId);
  } catch (err) {
    if (err instanceof PublishError) return null;
    throw err;
  }
  const live = (await listPublic()).find((p) => p.bookId === bookId) ?? null;
  const livePath = live ? pathOf(live) : null;
  const livePages: Record<string, string> = {};
  if (live && live.type === 'book') {
    const rows = await db()`select chapter_id, slug from published_chapters where book_id = ${bookId} and kind <> 'part'`;
    for (const r of rows) livePages[r.chapter_id as string] = pathOf(live, { slug: r.slug as string });
  }
  return { ...draft, live, livePath, livePages };
}

export async function getCover(slug: string): Promise<{ bytes: Uint8Array; type: string } | null> {
  const [row] = await db()`
    select p.cover, p.cover_type from publications p
    where p.slug = ${slug} and p.cover is not null
      and exists (select 1 from published_chapters c where c.book_id = p.book_id)`;
  return row ? { bytes: row.cover as Uint8Array, type: row.cover_type as string } : null;
}

export interface FeedEntry {
  title: string;
  path: string;
  html: string;
  summary: string;
  at: Date;
}

// newest first: articles, and the chapters of books (a part is a heading, not a reading).
// A private one is listed with a note in place of its words.
export async function feedEntries(scope: { type?: ItemType; bookSlug?: string; bookIds?: string[] } = {}): Promise<FeedEntry[]> {
  const only = scope.bookIds ?? null;
  const rows = await db()`
    select p.type, p.slug, p.title as item_title, p.blurb, c.slug as chapter_slug, c.label, c.title, c.first_published_at,
      (x.key is not null) as locked, case when x.key is null then c.html else '' end as html
    from published_chapters c join publications p on p.book_id = c.book_id
    left join private_passwords x on x.book_id = c.book_id and x.chapter_id = c.chapter_id
    where c.kind <> 'part'
      and (${scope.type ?? null}::text is null or p.type = ${scope.type ?? null})
      and (${scope.bookSlug ?? null}::text is null or p.slug = ${scope.bookSlug ?? null})
      and (${only === null} or p.book_id = any(${only ?? []}::text[]))
    order by c.first_published_at desc limit 50`;
  return rows.map((r) => {
    const article = r.type === 'article';
    const name = [r.label, r.title].filter(Boolean).join(' · ');
    const note = `This ${article ? 'article' : 'chapter'} is private. Read it on the site with the password the author shared.`;
    return {
      title: article ? r.item_title : scope.bookSlug ? name || r.item_title : `${r.item_title}: ${name || 'New chapter'}`,
      path: pathOf({ type: r.type, slug: r.slug }, article ? undefined : { slug: r.chapter_slug }),
      html: r.locked ? `<p>${note}</p>` : r.html,
      summary: (article && r.blurb) || (r.locked ? note : excerptOf(r.html)), at: r.first_published_at,
    };
  });
}
