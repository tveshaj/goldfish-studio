import { beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { checkPassword, hashPassword } from '@/server/password';

describe('a password', () => {
  it('is kept as a salted hash that only it matches', () => {
    const stored = hashPassword('correct horse battery');
    expect(stored).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(hashPassword('correct horse battery')).not.toBe(stored);
    expect(checkPassword('correct horse battery', stored)).toBe(true);
    expect(checkPassword('correct horse batterz', stored)).toBe(false);
    for (const bad of ['', 'scrypt::', 'plain:aa:bb', 'scrypt:zz:']) expect(checkPassword('x', bad)).toBe(false);
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('settings (postgres)', () => {
  const sql = postgres(url ?? 'postgres://unused', { max: 1, onnotice: () => {} });
  const load = async () => {
    process.env.DATABASE_URL = url;
    return import('@/server/settings');
  };

  beforeEach(async () => {
    await sql`truncate site_settings`;
    delete (globalThis as { __goldfishEpoch?: unknown }).__goldfishEpoch;
  });

  it('keeps what is written, a key at a time', async () => {
    const { readSettings, writeSettings } = await load();
    expect(await readSettings()).toEqual({});
    await writeSettings({ site_title: 'Amrita Panda', site_tagline: '' });
    await writeSettings({ site_title: 'Amrita Writes' });
    expect(await readSettings()).toEqual({ site_title: 'Amrita Writes', site_tagline: '' });
  });

  it('moves the session epoch on, and remembers it', async () => {
    const { nextSessionEpoch, sessionEpoch } = await load();
    expect(await sessionEpoch()).toBe(0);
    expect(await nextSessionEpoch()).toBe(1);
    expect(await nextSessionEpoch()).toBe(2);
    expect(await sessionEpoch()).toBe(2);
    // another server changed it: this one hears within a few seconds, not at once
    await sql`update site_settings set value = '7' where key = 'session_epoch'`;
    expect(await sessionEpoch()).toBe(2);
    delete (globalThis as { __goldfishEpoch?: unknown }).__goldfishEpoch;
    expect(await sessionEpoch()).toBe(7);
  });
});
