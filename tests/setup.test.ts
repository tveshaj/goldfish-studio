import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { parseEnvText, updateEnvText, validateDatabaseUrl } from '../scripts/setup.mjs';

describe('setup script helpers', () => {
  it('updates configured values without removing comments or unrelated settings', () => {
    const initial = [
      '# keep this note',
      'SITE_URL=https://example.com',
      'DATABASE_URL=postgres://old/db',
      '',
    ].join('\n');

    const updated = updateEnvText(initial, {
      DATABASE_URL: 'postgres://new/db',
      SESSION_SECRET: 'a'.repeat(64),
    });

    expect(updated).toBe([
      '# keep this note',
      'SITE_URL=https://example.com',
      'DATABASE_URL=postgres://new/db',
      `SESSION_SECRET=${'a'.repeat(64)}`,
      '',
    ].join('\n'));
    expect(parseEnvText(updated)).toEqual({
      SITE_URL: 'https://example.com',
      DATABASE_URL: 'postgres://new/db',
      SESSION_SECRET: 'a'.repeat(64),
    });
  });

  it('replaces duplicate keys consistently and is safe to rerun', () => {
    const updated = updateEnvText('DATABASE_URL=old\nDATABASE_URL=older', {
      DATABASE_URL: 'postgres://new/db',
    });
    expect(updated).toBe('DATABASE_URL=postgres://new/db\nDATABASE_URL=postgres://new/db\n');
    expect(updateEnvText(updated, { DATABASE_URL: 'postgres://new/db' })).toBe(updated);
  });

  it('accepts PostgreSQL URLs and rejects other schemes without exposing the input', () => {
    const connection = 'postgresql://writer:secret@db.example/goldfish?sslmode=require';
    expect(validateDatabaseUrl(connection)).toBe(connection);

    let message = '';
    try {
      validateDatabaseUrl('https://writer:secret@example.com/db');
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(/PostgreSQL connection string/);
    expect(message).not.toContain('secret');
    expect(() => validateDatabaseUrl('postgres://writer:secret@example.com')).toThrow(/database name/);
  });

  it('rejects newlines in settings to prevent adding extra environment variables', () => {
    expect(() => updateEnvText('', { DATABASE_URL: 'postgres://host/db\nSESSION_SECRET=bad' })).toThrow(/invalid environment setting/);
  });

  it('prints usage without opening an interactive terminal', () => {
    const out = execFileSync('node', ['scripts/setup.mjs', '--help'], { encoding: 'utf8' });
    expect(out).toContain('pnpm run setup');
    expect(out).toContain('Docker Compose');
  });

  it('does not echo unexpected arguments that might contain credentials', () => {
    const result = spawnSync('node', ['scripts/setup.mjs', '--database-url=postgres://writer:secret@db.example/app'], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).not.toContain('secret');
  });
});
