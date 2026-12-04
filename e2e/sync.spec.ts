import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { body, bookOnServer, firstRun, newBook, resetStudio, signIn, stored, writeAsOtherDevice } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  await newBook(page);
  await page.keyboard.type('The cyclone came in the night.');
  await expect.poll(async () => (await bookOnServer(page)).chapters[0]).toContain('The cyclone came in the night.');
});

test('a chapter another device changed is kept as the chapter after it', async ({ page }) => {
  const { id, order } = await bookOnServer(page);
  await writeAsOtherDevice(`${id}/chapters/${order[0]}.html`, '<p>Written on the phone.</p>');

  await page.keyboard.type(' The radio went quiet.');
  await expect(page.locator('#hint')).toContainText('also changed on another device');
  await expect(page.locator('#chapters .chapter')).toHaveCount(2);
  await expect(body(page, 0)).toContainText('The radio went quiet.');
  await expect(body(page, 1)).toContainText('Written on the phone.');

  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' | ')).toContain('The radio went quiet.');
  const saved = await bookOnServer(page);
  expect(saved.order).toHaveLength(2);
  expect(saved.chapters[1]).toBe('<p>Written on the phone.</p>');
});

test('words typed with no connection wait in the browser, and are saved when it returns', async ({ page, context }) => {
  const dot = page.locator('#gs-status');
  await expect(dot).toBeHidden();

  await context.setOffline(true);
  await page.keyboard.type(' Then the lights went out.');
  await expect(dot).toHaveAttribute('data-state', 'offline');
  expect((await bookOnServer(page)).chapters[0]).not.toContain('lights went out');

  await context.setOffline(false);
  await expect.poll(async () => (await bookOnServer(page)).chapters[0], { timeout: 45_000 }).toContain('Then the lights went out.');
  await expect(dot).toBeHidden({ timeout: 45_000 });
  await expect(page.locator('#chapters .chapter')).toHaveCount(1);
});

test('a tab closed with no connection sends its words the next time NEO opens', async ({ page, context }) => {
  await context.setOffline(true);
  await page.keyboard.type(' Nobody slept.');
  await expect(page.locator('#gs-status')).toHaveAttribute('data-state', 'offline');
  const { id, order } = await bookOnServer(page);
  await page.close();

  await context.setOffline(false);
  const again = await context.newPage();
  await again.goto('/studio/');
  await expect(again.locator('#shelf-header h1')).toHaveText('Goldfish Studio');
  await expect.poll(() => stored(`${id}/chapters/${order[0]}.html`)).toContain('Nobody slept.');
  await again.locator('.book').first().click();
  await expect(body(again)).toContainText('Nobody slept.');
});

test('a reload in the middle of a sentence loses nothing', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await page.keyboard.type(' Typed a moment before the reload.');
  await page.reload();
  await expect(page.locator('#editor-view')).toBeVisible();
  await expect(body(page)).toContainText('Typed a moment before the reload.');
});

test('a save rejected by item ID conversion stays in the browser and can be downloaded', async ({ page }) => {
  await page.route('**/api/gf-studio/library/rpc', async (route) => {
    const request = route.request().postDataJSON();
    if (request.method !== 'writeChapter') return route.continue();
    await route.fulfill({ status: 503, headers: { 'X-Goldfish-Error': 'article-conversion' }, json: { error: 'Article conversion required' } });
  });
  await page.keyboard.type(' A sentence kept for recovery.');
  const status = page.locator('#gs-status');
  await expect(status).toHaveAttribute('data-state', 'needs-recovery');
  page.on('dialog', (dialog) => dialog.accept());
  await page.reload();
  await expect(status).toHaveAttribute('data-state', 'needs-recovery');
  const downloaded = page.waitForEvent('download');
  await status.click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe('goldfish-unsent-edits.json');
  expect(readFileSync(await file.path(), 'utf8')).toContain('A sentence kept for recovery.');
  await expect(status).toHaveAttribute('data-state', 'needs-recovery');
});

test('a second tab is warned only when opening the same item', async ({ page, context }) => {
  const second = await context.newPage();
  await second.goto('/studio/');
  await expect(second.locator('#gs-tabs')).toHaveCount(0);
  await second.locator('.book').first().click();
  const warning = second.getByRole('dialog', { name: 'This item is open elsewhere' });
  await expect(warning).toBeVisible();
  await warning.getByRole('button', { name: 'Cancel' }).click();
  await expect(second.locator('#bookshelf-view')).toBeVisible();
  await second.locator('.book').first().click();
  await second.getByRole('dialog', { name: 'This item is open elsewhere' }).getByRole('button', { name: 'Continue anyway' }).click();
  await expect(second.locator('#editor-view')).toBeVisible();
});
