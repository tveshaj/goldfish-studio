import { randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import postgres from 'postgres';

const RETIRED = 'goldfish-retired-article-ids.json';
const metadataPath = /^(Deleted Books\/)?(book-[^/]+)\/book\.json$/;
const metadataBackup = /^book\.json(?:\.bak\d*)?$/;
const articleId = (id) => 'article-' + id.slice('book-'.length);
const localArticlePath = (value) => typeof value === 'string'
  ? value.replace(/^\/posts(?=\/|$)/, '/articles')
  : value;

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${label}`);
  return value;
}

function parse(value, label) {
  try { return object(JSON.parse(value), label); }
  catch { throw new Error(`Invalid JSON in ${label}`); }
}

function typeOf(meta) {
  const goldfish = meta.goldfish == null ? {} : object(meta.goldfish, 'Goldfish metadata');
  const sunheri = meta.sunheri == null ? {} : object(meta.sunheri, 'legacy metadata');
  if (goldfish.type && sunheri.type && goldfish.type !== sunheri.type) {
    throw new Error('Conflicting item types in metadata');
  }
  return goldfish.type ?? sunheri.type;
}

function convertMeta(meta, id) {
  meta.id = id;
  const own = {
    ...(meta.sunheri == null ? {} : object(meta.sunheri, 'legacy metadata')),
    ...(meta.goldfish == null ? {} : object(meta.goldfish, 'Goldfish metadata'))
  };
  own.type = 'article';
  if (own.trashed && typeof own.trashed === 'object' && Array.isArray(own.trashed.addresses)) {
    own.trashed.addresses = own.trashed.addresses.map(localArticlePath);
  }
  meta.goldfish = own;
  delete meta.sunheri;
  return meta;
}

function convertLibrary(library, ids) {
  if (!Array.isArray(library.shelves)) throw new Error('Invalid library shelves');
  for (const shelf of library.shelves) {
    object(shelf, 'library shelf');
    if (shelf.bookIds !== undefined) {
      if (!Array.isArray(shelf.bookIds)) throw new Error('Invalid shelf item list');
      shelf.bookIds = shelf.bookIds.map((id) => ids.get(id) ?? id);
    }
    if (shelf.binding?.parked !== undefined) {
      if (!Array.isArray(shelf.binding.parked)) throw new Error('Invalid parked shelf pages');
      for (const page of shelf.binding.parked) {
        object(page, 'parked shelf page');
        page.id = ids.get(page.id) ?? page.id;
        if (page.before) page.before = ids.get(page.before) ?? page.before;
      }
    }
  }
  return library;
}

function convertHome(value, ids, label) {
  let doc;
  try { doc = JSON.parse(value); } catch { throw new Error(`Invalid JSON in ${label}`); }
  const sections = Array.isArray(doc) ? doc : object(doc, label).sections;
  if (!Array.isArray(sections)) throw new Error(`Invalid sections in ${label}`);
  for (const section of sections) {
    object(section, 'home section');
    if (section.type === 'posts') section.type = 'articles';
    const data = object(section.data, 'home section data');
    if (typeof data.item === 'string') data.item = ids.get(data.item) ?? data.item;
    if (typeof data.buttonLink === 'string') data.buttonLink = localArticlePath(data.buttonLink);
  }
  return doc;
}

async function writeText(tx, path, value) {
  const text = JSON.stringify(value, null, 2);
  const updated = await tx`
    update library_files set content = ${text}, size = ${Buffer.byteLength(text)},
      mtime = greatest(mtime + 1, ${Date.now()})
    where path = ${path} and content is not null`;
  if (updated.count !== 1) throw new Error(`Cannot update ${path}`);
}

class DryRun extends Error {
  constructor(summary) { super('dry run'); this.summary = summary; }
}

/**
 * Converts a pre-article database. Dry runs execute the same checks and writes
 * inside a transaction, then roll them back.
 */
export async function convertArticles(sql, { dryRun = true } = {}) {
  try {
    return await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended('library.json', 0))`;
      await tx`lock table library_files, publications, published_chapters, publication_categories,
        publication_tags, redirects, editor_presence, site_settings in exclusive mode`;

      const files = await tx`select path from library_files order by path`;
      const paths = new Set(files.map((row) => row.path));
      const bookFolders = new Set();
      for (const { path } of files) {
        const match = /^(Deleted Books\/)?(book-[^/]+)\//.exec(path);
        if (match) bookFolders.add((match[1] ?? '') + match[2]);
      }
      for (const folder of bookFolders) {
        if (!paths.has(`${folder}/book.json`)) {
          throw new Error(`Missing metadata in ${folder}; recover or inspect this item before conversion`);
        }
      }
      const metadata = await tx`
        select path, content from library_files
        where path like 'book-%/book.json' or path like 'Deleted Books/book-%/book.json'`;
      const ids = new Map();
      const folders = [];
      const nonArticles = new Set();
      for (const row of metadata) {
        const match = metadataPath.exec(row.path);
        if (!match) continue;
        const meta = parse(row.content, row.path);
        const id = meta.id;
        if (typeof id !== 'string' || !id.startsWith('book-') || (!match[1] && id !== match[2])) {
          throw new Error(`Invalid item identity in ${row.path}`);
        }
        if (typeOf(meta) !== 'post') { nonArticles.add(id); continue; }
        const nextId = articleId(id);
        if (nextId.length > 200) throw new Error(`Article ID too long: ${id}`);
        ids.set(id, nextId);
        const from = (match[1] ?? '') + match[2] + '/';
        const to = (match[1] ?? '') + articleId(match[2]) + '/';
        folders.push({ from, to, id: nextId });
      }
      for (const id of ids.keys()) {
        if (nonArticles.has(id)) throw new Error(`Conflicting book and article identity: ${id}`);
      }
      for (const { from, to } of folders) {
        if (files.some((row) => row.path.startsWith(to))) throw new Error(`Destination already exists: ${to}`);
        for (const row of files) {
          if (!row.path.startsWith(from)) continue;
          const rest = row.path.slice(from.length);
          const target = to + (metadataBackup.test(rest) ? rest.replace(/^book\.json/, 'article.json') : rest);
          if (paths.has(target)) throw new Error(`Destination already exists: ${target}`);
        }
      }
      const publications = await tx`select book_id, type from publications`;
      for (const publication of publications) {
        if (publication.type === 'post' && !ids.has(publication.book_id)) {
          throw new Error(`Published post has no matching article metadata: ${publication.book_id}`);
        }
        if (ids.has(publication.book_id) && publication.type !== 'post') {
          throw new Error(`Publication type does not match article: ${publication.book_id}`);
        }
        if ([...ids.values()].includes(publication.book_id)) {
          throw new Error(`Article publication already exists: ${publication.book_id}`);
        }
      }

      for (const { from, to, id } of folders) {
        await tx`update library_files set path = ${to}::text || substr(path, length(${from}::text) + 1)
          where starts_with(path, ${from}::text)`;
        const metas = await tx`select path, content from library_files
          where starts_with(path, ${to}::text)`;
        for (const row of metas) {
          const name = row.path.slice(to.length);
          if (!metadataBackup.test(name)) continue;
          const next = to + name.replace(/^book\.json/, 'article.json');
          await tx`update library_files set path = ${next} where path = ${row.path}`;
          await writeText(tx, next, convertMeta(parse(row.content, row.path), id));
        }
      }

      const libraries = await tx`select path, content from library_files where path = 'library.json' or path = 'library.json.bak'`;
      for (const row of libraries) await writeText(tx, row.path, convertLibrary(parse(row.content, row.path), ids));
      if (ids.size) {
        const [retired] = await tx`select content from library_files where path = ${RETIRED}`;
        let previous = [];
        if (retired) {
          try { previous = JSON.parse(retired.content); }
          catch { throw new Error('Invalid retired article ID list'); }
          if (!Array.isArray(previous) || previous.some((id) => typeof id !== 'string')) {
            throw new Error('Invalid retired article ID list');
          }
        }
        const content = JSON.stringify([...new Set([...previous, ...ids.keys()])]);
        await tx`insert into library_files (path, content, size, mtime)
          values (${RETIRED}, ${content}, ${Buffer.byteLength(content)}, ${Date.now()})
          on conflict (path) do update set content = excluded.content, size = excluded.size,
            mtime = greatest(library_files.mtime + 1, excluded.mtime)`;
      }

      for (const [oldId, newId] of ids) {
        const [publication] = await tx`select slug from publications where book_id = ${oldId}`;
        if (publication) {
          const temporarySlug = 'article-conversion-' + randomUUID();
          await tx`
            insert into publications
              (book_id, type, slug, title, subtitle, author, blurb, cover, cover_type, cover_version,
               cover_key, description, share_image, share_alt, noindex, block_ai, created_at, updated_at)
            select ${newId}, 'article', ${temporarySlug}, title, subtitle, author, blurb, cover, cover_type,
              cover_version, cover_key, description, share_image, share_alt, noindex, block_ai, created_at, updated_at
            from publications where book_id = ${oldId}`;
          await tx`update published_chapters set book_id = ${newId},
            kind = case when kind = 'post' then 'article' else kind end where book_id = ${oldId}`;
          await tx`update publication_categories set book_id = ${newId} where book_id = ${oldId}`;
          await tx`update publication_tags set book_id = ${newId} where book_id = ${oldId}`;
          await tx`update redirects set book_id = ${newId} where book_id = ${oldId}`;
          await tx`delete from publications where book_id = ${oldId}`;
          await tx`update publications set slug = ${publication.slug} where book_id = ${newId}`;
        }
        await tx`delete from editor_presence where book_id = ${oldId}`;
      }

      const redirects = await tx`select from_path, to_target from redirects`;
      const nextPaths = new Set();
      for (const row of redirects) {
        const from = localArticlePath(row.from_path);
        if (nextPaths.has(from)) throw new Error(`Redirect collision: ${from}`);
        nextPaths.add(from);
      }
      for (const row of redirects) {
        const from = localArticlePath(row.from_path);
        const to = localArticlePath(row.to_target);
        if (from !== row.from_path || to !== row.to_target) {
          await tx`update redirects set from_path = ${from}, to_target = ${to} where from_path = ${row.from_path}`;
        }
      }
      const homes = await tx`select key, value from site_settings where key in ('home_draft', 'home_published')`;
      for (const home of homes) {
        await tx`update site_settings set value = ${JSON.stringify(convertHome(home.value, ids, home.key))} where key = ${home.key}`;
      }
      const contentRows = await tx`
        select path from library_files
        where content like '%/posts/%' and (path like '%.html' or path like '%.txt')`;
      const publishedRows = await tx`
        select distinct book_id from published_chapters where html like '%/posts/%' or source like '%/posts/%'`;
      const contentLinkPaths = contentRows.map((row) => row.path);
      const publishedLinkIds = publishedRows.map((row) => row.book_id);
      const summary = {
        articles: ids.size, folders: folders.length,
        contentLinks: contentLinkPaths.length, publishedLinks: publishedLinkIds.length,
        contentLinkPaths, publishedLinkIds
      };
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
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const backupAt = args.indexOf('--backup');
  const backup = backupAt >= 0 ? args[backupAt + 1] : undefined;
  const allowed = new Set(['--apply', '--confirm-synced', '--backup', backup]);
  if (args.some((arg) => !allowed.has(arg)) || (backupAt >= 0 && !backup)) {
    throw new Error('Usage: node scripts/upgrades/convert-articles.mjs [--apply --confirm-synced --backup /absolute/path.dump]');
  }
  if (apply && (!args.includes('--confirm-synced') || !backup || !isAbsolute(backup))) {
    throw new Error('Applying requires --confirm-synced and a new absolute --backup path');
  }
  if (!apply && (backup || args.includes('--confirm-synced'))) throw new Error('Backup and confirmation are only valid with --apply');
  const url = new URL(process.env.DATABASE_URL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Conversion is restricted to a local database');
  for (const key of url.searchParams.keys()) {
    if (key !== 'sslmode' && key !== 'application_name') throw new Error(`Unsupported database URL parameter for backup: ${key}`);
  }
  const sql = postgres(process.env.DATABASE_URL, { max: 1 });
  try {
    const [target] = await sql`select current_database() as name`;
    console.log(`Database: ${target.name}`);
    const dryRun = !apply;
    if (apply) {
      const handle = openSync(backup, 'wx', 0o600);
      closeSync(handle);
      const pgEnv = {
        ...process.env,
        PGHOST: sql.options.host[0],
        PGPORT: String(sql.options.port[0]),
        PGDATABASE: target.name,
        PGUSER: sql.options.user,
        ...(url.password ? { PGPASSWORD: decodeURIComponent(url.password) } : {}),
        ...(url.searchParams.has('sslmode') ? { PGSSLMODE: url.searchParams.get('sslmode') } : {}),
        ...(url.searchParams.has('application_name') ? { PGAPPNAME: url.searchParams.get('application_name') } : {})
      };
      delete pgEnv.PGHOSTADDR;
      delete pgEnv.PGSERVICE;
      delete pgEnv.PGSERVICEFILE;
      const dump = spawnSync('pg_dump', ['--format=custom', '--file', backup], {
        env: pgEnv, encoding: 'utf8'
      });
      if (dump.error || dump.status !== 0) {
        unlinkSync(backup);
        throw new Error(`Database backup failed: ${dump.error?.message ?? dump.stderr}`);
      }
      const verify = spawnSync('pg_restore', ['--file=/dev/null', backup], { encoding: 'utf8' });
      if (verify.error || verify.status !== 0) throw new Error(`Database backup verification failed: ${verify.error?.message ?? verify.stderr}`);
      console.log(`Verified database backup: ${backup}`);
    }
    const result = await convertArticles(sql, { dryRun });
    console.log(`${dryRun ? 'Dry run rolled back' : 'Converted'}: ${result.articles} article IDs, ${result.folders} folders.`);
    console.log(`Old /posts/ links in authored files: ${result.contentLinks}; in published chapters: ${result.publishedLinks}. Review these manually.`);
    for (const path of result.contentLinkPaths) console.log(`  Library file: ${path}`);
    for (const id of result.publishedLinkIds) console.log(`  Published item: ${id}`);
  } finally { await sql.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err); process.exitCode = 1; });
}
