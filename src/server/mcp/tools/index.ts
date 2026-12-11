import { z } from 'zod';
import { db } from '@/server/db/client';
import { analyticsEnabled, analyticsReport } from '@/server/analytics/store';
import { library } from '@/server/library';
import { LibraryError } from '@/server/library/store';
import { publisher } from '@/server/publish';
import { publicHtml, textOf } from '@/server/publish/sanitize';
import { entriesOf, isArticle } from '@/server/publish/structure';
import { createTaxonomy } from '@/server/taxonomy';
import { scopeRank, type Scope } from '../core';
import { hash6, wordCount } from '../markup';
import { EDIT_TOOLS } from './edit';
import { HOME_TOOLS } from './home';
import { PICTURE_TOOLS } from './pictures';
import { PUBLISH_TOOLS } from './publish';
import { chapterId, chapterLabel, format, itemId, itemMeta, paragraphs, requireChapter, titleOf, ToolError, typeOf, type Meta, type Tool } from './shared';

export { ToolError, type Tool, type ToolContext, type ToolResult } from './shared';

// The connector's whole surface (docs/mcp-connector.md, Tools). Nothing is registered from
// anywhere else, and tests/mcp.test.ts pins every name, scope and input schema:
// widening this list is a reviewed change, never a runtime one.

// ---- the read tools ----

const listItems: Tool = {
  name: 'list_items',
  title: 'List books and articles',
  description: 'Every book and article in the library, drafts included, with where each stands on the site: draft (nothing live), published (live and unchanged) or changed (live, with edits not yet published).',
  scope: 'goldfish:read',
  readOnly: true,
  input: z.object({
    type: z.enum(['book', 'article']).optional(),
    state: z.enum(['draft', 'published', 'changed']).optional(),
    query: z.string().max(200).optional().describe('Only items whose title contains this'),
  }).strict(),
  async run(a) {
    const listed = await library().listBooks();
    const modified = new Map(listed.map((b) => [b.id, b.modified]));
    const items = (await publisher().overview()).map((o) => ({
      item_id: o.bookId, type: o.type, title: o.title,
      state: o.published === 0 ? 'draft' : o.changed.length || o.detailsChanged ? 'changed' : 'published',
      chapters_live: o.published, chapters: o.total, path: o.path, updated: modified.get(o.bookId) || null,
    })).filter((i) => (!a.type || i.type === a.type) && (!a.state || i.state === a.state)
      && (!a.query || i.title.toLowerCase().includes(String(a.query).toLowerCase())));
    return { result: { items }, kind: 'read', summary: `Listed ${items.length} books and articles` };
  },
};

const getItem: Tool = {
  name: 'get_item',
  title: 'Get a book or article',
  description: 'An item’s title page and its chapters in order, each with its words, version and publish state (new, published, changed, removed).',
  scope: 'goldfish:read',
  readOnly: true,
  input: z.object({ item_id: itemId }).strict(),
  async run(a) {
    const id = a.item_id as string;
    const meta = await itemMeta(id);
    const entries = entriesOf(meta);
    const html = (await library().readChapters(id, entries.map((e) => e.id))) as Record<string, string>;
    const states = new Map<string, string>();
    let path: string | null = null;
    try {
      const panel = await publisher().panel(id);
      path = panel.path;
      for (const e of panel.entries) states.set(e.id, e.state);
      // an article is published whole: its one entry speaks for all its pages
      if (panel.type === 'article') for (const e of entries) states.set(e.id, panel.entries[0]?.state ?? 'new');
    } catch { /* not publishable: no states */ }
    return {
      result: {
        item_id: id, type: typeOf(meta), title: titleOf(meta),
        subtitle: typeof meta.subtitle === 'string' ? meta.subtitle : '', author: typeof meta.author === 'string' ? meta.author : '',
        path,
        chapters: entries.map((e) => ({
          chapter_id: e.id, kind: e.kind, label: e.label, title: e.title,
          words: wordCount(html[e.id] ?? ''), version: hash6(html[e.id] ?? ''), state: states.get(e.id) ?? 'new',
        })),
      },
      kind: 'read', summary: `Opened “${titleOf(meta)}”`, itemId: id,
    };
  },
};

const readChapter: Tool = {
  name: 'read_chapter',
  title: 'Read a chapter',
  description: 'A chapter as a list of paragraphs, each with a ref for editing it later. Markdown by default; private notes come back as <!--gf:…--> markers that must be kept as they are. which=published gives what readers see now.',
  scope: 'goldfish:read',
  readOnly: true,
  input: z.object({ item_id: itemId, chapter_id: chapterId, format, which: z.enum(['draft', 'published']).default('draft') }).strict(),
  async run(a) {
    const id = a.item_id as string;
    const meta = await itemMeta(id);
    const entry = requireChapter(meta, id, a.chapter_id as string);
    let html: string;
    if (a.which === 'published') {
      const article = isArticle(meta);
      const [row] = await db()`select html from published_chapters where book_id = ${id} and chapter_id = ${article ? '' : entry.id}`;
      if (!row) throw new ToolError('not_published', 'Readers don’t have this chapter yet.');
      html = row.html as string;
    } else {
      html = (await library().readChapter(id, entry.id)) as string;
    }
    return {
      result: {
        item_id: id, chapter_id: entry.id, label: entry.label, title: entry.title, which: a.which, format: a.format,
        words: wordCount(html), version: hash6(html), paragraphs: paragraphs(html, a.format as 'markdown' | 'html'),
      },
      kind: 'read', summary: `Read “${titleOf(meta)}” › ${chapterLabel(entry)}`, itemId: id, chapterId: entry.id,
    };
  },
};

const searchLibrary: Tool = {
  name: 'search_library',
  title: 'Search the library',
  description: 'Find passages in the text of every book and article (or one item). Searches the words readers would read, not notes.',
  scope: 'goldfish:read',
  readOnly: true,
  input: z.object({ query: z.string().min(2).max(200), item_id: itemId.optional(), limit: z.number().int().min(1).max(50).default(20) }).strict(),
  async run(a) {
    const q = String(a.query).toLowerCase();
    const ids = a.item_id ? [a.item_id as string] : (await library().listBooks()).filter((b) => !b.kind).map((b) => b.id);
    const matches: unknown[] = [];
    for (const id of ids) {
      if (matches.length >= (a.limit as number)) break;
      let meta: Meta;
      try { meta = await itemMeta(id); } catch { continue; }
      const entries = entriesOf(meta);
      const html = (await library().readChapters(id, entries.map((e) => e.id))) as Record<string, string>;
      for (const e of entries) {
        const text = textOf(publicHtml(html[e.id] ?? ''));
        const at = text.toLowerCase().indexOf(q);
        if (at < 0) continue;
        const from = Math.max(0, at - 80);
        matches.push({
          item_id: id, item_title: titleOf(meta), chapter_id: e.id, chapter: [e.label, e.title].filter(Boolean).join(' · '),
          snippet: (from ? '…' : '') + text.slice(from, at + q.length + 80) + (at + q.length + 80 < text.length ? '…' : ''),
        });
        if (matches.length >= (a.limit as number)) break;
      }
    }
    return { result: { matches }, kind: 'read', summary: `Searched for “${String(a.query).slice(0, 60)}”`, itemId: (a.item_id as string) ?? null };
  },
};

const listSnapshots: Tool = {
  name: 'list_snapshots',
  title: 'List snapshots',
  description: 'The snapshots kept of an item (the editor’s history), newest first, with the chapters each holds.',
  scope: 'goldfish:read',
  readOnly: true,
  input: z.object({ item_id: itemId }).strict(),
  async run(a) {
    const id = a.item_id as string;
    const meta = await itemMeta(id);
    const list = (await library().snapshotList(id)) as { name: string; files: string[] }[];
    const snapshots = list.map((s) => ({ snapshot: s.name, chapters: s.files.filter((f) => f.endsWith('.html')).map((f) => f.slice(0, -5)) }))
      .sort((x, y) => y.snapshot.localeCompare(x.snapshot));
    return { result: { item_id: id, snapshots }, kind: 'read', summary: `Listed snapshots of “${titleOf(meta)}”`, itemId: id };
  },
};

const readSnapshot: Tool = {
  name: 'read_snapshot',
  title: 'Read a chapter from a snapshot',
  description: 'A chapter as it was in a snapshot.',
  scope: 'goldfish:read',
  readOnly: true,
  input: z.object({ item_id: itemId, snapshot: z.string().min(1).max(100).regex(/^[A-Za-z0-9-]+$/), chapter_id: chapterId, format }).strict(),
  async run(a) {
    const id = a.item_id as string;
    const meta = await itemMeta(id);
    let html: string;
    try { html = (await library().snapshotRead(id, a.snapshot, `${a.chapter_id}.html`)) as string; } catch (err) {
      if (err instanceof LibraryError) throw new ToolError('not_found', 'That snapshot has no such chapter. Use list_snapshots.');
      throw err;
    }
    return {
      result: { item_id: id, snapshot: a.snapshot, chapter_id: a.chapter_id, format: a.format, paragraphs: paragraphs(html, a.format as 'markdown' | 'html') },
      kind: 'read', summary: `Read a snapshot of “${titleOf(meta)}”`, itemId: id, chapterId: a.chapter_id as string,
    };
  },
};

const getPublication: Tool = {
  name: 'get_publication',
  title: 'What readers see of an item',
  description: 'An item’s address, details (slug, blurb, description, share text, categories, tags) and each chapter’s state on the site.',
  scope: 'goldfish:read',
  readOnly: true,
  input: z.object({ item_id: itemId }).strict(),
  async run(a) {
    const id = a.item_id as string;
    const meta = await itemMeta(id);
    let panel;
    try { panel = await publisher().panel(id); } catch (err) {
      throw new ToolError('not_publishable', err instanceof Error ? err.message : 'This item can’t be published.');
    }
    const names = new Map(panel.taxonomy.categories.map((c) => [c.id, c.name]));
    return {
      result: {
        item_id: id, type: panel.type, published: panel.published, path: panel.path,
        live_title_page: panel.live, pending_title_page_changes: panel.detailsChanged,
        details: {
          slug: panel.details.slug, blurb: panel.details.blurb, description: panel.details.description, share_alt: panel.details.shareAlt,
          categories: panel.details.categories.map((c) => ({ id: c, name: names.get(c) ?? '' })), tags: panel.details.tags,
          has_cover: panel.hasCover, former_slugs: panel.formerSlugs,
        },
        // (whether readers need a password; never the password itself)
        chapters: panel.entries.map((e) => ({ chapter_id: e.id, label: e.label, title: e.title, state: e.state, published_at: e.publishedAt, slug: e.slug, private: e.password !== null })),
      },
      kind: 'read', summary: `Looked at “${titleOf(meta)}” on the site`, itemId: id,
    };
  },
};

const listTaxonomy: Tool = {
  name: 'list_taxonomy',
  title: 'List categories and tags',
  description: 'The site’s categories (as a tree) and tags.',
  scope: 'goldfish:read',
  readOnly: true,
  input: z.object({}).strict(),
  async run() {
    const t = createTaxonomy(db());
    const [categories, tags] = await Promise.all([t.categories(), t.tags()]);
    return { result: { categories, tags }, kind: 'read', summary: 'Listed categories and tags' };
  },
};

const siteAnalytics: Tool = {
  name: 'site_analytics',
  title: 'Site analytics',
  description: 'The studio’s analytics summary for the last 7, 30 or 90 days: visitors, visits, page views, top pages, referrers and countries. No data about any one reader.',
  scope: 'goldfish:read',
  readOnly: true,
  input: z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30) }).strict(),
  async run(a) {
    if (!(await analyticsEnabled())) return { result: { enabled: false }, kind: 'read', summary: 'Asked for analytics (off)' };
    const r = await analyticsReport(a.days as number);
    return {
      result: { enabled: true, days: a.days, ...r.stats, top_pages: r.path, referrers: r.referrer, countries: r.country, direct_visits: r.direct },
      kind: 'read', summary: `Read analytics for ${a.days} days`,
    };
  },
};

export const TOOLS: Tool[] = [listItems, getItem, readChapter, searchLibrary, listSnapshots, readSnapshot, getPublication, listTaxonomy, siteAnalytics, ...EDIT_TOOLS, ...PUBLISH_TOOLS, ...HOME_TOOLS, ...PICTURE_TOOLS];

export const toolsFor = (scope: Scope) => TOOLS.filter((t) => scopeRank(t.scope) <= scopeRank(scope));
