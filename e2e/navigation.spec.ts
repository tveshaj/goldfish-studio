import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { body, bookOnServer, firstRun, newBook, newArticle, openPublish, resetStudio, signIn, tab } from './helpers';
import { E2E_DATABASE_URL } from './env';

test.beforeEach(resetStudio);

test('editor and Publish survive reload and browser history', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'Navigation article');
  await page.keyboard.type('Words to keep.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Words to keep.');
  const editorUrl = page.url();
  expect(editorUrl).toMatch(/#edit\/article-[0-9A-F]{2}[1-9ABC][a-z]{2,}$/);
  await page.reload();
  await expect(body(page)).toContainText('Words to keep.');
  await expect(page).toHaveURL(editorUrl);
  await openPublish(page);
  const publishUrl = page.url();
  expect(publishUrl).toMatch(/#publish\/article-[0-9A-F]{2}[1-9ABC][a-z]{2,}$/);
  await page.goBack();
  await expect(page.locator('#goldfish-publish')).toHaveCount(0);
  await expect(body(page)).toContainText('Words to keep.');
  await expect(page).toHaveURL(editorUrl);
  await page.goForward();
  await expect(page.locator('#goldfish-publish .sp-side')).toBeVisible();
  await expect(page).toHaveURL(publishUrl);
  await page.reload();
  await expect(page.locator('#goldfish-publish .sp-side')).toBeVisible();
  await expect(page).toHaveURL(publishUrl);
  await page.locator('#goldfish-publish').getByRole('button', { name: 'Close' }).click();
  await expect(body(page)).toContainText('Words to keep.');
});

test('reloading Publish reads site settings saved in another tab', async ({ page, context }) => {
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'Settings book');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');
  const ai = panel.getByRole('switch', { name: 'Block AI crawlers from this book' });
  await expect(ai).toHaveCount(0);
  const settings = await context.newPage();
  await settings.goto('/studio/#site/general');
  await expect(settings.getByRole('switch', { name: 'Block AI crawlers' })).toBeChecked();
  await settings.getByRole('switch', { name: 'Block AI crawlers' }).uncheck();
  await settings.getByRole('button', { name: 'Save changes' }).click();
  await expect(settings.locator('.sg-said')).toHaveText('Saved. The site shows it now.');
  await page.reload();
  await expect(panel.locator('.sp-side')).toBeVisible();
  await expect(ai).not.toBeChecked();
});

test('another device is warned for the same item, but not for browsing or another item', async ({ page, browser }) => {
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'Shared article');
  const url = page.url();
  const other = await browser.newContext();
  const second = await other.newPage();
  await signIn(second);
  await tab(second, 'Site', 'Content');
  await expect(second.getByRole('dialog', { name: 'This item is open elsewhere' })).toHaveCount(0);
  await tab(second, 'Library');
  await newBook(second, 'Different book');
  await expect(second.getByRole('dialog', { name: 'This item is open elsewhere' })).toHaveCount(0);
  await second.locator('#back-to-shelf').click();
  await second.goto(url);
  const warning = second.getByRole('dialog', { name: 'This item is open elsewhere' });
  await expect(warning).toBeVisible();
  await warning.getByRole('button', { name: 'Cancel' }).click();
  await expect(second.locator('#bookshelf-view')).toBeVisible();
  await expect(second).toHaveURL(/#library$/);
  await second.goto(url);
  await warning.getByRole('button', { name: 'Continue anyway' }).click();
  await expect(body(second)).toBeVisible();
  await other.close();
});

test('Back asks before discarding Publish details', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'Unsaved details');
  const editorUrl = page.url();
  await openPublish(page);
  const publishUrl = page.url();
  const summary = page.locator('#goldfish-publish').getByRole('textbox', { name: 'Summary' });
  await summary.fill('Not saved yet');
  await page.goBack();
  const warning = page.getByRole('dialog', { name: 'Close without saving the details?' });
  await expect(warning).toBeVisible();
  await expect(warning.getByRole('button', { name: 'Close without saving' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(warning.getByRole('button', { name: 'Keep editing' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(warning.getByRole('button', { name: 'Close without saving' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(warning.getByRole('button', { name: 'Keep editing' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(publishUrl);
  await expect(summary).toHaveValue('Not saved yet');
  await page.goBack();
  await expect(warning).toBeVisible();
  await expect(warning.getByRole('button', { name: 'Close without saving' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#goldfish-publish')).toHaveCount(0);
  await expect(page).toHaveURL(editorUrl);
});

test('presence registration is atomic and expired entries are ignored', async ({ page }) => {
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const bookId = 'presence-test';
  const first = '00000000-0000-4000-8000-000000000001';
  const second = '00000000-0000-4000-8000-000000000002';
  const enter = (instanceId: string) => page.request.post('/api/gf-studio/presence', {
    headers: { origin }, data: { bookId, instanceId, action: 'enter' }
  });
  const results = await Promise.all([enter(first), enter(second)]);
  expect(results.every((r) => r.ok())).toBe(true);
  expect((await Promise.all(results.map((r) => r.json()))).map((r) => r.other).sort()).toEqual([false, true]);
  const sql = postgres(E2E_DATABASE_URL, { max: 1 });
  await sql`update editor_presence set expires_at = now() - interval '1 second' where book_id = ${bookId}`;
  await sql.end();
  const afterExpiry = await enter(first);
  expect(await afterExpiry.json()).toEqual({ other: false });
});

test('a slower item open cannot override newer navigation', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'Slow opening');
  await page.locator('#back-to-shelf').click();
  await expect(page.locator('#bookshelf-view')).toBeVisible();
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let requested!: () => void;
  const started = new Promise<void>((resolve) => { requested = resolve; });
  await page.route('**/api/gf-studio/presence', async (route) => {
    if (route.request().postDataJSON().action === 'enter') {
      requested();
      await held;
    }
    await route.continue();
  });
  await page.evaluate(`(() => {
    const editor = window.Studio.editor;
    const original = editor.openFromNeo;
    editor.openFromNeo = async function (...args) {
      try { return await original.apply(this, args); }
      finally { window.testOpenFinished = true; }
    };
  })()`);
  await page.locator('.book').first().click();
  await started;
  await page.evaluate(() => { location.hash = 'site'; });
  await expect(page.locator('#goldfish-view h2')).toHaveText('Site');
  release();
  await expect.poll(() => page.evaluate('window.testOpenFinished === true')).toBe(true);
  await expect(page.locator('#bookshelf-view')).toBeVisible();
  await expect(page.locator('#goldfish-view h2')).toHaveText('Site');
  await expect(page).toHaveURL(/#site\/analytics$/);
});

test('a missing or invalid item address returns to the Library with an explanation', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await page.goto('/studio/#edit/book-missing');
  await expect(page.locator('#hint')).toContainText('That item could not be opened.');
  await expect(page.locator('#bookshelf-view')).toBeVisible();
  await expect(page).toHaveURL(/\/studio\/$/);
  await page.goto('/studio/#publish/%');
  await expect(page.locator('#hint')).toContainText('This studio address is not valid.');
  await expect(page.locator('#bookshelf-view')).toBeVisible();
});

test('a copied editor address opens the same book in a fresh tab', async ({ page, context }) => {
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'Linked book');
  await page.keyboard.type('The same book.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The same book.');
  const url = page.url();
  await page.locator('#back-to-shelf').click();
  const other = await context.newPage();
  await other.goto(url);
  await expect(body(other)).toContainText('The same book.');
  await expect(other).toHaveURL(url);
});

test('a copied editor address survives signing in', async ({ page, browser }) => {
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'Sign-in link');
  await page.keyboard.type('Remember this place.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Remember this place.');
  const url = page.url();
  await page.locator('#back-to-shelf').click();
  const other = await browser.newContext();
  const linked = await other.newPage();
  await linked.goto(url);
  await expect(linked).toHaveURL(/#edit\//);
  await linked.getByLabel('Username').fill('writer');
  await linked.getByLabel('Password').fill('wrong-password');
  await linked.getByRole('button', { name: 'Sign in' }).click();
  await expect(linked.locator('p.error')).toHaveText('That username or password is not right.');
  await linked.getByLabel('Username').fill('writer');
  await linked.getByLabel('Password').fill('e2e-only-password');
  await linked.getByRole('button', { name: 'Sign in' }).click();
  await expect(body(linked)).toContainText('Remember this place.');
  await expect(linked).toHaveURL(url);
  await other.close();
});

test('an item can still open offline when presence cannot be checked', async ({ page, context }) => {
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'Offline item');
  await page.keyboard.type('Saved for offline.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Saved for offline.');
  await page.locator('#back-to-shelf').click();
  await context.setOffline(true);
  await page.locator('.book').first().click();
  await expect(body(page)).toContainText('Saved for offline.');
  await expect(page.locator('#hint')).toContainText('Could not check whether this item is open elsewhere');
  await context.setOffline(false);
});

test('a stalled presence check does not indefinitely block opening an item', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'Slow presence');
  await page.locator('#back-to-shelf').click();
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/gf-studio/presence', async (route) => {
    if (route.request().postDataJSON().action === 'enter') await held;
    await route.continue().catch(() => {});
  });
  try {
    await page.locator('.book').first().click();
    await expect(body(page)).toBeVisible();
    await expect(page.locator('#hint')).toContainText('Could not check whether this item is open elsewhere');
  } finally {
    release();
  }
});

// the library RPC's method, for holding back one kind of read
const rpcMethod = (request: { postDataJSON(): unknown }) => {
  try { return (request.postDataJSON() as { method?: string }).method; } catch { return undefined; }
};

test('placeholder covers stand in until the shelves are read, and keep the shelves\' shape', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'Placeholder one');
  await page.locator('#back-to-shelf').click();
  await newBook(page, 'Placeholder two');
  await page.locator('#back-to-shelf').click();
  await expect(page.locator('#shelves .book')).toHaveCount(2);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/gf-studio/library/rpc', async (route) => {
    if (rpcMethod(route.request()) === 'readLibrary') await held;
    await route.continue();
  });
  await page.reload();
  await expect(page.locator('#shelves .gs-skeleton--cover')).toHaveCount(2);
  await expect(page.locator('#shelves')).toHaveAttribute('aria-busy', 'true');
  release();
  await expect(page.locator('#shelves .book')).toHaveCount(2);
  await expect(page.locator('#shelves .gs-skeleton')).toHaveCount(0);
  await expect(page.locator('#shelves')).not.toHaveAttribute('aria-busy', 'true');
});

test('an item not yet read shows the opening layer, and a second click opens it once', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'Slow to open');
  await page.keyboard.type('Here at last.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Here at last.');
  await page.locator('#back-to-shelf').click();
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let wholeReads = 0;
  await page.route('**/api/gf-studio/library/rpc', async (route) => {
    if (rpcMethod(route.request()) === 'readBookBundle') { wholeReads++; await held; }
    await route.continue();
  });
  await page.reload();
  await expect(page.locator('#shelves .book')).toHaveCount(1);
  const tile = await page.locator('.book').first().boundingBox();
  await page.locator('.book').first().click();
  const layer = page.locator('.gs-busy');
  await expect(layer).toBeVisible();
  await expect(layer).toContainText('Opening “Slow to open”…');
  // (the layer takes a second click where the cover was)
  await page.mouse.click(tile!.x + tile!.width / 2, tile!.y + tile!.height / 2);
  release();
  await expect(body(page)).toContainText('Here at last.');
  await expect(layer).toHaveCount(0);
  expect(wholeReads).toBe(1);
});

test('an item read ahead opens without the layer and without reading its chapters again', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'Read ahead');
  await page.keyboard.type('Already here.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Already here.');
  await page.locator('#back-to-shelf').click();
  const readAhead = page.waitForResponse((r) => r.url().includes('/library/rpc') && rpcMethod(r.request()) === 'readBookBundle');
  await page.reload();
  await readAhead;
  const after: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/library/rpc')) after.push(String(rpcMethod(r))); });
  await page.locator('.book').first().click();
  await expect(body(page)).toContainText('Already here.');
  await expect(page.locator('.gs-busy')).toHaveCount(0);
  expect(after.filter((m) => ['readBookBundle', 'readChapter', 'readBookMeta'].includes(m))).toEqual([]);
});
