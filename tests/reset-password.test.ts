import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { checkPassword } from '@/server/password';
import { hashPassword, resetAccountPassword, validatePassword } from '../scripts/reset-password.mjs';

function fakeSql(accountRows: Array<{ username: string }>) {
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const tx = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();
    queries.push({ text, values });
    if (text.startsWith('update studio_account')) return Promise.resolve(accountRows);
    return Promise.resolve([]);
  };
  const sql = {
    begin: <T>(fn: (t: typeof tx) => Promise<T>) => fn(tx),
  };
  return { sql, queries };
}

describe('reset-password script', () => {
  it('hashes passwords in the format verified by checkPassword', () => {
    const stored = hashPassword('correct-horse-battery');
    expect(checkPassword('correct-horse-battery', stored)).toBe(true);
    expect(checkPassword('wrong-password-here', stored)).toBe(false);
  });

  it('validates password length bounds', () => {
    expect(() => validatePassword('short')).toThrow(/between 10 and 200/);
    expect(() => validatePassword('a'.repeat(201))).toThrow(/between 10 and 200/);
    expect(() => validatePassword('ten-char-pw')).not.toThrow();
  });

  it('updates the password hash, bumps session_epoch, and clears login_attempts', async () => {
    const { sql, queries } = fakeSql([{ username: 'writer' }]);
    const result = await resetAccountPassword(sql, 'brand-new-password');
    expect(result).toEqual({ username: 'writer' });
    expect(queries).toHaveLength(3);
    expect(queries[0].text).toContain('update studio_account set password_hash = ? where id = 1 returning username');
    expect(checkPassword('brand-new-password', String(queries[0].values[0]))).toBe(true);
    expect(queries[1].text).toContain("insert into site_settings (key, value) values ('session_epoch', '1')");
    expect(queries[2].text).toBe('delete from login_attempts');
  });

  it('fails clearly when no studio account exists', async () => {
    const { sql, queries } = fakeSql([]);
    await expect(resetAccountPassword(sql, 'brand-new-password')).rejects.toThrow(/No studio account found/);
    expect(queries).toHaveLength(1);
  });

  it('prints usage with --help', () => {
    const out = execFileSync('node', ['scripts/reset-password.mjs', '--help'], { encoding: 'utf8' });
    expect(out).toContain('pnpm reset-password');
  });
});
