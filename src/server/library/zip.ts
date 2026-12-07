import JSZip from 'jszip';
import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import brand from '@/brand.json';
import type { Backend } from './files';
import { pgTransactionBackend } from './files';
import { LibraryError, libName, mergeLibraries } from './store';
import { COUNTERS, laterSuffix, parseItemId, reserveId, validCounters, type ItemCounters } from './item-ids.mjs';
import { lockRecordings, narrationSettings } from '@/server/narration/settings';
import { MAX_RECORDING_BYTES } from '@/server/narration/recordings';

// (desktop NEO opens a library folder of any name; one coming back in may have any name too)
const ROOT = `${brand.name} Library/`;
const IMAGE = /\.(png|jpe?g|webp)$/i;
const TEXT = /\.(html|json|txt|log)(\.bak\d*)?$/i;
const MAX_ZIP = 100 * 1024 * 1024;
const MAX_ARCHIVED_AUDIO = 90 * 1024 * 1024;
const AUDIO_ROOT = 'goldfish-narration/';
type ArchivedRecording = { bookId: string; chapterId: string; generation: string; source: 'uploaded' | 'ai'; type: 'audio/mpeg'; file: string; bytes: Uint8Array };

type Json = Record<string, unknown>;
const object = (v: unknown): Json | null => v && typeof v === 'object' && !Array.isArray(v) ? v as Json : null;
const parse = (s: string | null | undefined): Json | null => {
  try { return object(JSON.parse(s ?? '')); } catch { return null; }
};

// The whole Goldfish library as a folder archive.
export async function libraryZip(backend: Backend, opts: { snapshots: boolean; recordings?: ArchivedRecording[] }): Promise<{ zip: Uint8Array; books: number }> {
  return backend.tx(async (f) => {
    await f.lock('library.json');
    const zip = new JSZip();
    const titles = new Map<string, string>();
    let library: Json | null = null;
    for (const { path } of await f.list('')) {
      if (!opts.snapshots && /^(?:Deleted Books\/)?[^/]+\/snapshots\//.test(path)) continue;
      const row = await f.read(path);
      if (!row) continue;
      zip.file(ROOT + path, row.content ?? row.bytes ?? '');
      if (path === 'library.json') library = parse(row.content);
      const item = path.match(/^(book-[^/]+)\/book\.json$|^(article-[^/]+)\/article\.json$/);
      if (item) titles.set(item[1] || item[2], String(parse(row.content)?.title || 'Untitled'));
    }
    if (!zip.file(ROOT + COUNTERS)) zip.file(ROOT + COUNTERS, '{}');
    // The shelf map names both book and article folders.
    const onShelf = new Map<string, string>();
    for (const s of ((library as Json | null)?.shelves as { name: string; bookIds?: string[] }[]) || []) {
      for (const id of s.bookIds || []) onShelf.set(id, s.name);
    }
    const lines = [...titles].map(([id, title]) => `${title}  —  ${id}  —  shelf: ${onShelf.get(id) || '(none — removed from shelves)'}`).sort();
    zip.file(ROOT + '_catalog.txt', `${brand.name.toUpperCase()} LIBRARY CATALOG — which folder is which book or article\n(regenerated automatically; edits here do nothing)\n\n` + lines.join('\n') + '\n');
    if (opts.recordings?.length) {
      for (const r of opts.recordings) zip.file(ROOT + AUDIO_ROOT + r.file, r.bytes);
      zip.file(ROOT + AUDIO_ROOT + 'manifest.json', JSON.stringify({
        version: 1, recordings: opts.recordings.map(({ bytes: _bytes, ...r }) => r),
      }));
    }
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    if (opts.recordings?.length && bytes.length > MAX_ZIP) throw new LibraryError('The backup is too large to import. Download your recordings separately.');
    return { zip: bytes, books: titles.size };
  });
}

async function archivedRecordings(tx: postgres.TransactionSql): Promise<ArchivedRecording[]> {
  const [total] = await tx`
    select coalesce(sum(octet_length(r.bytes)), 0)::float8 as size,
      count(*) filter (where r.type <> 'audio/mpeg')::int as unsupported
    from narration_recordings r join published_chapters c
      on c.book_id = r.book_id and c.chapter_id = r.chapter_id and c.generation = r.generation
    where r.state = 'published' and c.kind <> 'part'`;
  if (total.unsupported) throw new LibraryError('A published recording has an unsupported backup format.');
  if (total.size > MAX_ARCHIVED_AUDIO) throw new LibraryError('Published recordings are too large for a library backup. Download your recordings separately.');
  const rows = await tx`
    select r.id, r.book_id, r.chapter_id, r.generation, r.source, r.type, r.bytes
    from narration_recordings r join published_chapters c
      on c.book_id = r.book_id and c.chapter_id = r.chapter_id and c.generation = r.generation
    where r.state = 'published' and r.type = 'audio/mpeg' and c.kind <> 'part'`;
  return rows.map((r) => ({
    bookId: r.book_id, chapterId: r.chapter_id, generation: r.generation,
    source: r.source, type: 'audio/mpeg', file: `${r.source}/${r.id}.mp3`, bytes: r.bytes,
  }));
}

export async function exportLibraryZip(sql: postgres.Sql, snapshots: boolean) {
  return sql.begin(async (tx) => {
    await lockRecordings(tx);
    return libraryZip(pgTransactionBackend(tx), { snapshots, recordings: await archivedRecordings(tx) });
  }) as Promise<{ zip: Uint8Array; books: number }>;
}

async function zipBytes(file: JSZip.JSZipObject, limit: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const stream = file.nodeStream();
    const chunks: Uint8Array[] = [];
    let size = 0;
    stream.on('data', (chunk: Uint8Array) => {
      size += chunk.length;
      if (size > limit) {
        stream.pause();
        reject(new LibraryError('The narration in this archive is too large.'));
      } else chunks.push(chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks, size)));
    stream.resume();
  });
}

async function readArchivedRecordings(zip: JSZip, root: string): Promise<ArchivedRecording[]> {
  const manifest = zip.file(root + AUDIO_ROOT + 'manifest.json');
  if (!manifest) return [];
  const data = await zipBytes(manifest, 1024 * 1024);
  const parsed = parse(Buffer.from(data).toString('utf8'));
  if (parsed?.version !== 1 || !Array.isArray(parsed.recordings) || parsed.recordings.length > 1000) {
    throw new LibraryError('Invalid narration manifest in archive.');
  }
  const result: ArchivedRecording[] = [];
  const seen = new Set<string>();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let total = 0;
  for (const value of parsed.recordings) {
    const r = object(value);
    if (!r || typeof r.bookId !== 'string' || !parseItemId(r.bookId) ||
        typeof r.chapterId !== 'string' || r.chapterId.length > 200 || r.chapterId.includes('\u0000') ||
        (r.bookId.startsWith('article-') ? r.chapterId !== '' : !r.chapterId) ||
        typeof r.generation !== 'string' || !uuid.test(r.generation) ||
        (r.source !== 'uploaded' && r.source !== 'ai') || r.type !== 'audio/mpeg' ||
        typeof r.file !== 'string' || !new RegExp(`^${r.source}/[0-9a-f-]{36}\\.mp3$`, 'i').test(r.file)) {
      throw new LibraryError('Invalid narration manifest in archive.');
    }
    const key = JSON.stringify([r.bookId, r.chapterId]);
    if (seen.has(key)) throw new LibraryError('Duplicate narration in archive.');
    seen.add(key);
    const file = zip.file(root + AUDIO_ROOT + r.file);
    if (!file) throw new LibraryError('A recording is missing from this archive.');
    const bytes = await zipBytes(file, Math.min(MAX_RECORDING_BYTES, MAX_ARCHIVED_AUDIO - total));
    total += bytes.length;
    if (bytes.length < 3 || !(Buffer.from(bytes.subarray(0, 3)).equals(Buffer.from('ID3')) || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))) {
      throw new LibraryError('Invalid recording in archive.');
    }
    result.push({ bookId: r.bookId, chapterId: r.chapterId, generation: r.generation, source: r.source, type: 'audio/mpeg', file: r.file, bytes });
  }
  return result;
}

// With narration off the archive's audio is not read at all: only which items
// its manifest names, so the writer can be told what was left out.
async function archivedRecordingItems(zip: JSZip, root: string): Promise<string[]> {
  const manifest = zip.file(root + AUDIO_ROOT + 'manifest.json');
  if (!manifest) return [];
  const parsed = parse(Buffer.from(await zipBytes(manifest, 1024 * 1024)).toString('utf8'));
  const list = Array.isArray(parsed?.recordings) ? parsed.recordings : [];
  return list.map((r) => object(r)?.bookId).filter((id): id is string => typeof id === 'string');
}

export type ImportResult = { added: number; skipped: number; recordingsLeftOut?: number };

// Books and articles in a library zip join the ones here; existing copies
// stay as they are, and the shelves are merged. Narration off means no
// recordings: an archive's audio is then left out, not stored.
export async function importLibraryZip(backend: Backend, bytes: Uint8Array, tx?: postgres.TransactionSql): Promise<ImportResult> {
  const zip = await JSZip.loadAsync(bytes).catch(() => { throw new LibraryError('That file is not a zip'); });
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  const lib = names.filter((n) => n === 'library.json' || n.endsWith('/library.json')).sort((a, b) => a.length - b.length)[0];
  if (lib === undefined) throw new LibraryError('No library.json in that zip');
  const root = lib.slice(0, -'library.json'.length);
  const narrationOn = !!tx && (await narrationSettings(tx)).enabled;
  const audio = !tx || narrationOn ? await readArchivedRecordings(zip, root) : [];
  const leftOut = tx && !narrationOn ? await archivedRecordingItems(zip, root) : [];
  if (audio.length && !tx) throw new LibraryError('This archive requires narration-aware import.');
  const incoming = new Map<string, { path: string; data: string | Uint8Array }[]>();
  let theirLibrary: Json | null = null;
  let theirCounters: ItemCounters | null = null;
  const archivedIds = new Set<string>();
  for (const name of names) {
    if (!name.startsWith(root)) continue;
    const rel = name.slice(root.length);
    const parts = rel.split('/');
    if (rel === 'library.json') { theirLibrary = parse(await zip.files[name].async('string')); continue; }
    if (rel === COUNTERS) {
      const counters = parse(await zip.files[name].async('string'));
      if (!validCounters(counters)) throw new LibraryError('Invalid item ID counters in archive');
      theirCounters = counters;
      continue;
    }
    const itemFolder = parts[0] === 'Deleted Books' ? parts[1] : parts[0];
    if (itemFolder && (itemFolder.startsWith('book-') || itemFolder.startsWith('article-'))) {
      const id = parseItemId(itemFolder) ? itemFolder : parts[0] === 'Deleted Books' ? itemFolder.replace(/-[^-]+$/, '') : itemFolder;
      if (!parseItemId(id)) throw new LibraryError('This archive contains older item IDs and cannot be imported');
      archivedIds.add(id);
    }
    if ((!parts[0].startsWith('book-') && !parts[0].startsWith('article-')) || parts.length < 2 || /\.tmp$/.test(rel)) continue;
    parts.forEach(libName);
    const data = IMAGE.test(rel) ? await zip.files[name].async('uint8array') : TEXT.test(rel) ? await zip.files[name].async('string') : null;
    if (data === null) continue;
    if (parts.length === 2 && /^(book|article)\.json(?:\.bak\d*)?$/.test(parts[1]) && typeof data === 'string') {
      const meta = parse(data);
      if (!meta || (meta.id !== undefined && meta.id !== parts[0])) throw new LibraryError('Invalid item metadata in archive: ' + rel);
      const goldfish = object(meta?.goldfish);
      const sunheri = object(meta?.sunheri);
      if (goldfish?.type === 'post' || sunheri?.type === 'post') {
        throw new LibraryError('This archive contains old post metadata and must be converted before import');
      }
    }
    if (!incoming.has(parts[0])) incoming.set(parts[0], []);
    incoming.get(parts[0])!.push({ path: rel, data });
  }
  if (!theirCounters) throw new LibraryError('This archive has no item ID counters and cannot be imported');
  const shelves = Array.isArray(theirLibrary?.shelves) ? theirLibrary.shelves : [];
  for (const shelf of shelves) {
    const s = object(shelf);
    const binding = object(s?.binding);
    const refs = [
      ...(Array.isArray(s?.bookIds) ? s.bookIds : []),
      ...(Array.isArray(binding?.parked) ? binding.parked.flatMap((page: unknown) => {
        const p = object(page);
        return [p?.id, p?.before].filter((value) => value != null);
      }) : []),
    ];
    if (refs.some((id) => typeof id !== 'string' || !parseItemId(id))) {
      throw new LibraryError('This archive contains older item IDs and cannot be imported');
    }
    for (const id of refs) if (typeof id === 'string') archivedIds.add(id);
  }
  for (const id of archivedIds) reserveId(theirCounters, id);
  for (const [id, files] of incoming) {
    const metadata = `${id}/${id.startsWith('article-') ? 'article.json' : 'book.json'}`;
    if (!files.some((file) => file.path === metadata)) throw new LibraryError('Missing item metadata in archive: ' + metadata);
  }
  if (audio.some((recording) => !incoming.has(recording.bookId))) throw new LibraryError('A recording refers to an item missing from this archive.');
  return backend.tx(async (f) => {
    await f.lock('library.json');
    const counterRow = await f.read(COUNTERS);
    const mineCounters = counterRow ? parse(counterRow.content) : {};
    if (!validCounters(mineCounters)) throw new LibraryError('Item ID counter could not be read');
    const retiredRow = await f.read('goldfish-retired-article-ids.json');
    let retired: unknown[] = [];
    if (retiredRow) {
      let value: unknown;
      try { value = JSON.parse(retiredRow.content ?? ''); } catch { throw new LibraryError('Retired item IDs could not be read'); }
      if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) throw new LibraryError('Retired item IDs could not be read');
      retired = value;
      if ([...archivedIds].some((id) => retired.includes(id))) throw new LibraryError('This archive contains a retired item ID');
    }
    if (!counterRow && ((await f.list('book-')).length || (await f.list('article-')).length ||
        (await f.list('Deleted Books/')).length || retired.some((id) => typeof id === 'string' && parseItemId(id)))) {
      throw new LibraryError('Item ID counter is missing; convert or recover the library before importing');
    }
    const occupied = new Map<string, string>();
    for (const prefix of ['book-', 'article-', 'Deleted Books/']) {
      for (const row of await f.list(prefix)) {
        const folder = row.path.slice(prefix === 'Deleted Books/' ? prefix.length : 0).split('/')[0];
        const id = parseItemId(folder) ? folder : prefix === 'Deleted Books/' ? folder.replace(/-[^-]+$/, '') : folder;
        const parsed = parseItemId(id);
        if (parsed) occupied.set(parsed.month + parsed.suffix, id);
      }
    }
    for (const id of archivedIds) {
      const parsed = parseItemId(id)!;
      const existing = occupied.get(parsed.month + parsed.suffix);
      if (existing && existing !== id) throw new LibraryError('Item ID collision in archive: ' + id + ' conflicts with ' + existing);
      occupied.set(parsed.month + parsed.suffix, id);
    }
    for (const [key, suffix] of Object.entries(theirCounters)) {
      mineCounters[key] = mineCounters[key] ? laterSuffix(mineCounters[key], suffix) : suffix;
    }
    let added = 0;
    let skipped = 0;
    const addedIds = new Set<string>();
    for (const [bookId, files] of [...incoming].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
      await f.lock(`${bookId}/${bookId.startsWith('article-') ? 'article.json' : 'book.json'}`);
      if ((await f.list(bookId + '/')).length) { skipped++; continue; }
      for (const file of files) await f.write(file.path, file.data);
      addedIds.add(bookId);
      added++;
    }
    if (tx) for (const r of audio) {
      if (!addedIds.has(r.bookId)) continue;
      await tx`insert into narration_recordings (id, book_id, chapter_id, generation, state, source, type, bytes)
        values (${randomUUID()}, ${r.bookId}, ${r.chapterId}, ${r.generation}, 'pending', ${r.source}, ${r.type}, ${Buffer.from(r.bytes)})`;
    }
    const mine = parse((await f.read('library.json'))?.content);
    const merged = mergeLibraries(mine, theirLibrary);
    if (merged) await f.write('library.json', JSON.stringify(merged, null, 2));
    await f.write(COUNTERS, JSON.stringify(mineCounters));
    const recordingsLeftOut = leftOut.filter((id) => addedIds.has(id)).length;
    return recordingsLeftOut ? { added, skipped, recordingsLeftOut } : { added, skipped };
  });
}

// A writer-created copy of the library, with snapshots left out as on the desktop.
export async function createBackup(sql: postgres.Sql, backend: Backend): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const { zip } = await libraryZip(backend, { snapshots: false });
  await sql`insert into backups (day, zip, size) values (${day}, ${Buffer.from(zip)}, ${zip.length})`;
}

export async function createNarrationBackup(sql: postgres.Sql): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  await sql.begin(async (tx) => {
    await lockRecordings(tx);
    const { zip } = await libraryZip(pgTransactionBackend(tx), { snapshots: false, recordings: await archivedRecordings(tx) });
    await tx`insert into backups (day, zip, size) values (${day}, ${Buffer.from(zip)}, ${zip.length})`;
  });
}
