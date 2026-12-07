import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import postgres from 'postgres';
import { COUNTERS, nextItemId, parseItemId, reserveId, validCounters } from '../../src/server/library/item-ids.mjs';

const RETIRED = 'goldfish-retired-article-ids.json';
const FOLDER = /^(Deleted Books\/)?((?:book|article)-[^/]+)\//;
const META = /^(book|article)\.json(?:\.bak\d*)?$/;

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${label}`);
  return value;
}

function json(value, label) {
  let parsed;
  try { parsed = JSON.parse(value); } catch { throw new Error(`Invalid JSON in ${label}`); }
  return object(parsed, label);
}

function convertLibrary(lib, ids, items) {
  const mapped = (id) => {
    if (typeof id === 'string' && /^(book|article)-/.test(id) && !items.has(id)) {
      throw new Error(`Library references a missing item: ${id}`);
    }
    return ids.get(id) ?? id;
  };
  if (!Array.isArray(lib.shelves)) throw new Error('Invalid library shelves');
  for (const shelf of lib.shelves) {
    object(shelf, 'shelf');
    if (shelf.bookIds !== undefined) {
      if (!Array.isArray(shelf.bookIds)) throw new Error('Invalid shelf item list');
      shelf.bookIds = shelf.bookIds.map(mapped);
    }
    if (shelf.binding?.parked !== undefined) {
      if (!Array.isArray(shelf.binding.parked)) throw new Error('Invalid parked shelf pages');
      for (const page of shelf.binding.parked) {
        object(page, 'parked shelf page');
        page.id = mapped(page.id);
        if (page.before) page.before = mapped(page.before);
      }
    }
  }
  return lib;
}

function convertHome(value, ids, items, label) {
  let doc;
  try { doc = JSON.parse(value); } catch { throw new Error(`Invalid JSON in ${label}`); }
  const sections = Array.isArray(doc) ? doc : object(doc, label).sections;
  if (!Array.isArray(sections)) throw new Error(`Invalid sections in ${label}`);
  for (const section of sections) {
    const data = object(object(section, 'home section').data, 'home section data');
    if (typeof data.item === 'string') {
      if (/^(book|article)-/.test(data.item) && !items.has(data.item)) throw new Error(`Home references a missing item: ${data.item}`);
      data.item = ids.get(data.item) ?? data.item;
    }
  }
  return doc;
}

async function writeText(tx, path, value) {
  const content = JSON.stringify(value, null, 2);
  const updated = await tx`update library_files set content = ${content}, size = ${Buffer.byteLength(content)},
    mtime = greatest(mtime + 1, ${Date.now()}) where path = ${path} and content is not null`;
  if (updated.count !== 1) throw new Error(`Cannot update ${path}`);
}

class DryRun extends Error {
  constructor(summary) { super('dry run'); this.summary = summary; }
}

export async function convertItemIds(sql, { dryRun = true, now = new Date() } = {}) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error('Invalid conversion date');
  try {
    return await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended('library.json', 0))`;
      await tx`lock table library_files, publications, published_chapters, publication_categories,
        publication_tags, redirects, editor_presence, site_settings in exclusive mode`;
      const files = await tx`select path, content from library_files order by path`;
      const byPath = new Map(files.map((row) => [row.path, row]));
      const folders = new Map();
      for (const row of files) {
        const match = FOLDER.exec(row.path);
        if (!match) continue;
        const prefix = (match[1] ?? '') + match[2] + '/';
        if (!folders.has(prefix)) folders.set(prefix, { prefix, folder: match[2], trashed: !!match[1] });
      }
      const items = new Map();
      for (const folder of folders.values()) {
        const type = folder.folder.startsWith('article-') ? 'article' : 'book';
        const path = folder.prefix + type + '.json';
        const row = byPath.get(path);
        if (!row) throw new Error(`Missing item metadata: ${path}`);
        const meta = json(row.content, path);
        const id = meta.id;
        if (typeof id !== 'string' || !id.startsWith(type + '-') ||
            (!folder.trashed && folder.folder !== id) ||
            (folder.trashed && folder.folder !== id && !folder.folder.startsWith(id + '-'))) {
          throw new Error(`Invalid item identity: ${path}`);
        }
        if (meta.goldfish?.type === 'post' || meta.sunheri?.type === 'post') {
          throw new Error(`Unconverted post metadata: ${path}`);
        }
        folder.id = id;
        folder.type = type;
        const parsedTime = typeof meta.created === 'string' ? Date.parse(meta.created) : NaN;
        const time = Number.isFinite(parsedTime) && new Date(parsedTime).getUTCFullYear() >= 0 ? parsedTime : NaN;
        const missingDate = !Number.isFinite(time);
        const created = missingDate ? now.getTime() : time;
        const item = items.get(id);
        if (item && item.type !== type) throw new Error(`Conflicting item identity: ${id}`);
        if (!item) items.set(id, { id, type, created, missingDate });
        else if ((missingDate === item.missingDate && created < item.created) || (item.missingDate && !missingDate)) {
          item.created = created;
          item.missingDate = missingDate;
        }
      }
      const countersRow = byPath.get(COUNTERS);
      const counters = countersRow ? json(countersRow.content, COUNTERS) : {};
      if (!validCounters(counters)) throw new Error('Invalid item ID counters');
      let retired = [];
      if (byPath.has(RETIRED)) {
        try { retired = JSON.parse(byPath.get(RETIRED).content); } catch { throw new Error('Invalid retired ID list'); }
        if (!Array.isArray(retired) || retired.some((id) => typeof id !== 'string')) throw new Error('Invalid retired ID list');
      }
      for (const id of retired) if (parseItemId(id)) reserveId(counters, id);
      const occupied = new Map();
      for (const item of items.values()) {
        const parsed = parseItemId(item.id);
        if (!parsed) continue;
        const key = parsed.month + parsed.suffix;
        if (occupied.has(key) && occupied.get(key) !== item.id) throw new Error(`Item ID collision: ${item.id}`);
        occupied.set(key, item.id);
        reserveId(counters, item.id);
      }
      const ids = new Map();
      const oldItems = [...items.values()].filter((item) => !parseItemId(item.id))
        .sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const item of oldItems) {
        const id = nextItemId(counters, new Date(item.created), item.type);
        ids.set(item.id, id);
      }
      const destinations = new Set();
      for (const folder of folders.values()) {
        const newId = ids.get(folder.id);
        if (!newId) continue;
        const suffix = folder.folder.slice(folder.id.length);
        folder.destination = (folder.trashed ? 'Deleted Books/' : '') + newId + suffix + '/';
        if (destinations.has(folder.destination) || files.some((row) => row.path.startsWith(folder.destination))) {
          throw new Error(`Destination already exists: ${folder.destination}`);
        }
        destinations.add(folder.destination);
      }
      const publications = await tx`select book_id, type from publications`;
      for (const publication of publications) {
        if (!items.has(publication.book_id)) throw new Error(`Publication has no matching item: ${publication.book_id}`);
        if (publication.type !== items.get(publication.book_id).type) throw new Error(`Publication type mismatch: ${publication.book_id}`);
        if ([...ids.values()].includes(publication.book_id)) throw new Error(`Publication destination already exists: ${publication.book_id}`);
      }
      for (const folder of folders.values()) {
        if (!folder.destination) continue;
        await tx`update library_files set path = ${folder.destination}::text || substr(path, length(${folder.prefix}::text) + 1)
          where starts_with(path, ${folder.prefix}::text)`;
        for (const row of files) {
          if (!row.path.startsWith(folder.prefix)) continue;
          const name = row.path.slice(folder.prefix.length);
          if (!META.test(name)) continue;
          const meta = json(row.content, row.path);
          if (meta.id !== undefined && meta.id !== folder.id) throw new Error(`Conflicting metadata identity: ${row.path}`);
          meta.id = ids.get(folder.id);
          await writeText(tx, folder.destination + name, meta);
        }
      }
      for (const path of ['library.json', 'library.json.bak']) {
        const row = byPath.get(path);
        if (row) await writeText(tx, path, convertLibrary(json(row.content, path), ids, items));
      }
      retired = [...new Set([...retired, ...ids.keys()])];
      for (const [path, value] of [[COUNTERS, counters], [RETIRED, retired]]) {
        const content = JSON.stringify(value);
        await tx`insert into library_files (path, content, size, mtime)
          values (${path}, ${content}, ${Buffer.byteLength(content)}, ${Date.now()})
          on conflict (path) do update set content = excluded.content, size = excluded.size,
            mtime = greatest(library_files.mtime + 1, excluded.mtime)`;
      }
      for (const [oldId, newId] of ids) {
        const [publication] = await tx`select slug from publications where book_id = ${oldId}`;
        if (publication) {
          const temporarySlug = 'item-id-conversion-' + randomUUID();
          await tx`
            insert into publications
              (book_id, type, slug, title, subtitle, author, blurb, cover, cover_type, cover_version,
               cover_key, description, share_image, share_alt, noindex, block_ai, created_at, updated_at)
            select ${newId}, type, ${temporarySlug}, title, subtitle, author, blurb, cover, cover_type,
              cover_version, cover_key, description, share_image, share_alt, noindex, block_ai, created_at, updated_at
            from publications where book_id = ${oldId}`;
          await tx`update published_chapters set book_id = ${newId} where book_id = ${oldId}`;
          await tx`update publication_categories set book_id = ${newId} where book_id = ${oldId}`;
          await tx`update publication_tags set book_id = ${newId} where book_id = ${oldId}`;
          await tx`update redirects set book_id = ${newId} where book_id = ${oldId}`;
          await tx`delete from publications where book_id = ${oldId}`;
          await tx`update publications set slug = ${publication.slug} where book_id = ${newId}`;
        }
        await tx`delete from editor_presence where book_id = ${oldId}`;
      }
      const homes = await tx`select key, value from site_settings where key in ('home_draft', 'home_published')`;
      for (const home of homes) {
        await tx`update site_settings set value = ${JSON.stringify(convertHome(home.value, ids, items, home.key))} where key = ${home.key}`;
      }
      const summary = { items: ids.size, folders: [...folders.values()].filter((f) => f.destination).length,
        missingDates: oldItems.filter((item) => item.missingDate).length };
      if (dryRun) throw new DryRun(summary);
      return summary;
    });
  } catch (err) {
    if (err instanceof DryRun) return err.summary;
    throw err;
  }
}

async function main() {
  for (const name of ['.env.local', '.env']) {
    let lines;
    try { lines = readFileSync(name, 'utf8').split('\n'); }
    catch (err) { if (err.code === 'ENOENT') continue; throw err; }
    for (const line of lines) {
      const match = line.match(/^([A-Z_]+)=(.*)$/);
      if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
    }
  }
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  if (args.some((arg) => !['--apply', '--confirm-synced', '--accept-unsynced-risk'].includes(arg)) ||
      (apply && args.includes('--confirm-synced') === args.includes('--accept-unsynced-risk')) ||
      (!apply && args.length)) {
    throw new Error('Usage: node scripts/upgrades/convert-item-ids.mjs [--apply (--confirm-synced | --accept-unsynced-risk)]');
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const url = new URL(process.env.DATABASE_URL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Conversion is restricted to a local database');
  const sql = postgres(process.env.DATABASE_URL, { max: 1 });
  try {
    const [target] = await sql`select current_database() as name`;
    console.log(`Database: ${target.name}`);
    const summary = await convertItemIds(sql, { dryRun: !apply });
    console.log(`${apply ? 'Converted' : 'Dry run rolled back'}: ${summary.items} IDs, ${summary.folders} folders; ${summary.missingDates} missing creation dates.`);
  } finally { await sql.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err); process.exitCode = 1; });
}
