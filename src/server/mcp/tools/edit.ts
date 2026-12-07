import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db } from '@/server/db/client';
import { library } from '@/server/library';
import { entriesOf, isArticle } from '@/server/publish/structure';
import { blocks, knownMarkup, MarkupError, plainText, toMarkdown, toParagraphs, type Block } from '../markup';
import { snapshotBefore } from '../snapshots';
import { withinLimit } from '../core';
import { chapterId, chapterLabel, itemId, itemMeta, requireChapter, titleOf, ToolError, type Meta, type Tool, type ToolContext } from './shared';

// Editing alongside the writer (docs/mcp-connector.md, Writes and Paragraph refs): the app
// changes paragraphs and words, anchored by ref, on the chapter as stored now. It never sends a
// whole chapter back, so it can't overwrite words it didn't mean to touch.

const ref = z.string().regex(/^p\d{1,5}~[0-9a-f]{6}$/).describe('A paragraph ref from read_chapter, e.g. p12~a1b2c3');
const content = z.string().min(1).max(512 * 1024);
const fmt = z.enum(['markdown', 'html']).default('markdown');

const insertOp = z.object({ op: z.literal('insert'), after: z.union([ref, z.literal('start')]), content, format: fmt }).strict();
const replaceOp = z.object({ op: z.literal('replace'), ref, content, format: fmt }).strict();
const deleteOp = z.object({ op: z.literal('delete'), refs: z.array(ref).min(1).max(50) }).strict();
const textOp = z.object({ op: z.literal('replace_text'), ref, find: z.string().min(1).max(2000), replace: z.string().max(2000) }).strict();
const anyOp = z.discriminatedUnion('op', [insertOp, replaceOp, deleteOp, textOp]);
type Op = z.infer<typeof anyOp>;

export const MAX_EDITS = 50;
const EDITS_PER_HOUR = 600;

// ---- finding a paragraph by its ref ----

function resolve(list: Block[], r: string): number {
  const m = /^p(\d+)~([0-9a-f]{6})$/.exec(r)!;
  const at = Number(m[1]) - 1;
  const hash = m[2];
  const has = (i: number) => i >= 0 && i < list.length && list[i].ref.endsWith('~' + hash);
  if (has(at)) return at;
  // moved by an edit elsewhere: the nearest paragraph with the same words
  for (let d = 1; d <= 20; d++) {
    if (has(at - d)) return at - d;
    if (has(at + d)) return at + d;
  }
  const near = list.slice(Math.max(0, at - 2), at + 3).map((b) => ({ ref: b.ref, text: toMarkdown(b.html) }));
  throw new ToolError('paragraph_changed', `Paragraph ${r} has changed or gone since you read it. Read the chapter again.`, { ref: r, nearby: near });
}

// ---- words inside one paragraph ----

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: '\u00a0' };
const decode = (s: string) => s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENT[e.toLowerCase()] ?? m;
});
const encode = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;');

export function replaceText(html: string, find: string, replace: string): string {
  const parts = html.split(/(<[^>]*>)/);
  const whole = plainText(html);
  const count = whole.split(find).length - 1;
  if (count === 0) throw new ToolError('find_not_found', `“${find.slice(0, 80)}” isn’t in that paragraph.`, { paragraph: whole.slice(0, 2000) });
  if (count > 1) throw new ToolError('find_not_unique', `“${find.slice(0, 80)}” appears ${count} times in that paragraph. Include more words so it matches once.`);
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].startsWith('<')) continue;
    const text = decode(parts[i]);
    if (!text.includes(find)) continue;
    parts[i] = encode(text.replace(find, () => replace));
    return parts.join('');
  }
  throw new ToolError('crosses_formatting', 'That text runs across formatting (part of it bold or italic, say). Use replace_paragraph instead.');
}

// ---- the edits, applied together ----

export function applyEdits(html: string, ops: Op[]): { html: string; changes: string[] } {
  const list = blocks(html);
  const known = knownMarkup(html);
  const replaced = new Map<number, string[]>();
  const text = new Map<number, string>();
  const deleted = new Set<number>();
  const inserts = new Map<number, string[]>(); // after index; -1 is the start
  const touched = new Set<number>();
  const changes: string[] = [];
  const once = (i: number, r: string) => {
    if (touched.has(i) && !text.has(i)) throw new ToolError('one_edit_per_paragraph', `Paragraph ${r} has more than one edit in this call. Combine them.`);
    touched.add(i);
  };
  const paras = (c: string, f: 'markdown' | 'html') => {
    try { return toParagraphs(c, f, known); } catch (err) {
      if (err instanceof MarkupError) throw new ToolError('markup_not_allowed', err.message, { found: err.found });
      throw err;
    }
  };
  for (const op of ops) {
    if (op.op === 'insert') {
      const i = op.after === 'start' ? -1 : resolve(list, op.after);
      const add = paras(op.content, op.format);
      inserts.set(i, [...(inserts.get(i) ?? []), ...add]);
      changes.push(`added ${add.length} paragraph${add.length === 1 ? '' : 's'}`);
    } else if (op.op === 'replace') {
      const i = resolve(list, op.ref);
      if (touched.has(i)) throw new ToolError('one_edit_per_paragraph', `Paragraph ${op.ref} has more than one edit in this call. Combine them.`);
      touched.add(i);
      replaced.set(i, paras(op.content, op.format));
      changes.push('rewrote a paragraph');
    } else if (op.op === 'delete') {
      for (const r of op.refs) {
        const i = resolve(list, r);
        once(i, r);
        deleted.add(i);
      }
      changes.push(`removed ${op.refs.length} paragraph${op.refs.length === 1 ? '' : 's'}`);
    } else {
      const i = resolve(list, op.ref);
      if (replaced.has(i) || deleted.has(i)) throw new ToolError('one_edit_per_paragraph', `Paragraph ${op.ref} has more than one edit in this call. Combine them.`);
      touched.add(i);
      text.set(i, replaceText(text.get(i) ?? list[i].html, op.find, op.replace));
      changes.push(op.replace ? (op.find.length ? 'changed words' : 'added words') : 'removed words');
    }
  }
  const out: string[] = [...(inserts.get(-1) ?? [])];
  list.forEach((b, i) => {
    if (!deleted.has(i)) out.push(...(replaced.get(i) ?? [text.get(i) ?? b.html]));
    out.push(...(inserts.get(i) ?? []));
  });
  return { html: out.join(''), changes };
}

// Read, apply, write with the text it read as `expected`; if the chapter moved on in between
// (the writer saved), apply again to the new text, whose refs may then refuse.
async function editChapter(ctx: ToolContext, id: string, chapter: string, ops: Op[]) {
  if (!(await withinLimit('edits', ctx.caller.connectionId, EDITS_PER_HOUR, 3600))) throw new ToolError('rate_limited', 'Too many edits this hour. Try again later.', { retry_after: 600 });
  const meta = await itemMeta(id);
  const entry = requireChapter(meta, id, chapter);
  const lib = library();
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = (await lib.readChapter(id, entry.id)) as string;
    const { html, changes } = applyEdits(current, ops);
    if (html === current) return { meta, entry, html, changes: [], snapshot: null };
    const snapshot = await snapshotBefore(ctx.caller.connectionId, id, entry.id, ctx.caller.clientName);
    const r = await lib.writeChapter(id, entry.id, html, current, { merge: false });
    if (r === true) return { meta, entry, html, changes, snapshot };
  }
  throw new ToolError('busy', 'The chapter keeps changing. Wait a moment and try again.');
}

const summarize = (changes: string[]) => [...new Set(changes)].join(', ');

function editTool(name: string, title: string, description: string, input: z.ZodObject, toOps: (a: Record<string, unknown>) => Op[]): Tool {
  return {
    name, title, description, scope: 'goldfish:draft', readOnly: false, input,
    async run(a, ctx) {
      const id = a.item_id as string;
      const r = await editChapter(ctx, id, a.chapter_id as string, toOps(a));
      const after = blocks(r.html);
      return {
        result: { item_id: id, chapter_id: r.entry.id, changed: r.changes.length > 0, snapshot: r.snapshot, paragraphs: after.length, refs: after.map((b) => b.ref) },
        kind: r.changes.length ? 'edit' : 'read',
        summary: `Edited “${titleOf(r.meta)}” › ${chapterLabel(r.entry)}`,
        detail: r.changes.length ? `${summarize(r.changes)}${r.snapshot ? '. Snapshot taken first.' : '.'}` : 'No change.',
        itemId: id, chapterId: r.entry.id,
      };
    },
  };
}

const where = { item_id: itemId, chapter_id: chapterId };

export const insertParagraphs = editTool('insert_paragraphs', 'Add paragraphs',
  'Add one or more paragraphs after a paragraph (by ref) or at the start. Markdown by default.',
  z.object({ ...where, after: z.union([ref, z.literal('start')]), content, format: fmt }).strict(),
  (a) => [{ op: 'insert', after: a.after as string, content: a.content as string, format: a.format as 'markdown' | 'html' }]);

export const replaceParagraph = editTool('replace_paragraph', 'Rewrite a paragraph',
  'Rewrite one paragraph (by ref). The content may be several paragraphs, which splits it. Keep any <!--gf:…--> markers it had.',
  z.object({ ...where, ref, content, format: fmt }).strict(),
  (a) => [{ op: 'replace', ref: a.ref as string, content: a.content as string, format: a.format as 'markdown' | 'html' }]);

export const deleteParagraphs = editTool('delete_paragraphs', 'Remove paragraphs',
  'Remove one or more paragraphs (by ref).',
  z.object({ ...where, refs: z.array(ref).min(1).max(50) }).strict(),
  (a) => [{ op: 'delete', refs: a.refs as string[] }]);

export const replaceTextTool = editTool('replace_text', 'Change words in a paragraph',
  'Add, change or remove words inside one paragraph. `find` must match the paragraph’s text exactly once and not run across formatting; to delete, leave `replace` empty; to add, include a neighbouring word in `find`.',
  z.object({ ...where, ref, find: z.string().min(1).max(2000), replace: z.string().max(2000) }).strict(),
  (a) => [{ op: 'replace_text', ref: a.ref as string, find: a.find as string, replace: a.replace as string }]);

export const editChapterTool = editTool('edit_chapter', 'Several edits to one chapter',
  'Up to 50 edits (insert, replace, delete, replace_text) to one chapter, applied together or not at all. Refs are from your last read.',
  z.object({ ...where, edits: z.array(anyOp).min(1).max(MAX_EDITS) }).strict(),
  (a) => a.edits as Op[]);

// ---- chapters and title pages ----

const newChapterId = () => 'ch-' + Date.now().toString(36) + '-' + randomBytes(3).toString('hex').slice(0, 4);

async function saveMeta(id: string, meta: Meta) {
  const r = await library().writeBookMeta(id, meta, Array.isArray(meta.chapterOrder) ? meta.chapterOrder : []);
  if (r && typeof r === 'object' && 'unseen' in (r as object)) throw new ToolError('busy', 'Chapters were just added elsewhere. Read the item again and retry.');
}

export const writeChapter: Tool = {
  name: 'write_chapter', title: 'Fill an empty chapter', scope: 'goldfish:draft', readOnly: false,
  description: 'Write the text of a chapter that is empty, such as a new one. A chapter with text is changed only with the paragraph tools.',
  input: z.object({ ...where, content, format: fmt }).strict(),
  async run(a, ctx) {
    const id = a.item_id as string;
    const meta = await itemMeta(id);
    const entry = requireChapter(meta, id, a.chapter_id as string);
    const current = (await library().readChapter(id, entry.id)) as string;
    if (plainText(current).trim()) throw new ToolError('chapter_not_empty', 'This chapter has text. Change it with replace_paragraph, insert_paragraphs, delete_paragraphs or replace_text.');
    let html: string;
    try { html = toParagraphs(a.content as string, a.format as 'markdown' | 'html', knownMarkup(current)).join(''); } catch (err) {
      if (err instanceof MarkupError) throw new ToolError('markup_not_allowed', err.message, { found: err.found });
      throw err;
    }
    if (!(await withinLimit('edits', ctx.caller.connectionId, EDITS_PER_HOUR, 3600))) throw new ToolError('rate_limited', 'Too many edits this hour.', { retry_after: 600 });
    const r = await library().writeChapter(id, entry.id, html, current, { merge: false });
    if (r !== true) throw new ToolError('busy', 'The chapter just changed. Read it again.');
    const after = blocks(html);
    return {
      result: { item_id: id, chapter_id: entry.id, paragraphs: after.length, refs: after.map((b) => b.ref) },
      kind: 'edit', summary: `Wrote “${titleOf(meta)}” › ${chapterLabel(entry)}`, detail: `${after.length} paragraphs.`, itemId: id, chapterId: entry.id,
    };
  },
};

const KINDS = ['chapter', 'unnumbered', 'prologue', 'epilogue', 'part', 'dedication', 'epigraph', 'acknowledgments', 'about'] as const;

export const addChapter: Tool = {
  name: 'add_chapter', title: 'Add a chapter', scope: 'goldfish:draft', readOnly: false,
  description: 'Add a chapter (or part, prologue, epilogue…) to a book, after a chapter or at the end, optionally with its text. Not for articles.',
  input: z.object({ item_id: itemId, kind: z.enum(KINDS).default('chapter'), title: z.string().max(200).optional(), after_chapter_id: chapterId.optional(), content: content.optional(), format: fmt }).strict(),
  async run(a, ctx) {
    const id = a.item_id as string;
    const meta = await itemMeta(id);
    if (isArticle(meta)) throw new ToolError('not_allowed_for_articles', 'An article is one page. Add paragraphs to it instead.');
    const order = Array.isArray(meta.chapterOrder) ? [...(meta.chapterOrder as string[])] : [];
    let at = order.length;
    if (a.after_chapter_id) {
      const i = order.indexOf(a.after_chapter_id as string);
      if (i < 0) throw new ToolError('not_found', `No chapter ${a.after_chapter_id} in ${id}.`);
      at = i + 1;
    }
    let html = '';
    if (a.content) {
      try { html = toParagraphs(a.content as string, a.format as 'markdown' | 'html', new Set()).join(''); } catch (err) {
        if (err instanceof MarkupError) throw new ToolError('markup_not_allowed', err.message, { found: err.found });
        throw err;
      }
    }
    if (!(await withinLimit('edits', ctx.caller.connectionId, EDITS_PER_HOUR, 3600))) throw new ToolError('rate_limited', 'Too many edits this hour.', { retry_after: 600 });
    const ch = newChapterId();
    await library().writeChapter(id, ch, html);
    order.splice(at, 0, ch);
    meta.chapterOrder = order;
    meta.chapterKinds = { ...((meta.chapterKinds as Meta) ?? {}), [ch]: a.kind };
    if (a.title) meta.chapterTitles = { ...((meta.chapterTitles as Meta) ?? {}), [ch]: a.title };
    await saveMeta(id, meta);
    const entry = entriesOf(meta).find((e) => e.id === ch)!;
    return {
      result: { item_id: id, chapter_id: ch, label: entry?.label ?? '', title: entry?.title ?? '', refs: blocks(html).map((b) => b.ref) },
      kind: 'edit', summary: `Added ${chapterLabel(entry ?? { label: 'a chapter', title: '' })} to “${titleOf(meta)}”`, itemId: id, chapterId: ch,
    };
  },
};

export const renameChapter: Tool = {
  name: 'rename_chapter', title: 'Rename a chapter', scope: 'goldfish:draft', readOnly: false,
  description: 'Change a chapter’s title.',
  input: z.object({ ...where, title: z.string().max(200) }).strict(),
  async run(a) {
    const id = a.item_id as string;
    const meta = await itemMeta(id);
    const entry = requireChapter(meta, id, a.chapter_id as string);
    meta.chapterTitles = { ...((meta.chapterTitles as Meta) ?? {}), [entry.id]: (a.title as string).trim() };
    await saveMeta(id, meta);
    return { result: { item_id: id, chapter_id: entry.id, title: a.title }, kind: 'edit', summary: `Renamed ${chapterLabel(entry)} of “${titleOf(meta)}” to “${a.title}”`, itemId: id, chapterId: entry.id };
  },
};

export const updateItem: Tool = {
  name: 'update_item', title: 'Change a title page', scope: 'goldfish:draft', readOnly: false,
  description: 'Change an item’s title, subtitle or author in the manuscript. On a published item, readers see it after the next publish.',
  input: z.object({ item_id: itemId, title: z.string().min(1).max(200).optional(), subtitle: z.string().max(200).optional(), author: z.string().max(200).optional() }).strict(),
  async run(a) {
    const id = a.item_id as string;
    const meta = await itemMeta(id);
    const before = titleOf(meta);
    const change: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of ['title', 'subtitle', 'author'] as const) {
      if (typeof a[k] !== 'string') continue;
      change[k] = { from: meta[k] ?? null, to: (a[k] as string).trim() };
      meta[k] = change[k].to;
    }
    await saveMeta(id, meta);
    return { result: { item_id: id, title: meta.title, subtitle: meta.subtitle, author: meta.author }, kind: 'edit', summary: `Changed the title page of “${before}”`, itemId: id, change: { meta: change } };
  },
};

// A new item goes on a shelf too, or the Library would not show it
async function shelve(id: string, article: boolean) {
  const lib = library();
  const data = (await lib.readLibrary()) as { shelves?: { name?: string; bookIds?: string[] }[] } & Record<string, unknown>;
  const shelves = Array.isArray(data.shelves) ? data.shelves : [];
  if (!shelves.length) shelves.push({ name: article ? 'Articles' : 'Works in Progress', bookIds: [] } as never);
  const shelf = (article ? shelves.find((s) => /article/i.test(s.name ?? '')) : null) ?? shelves[0];
  shelf.bookIds = [...(Array.isArray(shelf.bookIds) ? shelf.bookIds : []), id];
  await lib.writeLibrary({ ...data, shelves });
}

export const createItem: Tool = {
  name: 'create_item', title: 'Start a book or article', scope: 'goldfish:draft', readOnly: false,
  description: 'Start a new draft book or article, with one empty chapter (a book) or page (an article). Nothing is published.',
  input: z.object({ type: z.enum(['book', 'article']), title: z.string().min(1).max(200), subtitle: z.string().max(200).optional(), author: z.string().max(200).optional() }).strict(),
  async run(a, ctx) {
    if (!(await withinLimit('create', ctx.caller.connectionId, 10, 86400))) throw new ToolError('rate_limited', 'Ten items a day is the limit for an app.', { retry_after: 3600 });
    const article = a.type === 'article';
    const [account] = await db()`select name from studio_account where id = 1`;
    const book = (await library().createBook({ type: a.type, title: a.title, author: a.author ?? account?.name ?? '' })) as Meta;
    const id = book.id as string;
    const ch = newChapterId();
    await library().writeChapter(id, ch, '');
    book.chapterOrder = [ch];
    if (a.subtitle) book.subtitle = a.subtitle;
    await saveMeta(id, book);
    await shelve(id, article);
    return { result: { item_id: id, type: a.type, title: a.title, chapter_id: ch }, kind: 'edit', summary: `Started the ${a.type} “${a.title}”`, itemId: id, chapterId: ch };
  },
};

export const EDIT_TOOLS: Tool[] = [createItem, addChapter, writeChapter, insertParagraphs, replaceParagraph, deleteParagraphs, replaceTextTool, editChapterTool, renameChapter, updateItem];
