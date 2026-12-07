import { expect, test } from '@playwright/test';
import { askMe, bookOnServer, confirmBox, firstRun, newBook, newArticle, openPublish, resetStudio, sayYes, signIn, tab, watch } from './helpers';

test.beforeEach(resetStudio);

const meta = (html: string, name: string) =>
  html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`))?.[1];

test('category boxes expand, drag whole branches and edit inline', async ({ page, request }, testInfo) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  const add = async (name: string, parent: number | null = null) => {
    const response = await page.request.post('/api/gf-studio/site/categories', {
      headers: { origin: new URL(page.url()).origin }, data: { name, parent }
    });
    expect(response.ok()).toBe(true);
    return (await response.json()).result.created.id as number;
  };
  const essays = await add('Essays');
  const personal = await add('Personal', essays);
  await add('Grief', personal);
  await add('Travel', essays);
  const poetry = await add('Poetry');
  await add('Lifestyle');
  await newBook(page, 'Manager layout');
  await openPublish(page);
  await page.locator('#goldfish-publish').getByRole('button', { name: 'Manage', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Manage categories' });
  await expect(dialog.getByRole('heading', { name: 'Manage categories' })).toBeVisible();
  await expect(dialog.locator('.pm-manage-name:visible')).toHaveText(['Essays', 'Poetry', 'Lifestyle']);
  await expect(dialog.locator('select:visible, input:visible')).toHaveCount(0);
  const drag = async (name: string, before: string) => {
    const grip = dialog.getByRole('button', { name: `Drag ${name} to reorder`, exact: true });
    const target = dialog.locator('.pm-manage-row-head').filter({ has: page.getByRole('button', { name: new RegExp(`^${before}(,|$)`) }) });
    await grip.click({ trial: true });
    await target.click({ trial: true });
    const from = await grip.boundingBox();
    const to = await target.boundingBox();
    if (!from || !to) throw new Error('Drag controls are not visible');
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 10, to.y + 2, { steps: 10 });
    await page.mouse.up();
  };
  await drag('Essays', 'Essays');
  await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  const cancelFrom = await dialog.getByRole('button', { name: 'Drag Poetry to reorder', exact: true }).boundingBox();
  const cancelTo = await dialog.getByRole('button', { name: 'Essays, 2 children', exact: true }).boundingBox();
  if (!cancelFrom || !cancelTo) throw new Error('Drag controls are not visible');
  await page.mouse.move(cancelFrom.x + cancelFrom.width / 2, cancelFrom.y + cancelFrom.height / 2);
  await page.mouse.down();
  await page.mouse.move(cancelTo.x, cancelTo.y, { steps: 10 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await drag('Poetry', 'Essays');
  await expect(dialog.locator('.pm-manage-name:visible')).toHaveText(['Poetry', 'Essays', 'Lifestyle']);
  await dialog.getByRole('button', { name: 'Essays, 2 children', exact: true }).click();
  await expect(dialog.locator('.pm-manage-name:visible')).toHaveText(['Poetry', 'Essays', 'Personal', 'Travel', 'Lifestyle']);
  await drag('Travel', 'Personal');
  await expect(dialog.locator('.pm-manage-name:visible')).toHaveText(['Poetry', 'Essays', 'Travel', 'Personal', 'Lifestyle']);
  await dialog.getByRole('button', { name: 'Personal, 1 child', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Grief', exact: true })).toBeVisible();

  await dialog.getByRole('button', { name: 'Edit Personal', exact: true }).click();
  await expect(dialog.getByLabel('Name', { exact: true })).toBeFocused();
  await dialog.getByLabel('Name', { exact: true }).fill('Travel');
  await dialog.getByRole('button', { name: 'Apply changes to Personal' }).click();
  await expect(dialog.locator('.pm-manage-form [role="alert"]')).toContainText('conflicts');
  await dialog.getByLabel('Name', { exact: true }).fill('');
  await dialog.getByRole('button', { name: 'Apply changes to Personal' }).click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByLabel('Name', { exact: true }).fill('Personal writing');
  await dialog.getByLabel('Under', { exact: true }).selectOption(String(poetry));
  await dialog.getByRole('button', { name: 'Apply changes to Personal' }).click();
  await expect(dialog.getByRole('button', { name: 'Personal writing, 1 child', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Grief', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Move Poetry down', exact: true }).click();
  await drag('Poetry', 'Essays');
  await expect(dialog.locator('.pm-manage-name:visible')).toHaveText(['Poetry', 'Personal writing', 'Grief', 'Essays', 'Travel', 'Lifestyle']);
  await dialog.getByRole('button', { name: 'Edit Lifestyle', exact: true }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Changed but cancelled');
  await dialog.getByRole('button', { name: 'Cancel editing Lifestyle' }).click();
  await expect(dialog.getByRole('button', { name: 'Lifestyle', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete Lifestyle', exact: true }).dblclick();
  await expect(dialog.getByRole('button', { name: 'Cancel deletion of Lifestyle' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Confirm delete Lifestyle' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel deletion of Lifestyle' }).click();

  await dialog.getByRole('button', { name: 'Edit Lifestyle', exact: true }).hover();
  await expect(dialog.locator('.pm-manage-tip:popover-open')).toHaveText('Edit Lifestyle');
  const tipBounds = await dialog.locator('.pm-manage-tip:popover-open').boundingBox();
  const editBounds = await dialog.getByRole('button', { name: 'Edit Lifestyle', exact: true }).boundingBox();
  if (!tipBounds || !editBounds) throw new Error('Tooltip is not visible');
  expect(Math.min(Math.abs(tipBounds.y - editBounds.y - editBounds.height),
    Math.abs(tipBounds.y + tipBounds.height - editBounds.y))).toBeLessThan(8);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.pm-manage-tip:popover-open')).toHaveCount(0);
  await page.mouse.move(0, 0);
  await dialog.getByRole('button', { name: 'Drag Personal writing to reorder', exact: true }).focus();
  await expect(dialog.locator('.pm-manage-tip:popover-open')).toHaveText('Drag Personal writing to reorder');
  await page.keyboard.press('Escape');
  await dialog.screenshot({ path: testInfo.outputPath('categories-dark.png') });
  await page.evaluate(() => document.body.classList.add('light'));
  await dialog.screenshot({ path: testInfo.outputPath('categories-light.png') });
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(dialog.getByRole('heading', { name: 'Manage categories' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeVisible();
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await dialog.screenshot({ path: testInfo.outputPath('categories-narrow.png') });
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toHaveCount(0);
  const saved = (await (await page.request.get('/api/gf-studio/site/categories')).json()).result.categories;
  expect(saved.map((c: { name: string }) => c.name)).toEqual(['Poetry', 'Personal writing', 'Grief', 'Essays', 'Travel', 'Lifestyle']);
  expect((await request.get('/category/poetry/personal')).status()).toBe(200);
  expect((await request.get('/category/essays/personal')).status()).toBe(404);
  expect(errors).toEqual([]);
});

test.describe('category management on touch', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 740 } });

  test('scrolls long lists, keeps deep edits reachable and retains a stale draft', async ({ page }, testInfo) => {
    const errors = watch(page);
    await sayYes(page);
    await signIn(page);
    await firstRun(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const add = async (name: string, parent: number | null = null) => {
      const response = await page.request.post('/api/gf-studio/site/categories', {
        headers: { origin: new URL(page.url()).origin }, data: { name, parent }
      });
      expect(response.ok()).toBe(true);
      return (await response.json()).result.created.id as number;
    };
    const root = await add('First');
    let parent = root;
    for (let i = 1; i <= 5; i++) parent = await add(`Level ${i}`, parent);
    const longName = 'A'.repeat(80);
    await add(longName, parent);
    for (let i = 1; i <= 18; i++) await add(`Writing ${i}`);
    await newBook(page, 'Long category list');
    await openPublish(page);
    await page.locator('#goldfish-publish').getByRole('button', { name: 'Manage', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Manage categories' });
    const grip = dialog.getByRole('button', { name: 'Drag First to reorder', exact: true });
    const from = await grip.boundingBox();
    const scroll = dialog.locator('.pm-manage-scroll');
    const bounds = await scroll.boundingBox();
    if (!from || !bounds) throw new Error('Drag controls are not visible');
    expect(from.width).toBeGreaterThanOrEqual(44);
    expect(from.height).toBeGreaterThanOrEqual(44);
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x, bounds.y + bounds.height + 12, { steps: 10 });
    await expect.poll(() => scroll.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(1);
    await page.mouse.up();
    await expect(dialog.locator('.pm-manage-list > .pm-manage-row > .pm-manage-row-head .pm-manage-name').last()).toHaveText('First');
    await dialog.getByRole('button', { name: 'First, 1 child', exact: true }).click();
    for (let i = 1; i <= 5; i++) await dialog.getByRole('button', { name: `Level ${i}, 1 child`, exact: true }).click();
    await dialog.getByRole('button', { name: `Edit ${longName}`, exact: true }).click();
    await expect(dialog.getByLabel('Name', { exact: true })).toBeFocused();
    await dialog.getByLabel('Name', { exact: true }).fill('Deep writing');
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeVisible();
    expect(await scroll.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await dialog.screenshot({ path: testInfo.outputPath('categories-touch-edit.png') });
    await dialog.getByRole('button', { name: `Apply changes to ${longName}` }).click();
    await add('Added elsewhere');
    expect(errors).toEqual([]);
    const response = page.waitForResponse((r) => r.url().endsWith('/api/gf-studio/site/categories') && r.request().method() === 'PUT');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    expect((await response).status()).toBe(400);
    await expect(dialog.locator('.pm-add-problem')).toContainText('Categories changed elsewhere');
    await expect(dialog.getByRole('button', { name: 'Deep writing', exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeEnabled();
    const saved = (await (await page.request.get('/api/gf-studio/site/categories')).json()).result.categories;
    expect(saved[0].name).toBe('First');
    expect(saved.some((c: { name: string }) => c.name === longName)).toBe(true);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(errors).toEqual(['console: Failed to load resource: the server responded with a status of 400 (Bad Request)']);
  });
});

test('manages categories without deleting content or broadening a Home filter', async ({ page, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  const add = async (name: string, parent: number | null) => {
    const response = await page.request.post('/api/gf-studio/site/categories', { headers: { origin: new URL(page.url()).origin }, data: { name, parent } });
    expect(response.ok()).toBe(true);
    return (await response.json()).result.created.id as number;
  };
  const parent = await add('Essays', null);
  await add('Personal', parent);
  await add('Poetry', null);
  await newArticle(page, 'Category story');
  await page.keyboard.type('Words to keep.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Words to keep.');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');
  await panel.getByLabel('Essays', { exact: true }).check();
  await panel.getByLabel('Personal', { exact: true }).check();
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');

  const manage = panel.getByRole('button', { name: 'Manage', exact: true });
  await manage.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Manage categories' });
  await expect(dialog.getByRole('button', { name: 'Essays, 1 child', exact: true })).toBeFocused();
  await expect(dialog.locator('select:visible, input:visible')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Move Poetry up' }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Move Poetry down' })).toBeFocused();
  await expect(dialog.locator('.pm-manage-name')).toHaveText(['Poetry', 'Essays', 'Personal']);
  await dialog.getByRole('button', { name: 'Edit Poetry', exact: true }).click();
  await dialog.getByLabel('Under', { exact: true }).selectOption({ label: 'Essays' });
  await askMe(page);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirmBox(page)).toContainText('Discard category changes?');
  await confirmBox(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await confirmBox(page).getByRole('button', { name: 'Discard changes' }).click();
  await askMe(page, true);
  await expect(dialog).toHaveCount(0);
  expect((await (await page.request.get('/api/gf-studio/site/categories')).json()).result.categories.map((c: { name: string }) => c.name)).toEqual(['Essays', 'Personal', 'Poetry']);
  await expect(manage).toBeFocused();

  await manage.click();
  await dialog.getByRole('button', { name: 'Move Poetry up' }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await (await page.request.get('/api/gf-studio/site/categories')).json()).result.categories.map((c: { name: string }) => c.name)).toEqual(['Poetry', 'Essays', 'Personal']);
  await manage.click();
  await dialog.getByRole('button', { name: 'Edit Poetry', exact: true }).click();
  await dialog.getByLabel('Under', { exact: true }).selectOption({ label: 'Essays' });
  await dialog.getByRole('button', { name: 'Apply changes to Poetry' }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await request.get('/category/essays/poetry')).status()).toBe(200);
  expect((await request.get('/category/poetry')).status()).toBe(404);

  await panel.getByRole('button', { name: 'Close' }).click();
  await page.evaluate('backToShelf()');
  await tab(page, 'Site', 'Home page');
  await page.locator('.hb-row[data-type="articles"] .hb-name').click();
  await page.locator('.hb-inspector').getByLabel('Only from').selectOption(String(parent));
  await page.locator('.hb-publish').click();
  await expect(page.locator('.hb-status')).toContainText('Published.');
  await tab(page, 'Site', 'Content');
  await page.locator('#goldfish-view .sp-item').click();
  await panel.getByLabel('Tags', { exact: true }).fill('Unpublished tag');
  await panel.getByLabel('Tags', { exact: true }).press('Enter');
  await panel.getByRole('button', { name: 'Manage', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete Essays' }).click();
  await expect(dialog.getByRole('button', { name: 'Cancel deletion of Essays' })).toBeFocused();
  await expect(confirmBox(page)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Confirm delete Essays' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Confirm delete Essays' }).click();
  await expect(dialog.locator('.pm-manage-name')).toHaveText(['Personal', 'Poetry']);
  expect((await request.get('/category/essays/personal')).status()).toBe(200);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByLabel('Personal', { exact: true })).toBeChecked();
  await expect(panel.getByLabel('Essays', { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Remove the tag Unpublished tag' })).toBeVisible();
  await panel.getByRole('button', { name: 'Remove the tag Unpublished tag' }).click();
  await expect(panel.locator('.sp-go')).toBeDisabled();
  expect((await request.get('/category/essays/personal')).status()).toBe(404);
  expect((await (await request.get('/category/personal')).text())).toContain('Category story');
  expect((await (await request.get('/articles/category-story')).text())).toContain('Words to keep.');
  expect((await (await request.get('/')).text())).not.toContain('Category story');
  await panel.getByRole('button', { name: 'Close' }).click();
  await tab(page, 'Site', 'Home page');
  await page.locator('.hb-row[data-type="articles"] .hb-name').click();
  await expect(page.locator('.hb-inspector').getByLabel('Only from').locator('option:checked')).toHaveText('Category no longer available');
  expect(errors).toEqual([]);
});

test('site-wide crawler settings govern the publish panel', async ({ page, request }) => {
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await tab(page, 'Site', 'General');
  await page.getByRole('switch', { name: 'Block this site from search results' }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.sg-said')).toHaveText('Saved. The site shows it now.');
  await tab(page, 'Library');
  await newArticle(page, 'Crawler settings');
  await page.keyboard.type('Words for this article.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Words for this article.');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');
  const search = panel.getByRole('switch', { name: 'Block this article from search results' });
  const ai = panel.getByRole('switch', { name: 'Block AI crawlers from this article' });
  await expect(search).toHaveCount(0);
  await expect(ai).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close' }).click();
  const site = async (blockAi: boolean, noindex: boolean) => {
    const response = await page.request.post('/api/gf-studio/site', {
      headers: { origin: new URL(page.url()).origin }, data: { blockAi, noindex }
    });
    expect(response.ok()).toBe(true);
  };
  await site(false, true);
  await openPublish(page);
  await expect(ai).not.toBeChecked();
  await expect(search).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close' }).click();
  await site(true, false);
  await openPublish(page);
  await expect(ai).toHaveCount(0);
  await expect(search).not.toBeChecked();
  await panel.getByRole('button', { name: 'Close' }).click();
  await site(false, false);
  await openPublish(page);
  await ai.check();
  await search.check();
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');
  const robots = async () => (await request.get('/robots.txt')).text();
  expect(await robots()).toContain('Disallow: /articles/crawler-settings$');
  expect(meta(await (await request.get('/articles/crawler-settings')).text(), 'robots')).toBe('noindex, follow');
  expect(await (await request.get('/sitemap.xml')).text()).not.toContain('/articles/crawler-settings');
  await panel.getByRole('button', { name: 'Close' }).click();
  await site(true, true);
  await openPublish(page);
  await expect(search).toHaveCount(0);
  await expect(ai).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close' }).click();
  await site(false, false);
  await openPublish(page);
  await expect(ai).toBeChecked();
  await expect(search).toBeChecked();
  await ai.uncheck();
  await search.uncheck();
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Details published.');
  expect(await robots()).not.toContain('/articles/crawler-settings$');
  expect(meta(await (await request.get('/articles/crawler-settings')).text(), 'robots')).toBeUndefined();
  expect(await (await request.get('/sitemap.xml')).text()).toContain('/articles/crawler-settings');
});

test('book crawler controls apply to the book and its chapters', async ({ page, request }) => {
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await tab(page, 'Site', 'General');
  await page.getByRole('switch', { name: 'Block AI crawlers' }).uncheck();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.sg-said')).toHaveText('Saved. The site shows it now.');
  await tab(page, 'Library');
  await newBook(page, 'Crawler book');
  await page.keyboard.type('Words in the book.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Words in the book.');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');
  await panel.getByRole('switch', { name: 'Block AI crawlers from this book' }).check();
  await panel.getByRole('switch', { name: 'Block this book from search results' }).check();
  expect(await (await request.get('/robots.txt')).text()).not.toContain('/books/crawler-book');
  await panel.getByLabel('Publish The story').check();
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');
  const robots = async () => (await request.get('/robots.txt')).text();
  expect(await robots()).toContain('Disallow: /books/crawler-book$');
  expect(await robots()).toContain('Disallow: /books/crawler-book/');
  expect(meta(await (await request.get('/books/crawler-book')).text(), 'robots')).toBe('noindex, follow');
  const chapter = await request.get('/books/crawler-book/chapter');
  expect(chapter.status()).toBe(200);
  expect(meta(await chapter.text(), 'robots')).toBe('noindex, follow');
  await panel.getByRole('textbox', { name: 'Address', exact: true }).fill('renamed-book');
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Details published.');
  expect(await robots()).toContain('Disallow: /books/renamed-book$');
  expect(await robots()).not.toContain('Disallow: /books/crawler-book');
  const book = await bookOnServer(page);
  const response = await page.request.post(`/api/gf-studio/publish/${book.id}`, {
    headers: { origin: new URL(page.url()).origin }, data: { publish: [], unpublish: book.order }
  });
  expect(response.ok()).toBe(true);
  expect(await robots()).not.toContain('/books/renamed-book');
});

test('category management is available when publishing a book', async ({ page }) => {
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'A book');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');
  await expect(panel.getByRole('switch', { name: 'Block this book from search results' })).not.toBeChecked();
  await panel.getByRole('button', { name: 'Manage', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Manage categories' });
  await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('an article is filed under categories and tags, and says what search engines and shared links are told', async ({ page, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'On Leaving');
  await page.keyboard.type('The house was quiet when I left it.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The house was quiet');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');

  // search & sharing: the title is the article's own; with nothing typed, the opening lines speak for it
  await expect(panel.locator('.pm-own + .sa-hint')).toHaveText('Left as it is, they use the opening lines of the article.');
  await expect(panel.locator('.pv-google .pv-desc')).toHaveText('The house was quiet when I left it.');
  await panel.getByRole('textbox', { name: 'Summary' }).fill('Leaving, and the sea.');
  await expect(panel.locator('.pm-own + .sa-hint')).toHaveText('Left as it is, they use the summary.');
  await expect(panel.locator('.pv-google .pv-desc')).toHaveText('Leaving, and the sea.');
  // other words, asked for
  await panel.getByLabel('Use different words for search results and shared links').check();
  await panel.getByLabel('Description').fill('On the morning I left the house by the sea.');
  await expect(panel.locator('.pm-field .pm-count')).toHaveText('43 / 155');
  await expect(panel.locator('.pv-google .pv-title')).toContainText('On Leaving —');
  await expect(panel.locator('.pv-google .pv-desc')).toHaveText('On the morning I left the house by the sea.');
  await panel.getByRole('tab', { name: 'WhatsApp' }).click();
  await expect(panel.locator('.pv-whatsapp .pv-title')).toContainText('On Leaving');
  // the arrow keys move between the previews, the one in hand showing, and the focus stays on it
  const whatsapp = panel.getByRole('tab', { name: 'WhatsApp' });
  await expect(whatsapp).toBeFocused();
  await expect(whatsapp).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(panel.getByRole('tab', { selected: true })).toBeFocused();
  await expect(whatsapp).toHaveAttribute('aria-selected', 'false');
  await expect(panel.getByRole('tabpanel')).toHaveAccessibleName(await panel.getByRole('tab', { selected: true }).innerText());
  await page.keyboard.press('ArrowRight');
  await expect(whatsapp).toBeFocused();
  await expect(whatsapp).toHaveAttribute('aria-selected', 'true');

  // a tree of categories, grown here in a small dialog; tags typed in
  const adder = panel.getByRole('button', { name: 'Add a category' });
  const dialog = page.getByRole('dialog', { name: 'Add a category' });
  // (from the keyboard: a click focuses no button in Safari, so it would have nothing to hand back to)
  await adder.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByLabel('Name', { exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('A category needs a name.');
  await dialog.getByLabel('Name', { exact: true }).fill('Essays');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(adder).toBeFocused();
  await expect(panel.getByLabel('Essays')).toBeChecked();
  await expect(panel.locator('.pm-add-said')).toHaveText('“Essays” added, and ticked.');
  await adder.click();
  await dialog.getByLabel('Name', { exact: true }).fill('Personal');
  await dialog.getByLabel('Under').selectOption({ label: 'Essays' });
  await dialog.getByLabel('Name', { exact: true }).press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByLabel('Personal')).toBeChecked();
  await panel.getByLabel('Essays').uncheck();
  const tags = panel.getByLabel('Tags', { exact: true });
  // an Enter that ends an IME composition picks the word; it does not file a tag
  await tags.fill('かなしみ');
  await tags.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true });
  await expect(panel.locator('.pm-chip')).toHaveCount(0);
  await expect(tags).toHaveValue('かなしみ');
  await tags.fill('Grief, the sea');
  await tags.press('Enter');
  await tags.fill('grief');
  await tags.press('Enter');
  await expect(panel.locator('.pm-chip')).toHaveText(['Grief', 'the sea']);
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');

  const article = await (await request.get('/articles/on-leaving')).text();
  expect(meta(article, 'description')).toBe('On the morning I left the house by the sea.');
  expect(meta(article, 'og:title')).toMatch(/^On Leaving — /);
  expect(article).toMatch(/<title>On Leaving — [^<]+<\/title>/);
  expect(meta(article, 'robots')).toBeUndefined();
  expect(article).toContain('href="/category/essays/personal"');
  expect(article).toContain('href="/tag/grief"');
  // the category's page, and its parent's, list it; so does the tag's; each has a feed
  for (const path of ['/category/essays/personal', '/category/essays', '/tag/grief']) {
    expect(await (await request.get(path)).text(), path).toContain('On Leaving');
  }
  for (const path of ['/category/essays/feed.xml', '/tag/the-sea/feed.xml']) {
    const feed = await request.get(path);
    expect(feed.headers()['content-type'], path).toContain('application/rss+xml');
    expect(await feed.text(), path).toContain('<title>On Leaving</title>');
  }
  expect((await request.get('/tag/nothing')).status()).toBe(404);
  expect(await (await request.get('/sitemap.xml')).text()).toContain('/articles/on-leaving');

  // hidden from search engines: told so, and left out of the sitemap, but still there to read
  const blockSearch = panel.getByRole('switch', { name: 'Block this article from search results' });
  await expect(blockSearch).not.toBeChecked();
  await expect(blockSearch).toHaveAccessibleDescription(/They can ignore this request/);
  await blockSearch.focus();
  await page.keyboard.press('Space');
  await expect(blockSearch).toBeChecked();
  await panel.getByRole('tab', { name: 'Google' }).click();
  await expect(panel.locator('.pv-hidden')).toHaveText('Search engines are asked not to show this in their results.');
  await expect(panel.locator('.sp-go')).toHaveText('Publish details');
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Details published.');
  const hidden = await request.get('/articles/on-leaving');
  expect(hidden.status()).toBe(200);
  expect(meta(await hidden.text(), 'robots')).toBe('noindex, follow');
  expect(await (await request.get('/sitemap.xml')).text()).not.toContain('/articles/on-leaving');
  await panel.getByRole('button', { name: 'Close' }).click();
  await openPublish(page);
  await expect(panel.getByRole('switch', { name: 'Block this article from search results' })).toBeChecked();
  await panel.getByRole('button', { name: 'Close' }).click();

  // Latest writing can keep to one category
  await page.evaluate('backToShelf()');
  await tab(page, 'Site', 'Home page');
  await page.locator('.hb-row[data-type="articles"] .hb-name').click();
  // (every article, Essays, then Personal under it)
  await page.locator('.hb-inspector').getByLabel('Only from').selectOption({ index: 2 });
  await expect(page.locator('.hb-row[data-type="articles"] .hb-sum')).toHaveText('The 20 newest articles in Personal');
  await page.locator('.hb-publish').click();
  await expect(page.locator('.hb-status')).toContainText('Published.');
  const home = await (await request.get('/')).text();
  expect(home).toMatch(/<a href="\/category\/essays\/personal">More in (<!-- -->)?Personal<\/a>/);
  expect(errors).toEqual([]);
});

test('the home page speaks with the site’s own words, and the site says who writes it and who may read it', async ({ page, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);

  // AI crawlers are asked to stay out from the start
  const robots = async () => (await request.get('/robots.txt')).text();
  expect(await robots()).toMatch(/User-Agent: GPTBot[\s\S]*Disallow: \//);

  // the Hero is a section like any other: empty, it is not shown, and the site's title is the page's heading
  const before = await (await request.get('/')).text();
  expect(before).not.toContain('sec-hero');
  expect(before).toMatch(/<h1 class="visually-hidden">Amrita Panda<\/h1>/);
  expect(before).toMatch(/<a class="site-name" aria-current="page" href="\/">Amrita Panda<\/a>/);
  await tab(page, 'Site', 'Home page');
  const side = page.locator('.hb-inspector');
  await expect(page.locator('.hb-row[data-type="hero"]')).toHaveClass(/selected/);
  await side.getByLabel('Heading', { exact: true }).fill('Stories from the coast');
  await expect(page.locator('.hb-status')).toContainText('Changes not published');
  await page.locator('.hb-publish').click();
  await expect(page.locator('.hb-status')).toContainText('Published.');
  const after = await (await request.get('/')).text();
  expect(after).toMatch(/class="sec sec-hero hero"[^>]*><h2>Stories from the coast<\/h2>/);
  expect(after).not.toContain('Essays and novels.</p>');

  // Site → General is one form: what it says reaches the site only with Save changes
  await tab(page, 'Site', 'General');
  const save = page.getByRole('button', { name: 'Save changes' });
  const said = page.locator('.sg-said');
  const looks = page.locator('.sa-looks');
  await expect(looks.locator('.pv-google .pv-title')).toHaveText('Amrita Panda');
  const sharing = page.locator('.sa-site-picture');
  await expect(sharing.getByLabel('What the picture shows')).toBeHidden();
  await sharing.getByLabel('Description').fill('Novels and essays about the sea.');
  // previewed as it is typed, not yet on the site
  await expect(looks.locator('.pv-google .pv-desc')).toHaveText('Novels and essays about the sea.');
  await expect(said).toContainText('Unsaved changes');
  expect(meta(await (await request.get('/')).text(), 'description')).not.toBe('Novels and essays about the sea.');
  // thought better of, then kept
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(sharing.getByLabel('Description')).toHaveValue('Essays and novels by Amrita Panda.');
  await expect(save).toBeDisabled();
  await sharing.getByLabel('Description').fill('Novels and essays about the sea.');

  // where else readers can find you: optional email/phone and profile rows
  const links = page.locator('.sa-profiles');
  await links.getByLabel('Email').fill('amrita@example.com');
  await links.getByLabel('Phone').fill('+91 98765 43210');
  await links.getByRole('button', { name: 'Add a profile' }).click();
  await links.getByLabel('Profile 1: address').fill('https://www.instagram.com/amrita');
  await expect(links.getByLabel('Profile 1: where')).toHaveValue('instagram');
  await links.getByRole('button', { name: 'Add a profile' }).click();
  await links.getByLabel('Profile 2: address').fill('not a link');
  // the crawlers let in, and the whole site hidden: these wait for the save too
  const blockAi = page.getByRole('switch', { name: 'Block AI crawlers' });
  const blockSearch = page.getByRole('switch', { name: 'Block this site from search results' });
  await expect(blockAi).toBeChecked();
  await expect(blockSearch).not.toBeChecked();
  await expect(blockAi).toHaveAccessibleDescription(/Crawlers can ignore this request/);
  await expect(blockSearch).toHaveAccessibleDescription(/They can ignore this request/);
  await blockAi.focus();
  await page.keyboard.press('Space');
  await blockSearch.check();
  await expect(blockAi).not.toBeChecked();
  await expect(blockSearch).toBeChecked();
  expect(await robots()).toContain('GPTBot');
  await save.click();
  // refused, and the row at fault says so; nothing is kept
  await expect(said).toHaveText('“not a link” is not a full address. A profile starts with https://');
  await expect(links.getByLabel('Profile 2: address')).toHaveAttribute('aria-invalid', 'true');
  await expect(links.getByLabel('Profile 2: address')).toBeFocused();
  expect(meta(await (await request.get('/')).text(), 'description')).not.toBe('Novels and essays about the sea.');
  await links.getByLabel('Profile 2: where').selectOption('other');
  await links.getByLabel('Profile 2: name of the site').fill('Pratilipi');
  await links.getByLabel('Profile 2: address').fill('https://pratilipi.com/amrita');
  // leaving with changes asks; declined, nothing is lost
  await askMe(page);
  await page.locator('#goldfish-nav .sn-tabs a', { hasText: 'Library' }).click();
  await expect(confirmBox(page).getByRole('heading')).toHaveText('Leave without saving?');
  await expect(confirmBox(page).getByRole('button', { name: 'Leave without saving' })).toBeFocused();
  await confirmBox(page).getByRole('button', { name: 'Stay' }).click();
  await expect(confirmBox(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#site\/general$/);
  await expect(links.getByLabel('Profile 2: name of the site')).toHaveValue('Pratilipi');
  await askMe(page, true);
  await save.click();
  await expect(said).toHaveText('Saved. The site shows it now.');
  await expect(save).toBeDisabled();

  const home = await (await request.get('/')).text();
  expect(meta(home, 'description')).toBe('Novels and essays about the sea.');
  expect(home).toContain('href="mailto:amrita@example.com"');
  expect(home).toContain('/site-icons/mail.svg');
  expect(home).toContain('href="tel:+919876543210"');
  expect(home).toContain('/site-icons/phone.svg');
  expect(home).toMatch(/href="https:\/\/www.instagram.com\/amrita"[^>]*aria-label="Instagram"/);
  expect(home).toContain('/site-icons/instagram.svg');
  expect(home).toMatch(/href="https:\/\/pratilipi.com\/amrita"[^>]*>[\s\S]*?<span>Pratilipi<\/span>/);
  expect(home).toContain('/site-icons/link.svg');
  const site = home.match(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema.org","@type":"WebSite"[^<]*)<\/script>/)![1];
  expect(JSON.parse(site).author).toMatchObject({ name: 'Amrita Panda', sameAs: ['https://www.instagram.com/amrita', 'https://pratilipi.com/amrita'] });
  expect(await robots()).not.toContain('GPTBot');
  expect(meta(home, 'robots')).toBe('noindex, follow');
  expect(await (await request.get('/sitemap.xml')).text()).not.toContain('<loc>');
  // a reload keeps what was saved
  await page.reload();
  await expect(page.locator('.sa-profiles').getByLabel('Profile 2: name of the site')).toHaveValue('Pratilipi');
  await expect(blockAi).not.toBeChecked();
  await expect(blockSearch).toBeChecked();
  await blockAi.check();
  await blockSearch.uncheck();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(blockAi).not.toBeChecked();
  await expect(blockSearch).toBeChecked();
  await blockAi.check();
  await blockSearch.uncheck();
  await save.click();
  await expect(said).toHaveText('Saved. The site shows it now.');
  expect(await robots()).toContain('GPTBot');
  expect(meta(await (await request.get('/')).text(), 'robots')).not.toBe('noindex, follow');
  await page.reload();
  await expect(blockAi).toBeChecked();
  await expect(blockSearch).not.toBeChecked();
  // the browser tab's icon, before one is given
  const icon = await request.get('/site-icon');
  expect(icon.headers()['content-type']).toBe('image/svg+xml');
  // (the one refusal asked for: the profile that was not a link)
  expect(errors).toEqual(['console: Failed to load resource: the server responded with a status of 400 (Bad Request)']);
});
