import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db } from '@/server/db/client';
import { home } from '@/server/home';
import { MAX_SECTIONS, safeLink, SECTION_TYPES, SectionError, typeOf as sectionType, type Field, type Section } from '@/server/home/sections';
import { listPublic } from '@/server/publish';
import { createTaxonomy } from '@/server/taxonomy';
import { withinLimit } from '../core';
import { ToolError, type Tool, type ToolContext } from './shared';

// The home page: the kinds of section there are, the draft as it is, changes to it, and
// publishing it with the writer's yes (docs/mcp-connector.md, Home page). Values are checked
// against each kind's fields and refused when they don't fit, never cleaned into fitting.

export const HOME_PRESENCE = '~home';
const TOKEN_MINUTES = 15;
const PUBLISHES_PER_HOUR = 20;
const KEEP_HOURS = 24;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const versionOf = (sections: Section[]) => hash(JSON.stringify(sections)).slice(0, 16);

const RULES: Record<string, string> = {
  text: 'One line of plain text, up to max characters. Line breaks and longer values are refused.',
  lines: 'Plain text, up to max characters. A blank line starts a new paragraph.',
  link: 'A path on this site (/articles/…), https://… or mailto:…',
  number: 'A whole number from min to max. Values outside are refused.',
  toggle: 'true or false',
  item: 'The id of a book or article that is on the site now (list_items with state "published").',
  category: 'A category id from list_taxonomy. Empty: every article.',
  image: 'Empty, the picture already in this field, or an image_id this connection uploaded for a home section within the hour. Never another picture from the site. Ask the writer first: leave blank, generate one, or give one.',
  entries: 'A list of records with their own fields, replaced whole.',
};

// ---- where the page is open ----

async function openInStudio(): Promise<{ open: boolean; seen: string | null }> {
  const [row] = await db()`select max(expires_at) as until from editor_presence where book_id = ${HOME_PRESENCE} and expires_at > now()`;
  const until = row?.until as Date | null;
  return { open: !!until, seen: until ? new Date(until.getTime() - 90_000).toISOString() : null };
}

const OPEN_WARNING = 'Site → Home is open in the studio. If I go ahead, anything changed there and not saved will be lost, and if that tab saves after me it will undo my changes. It’s best to close it, or wait until I’m finished and then refresh it. Shall I go ahead and overwrite the draft?';

// ---- checking what is written ----

interface Allowed { pictures: Map<string, Set<string>>; uploads: Map<string, string>; kept: Set<string>; items: Set<string>; categories: Set<string> }

async function allowed(ctx: ToolContext, draft: Section[], live: Section[]): Promise<Allowed> {
  const pictures = new Map<string, Set<string>>();
  for (const s of [...draft, ...live]) {
    for (const f of sectionType(s.type)?.fields ?? []) {
      if (f.kind !== 'image' || !s.data[f.key]) continue;
      const key = `${s.id}/${f.key}`;
      pictures.set(key, new Set([...(pictures.get(key) ?? []), String(s.data[f.key])]));
    }
  }
  const sql = db();
  const ups = await sql`select id, media_id from mcp_uploads where connection_id = ${ctx.caller.connectionId} and purpose = 'home_section'
    and media_id is not null and uploaded_at > now() - interval '1 hour'`;
  const kept = await sql`select media_id from mcp_kept_media where connection_id = ${ctx.caller.connectionId} and until > now()`;
  const items = (await listPublic()).map((i) => i.bookId);
  const categories = (await createTaxonomy(sql).categories()).map((c) => String(c.id));
  return {
    pictures, uploads: new Map(ups.map((u) => [u.id as string, u.media_id as string])), kept: new Set(kept.map((k) => k.media_id as string)),
    items: new Set(items), categories: new Set(categories),
  };
}

function refuse(where: string, why: string): never {
  throw new ToolError('field_not_allowed', `${where}: ${why}`, { field: where });
}

function checkValue(f: Field, v: unknown, where: string, a: Allowed, picKey: string): unknown {
  switch (f.kind) {
    case 'text':
      if (typeof v !== 'string') refuse(where, 'must be text');
      if (/[\r\n\t]/.test(v)) refuse(where, 'is one line: no line breaks');
      if (v.length > f.max) refuse(where, `is ${v.length} characters; ${f.max} at most`);
      return v;
    case 'lines': {
      if (typeof v !== 'string') refuse(where, 'must be text');
      const t = v.replace(/\r\n?/g, '\n');
      if (t.length > f.max) refuse(where, `is ${t.length} characters; ${f.max} at most`);
      return t;
    }
    case 'link':
      if (typeof v !== 'string') refuse(where, 'must be text');
      if (v.trim() && !safeLink(v)) refuse(where, `“${v.slice(0, 100)}” is not an address. ${RULES.link}`);
      return v.trim();
    case 'number':
      if (typeof v !== 'number' || !Number.isInteger(v) || v < f.min || v > f.max) refuse(where, `must be a whole number from ${f.min} to ${f.max}`);
      return v;
    case 'toggle':
      if (typeof v !== 'boolean') refuse(where, 'must be true or false');
      return v;
    case 'item':
      if (typeof v !== 'string') refuse(where, 'must be an item id');
      if (v && !a.items.has(v)) refuse(where, `${v} isn’t on the site. Only a published book or article can be featured.`);
      return v;
    case 'category': {
      const s = typeof v === 'number' ? String(v) : v;
      if (typeof s !== 'string') refuse(where, 'must be a category id');
      if (s && !a.categories.has(s)) refuse(where, `there is no category ${s}. Use list_taxonomy.`);
      return s;
    }
    case 'image': {
      if (typeof v !== 'string') refuse(where, 'must be empty or an image_id');
      if (!v) return '';
      if (a.pictures.get(picKey)?.has(v)) return v;
      if (a.uploads.has(v)) return a.uploads.get(v);
      if ([...a.uploads.values()].includes(v) || a.kept.has(v)) return v;
      throw new ToolError('image_not_allowed', `${where}: that picture wasn’t uploaded by you for the home page in the last hour. ${RULES.image}`, { field: where });
    }
    case 'entries': {
      if (!Array.isArray(v)) refuse(where, 'must be a list');
      if (v.length > f.max) refuse(where, `holds ${f.max} ${f.noun === 'entry' ? 'entries' : f.noun + 's'} at most`);
      return v.map((e, i) => {
        if (!e || typeof e !== 'object' || Array.isArray(e)) refuse(`${where}[${i}]`, 'must be a record');
        const rec = e as Record<string, unknown>;
        for (const k of Object.keys(rec)) if (!f.fields.some((s) => s.key === k)) refuse(`${where}[${i}].${k}`, `isn’t a field. Fields: ${f.fields.map((s) => s.key).join(', ')}`);
        return Object.fromEntries(f.fields.map((s) => [s.key, checkValue(s, rec[s.key] ?? '', `${where}[${i}].${s.key}`, a, picKey)]));
      });
    }
  }
}

function checkData(type: string, data: Record<string, unknown>, base: Record<string, unknown>, a: Allowed, sectionId: string): Record<string, unknown> {
  const def = sectionType(type);
  if (!def) throw new ToolError('field_not_allowed', `There is no section kind “${type}”. Use list_home_section_types.`);
  for (const k of Object.keys(data)) {
    if (!def.fields.some((f) => f.key === k)) refuse(`${def.name}.${k}`, `isn’t a field of ${def.name}. Fields: ${def.fields.map((f) => f.key).join(', ')}`);
  }
  const out: Record<string, unknown> = { ...base };
  for (const f of def.fields) if (f.key in data) out[f.key] = checkValue(f, data[f.key], `${def.name}.${f.key}`, a, `${sectionId}/${f.key}`);
  return out;
}

// ---- one write to the draft ----

async function write(ctx: ToolContext, args: Record<string, unknown>, change: (sections: Section[], a: Allowed) => Section[]) {
  const h = home();
  const [state, live] = await Promise.all([h.state(), h.published()]);
  if (args.base_version !== versionOf(state.sections)) {
    throw new ToolError('version_conflict', 'The home draft changed since you read it. Read it again with get_home.', { version: versionOf(state.sections) });
  }
  if ((await openInStudio()).open && args.overwrite_open_draft !== true) {
    throw new ToolError('home_open_in_studio', `Tell the writer, in these words or close to them: “${OPEN_WARNING}” Retry with overwrite_open_draft: true only if they say yes.`, { say_to_writer: OPEN_WARNING });
  }
  if (!(await withinLimit('edit', ctx.caller.connectionId, 600, 3600))) throw new ToolError('rate_limited', 'Too many edits this hour.', { retry_after: 600 });
  const a = await allowed(ctx, state.sections, live.sections);
  const next = change(state.sections.map((s) => ({ ...s, data: { ...s.data } })), a);
  if (next.length > MAX_SECTIONS) throw new ToolError('too_many_sections', `The page holds ${MAX_SECTIONS} sections at most.`);
  const saved = await h.save(next);
  // pictures this write took off the draft stay for a day, so the old page can be put back
  const before = new Set(picturesOf(state.sections));
  const now = new Set(picturesOf(saved.sections));
  for (const m of before) {
    if (now.has(m)) continue;
    await db()`insert into mcp_kept_media (media_id, connection_id, until) values (${m}, ${ctx.caller.connectionId}, now() + make_interval(hours => ${KEEP_HOURS}))
      on conflict (media_id) do update set connection_id = excluded.connection_id, until = excluded.until`;
  }
  return { saved, version: versionOf(saved.sections) };
}

const picturesOf = (sections: Section[]) => sections.flatMap((s) => (sectionType(s.type)?.fields ?? [])
  .filter((f) => f.kind === 'image').map((f) => String(s.data[f.key] ?? ''))).filter(Boolean);

function place(sections: Section[], s: Section, after: unknown) {
  if (after === undefined) { sections.push(s); return; }
  if (after === 'start') { sections.unshift(s); return; }
  const i = sections.findIndex((x) => x.id === after);
  if (i < 0) throw new ToolError('not_found', `No section ${String(after)}. Use get_home.`);
  sections.splice(i + 1, 0, s);
}

const find = (sections: Section[], id: unknown) => {
  const i = sections.findIndex((s) => s.id === id);
  if (i < 0) throw new ToolError('not_found', `No section ${String(id)}. Use get_home.`);
  return i;
};

const nameOf = (s: Section) => sectionType(s.type)?.name ?? s.type;
const labelOf = (s: Section) => {
  const d = s.data;
  const words = String(d.heading || d.title || d.eyebrow || d.text || d.question || '').replace(/\s+/g, ' ').trim();
  return words ? `${nameOf(s)} (“${words.length > 60 ? words.slice(0, 60) + '…' : words}”)` : nameOf(s);
};

async function view(sections: Section[]) {
  const items = new Map((await listPublic()).map((i) => [i.bookId, i.title]));
  const cats = new Map((await createTaxonomy(db()).categories()).map((c) => [String(c.id), c.name]));
  return sections.map((s) => ({
    section_id: s.id, type: s.type, name: nameOf(s), data: s.data,
    ...(s.type === 'featured' && s.data.item ? { item_title: items.get(String(s.data.item)) ?? '(not on the site)' } : {}),
    ...(s.type === 'articles' && s.data.category ? { category_name: cats.get(String(s.data.category)) ?? '(gone)' } : {}),
  }));
}

const written = (r: { saved: { sections: Section[]; problems: string[]; changed: boolean }; version: string }, said: string) => ({
  result: { version: r.version, changed: r.saved.changed, problems: r.saved.problems, sections: r.saved.sections.map((s) => ({ section_id: s.id, type: s.type })) },
  kind: 'edit' as const, summary: said,
});

// ---- the tools ----

const sectionId = z.string().min(1).max(40);
const baseVersion = z.string().min(1).max(64).describe('version from get_home');
const overwrite = z.boolean().optional().describe('Only after the writer agreed to overwrite a draft open in the studio');
const afterId = z.union([z.literal('start'), sectionId]);
const data = z.record(z.string().max(40), z.unknown());

export const listSectionTypes: Tool = {
  name: 'list_home_section_types', title: 'List home section kinds',
  description: 'Every kind of home page section, its fields with their limits, and the rule for each field kind.',
  scope: 'goldfish:read', readOnly: true, input: z.object({}).strict(),
  async run() {
    return {
      result: { max_sections: MAX_SECTIONS, field_rules: RULES, types: SECTION_TYPES },
      kind: 'read', summary: 'Read the home page’s section kinds',
    };
  },
};

export const getHome: Tool = {
  name: 'get_home', title: 'Read the home page',
  description: 'The home page draft (default) or what readers see, in order. Keep both draft and published in the conversation before changing anything: they are how the page is put back.',
  scope: 'goldfish:read', readOnly: true,
  input: z.object({ which: z.enum(['draft', 'published']).default('draft') }).strict(),
  async run(a) {
    const h = home();
    const [state, live, open] = await Promise.all([h.state(), h.published(), openInStudio()]);
    const sections = a.which === 'published' ? live.sections : state.sections;
    return {
      result: {
        which: a.which, version: versionOf(state.sections), changed: state.changed, custom: live.custom, problems: state.problems,
        open_in_studio: open.open ? { since_at_least: open.seen, say_before_writing: OPEN_WARNING } : false,
        sections: await view(sections),
        image_fields: sections.flatMap((s) => (sectionType(s.type)?.fields ?? []).filter((f) => f.kind === 'image')
          .map((f) => ({ section_id: s.id, field: f.key, has_picture: !!s.data[f.key] }))),
      },
      kind: 'read', summary: `Read the home page (${a.which})`,
    };
  },
};

export const addHomeSection: Tool = {
  name: 'add_home_section', title: 'Add a home section',
  description: 'Adds a section to the home draft, after after_section_id ("start" for first; left out: at the end). Fields left out take the kind’s defaults. Only after the writer agreed the plan.',
  scope: 'goldfish:draft', readOnly: false,
  input: z.object({ type: z.string().min(1).max(40), data: data.optional(), after_section_id: afterId.optional(), base_version: baseVersion, overwrite_open_draft: overwrite }).strict(),
  async run(a, ctx) {
    const def = sectionType(a.type as string);
    if (!def) throw new ToolError('field_not_allowed', `There is no section kind “${String(a.type)}”. Use list_home_section_types.`);
    let made = '';
    const r = await write(ctx, a, (list, ok) => {
      if (list.length >= MAX_SECTIONS) throw new ToolError('too_many_sections', `The page already holds ${MAX_SECTIONS} sections.`);
      made = 's-' + randomBytes(4).toString('hex');
      place(list, { id: made, type: def.type, data: checkData(def.type, (a.data ?? {}) as Record<string, unknown>, { ...def.defaults }, ok, made) }, a.after_section_id);
      return list;
    });
    const out = written(r, `Added ${def.name} to the home page draft`);
    return { ...out, result: { ...out.result, section_id: made } };
  },
};

export const updateHomeSection: Tool = {
  name: 'update_home_section', title: 'Change a home section',
  description: 'Changes only the fields given; the rest stay. A list (entries) is replaced whole.',
  scope: 'goldfish:draft', readOnly: false,
  input: z.object({ section_id: sectionId, data, base_version: baseVersion, overwrite_open_draft: overwrite }).strict(),
  async run(a, ctx) {
    let name = '';
    const r = await write(ctx, a, (list, ok) => {
      const i = find(list, a.section_id);
      name = labelOf(list[i]);
      list[i].data = checkData(list[i].type, a.data as Record<string, unknown>, list[i].data, ok, list[i].id);
      return list;
    });
    return written(r, `Changed ${name} on the home page draft`);
  },
};

export const moveHomeSection: Tool = {
  name: 'move_home_section', title: 'Move a home section',
  description: 'Moves a section to after after_section_id ("start" for first).',
  scope: 'goldfish:draft', readOnly: false,
  input: z.object({ section_id: sectionId, after_section_id: afterId, base_version: baseVersion, overwrite_open_draft: overwrite }).strict(),
  async run(a, ctx) {
    let name = '';
    const r = await write(ctx, a, (list) => {
      const [s] = list.splice(find(list, a.section_id), 1);
      name = labelOf(s);
      if (a.after_section_id === s.id) throw new ToolError('invalid_request', 'A section can’t go after itself.');
      place(list, s, a.after_section_id);
      return list;
    });
    return written(r, `Moved ${name} on the home page draft`);
  },
};

export const removeHomeSection: Tool = {
  name: 'remove_home_section', title: 'Remove a home section',
  description: 'Removes a section from the home draft. Readers see no change until the page is published.',
  scope: 'goldfish:draft', readOnly: false, destructive: true,
  input: z.object({ section_id: sectionId, base_version: baseVersion, overwrite_open_draft: overwrite }).strict(),
  async run(a, ctx) {
    let name = '';
    const r = await write(ctx, a, (list) => {
      const [s] = list.splice(find(list, a.section_id), 1);
      name = labelOf(s);
      return list;
    });
    return written(r, `Removed ${name} from the home page draft`);
  },
};

export const replaceHomeSections: Tool = {
  name: 'replace_home_sections', title: 'Put back a home page',
  description: 'Sets the draft to exactly these sections, as get_home returned them (section_id, type, data). For putting back the page you kept earlier in this conversation, when the writer asks.',
  scope: 'goldfish:draft', readOnly: false, destructive: true,
  input: z.object({
    sections: z.array(z.object({ section_id: sectionId, type: z.string().min(1).max(40), data }).passthrough()).max(MAX_SECTIONS),
    base_version: baseVersion, overwrite_open_draft: overwrite,
  }).strict(),
  async run(a, ctx) {
    const r = await write(ctx, a, (_list, ok) => {
      const seen = new Set<string>();
      return (a.sections as { section_id: string; type: string; data: Record<string, unknown> }[]).map((s) => {
        if (seen.has(s.section_id)) throw new ToolError('invalid_request', `Section ${s.section_id} appears twice.`);
        seen.add(s.section_id);
        const def = sectionType(s.type);
        if (!def) throw new ToolError('field_not_allowed', `There is no section kind “${s.type}”.`);
        return { id: s.section_id, type: def.type, data: checkData(def.type, s.data, { ...def.defaults }, ok, s.section_id) };
      });
    });
    return written(r, 'Put back a home page draft');
  },
};

// ---- publishing the home page ----

function reviewHome(live: Section[], draft: Section[]) {
  const was = new Map(live.map((s, i) => [s.id, { s, i }]));
  const now = new Map(draft.map((s, i) => [s.id, { s, i }]));
  const added = draft.filter((s) => !was.has(s.id));
  const removed = live.filter((s) => !now.has(s.id));
  const kept = draft.filter((s) => was.has(s.id));
  const keptBefore = live.filter((s) => now.has(s.id)).map((s) => s.id);
  const moved = kept.filter((s, i) => keptBefore[i] !== s.id).map((s) => ({ s, from: was.get(s.id)!.i + 1, to: now.get(s.id)!.i + 1 }));
  const changed: { s: Section; fields: { field: string; from: unknown; to: unknown }[] }[] = [];
  for (const s of kept) {
    const before = was.get(s.id)!.s;
    const def = sectionType(s.type)!;
    const fields = def.fields.filter((f) => JSON.stringify(before.data[f.key]) !== JSON.stringify(s.data[f.key]))
      .map((f) => ({ field: f.label, from: shown(f, before.data[f.key]), to: shown(f, s.data[f.key]) }));
    if (before.type !== s.type) fields.unshift({ field: 'Kind', from: nameOf(before), to: nameOf(s) });
    if (fields.length) changed.push({ s, fields });
  }
  const unchanged = kept.length - changed.length;
  const ord = (n: number) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
  const lines = ['Ready to publish the home page'];
  if (added.length) lines.push(`• Adding: ${added.map((s) => `${labelOf(s)} at ${ord(now.get(s.id)!.i + 1)}`).join('; ')}`);
  if (moved.length) lines.push(`• Moving: ${moved.map((m) => `${labelOf(m.s)} from ${ord(m.from)} to ${ord(m.to)}`).join('; ')}`);
  if (removed.length) lines.push(`• Removing: ${removed.map(labelOf).join('; ')}`);
  for (const c of changed) lines.push(`• Changing ${labelOf(c.s)}: ${c.fields.map((f) => `${f.field} ${quote(f.from)} → ${quote(f.to)}`).join('; ')}`);
  lines.push(`• Unchanged: ${unchanged} section${unchanged === 1 ? '' : 's'}`);
  return {
    review: {
      adding: added.map((s) => ({ section_id: s.id, section: labelOf(s), position: now.get(s.id)!.i + 1, data: s.data })),
      moving: moved.map((m) => ({ section_id: m.s.id, section: labelOf(m.s), from: m.from, to: m.to })),
      removing: removed.map((s) => ({ section_id: s.id, section: labelOf(s) })),
      changing: changed.map((c) => ({ section_id: c.s.id, section: labelOf(c.s), fields: c.fields })),
      unchanged,
    },
    review_text: lines.join('\n'),
  };
}

function shown(f: Field, v: unknown): unknown {
  if (f.kind === 'image') return v ? 'a picture' : 'no picture';
  if (f.kind === 'entries') return `${Array.isArray(v) ? v.length : 0} ${f.noun === 'entry' ? 'entries' : f.noun + 's'}`;
  return v;
}
const quote = (v: unknown) => (typeof v === 'string' ? (v ? `“${v.length > 120 ? v.slice(0, 120) + '…' : v}”` : '(blank)') : String(v));

export const prepareHomePublish: Tool = {
  name: 'prepare_home_publish', title: 'Prepare to publish the home page',
  description: 'Changes nothing. The review of what readers will see change, and a publish_token (15 minutes, single use). Show review_text word for word, offer preview_url, ask one direct question, and call publish_home only on a clear yes.',
  scope: 'goldfish:publish', readOnly: true, input: z.object({}).strict(),
  async run(_a, ctx) {
    const h = home();
    const [state, live, open] = await Promise.all([h.state(), h.published(), openInStudio()]);
    if (state.problems.length) throw new ToolError('home_has_problems', 'The draft can’t be published yet.', { problems: state.problems });
    if (!state.changed) throw new ToolError('nothing_to_publish', 'The draft is what readers see now.');
    const r = reviewHome(live.sections, state.sections);
    const warnings: string[] = [];
    if (open.open) warnings.push('Site → Home is open in the studio. If the writer changed something there that hasn’t saved, it isn’t in this review.');
    if (!live.custom) warnings.push('Readers see the default home page now; this replaces it.');
    const token = 'gfp_' + randomBytes(24).toString('base64url');
    await db()`insert into mcp_publish_tokens (hash, connection_id, kind, item_id, payload, versions, review, expires_at)
      values (${hash(token)}, ${ctx.caller.connectionId}, 'home', null, ${db().json({} as never)},
        ${db().json({ draft: versionOf(state.sections), live: versionOf(live.sections) } as never)},
        ${db().json({ review_text: r.review_text, warnings } as never)}, now() + make_interval(mins => ${TOKEN_MINUTES}))`;
    return {
      result: { ...r, warnings, preview: { preview_url: `${ctx.base}/?preview=1`, note: 'Opens the draft as readers would see it, for the signed-in writer.' }, publish_token: token, expires_in_minutes: TOKEN_MINUTES },
      kind: 'read', summary: 'Prepared to publish the home page',
    };
  },
};

export const publishHome: Tool = {
  name: 'publish_home', title: 'Publish the home page',
  description: 'Publishes the home draft exactly as prepare_home_publish reviewed it, after the writer’s clear yes. writer_reply is their own words; preview says how they saw it.',
  scope: 'goldfish:publish', readOnly: false, destructive: true,
  input: z.object({
    publish_token: z.string().min(10).max(100), confirmed_by_writer: z.literal(true),
    writer_reply: z.string().trim().min(1).max(500), preview: z.enum(['inline', 'checked_in_studio']),
  }).strict(),
  async run(a, ctx) {
    const [t] = await db()`update mcp_publish_tokens set used_at = now()
      where hash = ${hash(a.publish_token as string)} and connection_id = ${ctx.caller.connectionId} and kind = 'home'
        and used_at is null and expires_at > now()
      returning versions, review`;
    if (!t) throw new ToolError('publish_stale', 'That publish_token has expired, been used, or isn’t yours. Prepare again and show the writer the review.');
    if (!(await withinLimit('publish', ctx.caller.connectionId, PUBLISHES_PER_HOUR, 3600))) throw new ToolError('rate_limited', 'Too many publishes this hour.', { retry_after: 600 });
    const h = home();
    const [state, live] = await Promise.all([h.state(), h.published()]);
    const v = t.versions as { draft: string; live: string };
    if (v.draft !== versionOf(state.sections) || v.live !== versionOf(live.sections)) {
      throw new ToolError('publish_stale', `Changed since the writer saw the review: ${v.draft !== versionOf(state.sections) ? 'the draft' : 'the published page'}. Nothing was published. Prepare again, show the new review and ask again.`);
    }
    try { await h.publish(); } catch (err) {
      if (err instanceof SectionError) throw new ToolError('home_has_problems', err.message);
      throw err;
    }
    const reviewed = t.review as { review_text: string; warnings: string[] };
    return {
      result: { published: true, address: `${ctx.base}/`, note: 'Tell the writer it is live, that you can put the old page back on request, and to refresh Site → Home if it is open.' },
      kind: 'publish', summary: 'Published the home page', detail: `The writer said: “${(a.writer_reply as string).slice(0, 300)}”`,
      change: { review_text: reviewed.review_text, warnings: reviewed.warnings, writer_reply: a.writer_reply, preview: a.preview, elicitation: false },
    };
  },
};

export const HOME_TOOLS: Tool[] = [listSectionTypes, getHome, addHomeSection, updateHomeSection, moveHomeSection, removeHomeSection, replaceHomeSections, prepareHomePublish, publishHome];
