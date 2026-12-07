import postgres from 'postgres';
import { beforeEach, describe, expect, it } from 'vitest';
import { availableUpdate, compareVersions, CURRENT_VERSION } from '@/server/maintenance';

describe('versions', () => {
  it('orders releases the way semantic versioning does', () => {
    const order = ['1.0.0-alpha', '1.0.0-beta.2', '1.0.0-beta.10', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.1.0', '2.0.0'];
    for (let i = 1; i < order.length; i++) {
      expect(compareVersions(order[i - 1], order[i])).toBe(-1);
      expect(compareVersions(order[i], order[i - 1])).toBe(1);
    }
    expect(compareVersions('v1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('next', '1.0.0')).toBeNull();
  });
});

describe('available update', () => {
  const g = globalThis as { __goldfishRelease?: unknown };
  beforeEach(() => { delete g.__goldfishRelease; });
  const releases = (list: unknown[]) => (async () => new Response(JSON.stringify(list))) as unknown as typeof fetch;
  const url = (tag: string) => `https://github.com/tveshaj/goldfish-studio/releases/tag/${tag}`;

  it('offers the newest published release newer than this one', async () => {
    const found = await availableUpdate(releases([
      { tag_name: 'v99.0.0', name: 'Draft', html_url: url('v99.0.0'), draft: true },
      { tag_name: 'v9.0.0', name: '', html_url: url('v9.0.0') },
      { tag_name: 'v10.0.0', name: 'Goldfish 10', html_url: url('v10.0.0') },
      { tag_name: 'v11.0.0', html_url: 'https://elsewhere.example/v11' },
      { tag_name: 'v0.0.1', html_url: url('v0.0.1') },
    ]));
    expect(found).toEqual({ version: '10.0.0', name: 'Goldfish 10', url: url('v10.0.0') });
  });

  it('offers nothing when this is the newest, and remembers the answer', async () => {
    let calls = 0;
    const fetcher = (async () => { calls++; return new Response(JSON.stringify([{ tag_name: `v${CURRENT_VERSION}`, html_url: url('x') }])); }) as unknown as typeof fetch;
    expect(await availableUpdate(fetcher, 1000)).toBeNull();
    expect(await availableUpdate(fetcher, 1000 + 3600000)).toBeNull();
    expect(calls).toBe(1);
  });

  it('stays quiet when GitHub cannot be reached', async () => {
    const offline = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    const error = console.error;
    console.error = () => {};
    try { expect(await availableUpdate(offline)).toBeNull(); } finally { console.error = error; }
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('database updates (postgres)', () => {
  it('lists what the database lacks and applies it', async () => {
    const admin = postgres(url!, { max: 1, onnotice: () => {} });
    const name = `goldfish_maintenance_${process.pid}`;
    await admin.unsafe(`drop database if exists ${name}`);
    await admin.unsafe(`create database ${name}`);
    const fresh = new URL(url!);
    fresh.pathname = '/' + name;
    const g = globalThis as { __goldfishSql?: postgres.Sql };
    const previous = [process.env.DATABASE_URL, g.__goldfishSql] as const;
    try {
      process.env.DATABASE_URL = fresh.toString();
      g.__goldfishSql = undefined;
      const { applyMigrations, pendingMigrations } = await import('@/server/maintenance');
      const all = await pendingMigrations();
      expect(all.length).toBeGreaterThan(10);
      expect(all.at(-1)).toMatch(/^\d{4}_/);
      await Promise.all([applyMigrations(), applyMigrations()]);
      expect(await pendingMigrations()).toEqual([]);
      await g.__goldfishSql!.end();
    } finally {
      [process.env.DATABASE_URL, g.__goldfishSql] = previous;
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
    }
  });
});
