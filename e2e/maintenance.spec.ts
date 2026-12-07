import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { E2E_DATABASE_URL } from './env';
import { firstRun, resetStudio, signIn } from './helpers';

// the tables the newest migration makes, whichever migration that is
// what the newest migration adds: its tables, and columns it adds to older ones
function newestTables(): { tables: string[]; columns: [string, string][] } {
  const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const newest = readFileSync(`drizzle/${journal.entries[journal.entries.length - 1].tag}.sql`, 'utf8');
  const tables = [...newest.matchAll(/CREATE TABLE "([^"]+)"/g)].map((m) => m[1]);
  const columns = [...newest.matchAll(/ALTER TABLE "([^"]+)" ADD COLUMN "([^"]+)"/g)]
    .map((m) => [m[1], m[2]] as [string, string]).filter(([t]) => !tables.includes(t));
  if (!tables.length) throw new Error('The newest migration makes no table: update this test to undo it another way.');
  return { tables, columns };
}

const migrateAll = () => {
  const result = spawnSync(process.execPath, ['scripts/migrate.mjs', E2E_DATABASE_URL], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
};

test('recommends a database update under the bar and applies it', async ({ page }) => {
  await resetStudio();
  const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    // the newest migration is undone, as if this version had just been deployed
    const { tables, columns } = newestTables();
    for (const table of tables) await sql`drop table if exists ${sql(table)} cascade`;
    for (const [table, column] of columns) await sql`alter table ${sql(table)} drop column if exists ${sql(column)}`;
    await sql`delete from drizzle.__drizzle_migrations where created_at = (select max(created_at) from drizzle.__drizzle_migrations)`;
    await signIn(page);
    if (await page.locator('#firstrun').isVisible()) await firstRun(page);
    const actions = page.getByRole('region', { name: 'Recommended actions' });
    const alert = actions.getByRole('group', { name: 'Update your database' });
    await expect(alert).toContainText('needs 1 database update');
    const bar = await page.locator('#goldfish-nav').boundingBox();
    const box = await alert.boundingBox();
    const header = await page.locator('#shelf-header').boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height);
    expect(header!.y).toBeGreaterThan(box!.y + box!.height);

    await alert.getByRole('button', { name: 'Update database' }).click();
    const confirm = page.getByRole('dialog', { name: 'Update the database?' });
    await expect(confirm).toContainText('recent backup');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    const [{ name }] = await sql`select to_regclass(${tables[0]}) as name`;
    expect(name).toBeNull();

    await alert.getByRole('button', { name: 'Update database' }).click();
    await confirm.getByRole('button', { name: 'Update database' }).click();
    const done = actions.getByRole('group', { name: 'Your database is up to date' });
    await expect(done).toBeVisible();
    const [{ name: restored }] = await sql`select to_regclass(${tables[0]}) as name`;
    expect(restored).toBe(tables[0]);
    await done.getByRole('button', { name: 'Dismiss' }).click();
    await expect(actions).toBeHidden();
    await page.reload();
    await expect(page.locator('#shelf-header')).toBeVisible();
    await expect(actions).toBeHidden();
  } finally {
    await sql.end();
    migrateAll();
  }
});

test('tells the writer a newer Goldfish is available until dismissed', async ({ page }) => {
  await resetStudio();
  await signIn(page);
  if (await page.locator('#firstrun').isVisible()) await firstRun(page);
  const release = 'https://github.com/tveshaj/goldfish-studio/releases/tag/v9.0.0';
  await page.route('**/api/gf-studio/maintenance', (route) => route.fulfill({ json: { result: {
    version: '1.0.0-beta.2', database: { pending: [] },
    update: { version: '9.0.0', name: 'Goldfish Studio 9.0.0', url: release },
  } } }));
  await page.reload();
  const alert = page.getByRole('group', { name: 'Goldfish Studio 9.0.0 is available' });
  await expect(alert).toContainText('You have 1.0.0-beta.2.');
  await expect(alert.getByRole('link', { name: 'Release notes' })).toHaveAttribute('href', release);
  await alert.getByRole('button', { name: 'Dismiss' }).click();
  await expect(alert).toBeHidden();
  await page.reload();
  await expect(page.locator('#shelf-header')).toBeVisible();
  await expect(alert).toBeHidden();
});
