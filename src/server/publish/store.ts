import type postgres from 'postgres';
import { MAX_COVER, sniffImage } from '@/server/images';
import type { Library } from '@/server/library/store';
import { lockRecordings, narrationSettings } from '@/server/narration/settings';
import { cleanSeo } from '@/server/seo';
import { createTaxonomy, type Category, type Tag } from '@/server/taxonomy';
import { escapeHtml, publicHtml, slugify, textOf, wordsOf } from './sanitize';
import { queueReplacement } from '@/server/narration/jobs';
import { cleanPrivatePassword, createPrivacy } from './private';
import { coverKey, entriesOf, heading, isArticle, type Entry } from './structure';

// Publishing: a chapter's words, cleaned and frozen, become what readers see.
// The draft goes on changing; the public copy changes only when it is published again.

export class PublishError extends Error {}

export type ItemType = 'book' | 'article';
export type EntryState = 'new' | 'published' | 'changed' | 'removed';

/** a chapter of the draft, as it was written */
export interface Piece { id: string; title: string; html: string }

export interface PanelEntry extends Entry {
  state: EntryState;
  /** for a changed entry: the draft it was published from, to go back to */
  restore: Piece[] | null;
  /** the draft as readers would get it; null once the chapter has left the draft */
  draftHtml: string | null;
  publishedHtml: string | null;
  publishedTitle: string | null;
  publishedAt: string | null;
  publishedGeneration: string | null;
  narration: { id: string; state: 'pending' | 'published'; source: 'uploaded' | 'ai' }[];
  slug: string | null;
  /** the password readers open it with, or null where it is public (src/server/publish/private.ts) */
  password: string | null;
}

export interface Details {
  title: string; subtitle: string; author: string; blurb: string; slug: string;
  /** search & sharing (src/server/seo.ts) */
  description: string; shareImage: string; shareAlt: string; noindex: boolean; blockAi: boolean;
  /** category ids, and tag names */
  categories: number[]; tags: string[];
}

export interface Panel {
  bookId: string;
  type: ItemType;
  published: boolean;
  /** title, subtitle and author are the manuscript's own; the blurb and the address are kept with the site */
  details: Details;
  /** what the site holds now */
  live: Pick<Details, 'title' | 'subtitle' | 'author'> | null;
  /** what the manuscript has changed since: 'title', 'subtitle', 'author', 'cover' */
  detailsChanged: string[];
  /** addresses it had before, which send readers on to this one */
  formerSlugs: string[];
  hasCover: boolean;
  coverVersion: number;
  coverPath: string | null;
  path: string | null;
  entries: PanelEntry[];
  /** every category and tag there is, to choose from */
  taxonomy: { categories: Category[]; tags: Tag[] };
}

export interface PublishInput {
  /** left out, the details on the site stay as they are (and so does any one of them left out) */
  details?: {
    blurb?: string; slug?: string;
    description?: string; shareImage?: string; shareAlt?: string; noindex?: boolean; blockAi?: boolean;
    categories?: unknown; tags?: unknown;
  };
  publish: string[];
  unpublish: string[];
  acknowledgeNarration?: string[];
  /** bytes: a new cover; null: no cover; undefined: as it is */
  cover?: Uint8Array | null;
  /** who can read each one, by chapter id ('' is an article's): a password, or null for everyone.
      Left out, a chapter's visibility stays as it is. */
  passwords?: Record<string, string | null>;
}

export interface OverviewItem {
  bookId: string;
  title: string;
  type: ItemType;
  published: number;
  total: number;
  /** published entries readers open with a password */
  private: number;
  /** published entries whose draft has moved on, or has dropped them */
  changed: string[];
  /** the title page or the cover has moved on from what the site shows */
  detailsChanged: boolean;
  path: string | null;
  /** where each public chapter of a book is on the site, by chapter id */
  pages: Record<string, string>;
}

export interface DraftPreview {
  bookId: string;
  type: ItemType;
  title: string; subtitle: string; author: string; blurb: string;
  /** an article is one page; a book's parts and the chapters that have words */
  pages: (Entry & { html: string; words: number })[];
}

// an article is published whole, under one entry
const ARTICLE_ENTRY = '';
const pathOf = (type: ItemType, slug: string) => `/${type === 'article' ? 'articles' : 'books'}/${slug}`;
const clip = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const named = (v: unknown, placeholder: string) => { const s = clip(v, 200); return s === placeholder ? '' : s; };
// the title page, as the site words it
const titlePage = (meta: Record<string, unknown>) => ({
  title: named(meta.title, 'Untitled') || 'Untitled', subtitle: clip(meta.subtitle, 200), author: named(meta.author, 'Anonymous'),
});

export function createPublisher(sql: postgres.Sql, lib: Library) {
  const taxonomy = createTaxonomy(sql);
  const privacy = createPrivacy(sql);
  async function draft(bookId: string) {
    const meta = await lib.readBookMeta(bookId);
    if (!meta) throw new PublishError('That book could not be found');
    if (meta.format === 'screenplay') throw new PublishError('Scripts cannot be published yet');
    if (meta.kind) throw new PublishError('A page of a bound shelf cannot be published on its own');
    const chapters = entriesOf(meta);
    const html = new Map<string, string>();
    const titles = (meta.chapterTitles ?? {}) as Record<string, unknown>;
    const pieces: Piece[] = [];
    // (every chapter in one read: one each made a published book cost a round trip per chapter)
    const words = await lib.readChapters(bookId, chapters.map((e) => e.id));
    for (const e of chapters) {
      const raw = words[e.id] ?? '';
      pieces.push({ id: e.id, title: typeof titles[e.id] === 'string' ? (titles[e.id] as string) : '', html: raw });
      html.set(e.id, publicHtml(raw));
    }
    // a part's title is what is written on its page
    for (const e of chapters) if (e.kind === 'part') e.title = textOf(html.get(e.id) ?? '');
    if (!isArticle(meta)) return { meta, type: 'book' as ItemType, entries: chapters, html, source: new Map(pieces.map((p) => [p.id, [p]])) };
    const whole = chapters
      .map((e) => (e.title ? `<h2>${escapeHtml(e.title)}</h2>` : '') + (html.get(e.id) ?? ''))
      .filter(Boolean)
      .reduce((all, next) => all + (all && !next.startsWith('<h2>') ? '<p class="scene-break">***</p>' : '') + next, '');
    const entries: Entry[] = [{ id: ARTICLE_ENTRY, kind: 'article', label: '', title: '' }];
    return { meta, type: 'article' as ItemType, entries, html: new Map([[ARTICLE_ENTRY, whole]]), source: new Map([[ARTICLE_ENTRY, pieces]]) };
  }

  async function panel(bookId: string): Promise<Panel> {
    const d = await draft(bookId);
    const [pub] = await sql`
      select slug, title, subtitle, author, blurb, (cover is not null) as has_cover, cover_version, cover_key,
        description, share_image, share_alt, noindex, block_ai
      from publications where book_id = ${bookId}`;
    const rows = await sql`
      select chapter_id, slug, kind, label, title, html, source, published_at, generation
      from published_chapters where book_id = ${bookId} order by position`;
    // (narration off means no recordings: any left behind are not the writer's to manage)
    const recordings = (await narrationSettings(sql)).enabled ? await sql`
      select r.chapter_id, r.id, r.state, r.source
      from narration_recordings r where r.book_id = ${bookId}` : [];
    const audioFor = (id: string) => recordings.filter((r) => r.chapter_id === id).map((r) => ({
      id: r.id as string, state: r.state as 'pending' | 'published', source: r.source as 'uploaded' | 'ai',
    }));
    const live = new Map(rows.map((r) => [r.chapter_id as string, r]));
    const passwords = await privacy.passwords(bookId);
    const entries: PanelEntry[] = d.entries.map((e) => {
      const p = live.get(e.id);
      const draftHtml = d.html.get(e.id) ?? '';
      const state: EntryState = !p ? 'new' : p.html !== draftHtml || p.title !== e.title ? 'changed' : 'published';
      let restore: Piece[] | null = null;
      if (p && state === 'changed') {
        const now = d.source.get(e.id) ?? [];
        // published before the draft was kept alongside: the public text is what there is to go back to
        const text = now.length === 1 && !p.html.includes('<h2>')
          ? [{ id: now[0].id, title: d.type === 'article' ? now[0].title : p.title, html: p.html }] : null;
        restore = p.source ? (JSON.parse(p.source) as Piece[]) : text;
      }
      return {
        ...e, state, draftHtml, restore,
        publishedHtml: p ? p.html : null, publishedTitle: p ? p.title : null,
        publishedAt: p ? (p.published_at as Date).toISOString() : null,
        publishedGeneration: p ? p.generation as string : null, narration: audioFor(e.id), slug: p ? p.slug : null,
        password: e.kind === 'part' ? null : passwords[e.id] ?? null,
      };
    });
    for (const r of rows) {
      if (d.entries.some((e) => e.id === r.chapter_id)) continue;
      entries.push({
        id: r.chapter_id, kind: r.kind, label: r.label, title: r.title, state: 'removed', draftHtml: null, restore: null,
        publishedHtml: r.html, publishedTitle: r.title, publishedAt: (r.published_at as Date).toISOString(),
        publishedGeneration: r.generation as string, narration: audioFor(r.chapter_id as string), slug: r.slug,
        password: r.kind === 'part' ? null : passwords[r.chapter_id as string] ?? null,
      });
    }
    const published = rows.length > 0;
    const own = titlePage(d.meta);
    const details: Details = {
      ...own, blurb: pub?.blurb ?? '', slug: pub?.slug ?? (slugify(own.title) || 'untitled'),
      description: pub?.description ?? '', shareImage: pub?.share_image ?? '', shareAlt: pub?.share_alt ?? '', noindex: !!pub?.noindex, blockAi: !!pub?.block_ai,
      ...(await taxonomy.of(bookId)),
    };
    const detailsChanged: string[] = pub ? (['title', 'subtitle', 'author'] as const).filter((k) => pub[k] !== own[k]) : [];
    if (pub?.has_cover && pub.cover_key !== coverKey(d.meta)) detailsChanged.push('cover');
    const former = await sql`select from_path from redirects where book_id = ${bookId} order by created_at`;
    return {
      bookId, type: d.type, published, details, detailsChanged,
      formerSlugs: former.map((r) => (r.from_path as string).split('/')[2]),
      live: pub ? { title: pub.title, subtitle: pub.subtitle, author: pub.author } : null,
      hasCover: !!pub?.has_cover, coverVersion: pub?.cover_version ?? 0,
      coverPath: published && pub?.has_cover ? `/covers/${pub.slug}?v=${pub.cover_version}` : null,
      path: published ? pathOf(d.type, details.slug) : null, entries,
      taxonomy: { categories: await taxonomy.categories(), tags: await taxonomy.tags() },
    };
  }

  async function publish(bookId: string, input: PublishInput): Promise<Panel> {
    const d = await draft(bookId);
    const byId = new Map(d.entries.map((e) => [e.id, e]));
    const picks = [...new Set(input.publish)];
    for (const id of picks) {
      const e = byId.get(id);
      if (!e) throw new PublishError('That chapter is no longer in the book');
      if (e.kind !== 'part' && !wordsOf(d.html.get(id) ?? '')) throw new PublishError(`${heading(e) || 'This'} has no words yet`);
    }
    const cover = input.cover;
    const coverType = cover ? sniffImage(cover) : null;
    if (cover && !coverType) throw new PublishError('A cover is a PNG, JPEG or WebP picture');
    if (cover && cover.length > MAX_COVER) throw new PublishError('A cover can be 5 MB at most');
    const { title, subtitle, author } = titlePage(d.meta);
    // visibility goes out with the rest: checked first, so a bad password changes nothing
    const publishedKinds = new Map((await sql`select chapter_id, kind from published_chapters where book_id = ${bookId}`)
      .map((r) => [r.chapter_id as string, r.kind as string]));
    const visibility = Object.entries(input.passwords ?? {}).map(([id, password]) => {
      const kind = byId.get(id)?.kind ?? publishedKinds.get(id);
      if (!kind) throw new PublishError('That chapter is no longer in the book');
      if (kind === 'part') throw new PublishError('A part is a heading: its chapters can be made private');
      return { id, password: password === null ? null : cleanPrivatePassword(password) };
    });

    await sql.begin(async (tx) => {
      await lockRecordings(tx);
      const [pub] = await tx`select slug, blurb, description, share_image, share_alt, noindex, block_ai from publications where book_id = ${bookId} for update`;
      const current = await tx`select chapter_id, html, title from published_chapters where book_id = ${bookId}`;
      const affected = new Set(input.unpublish);
      const changed = new Set<string>();
      const regenerate = new Set<string>();
      for (const id of picks) {
        const existing = current.find((r) => r.chapter_id === id);
        const entry = byId.get(id);
        if (existing && entry && (existing.html !== (d.html.get(id) ?? '') || existing.title !== entry.title)) {
          affected.add(id);
          changed.add(id);
        }
      }
      if (affected.size) {
        const ids = [...affected];
        const audio = await tx`select id, chapter_id, state, source from narration_recordings where book_id = ${bookId} and chapter_id in ${tx(ids)}`;
        const acknowledged = new Set(input.acknowledgeNarration ?? []);
        // (narration off means no recordings: leftovers go unasked, and nothing is regenerated)
        const narrationOn = (await narrationSettings(tx)).enabled;
        if (narrationOn && audio.some((row) => !acknowledged.has(row.id as string))) {
          throw new PublishError('The narration has changed or needs confirmation. Open Publish again and try once more.');
        }
        for (const row of narrationOn ? audio : []) {
          if (row.state === 'published' && row.source === 'ai' && changed.has(row.chapter_id as string) && !input.unpublish.includes(row.chapter_id as string)) {
            regenerate.add(row.chapter_id as string);
          }
        }
        await tx`delete from narration_recordings where book_id = ${bookId} and chapter_id in ${tx(ids)}`;
        await tx`delete from narration_jobs where book_id = ${bookId} and chapter_id in ${tx(ids)}`;
      }
      if (!pub || input.details) {
        const [{ n }] = await tx`select count(*)::int as n from published_chapters where book_id = ${bookId}`;
        let slug: string = pub?.slug ?? '';
        const asked = slugify(input.details?.slug ?? '');
        if (!pub || n === 0 || (asked && asked !== slug)) {
          const taken = new Set((await tx`select slug from publications where book_id <> ${bookId}`).map((r) => r.slug as string));
          // an address a redirect starts from is spoken for, until the redirect is deleted
          const held = new Set((await tx`select from_path from redirects where book_id is distinct from ${bookId}`)
            .map((r) => (r.from_path as string).match(/^\/(?:books|articles)\/([^/]+)$/)?.[1]));
          if (asked && taken.has(asked)) throw new PublishError(`The address “${asked}” is already used by something else you published`);
          if (asked && held.has(asked)) throw new PublishError(`The address “${asked}” is a redirect. Delete it under Site → Redirects to use it here`);
          const base = asked || slugify(title) || 'untitled';
          slug = base;
          for (let i = 2; taken.has(slug) || held.has(slug); i++) slug = `${base}-${i}`;
        }
        // a public item that moves leaves a redirect behind: a book's covers its chapters and its feed
        const left = pub && n > 0 && slug !== pub.slug ? pathOf(d.type, pub.slug) : null;
        const blurb = input.details?.blurb === undefined ? pub?.blurb ?? '' : clip(input.details.blurb, 600);
        const given = input.details ?? {};
        const seo = cleanSeo({
          description: given.description ?? pub?.description, image: given.shareImage ?? pub?.share_image,
          imageAlt: given.shareAlt ?? pub?.share_alt, noindex: given.noindex ?? pub?.noindex,
        });
        await tx`
          insert into publications (book_id, type, slug, title, subtitle, author, blurb, description, share_image, share_alt, noindex, block_ai)
          values (${bookId}, ${d.type}, ${slug}, ${title}, ${subtitle}, ${author}, ${blurb},
            ${seo.description}, ${seo.image || null}, ${seo.imageAlt}, ${seo.noindex}, ${given.blockAi ?? pub?.block_ai ?? false})
          on conflict (book_id) do update set type = excluded.type, slug = excluded.slug, title = excluded.title,
            subtitle = excluded.subtitle, author = excluded.author, blurb = excluded.blurb, description = excluded.description,
            share_image = excluded.share_image, share_alt = excluded.share_alt, noindex = excluded.noindex, block_ai = excluded.block_ai, updated_at = now()`;
        await taxonomy.file(tx, bookId, given);
        if (left) {
          await tx`
            insert into redirects (from_path, wildcard, book_id) values (${left}, ${d.type === 'book'}, ${bookId})
            on conflict (from_path) do update set wildcard = excluded.wildcard, book_id = excluded.book_id, to_target = null`;
        }
        // (back at an address it had before: that one is no redirect now)
        await tx`delete from redirects where book_id = ${bookId} and from_path in (${'/books/' + slug}, ${'/articles/' + slug})`;
      }
      if (cover === null) {
        await tx`update publications set cover = null, cover_type = null, cover_key = null, cover_version = cover_version + 1 where book_id = ${bookId} and cover is not null`;
      } else if (cover) {
        await tx`
          update publications set cover = ${Buffer.from(cover)}, cover_type = ${coverType}, cover_key = ${coverKey(d.meta)},
            cover_version = cover_version + 1 where book_id = ${bookId}`;
      }
      const gone = input.unpublish.filter((id) => typeof id === 'string');
      if (gone.length) await tx`delete from published_chapters where book_id = ${bookId} and chapter_id in ${tx(gone)}`;

      const slugs = new Set((await tx`select slug from published_chapters where book_id = ${bookId}`).map((r) => r.slug as string));
      for (const id of picks) {
        const e = byId.get(id) as Entry;
        const html = d.html.get(id) ?? '';
        const source = JSON.stringify(d.source.get(id) ?? []);
        const [row] = await tx`select html, title from published_chapters where book_id = ${bookId} and chapter_id = ${id}`;
        if (row) {
          if (row.html === html && row.title === e.title) continue;
          const [updated] = await tx`
            update published_chapters set html = ${html}, title = ${e.title}, words = ${wordsOf(html)}, source = ${source},
              revision = revision + 1, generation = gen_random_uuid(), published_at = now()
            where book_id = ${bookId} and chapter_id = ${id} returning generation`;
          if (regenerate.has(id)) await queueReplacement(tx, bookId, id, updated.generation as string);
          continue;
        }
        // a chapter's address is given once and kept, wherever the chapter moves to
        const base = d.type === 'article' ? '' : slugify(e.title) || slugify(e.label) || 'chapter';
        let chapterSlug = base;
        for (let i = 2; slugs.has(chapterSlug); i++) chapterSlug = `${base}-${i}`;
        slugs.add(chapterSlug);
        await tx`
          insert into published_chapters (book_id, chapter_id, slug, position, kind, label, title, html, words, source)
          values (${bookId}, ${id}, ${chapterSlug}, 0, ${e.kind}, ${e.label}, ${e.title}, ${html}, ${wordsOf(html)}, ${source})`;
      }
      // the book's shape is one thing: every public chapter takes its place and its name from the draft
      for (const [i, e] of d.entries.entries()) {
        await tx`update published_chapters set position = ${i}, kind = ${e.kind}, label = ${e.label} where book_id = ${bookId} and chapter_id = ${e.id}`;
      }
      for (const v of visibility) await privacy.set(bookId, v.id, v.password, tx);
    });
    return panel(bookId);
  }

  async function overview(): Promise<OverviewItem[]> {
    const pubs = await sql`
      select p.book_id, p.slug, count(c.chapter_id)::int as n, count(x.key) filter (where c.kind <> 'part')::int as locked
      from publications p left join published_chapters c on c.book_id = p.book_id
      left join private_passwords x on x.book_id = c.book_id and x.chapter_id = c.chapter_id
      group by p.book_id`;
    const byId = new Map(pubs.map((r) => [r.book_id as string, r]));
    const out: OverviewItem[] = [];
    const listed = (await lib.listBooks()).filter((b) => !b.kind);
    const metas = await lib.readBookMetas(listed.map((b) => b.id));
    for (const b of listed) {
      const meta = metas[b.id] ?? await lib.readBookMeta(b.id);
      if (!meta || meta.format === 'screenplay') continue;
      const type: ItemType = isArticle(meta) ? 'article' : 'book';
      const pub = byId.get(b.id);
      const published = pub?.n ?? 0;
      const now = published ? await panel(b.id) : null;
      const changed = now ? now.entries.filter((e) => e.state === 'changed' || e.state === 'removed').map((e) => e.id) : [];
      const path = published ? pathOf(type, pub?.slug) : null;
      const pages: Record<string, string> = {};
      if (now && type === 'book') {
        for (const e of now.entries) if (e.slug && e.kind !== 'part' && e.state !== 'removed') pages[e.id] = `${path}/${e.slug}`;
      }
      out.push({
        bookId: b.id, title: titlePage(meta).title, type, published, private: pub?.locked ?? 0,
        total: type === 'article' ? 1 : entriesOf(meta).length, changed, detailsChanged: !!now && now.detailsChanged.length > 0,
        path, pages,
      });
    }
    return out;
  }

  // the draft as readers would get it if it were all published now: for the writer's preview
  async function preview(bookId: string): Promise<DraftPreview> {
    const d = await draft(bookId);
    const [pub] = await sql`select blurb from publications where book_id = ${bookId}`;
    const pages = d.entries
      .map((e) => { const html = d.html.get(e.id) ?? ''; return { ...e, html, words: wordsOf(html) }; })
      // (a chapter with no words yet could not be published: readers would not get it)
      .filter((e) => e.kind === 'part' || e.words > 0);
    return { bookId, type: d.type, ...titlePage(d.meta), blurb: pub?.blurb ?? '', pages };
  }

  // a book that leaves the library leaves the site with it, and its address is free again
  async function remove(bookId: string): Promise<void> {
    await sql`delete from publications where book_id = ${bookId}`;
    await privacy.remove(bookId);
    await taxonomy.tidy();
  }

  // where it is on the site, and where it was before: kept with it in the Trash
  async function addresses(bookId: string): Promise<string[]> {
    const [pub] = await sql`select type, slug from publications where book_id = ${bookId}`;
    if (!pub) return [];
    const former = await sql`select from_path from redirects where book_id = ${bookId}`;
    return [pathOf(pub.type, pub.slug), ...former.map((r) => r.from_path as string)];
  }

  return { panel, publish, overview, preview, remove, addresses };
}

export type Publisher = ReturnType<typeof createPublisher>;
