import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { bookOnServer, firstRun, newArticle, newBook, openPublish, resetStudio, sayYes, signIn, watch } from './helpers';

test.beforeEach(resetStudio);

// readers' browsers are opened by hand, so they are closed by hand: left open, they linger into the next test
const readers: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(readers.splice(0).map((c) => c.close()));
});

const panel = (page: Page) => page.locator('#goldfish-publish');
const row = (page: Page, name: string) => panel(page).locator('.sp-row').filter({ hasText: name });
const closePanel = async (page: Page) => {
  await panel(page).getByRole('button', { name: 'Close' }).click();
  await expect(panel(page)).toHaveCount(0);
};
// a reader in a browser of their own: no studio session, nothing unlocked yet
const reader = async (browser: Browser) => {
  const context = await browser.newContext();
  readers.push(context);
  return context.newPage();
};
const unlockWith = async (page: Page, password: string) => {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Read' }).click();
};

test('a private chapter is read with the password the writer shares, and nothing of it reaches feeds, lists or search', async ({ page, browser, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'The Tide Keeper');
  await page.keyboard.type('The road began at the sea.');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(page.locator('#chapters .chapter')).toHaveCount(2);
  await page.keyboard.type('The river was wider than she remembered.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('wider than she remembered');

  // made private before it ever goes out
  await openPublish(page);
  await row(page, 'Chapter 2').locator('.sp-row-name').click();
  await expect(panel(page).locator('.sp-visibility-status')).toHaveText('Public');
  await panel(page).getByRole('button', { name: 'Make private' }).click();
  const password = panel(page).getByRole('textbox', { name: 'Password' });
  await expect(password).toHaveValue(/^[a-z]+-[a-z]+$/);
  await password.fill('morning-tide');
  // it waits in the panel, like the details, until it is published
  await expect(panel(page).locator('.sp-privacy-pending')).toBeVisible();
  await expect(row(page, 'Chapter 2').locator('.sp-lock')).toHaveCount(1);
  await expect(row(page, 'Chapter 1').locator('.sp-lock')).toHaveCount(0);
  // (nothing is on the site yet, so there is no link to copy)
  await expect(panel(page).getByRole('button', { name: 'Copy link and password' })).toHaveCount(0);
  await panel(page).getByLabel('Publish Chapter 1', { exact: true }).check();
  await panel(page).getByLabel('Publish Chapter 2', { exact: true }).check();
  await expect(panel(page).locator('.sp-go')).toHaveText('Publish 2 chapters (1 private)');
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');
  await expect(panel(page).getByRole('button', { name: 'Copy link and password' })).toBeVisible();
  await closePanel(page);

  // a reader sees it listed, locked, with nothing of its words anywhere
  const someone = await reader(browser);
  await someone.goto('/books/the-tide-keeper');
  await expect(someone.locator('.contents li').filter({ hasText: 'Chapter 2' }).locator('.private-label')).toHaveText('Private');
  await expect(someone.locator('.contents li').filter({ hasText: 'Chapter 1' }).locator('.private-label')).toHaveCount(0);
  const res = await someone.goto('/books/the-tide-keeper/chapter-2');
  expect(res!.headers()['cache-control']).toContain('no-store');
  await expect(someone.getByRole('heading', { name: 'This chapter is private' })).toBeVisible();
  await expect(someone.locator('.prose')).toHaveCount(0);
  expect(await someone.content()).not.toContain('wider than she remembered');
  for (const path of ['/', '/books/the-tide-keeper', '/books/the-tide-keeper/chapter-2', '/feed.xml', '/books/the-tide-keeper/feed.xml', '/sitemap.xml']) {
    expect(await (await request.get(path)).text(), path).not.toContain('wider than she remembered');
  }
  expect(await (await request.get('/books/the-tide-keeper/feed.xml')).text()).toContain('This chapter is private.');
  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).toContain('/books/the-tide-keeper/chapter-1');
  expect(sitemap).not.toContain('/books/the-tide-keeper/chapter-2');

  // a wrong password says so; the right one opens it, until the browser is closed
  await unlockWith(someone, 'morning-sea');
  await expect(someone.locator('.locked .error')).toHaveText('That password isn’t right.');
  await expect(someone.getByLabel('Password', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await unlockWith(someone, 'morning-tide');
  await expect(someone.locator('.prose')).toContainText('wider than she remembered');
  await expect(someone.locator('.reading-head .private-label')).toHaveText('Unlocked');
  await expect(someone).toHaveURL(/\/books\/the-tide-keeper\/chapter-2$/);
  const cookie = (await someone.context().cookies()).find((c) => c.name === 'goldfish_unlocked');
  expect(cookie?.expires).toBe(-1);
  expect(cookie?.httpOnly).toBe(true);
  const stranger = await reader(browser);
  await stranger.goto('/books/the-tide-keeper/chapter-2');
  await expect(stranger.getByRole('heading', { name: 'This chapter is private' })).toBeVisible();

  // the writer reads it as it is, with the password to hand out
  const own = await page.context().newPage();
  await own.goto('/books/the-tide-keeper/chapter-2');
  await expect(own.locator('.prose')).toContainText('wider than she remembered');
  await expect(own.locator('.private-bar')).toContainText('morning-tide');

  // a new password changes nothing until the details are published; then it ends the old unlock
  await openPublish(page);
  await row(page, 'Chapter 2').locator('.sp-row-name').click();
  await password.fill('amber-wren');
  await expect(panel(page).locator('.sp-privacy-pending')).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Copy link and password' })).toBeHidden();
  await someone.reload();
  await expect(someone.locator('.prose')).toContainText('wider than she remembered');
  await expect(panel(page).locator('.sp-go')).toHaveText('Publish details');
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toHaveText('Details published.');
  await expect(panel(page).locator('.sp-privacy-pending')).toBeHidden();
  await someone.reload();
  await expect(someone.getByRole('heading', { name: 'This chapter is private' })).toBeVisible();

  // made public and discarded, nothing changes; made public and published, anyone reads it
  await panel(page).getByRole('button', { name: 'Make public' }).click();
  await expect(panel(page).locator('.sp-visibility-status')).toHaveText('Public');
  await expect(row(page, 'Chapter 2').locator('.sp-lock')).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Discard' }).click();
  await expect(row(page, 'Chapter 2').locator('.sp-lock')).toHaveCount(1);
  await expect(password).toHaveValue('amber-wren');
  await panel(page).getByRole('button', { name: 'Make public' }).click();
  await expect(panel(page).locator('.sp-privacy-pending')).toBeVisible();
  await stranger.reload();
  await expect(stranger.getByRole('heading', { name: 'This chapter is private' })).toBeVisible();
  await panel(page).locator('.sp-go').click();
  // (the foot still says so from the last publish: the note going is what says this one is done)
  await expect(panel(page).locator('.sp-privacy-pending')).toHaveCount(0);
  await stranger.reload();
  await expect(stranger.locator('.prose')).toContainText('wider than she remembered');
  expect(errors).toEqual([]);
});

test('a private article keeps its summary in lists, and its words for those with the password', async ({ page, browser, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'Letters I Never Sent');
  await page.keyboard.type('I found your scarf in the pocket of my winter coat.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('winter coat');

  await openPublish(page);
  await panel(page).getByRole('textbox', { name: 'Summary' }).fill('The first of a handful of letters.');
  await row(page, 'Article').locator('.sp-row-name').click();
  await panel(page).getByRole('button', { name: 'Make private' }).click();
  const password = panel(page).getByRole('textbox', { name: 'Password' });
  await password.fill('quiet-harbour');
  await expect(row(page, 'Article').locator('.sp-lock')).toHaveCount(1);
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');
  await closePanel(page);

  const list = await (await request.get('/articles')).text();
  expect(list).toContain('The first of a handful of letters.');
  expect(list).toContain('Private');
  for (const path of ['/', '/articles', '/articles/letters-i-never-sent', '/feed.xml', '/articles/feed.xml', '/sitemap.xml']) {
    expect(await (await request.get(path)).text(), path).not.toContain('winter coat');
  }

  const someone = await reader(browser);
  await someone.goto('/articles/letters-i-never-sent');
  await expect(someone.getByRole('heading', { name: 'This article is private' })).toBeVisible();
  await expect(someone.locator('.locked-blurb')).toHaveText('The first of a handful of letters.');
  await unlockWith(someone, 'quiet-harbour');
  await expect(someone.locator('.prose')).toContainText('winter coat');
  expect(errors).toEqual([]);
});
