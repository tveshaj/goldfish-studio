import { spawnSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { E2E_DATABASE_URL } from './env';
import { firstRun, resetStudio, signIn } from './helpers';

const migrateAll = () => {
  const result = spawnSync(process.execPath, ['scripts/migrate.mjs', E2E_DATABASE_URL], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
};

test('recommends a database update under the bar and applies it', async ({ page }) => {
  await resetStudio();
  const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    // the newest migration is undone, as if this version had just been deployed
    await sql`drop table analytics_events`;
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
    const [{ name }] = await sql`select to_regclass('analytics_events') as name`;
    expect(name).toBeNull();

    await alert.getByRole('button', { name: 'Update database' }).click();
    await confirm.getByRole('button', { name: 'Update database' }).click();
    const done = actions.getByRole('group', { name: 'Your database is up to date' });
    await expect(done).toBeVisible();
    const [{ name: restored }] = await sql`select to_regclass('analytics_events') as name`;
    expect(restored).toBe('analytics_events');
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
