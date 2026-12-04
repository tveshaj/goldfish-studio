import { db } from '@/server/db/client';

export type AccountProfile = { name: string; username: string; email: string };
export type Account = AccountProfile & { passwordHash: string };

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function validUsername(username: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(username);
}

export function validEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function readAccount(): Promise<Account | null> {
  const [row] = await db()`select name, username, email, password_hash from studio_account where id = 1`;
  return row ? {
    name: row.name as string,
    username: row.username as string,
    email: row.email as string,
    passwordHash: row.password_hash as string,
  } : null;
}

export async function hasAccount(): Promise<boolean> {
  const [row] = await db()`select exists (select 1 from studio_account where id = 1) as installed`;
  return row.installed as boolean;
}

export async function createAccount(profile: AccountProfile, passwordHash: string): Promise<boolean> {
  const sql = db();
  return sql.begin(async (tx) => {
    const rows = await tx`
      insert into studio_account (id, name, username, email, password_hash)
      values (1, ${profile.name}, ${profile.username}, ${profile.email}, ${passwordHash})
      on conflict (id) do nothing returning id`;
    if (rows.length === 0) return false;
    await tx`delete from site_settings where key = 'password_hash'`;
    return true;
  });
}

export async function updateAccount(profile: AccountProfile): Promise<boolean> {
  const rows = await db()`
    update studio_account set name = ${profile.name}, username = ${profile.username}, email = ${profile.email}
    where id = 1 returning id`;
  return rows.length === 1;
}

export async function updatePassword(passwordHash: string): Promise<boolean> {
  const rows = await db()`update studio_account set password_hash = ${passwordHash} where id = 1 returning id`;
  return rows.length === 1;
}
