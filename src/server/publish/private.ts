import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type postgres from 'postgres';

// Private chapters and articles: a password the writer shares with the readers they choose.
// It is kept readable so the writer can copy it again: it is a key to hand out, not an account's secret.
// Readers who type it get the lock's key in a signed cookie that lasts until the browser closes.

export const MIN_PRIVATE_PASSWORD = 4;
export const MAX_PRIVATE_PASSWORD = 200;
export const UNLOCK_COOKIE = 'goldfish_unlocked';
// (the newest unlocks are kept: a cookie has room for only so many)
const MAX_KEYS = 64;
const WINDOW_MINUTES = 15;
const MAX_TRIES = 10;
const MAX_TRIES_ALL = 100;

export class PrivacyError extends Error {}

export function cleanPrivatePassword(v: unknown): string {
  if (typeof v !== 'string') throw new PrivacyError('The password is missing');
  const password = v.trim();
  if (/[\r\n]/.test(password)) throw new PrivacyError('A password is one line');
  if (password.length < MIN_PRIVATE_PASSWORD) throw new PrivacyError(`A password has at least ${MIN_PRIVATE_PASSWORD} characters`);
  if (password.length > MAX_PRIVATE_PASSWORD) throw new PrivacyError(`A password has at most ${MAX_PRIVATE_PASSWORD} characters`);
  return password;
}

// (compared as digests, so the time taken says nothing about how much of it was right)
const digest = (s: string) => createHash('sha256').update(s).digest();
export const samePassword = (given: string, stored: string) => timingSafeEqual(digest(given.trim()), digest(stored));

const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(payload).digest('base64url');

export function sealKeys(keys: readonly string[], secret: string): string {
  const payload = Buffer.from(JSON.stringify([...new Set(keys)].slice(0, MAX_KEYS))).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

export function openKeys(value: string | null | undefined, secret: string): string[] {
  const [payload, mac, extra] = (value ?? '').split('.');
  if (!payload || !mac || extra !== undefined) return [];
  const want = Buffer.from(sign(payload, secret));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return [];
  try {
    const keys: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

/** who is reading: the signed-in writer opens everything; a reader opens what their cookie holds keys to */
export interface Access { writer: boolean; keys: readonly string[] }
export const NO_ACCESS: Access = { writer: false, keys: [] };
export const opens = (access: Access, key: string | null | undefined) => !key || access.writer || access.keys.includes(key);

type Sql = postgres.Sql | postgres.TransactionSql;

export function createPrivacy(sql: postgres.Sql) {
  /** a book's or article's passwords, by chapter id ('' for an article) */
  async function passwords(bookId: string): Promise<Record<string, string>> {
    const rows = await sql`select chapter_id, password from private_passwords where book_id = ${bookId}`;
    return Object.fromEntries(rows.map((r) => [r.chapter_id as string, r.password as string]));
  }

  /** a new password takes a new key, so readers who unlocked with the old one are locked out; null makes it public.
      (Given a transaction, it goes out with the rest of what is published.) */
  async function set(bookId: string, chapterId: string, password: string | null, tx: Sql = sql): Promise<string | null> {
    if (password === null) {
      await tx`delete from private_passwords where book_id = ${bookId} and chapter_id = ${chapterId}`;
      return null;
    }
    const clean = cleanPrivatePassword(password);
    await tx`
      insert into private_passwords (book_id, chapter_id, password) values (${bookId}, ${chapterId}, ${clean})
      on conflict (book_id, chapter_id) do update set password = excluded.password, key = gen_random_uuid(), updated_at = now()
      where private_passwords.password <> excluded.password`;
    return clean;
  }

  /** the keys a right password opens: this lock, and every other lock of the same book with the same password */
  async function unlock(bookId: string, chapterId: string, attempt: string): Promise<string[] | null> {
    const rows = await sql`select chapter_id, password, key from private_passwords where book_id = ${bookId}`;
    const lock = rows.find((r) => r.chapter_id === chapterId);
    if (!lock || !samePassword(attempt, lock.password as string)) return null;
    return [lock.key as string, ...rows.filter((r) => r !== lock && r.password === lock.password).map((r) => r.key as string)];
  }

  async function remove(bookId: string): Promise<void> {
    await sql`delete from private_passwords where book_id = ${bookId}`;
  }

  async function tooManyTries(ip: string): Promise<boolean> {
    const [row] = await sql`
      select count(*) filter (where ip = ${ip})::int as mine, count(*)::int as everyone from unlock_attempts
      where at > now() - make_interval(mins => ${WINDOW_MINUTES})`;
    return row.mine >= MAX_TRIES || row.everyone >= MAX_TRIES_ALL;
  }

  async function recordFailure(ip: string): Promise<void> {
    await sql`insert into unlock_attempts (ip) values (${ip})`;
    await sql`delete from unlock_attempts where at < now() - interval '1 day'`;
  }

  return { passwords, set, unlock, remove, tooManyTries, recordFailure };
}
