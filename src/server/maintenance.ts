import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import pkg from '../../package.json';
import { db } from '@/server/db/client';

export const CURRENT_VERSION: string = pkg.version;
// Releases are published here; each installation checks for newer ones.
const REPOSITORY = 'tveshaj/goldfish-studio';
const migrationsFolder = path.join(process.cwd(), 'drizzle');

// What this version of Goldfish needs the database to have, and has not yet been applied.
// Drizzle applies every migration newer than the last one it recorded, so the same rule decides here.
export async function pendingMigrations(): Promise<string[]> {
  const journal = JSON.parse(await readFile(path.join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string; when: number }[];
  };
  const sql = db();
  const [table] = await sql`select to_regclass('drizzle.__drizzle_migrations') as name`;
  let last = -Infinity;
  if (table?.name) {
    const [row] = await sql`select max(created_at) as at from drizzle.__drizzle_migrations`;
    if (row?.at !== null && row?.at !== undefined) last = Number(row.at);
  }
  return journal.entries.filter((entry) => entry.when > last).map((entry) => entry.tag);
}

// One connection holds a lock while it migrates, so two clicks or two servers cannot apply the same change twice.
export async function applyMigrations(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  try {
    await sql`select pg_advisory_lock(1735287142, 1)`;
    try {
      await migrate(drizzle(sql), { migrationsFolder });
    } finally {
      await sql`select pg_advisory_unlock(1735287142, 1)`;
    }
  } finally {
    await sql.end();
  }
}

type Version = { core: number[]; pre: (string | number)[] };
function parseVersion(text: string): Version | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(text.trim());
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : [],
  };
}

// Semantic version order: 1.0.0-beta.2 < 1.0.0-beta.10 < 1.0.0 < 1.0.1. Unreadable versions sort as null.
export function compareVersions(a: string, b: string): number | null {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] < y.core[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    if (typeof p === 'number' && typeof q === 'number') return p < q ? -1 : 1;
    if (typeof p === 'number') return -1;
    if (typeof q === 'number') return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export type Release = { version: string; name: string; url: string };
type ReleaseCache = { at: number; ok: boolean; release: Release | null };
const g = globalThis as typeof globalThis & { __goldfishRelease?: ReleaseCache };

// The newest published release, if it is newer than this one. Pre-releases count only while this is one.
export async function availableUpdate(fetcher: typeof fetch = fetch, now = Date.now()): Promise<Release | null> {
  const cached = g.__goldfishRelease;
  if (cached && now - cached.at < (cached.ok ? 12 : 1) * 3600000) return cached.release;
  let release: Release | null = null;
  let ok = false;
  try {
    const response = await fetcher(`https://api.github.com/repos/${REPOSITORY}/releases?per_page=20`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'goldfish-studio' },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}.`);
    const list = await response.json() as { tag_name?: unknown; name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown }[];
    const preview = (parseVersion(CURRENT_VERSION)?.pre.length ?? 0) > 0;
    for (const item of Array.isArray(list) ? list : []) {
      if (item.draft || typeof item.tag_name !== 'string' || typeof item.html_url !== 'string') continue;
      if (item.prerelease && !preview) continue;
      if (!item.html_url.startsWith(`https://github.com/${REPOSITORY}/releases/`)) continue;
      const version = item.tag_name.replace(/^v/, '');
      if (compareVersions(version, CURRENT_VERSION) !== 1) continue;
      if (release && compareVersions(version, release.version) !== 1) continue;
      release = { version, name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : `Goldfish Studio ${version}`, url: item.html_url };
    }
    ok = true;
  } catch (error) {
    console.error('Checking for a Goldfish update failed:', error);
  }
  g.__goldfishRelease = { at: now, ok, release };
  return release;
}
