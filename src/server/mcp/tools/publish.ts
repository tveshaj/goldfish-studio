import { createHash, randomBytes } from 'node:crypto';
import { diffIndices } from 'node-diff3';
import { z } from 'zod';
import { drawnCover } from '@/server/covers';
import { db } from '@/server/db/client';
import { library } from '@/server/library';
import { publisher } from '@/server/publish';
import { PublishError, type Panel, type PanelEntry } from '@/server/publish/store';
import { coverKey } from '@/server/publish/structure';
import { MAX_TERMS } from '@/server/taxonomy';
import { withinLimit } from '../core';
import { blocks, plainText, toMarkdown, wordCount } from '../markup';
import { chapterLabel, itemId, itemMeta, titleOf, ToolError, typeOf, type Meta, type Tool, type ToolContext } from './shared';

// Publishing an item: prepare (the server's review, warnings, preview and a token bound to what
// was reviewed), the agent shows it all, the writer says yes, publish (docs/mcp-connector.md,
// Publishing). The connector is stateless, so the server can't ask the writer itself
// (elicitation): the writer's words come back with the token, and both go in the History.

const TOKEN_MINUTES = 15;
const PUBLISHES_PER_HOUR = 20;
const SHORT = 50;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const n = (x: number) => x.toLocaleString('en-US');
const plural = (k: number, one: string, many = one + 's') => `${n(k)} ${k === 1 ? one : many}`;

// ---- what was asked ----

const detailsIn = z.object({
  slug: z.string().max(200).optional(),
  blurb: z.string().max(600).optional(),
  description: z.string().max(300).optional(),
  share_alt: z.string().max(300).optional(),
  categories: z.array(z.number().int()).max(MAX_TERMS).optional(),
  tags: z.array(z.string().min(1).max(80)).max(MAX_TERMS).optional(),
}).strict();
type DetailsIn = z.infer<typeof detailsIn>;

interface Plan {
  panel: Panel;
  meta: Meta;
  picks: string[];
  unpublish: string[];
  details: NonNullable<Parameters<ReturnType<typeof publisher>['publish']>[1]['details']> | undefined;
  changedDetails: { field: string; from: string; to: string }[];
  cover: { wanted: boolean; send: boolean; kind: 'own' | 'built-in' };
}

const live = (e: PanelEntry) => e.state === 'published' || e.state === 'changed';

function coverModeOf(meta: Meta): 'own' | 'built-in' {
  // as NEO's shelf decides (vendor/neo/app/shelf.js, coverMode)
  const m = meta.coverMode;
  if (m === 'image' && meta.coverImage) return 'own';
  if (m === 'painted' || m === 'abstract') return 'built-in';
  return meta.coverImage ? 'own' : 'built-in';
}

async function plan(id: string, publishArg: string[] | 'all' | undefined, unpublishArg: string[] | undefined, asked: DetailsIn | undefined): Promise<Plan> {
  const meta = await itemMeta(id);
  let panel: Panel;
  try { panel = await publisher().panel(id); } catch (err) {
    if (err instanceof PublishError) throw new ToolError('not_publishable', err.message);
    throw err;
  }
  const article = panel.type === 'article';
  const byId = new Map(panel.entries.map((e) => [e.id, e]));
  const pending = (e: PanelEntry) => e.state === 'new' || e.state === 'changed';
  const worded = (e: PanelEntry) => e.kind === 'part' || wordCount(e.draftHtml ?? '') > 0;

  let picks: string[];
  if (publishArg === 'all') picks = panel.entries.filter((e) => pending(e) && worded(e)).map((e) => e.id);
  else {
    picks = [];
    for (const raw of publishArg ?? []) {
      const cid = article ? '' : raw;
      const e = byId.get(cid);
      if (!e || e.state === 'removed') throw new ToolError('not_found', `No chapter ${raw} in ${id}. Use get_item.`);
      if (!worded(e)) throw new ToolError('nothing_to_publish', `${chapterLabel(e)} has no words yet.`);
      if (pending(e) && !picks.includes(cid)) picks.push(cid);
    }
  }
  const unpublish: string[] = [];
  for (const raw of unpublishArg ?? []) {
    const cid = article ? '' : raw;
    const e = byId.get(cid);
    if (!e || !(live(e) || e.state === 'removed')) throw new ToolError('not_found', `${raw} isn’t on the site.`);
    if (picks.includes(cid)) throw new ToolError('invalid_request', `${raw} can’t be published and taken off at once.`);
    if (!unpublish.includes(cid)) unpublish.push(cid);
  }

  // the details, as the studio sends them: all of them, with what was asked for changed
  const d = panel.details;
  const names = new Map(panel.taxonomy.categories.map((c) => [c.id, c.name]));
  for (const c of asked?.categories ?? []) if (!names.has(c)) throw new ToolError('not_found', `No category ${c}. Use list_taxonomy.`);
  const next = {
    blurb: asked?.blurb ?? d.blurb, slug: asked?.slug ?? d.slug, description: asked?.description ?? d.description,
    shareImage: d.shareImage, shareAlt: asked?.share_alt ?? d.shareAlt, noindex: d.noindex, blockAi: d.blockAi,
    categories: asked?.categories ?? d.categories, tags: asked?.tags ?? d.tags,
  };
  const changedDetails: Plan['changedDetails'] = [];
  const note = (field: string, from: string, to: string) => { if (from !== to) changedDetails.push({ field, from, to }); };
  note('slug', d.slug, next.slug.trim());
  note('blurb', d.blurb, next.blurb.trim());
  note('description', d.description, next.description.trim());
  note('share text', d.shareAlt, next.shareAlt.trim());
  note('categories', d.categories.map((c) => names.get(c)).join(', '), next.categories.map((c) => names.get(c)).join(', '));
  note('tags', d.tags.join(', '), next.tags.join(', '));
  // (taking chapters off alone leaves the details on the site as they are, as the studio does)
  const onlyOff = unpublish.length > 0 && picks.length === 0 && changedDetails.length === 0;

  const wanted = panel.published || panel.hasCover ? panel.hasCover : panel.type === 'book';
  const cover = { wanted, send: !onlyOff && wanted && (!panel.hasCover || panel.detailsChanged.includes('cover')), kind: coverModeOf(meta) };
  return { panel, meta, picks, unpublish, details: onlyOff ? undefined : next, changedDetails, cover };
}

// ---- what a token is bound to ----

function versionsOf(p: Plan): Record<string, string> {
  const v: Record<string, string> = {};
  for (const e of p.panel.entries) {
    if (p.picks.includes(e.id) || p.unpublish.includes(e.id)) v[`chapter:${e.id || 'article'}`] = hash(`${e.state}\n${e.title}\n${e.draftHtml ?? ''}`);
  }
  v.order = hash(p.panel.entries.map((e) => `${e.id}:${e.state}`).join('|'));
  v.titlePage = hash(JSON.stringify([p.panel.details.title, p.panel.details.subtitle, p.panel.details.author]));
  v.cover = hash(coverKey(p.meta));
  v.site = hash(JSON.stringify([p.panel.published, p.panel.details.slug, p.panel.details.blurb, p.panel.details.description, p.panel.details.categories, p.panel.details.tags, p.panel.hasCover]));
  return v;
}

const VERSION_NAMES: Record<string, string> = { order: 'the chapters (added, removed or moved)', titlePage: 'the title page', cover: 'the cover', site: 'what is on the site (published from elsewhere)' };

// ---- the review ----

function changeOf(e: PanelEntry) {
  const was = blocks(e.publishedHtml ?? '').map((b) => b.html);
  const now = blocks(e.draftHtml ?? '').map((b) => b.html);
  let added = 0;
  let removed = 0;
  const passages: { removed: string[]; added: string[] }[] = [];
  for (const h of diffIndices(was, now)) {
    const gone = was.slice(h.buffer1[0], h.buffer1[0] + h.buffer1[1]);
    const come = now.slice(h.buffer2[0], h.buffer2[0] + h.buffer2[1]);
    removed += gone.reduce((s, p) => s + wordCount(p), 0);
    added += come.reduce((s, p) => s + wordCount(p), 0);
    if (passages.length < 20) passages.push({ removed: gone.map(toMarkdown), added: come.map(toMarkdown) });
  }
  return { added, removed, passages, retitled: e.publishedTitle !== null && e.publishedTitle !== e.title ? { from: e.publishedTitle, to: e.title } : null };
}

function opening(html: string) {
  const words = plainText(html).split(/\s+/).filter(Boolean);
  const paras = blocks(html);
  const last = paras.length ? plainText(paras[paras.length - 1].html).trim() : '';
  return { opening: words.slice(0, 120).join(' ') + (words.length > 120 ? ' …' : ''), closing_line: last.length > 300 ? '… ' + last.slice(-300) : last };
}

const name = (e: PanelEntry) => chapterLabel(e);
const range = (list: PanelEntry[]) => (list.length > 3 ? `${name(list[0])} to ${name(list[list.length - 1])}` : list.map(name).join(', '));

async function openInStudio(id: string): Promise<boolean> {
  const [row] = await db()`select 1 from editor_presence where book_id = ${id} and expires_at > now() limit 1`;
  return !!row;
}

async function review(p: Plan, id: string, base: string) {
  const { panel, picks, unpublish } = p;
  const article = panel.type === 'article';
  const title = titleOf(p.meta);
  const goingNew = panel.entries.filter((e) => picks.includes(e.id) && e.state === 'new');
  const goingUpd = panel.entries.filter((e) => picks.includes(e.id) && e.state === 'changed');
  const off = panel.entries.filter((e) => unpublish.includes(e.id));
  const stayLive = panel.entries.filter((e) => live(e) && !picks.includes(e.id) && !unpublish.includes(e.id));
  const stayOff = panel.entries.filter((e) => e.state === 'new' && !picks.includes(e.id));
  const total = panel.entries.filter((e) => e.state !== 'removed').length;
  const address = panel.path ?? `/${article ? 'articles' : 'books'}/${p.details?.slug || panel.details.slug}`;
  const updates = goingUpd.map((e) => ({ e, c: changeOf(e) }));

  const lines: string[] = [];
  lines.push(panel.published ? `Ready to update “${title}” (${article ? 'Article' : 'Book'}) at ${address}` : `Ready to publish “${title}” (${article ? 'Article' : 'Book'}) at ${address}`);
  if (article) {
    if (picks.length) lines.push(`• ${panel.published ? 'The article’s new version' : 'The article'}: ${n(wordCount(goingNew[0]?.draftHtml ?? goingUpd[0]?.draftHtml ?? ''))} words${updates[0] ? ` (+${n(updates[0].c.added)} / −${n(updates[0].c.removed)} words)` : ''}`);
    if (off.length) lines.push('• Coming off the site: the article');
  } else {
    if (picks.length) {
      const parts = [];
      if (goingNew.length) parts.push(`${goingNew.length} new: ${goingNew.map((e) => `${name(e)} (${n(wordCount(e.draftHtml ?? ''))} words)`).join(', ')}`);
      if (updates.length) parts.push(`${updates.length} updated: ${updates.map(({ e, c }) => `${name(e)} (+${n(c.added)} / −${n(c.removed)} words)`).join(', ')}`);
      lines.push(`• Going live: ${plural(picks.length, 'chapter')} of ${n(total)}; ${parts.join('; ')}`);
    }
    if (off.length) lines.push(`• Coming off the site: ${off.map(name).join(', ')}`);
    if (stayLive.length || stayOff.length) {
      lines.push(`• Staying as they are: ${[stayLive.length ? `${n(stayLive.length)} live and unchanged` : '', stayOff.length ? `${n(stayOff.length)} unpublished (${range(stayOff)})` : ''].filter(Boolean).join(', ')}`);
    }
    if (!picks.length && !off.length) lines.push('• No chapter changes');
  }
  const tp = panel.detailsChanged.filter((k) => k !== 'cover');
  if (tp.length && panel.live) for (const k of tp) lines.push(`• ${k[0].toUpperCase() + k.slice(1)}: “${panel.live[k as 'title']}” → “${panel.details[k as 'title']}”`);
  for (const c of p.changedDetails) {
    if (c.field === 'slug' && panel.published) lines.push(`• Address: ${c.from} → ${c.to}. The old address will redirect to the new one.`);
    else lines.push(`• ${c.field[0].toUpperCase() + c.field.slice(1)}: ${c.from ? `“${c.from}”` : '(none)'} → ${c.to ? `“${c.to}”` : '(none)'}`);
  }
  if (p.cover.send) lines.push(`• Cover: ${p.cover.kind === 'own' ? 'the writer’s own picture' : 'the built-in Goldfish cover'}${panel.hasCover ? ' (changed since the last publish)' : ''}, shown with this review`);
  else if (p.cover.wanted) lines.push('• Cover: unchanged');
  else lines.push('• Cover: none shown on the site');

  // ---- what may be unintended ----
  const warnings: string[] = [];
  for (const e of [...goingNew, ...goingUpd]) {
    const words = wordCount(e.draftHtml ?? '');
    if (e.kind !== 'part' && words < SHORT) warnings.push(`${name(e)} is ${plural(words, 'word')} long.`);
  }
  if (picks.length) {
    const raw = await library().readChapters(id, panel.entries.filter((e) => picks.includes(e.id) && e.id).map((e) => e.id)) as Record<string, string>;
    const whole = article ? Object.values(await library().readChapters(id, ((p.meta.chapterOrder as string[]) ?? []))) as string[] : [];
    const check = (label: string, html: string) => {
      const marks = (html.match(/class="ph-mark/g) ?? []).length;
      if (marks) warnings.push(`${label} has ${plural(marks, 'placeholder')} left in it.`);
    };
    for (const e of panel.entries) if (raw[e.id]) check(name(e), raw[e.id]);
    if (article) check('The article', whole.join(''));
  }
  if (!article) {
    const after = panel.entries.filter((e) => e.state !== 'removed' && e.kind === 'chapter')
      .map((e) => ({ e, on: picks.includes(e.id) || (live(e) && !unpublish.includes(e.id)) }));
    for (let i = 0; i < after.length; i++) {
      if (after[i].on) continue;
      const before = after.slice(0, i).reverse().find((x) => x.on);
      const later = after.slice(i + 1).find((x) => x.on);
      if (before && later) { warnings.push(`${name(after[i].e)} won’t be on the site while ${name(later.e)} is: readers will skip from ${name(before.e)} to ${name(later.e)}.`); break; }
    }
  }
  if (panel.details.title === 'Untitled') warnings.push('The title page still says “Untitled”.');
  if (!panel.details.author) warnings.push('No author on the title page: the site will show none.');
  if (!panel.published && !(p.details?.blurb ?? '').trim()) warnings.push(`No blurb: ${article ? 'the article list' : 'the book’s page'} will show its opening lines instead.`);
  if (!panel.published && !(p.details?.description ?? '').trim()) warnings.push('No description for search and sharing.');
  if (await openInStudio(id)) warnings.push(`“${title}” is open in the studio. If the writer is typing there, let it save first, then prepare again so the review includes it.`);

  // ---- for the writer to see ----
  const preview = {
    preview_url: `${base}/preview/${encodeURIComponent(id)}`,
    new_chapters: goingNew.map((e) => ({ chapter: article ? 'The article' : name(e), ...opening(e.draftHtml ?? '') })),
    updated_chapters: updates.map(({ e, c }) => ({ chapter: article ? 'The article' : name(e), words_added: c.added, words_removed: c.removed, retitled: c.retitled, changed_passages: c.passages })),
  };
  // only the writer manages recordings; taking a whole item off is theirs too
  const defer: string[] = [];
  const recorded = panel.entries.filter((e) => (unpublish.includes(e.id) || goingUpd.includes(e)) && e.narration.length);
  if (recorded.length) defer.push(`${recorded.map(name).join(', ')} ${recorded.length === 1 ? 'has a narration recording' : 'have narration recordings'} that this would change, and only the writer manages recordings.`);
  const liveNow = panel.entries.filter((e) => live(e) || e.state === 'removed');
  if (liveNow.length && liveNow.every((e) => unpublish.includes(e.id)) && !picks.length) defer.push(`Taking “${title}” off the site entirely is the writer’s to do.`);

  return {
    review: {
      item: { id, title, type: typeOf(p.meta), address, published_before: panel.published },
      going_live: [...goingNew, ...goingUpd].map((e) => ({ chapter_id: e.id || null, chapter: name(e), state: e.state === 'new' ? 'new' : 'updated', words: wordCount(e.draftHtml ?? '') })),
      coming_off: off.map((e) => ({ chapter_id: e.id || null, chapter: name(e) })),
      staying_live: stayLive.map(name),
      staying_unpublished: stayOff.map(name),
      title_page: tp.map((k) => ({ field: k, from: panel.live?.[k as 'title'] ?? '', to: panel.details[k as 'title'] })),
      details: p.changedDetails,
      cover: p.cover.send ? `${p.cover.kind} (new)` : p.cover.wanted ? 'unchanged' : 'none',
    },
    review_text: lines.join('\n'),
    warnings,
    preview,
    defer: defer.length ? { reasons: defer, studio: `${base}/studio/#publish/${encodeURIComponent(id)}` } : null,
  };
}

async function coverBytes(p: Plan, id: string): Promise<Uint8Array> {
  if (p.cover.kind === 'own') {
    const c = await library().readCover(id, p.meta.coverImage) as { bytes: Uint8Array } | null;
    if (c) return new Uint8Array(c.bytes);
  }
  return drawnCover({ ...p.meta, id });
}

// ---- the tools ----

const publishIn = z.union([z.literal('all'), z.array(z.string().min(1).max(200)).max(500)]);

export const preparePublish: Tool = {
  name: 'prepare_publish',
  title: 'Prepare to publish',
  description: [
    'Changes nothing. Works out what publishing would do and returns the review, warnings, a preview and a publish_token (15 minutes, single use).',
    'Then: show review_text word for word, every warning, and the preview (with the cover image, if any) in the chat; if you can’t show the preview, give preview_url and ask the writer to check it in the studio.',
    'Ask one direct question naming what will happen, and call publish only on a clear yes. If defer is set, don’t publish: explain and give the studio link.',
  ].join(' '),
  scope: 'goldfish:publish',
  readOnly: true,
  input: z.object({
    item_id: itemId,
    publish: publishIn.optional().describe('"all" for every new or changed chapter with words, or chapter ids. For an Article, "all".'),
    unpublish: z.array(z.string().min(1).max(200)).max(500).optional().describe('Chapter ids to take off the site'),
    details: detailsIn.optional(),
  }).strict(),
  async run(a, ctx: ToolContext) {
    const id = a.item_id as string;
    const p = await plan(id, a.publish as string[] | 'all' | undefined, a.unpublish as string[] | undefined, a.details as DetailsIn | undefined);
    if (!p.picks.length && !p.unpublish.length && !p.changedDetails.length && !p.panel.detailsChanged.length && !p.cover.send) {
      throw new ToolError('nothing_to_publish', 'Nothing here differs from what readers see now.');
    }
    const r = await review(p, id, ctx.base);
    const images: { data: string; mimeType: string }[] = [];
    let coverNote: string | null = null;
    if (p.cover.send) {
      try { images.push({ data: Buffer.from(await coverBytes(p, id)).toString('base64'), mimeType: p.cover.kind === 'own' ? mimeOf(p.meta) : 'image/jpeg' }); } catch (err) {
        console.error('mcp cover', err);
        coverNote = 'The cover couldn’t be drawn here.';
      }
    }
    if (coverNote) r.warnings.push(`${coverNote} The writer should publish from the studio.`);
    const token = 'gfp_' + randomBytes(24).toString('base64url');
    if (!r.defer && !coverNote) {
      await db()`insert into mcp_publish_tokens (hash, connection_id, kind, item_id, payload, versions, review, expires_at)
        values (${hash(token)}, ${ctx.caller.connectionId}, 'item', ${id},
          ${db().json({ publish: p.picks, unpublish: p.unpublish, details: a.details ?? null, publishArg: a.publish ?? null } as never)},
          ${db().json(versionsOf(p) as never)}, ${db().json({ review_text: r.review_text, warnings: r.warnings } as never)},
          now() + make_interval(mins => ${TOKEN_MINUTES}))`;
    }
    return {
      result: {
        ...r,
        defer: r.defer ?? (coverNote ? { reasons: [coverNote], studio: `${ctx.base}/studio/#publish/${encodeURIComponent(id)}` } : null),
        publish_token: r.defer || coverNote ? null : token,
        expires_in_minutes: TOKEN_MINUTES,
        cover_shown: images.length > 0,
      },
      images,
      kind: 'read', summary: `Prepared to publish “${titleOf(p.meta)}”`, itemId: id,
    };
  },
};

function mimeOf(meta: Meta): string {
  const ext = String(meta.coverImage ?? '').split('.').pop();
  return ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
}

export const publishTool: Tool = {
  name: 'publish',
  title: 'Publish',
  description: [
    'Publishes exactly what prepare_publish reviewed. Only after the writer has seen the review, warnings and preview and answered your direct question with a clear yes.',
    'writer_reply is the writer’s own words. preview says how they saw it: "inline" in this chat, or "checked_in_studio".',
    'If anything changed since (publish_stale), prepare again and tell the writer what changed.',
  ].join(' '),
  scope: 'goldfish:publish',
  readOnly: false,
  destructive: true,
  input: z.object({
    publish_token: z.string().min(10).max(100),
    confirmed_by_writer: z.literal(true),
    writer_reply: z.string().trim().min(1).max(500),
    preview: z.enum(['inline', 'checked_in_studio']),
  }).strict(),
  async run(a, ctx: ToolContext) {
    const sql = db();
    const [t] = await sql`update mcp_publish_tokens set used_at = now()
      where hash = ${hash(a.publish_token as string)} and connection_id = ${ctx.caller.connectionId} and kind = 'item'
        and used_at is null and expires_at > now()
      returning item_id, payload, versions, review`;
    if (!t) throw new ToolError('publish_stale', 'That publish_token has expired, been used, or isn’t yours. Prepare again and show the writer the review.');
    const id = t.item_id as string;
    const payload = t.payload as { publish: string[]; unpublish: string[]; details: DetailsIn | null; publishArg: string[] | 'all' | null };
    if (!(await withinLimit('publish', ctx.caller.connectionId, PUBLISHES_PER_HOUR, 3600))) {
      throw new ToolError('rate_limited', 'Too many publishes this hour.', { retry_after: 600 });
    }
    // the same request, against the library as it is now
    const p = await plan(id, payload.publishArg === 'all' ? 'all' : payload.publish.map((c) => c || id), payload.unpublish.map((c) => c || id), payload.details ?? undefined);
    const was = t.versions as Record<string, string>;
    const now = versionsOf(p);
    const moved = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => was[k] !== now[k]);
    if (moved.length || p.picks.join() !== payload.publish.join() || p.unpublish.join() !== payload.unpublish.join()) {
      const what = moved.map((k) => {
        if (!k.startsWith('chapter:')) return VERSION_NAMES[k] ?? k;
        const e = p.panel.entries.find((x) => (x.id || 'article') === k.slice(8));
        return e ? name(e) : 'a chapter';
      });
      throw new ToolError('publish_stale', `Changed since the writer saw the review: ${what.join(', ') || 'what would be published'}. Nothing was published. Prepare again, show the new review and ask again.`, { changed: what });
    }
    const r = await review(p, id, ctx.base);
    if (r.defer) throw new ToolError('deferred_to_writer', r.defer.reasons.join(' '), { studio: r.defer.studio });
    let cover: Uint8Array | undefined;
    if (p.cover.send) {
      try { cover = await coverBytes(p, id); } catch (err) {
        console.error('mcp cover', err);
        throw new ToolError('deferred_to_writer', 'The cover couldn’t be drawn here. Publish from the studio.', { studio: `${ctx.base}/studio/#publish/${encodeURIComponent(id)}` });
      }
    }
    let after: Panel;
    try {
      after = await publisher().publish(id, { details: p.details, publish: p.picks, unpublish: p.unpublish, cover });
    } catch (err) {
      if (err instanceof PublishError) throw new ToolError('publish_failed', err.message);
      throw err;
    }
    const reviewed = t.review as { review_text: string; warnings: string[] };
    const went = after.entries.filter((e) => p.picks.includes(e.id)).map((e) => ({ chapter: name(e), address: `${ctx.base}${after.path}${e.slug && after.type === 'book' ? '/' + e.slug : ''}` }));
    return {
      result: {
        published: true,
        address: after.path ? `${ctx.base}${after.path}` : null,
        went_live: went,
        taken_off: p.unpublish.map((c) => name(p.panel.entries.find((e) => e.id === c)!)),
      },
      kind: 'publish',
      summary: `Published “${titleOf(p.meta)}”: ${[went.length ? plural(went.length, 'chapter') + ' live' : '', p.unpublish.length ? `${p.unpublish.length} off` : ''].filter(Boolean).join(', ') || 'details'}`,
      detail: `The writer said: “${(a.writer_reply as string).slice(0, 300)}”`,
      itemId: id,
      change: { review_text: reviewed.review_text, warnings: reviewed.warnings, writer_reply: a.writer_reply, preview: a.preview, elicitation: false, went_live: went, taken_off: p.unpublish },
    };
  },
};

export const PUBLISH_TOOLS: Tool[] = [preparePublish, publishTool];
