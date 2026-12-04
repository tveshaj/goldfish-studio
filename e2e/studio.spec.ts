import { expect, test } from '@playwright/test';
import { body, bookOnServer, closeMenu, firstRun, menu, newBook, resetStudio, signIn, stored, watch, writeAsOtherDevice } from './helpers';

test.beforeEach(resetStudio);

test('the site is a placeholder, and the studio starts with one-time account setup', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Amrita Panda' })).toBeVisible();

  await page.goto('/studio/');
  await expect(page).toHaveURL(/\/install$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Set up Goldfish Studio');
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Username')).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await signIn(page);
  await page.goto('/install');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('404');

  await page.goto('/login?next=%2Fstudio%2F');
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Goldfish Studio');
  await expect(page.getByRole('heading', { level: 1 }).getByRole('img')).toHaveAttribute('src', '/brand/goldfish-logo-on-dark.svg');
  await expect(page).toHaveTitle('Sign in — Goldfish Studio');
  const icons = await page.locator('link[rel="icon"]').evaluateAll((links) => links.map((l) => [l.getAttribute('href'), l.getAttribute('media')]));
  expect(icons).toEqual([
    ['/brand/goldfish-icon-on-light.svg', '(prefers-color-scheme: light)'],
    ['/brand/goldfish-icon-on-dark.svg', '(prefers-color-scheme: dark)'],
  ]);
  for (const [href] of icons) expect((await request.get(href!)).headers()['content-type']).toBe('image/svg+xml');
  await expect(page.getByLabel('Username')).toBeVisible();
  const password = page.getByLabel('Password');
  await expect(password).toHaveAttribute('autocomplete', 'current-password');
  await expect(page.getByLabel('Username')).toBeFocused();
  await page.getByLabel('Username').fill('writer');
  await password.fill('not the password');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(page.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('p.error')).toHaveText('That username or password is not right.');

  const origin = new URL(page.url()).origin;
  const call = { data: { method: 'readLibrary', args: [] }, headers: { origin } };
  expect((await request.post('/api/gf-studio/library/rpc', call)).status()).toBe(401);
  expect((await request.get('/studio/app/core.js')).status()).toBe(200); // (followed to the sign-in page)
  expect((await request.get('/studio/app/core.js', { maxRedirects: 0 })).status()).toBe(307);
  expect((await request.get('/api/gf-studio/library/export')).status()).toBe(401);
  // a request from another site is refused before the session is even looked at
  expect((await request.post('/api/gf-studio/library/rpc', { ...call, headers: { origin: 'https://elsewhere.example' } })).status()).toBe(403);
});

test('Goldfish studio APIs require a session and reject cross-origin writes', async ({ page, request }) => {
  await signIn(page);
  const paths = [
    '/api/gf-studio/library/rpc',
    '/api/gf-studio/library/cover',
    '/api/gf-studio/library/file/book-missing/cover.png',
    '/api/gf-studio/library/export',
    '/api/gf-studio/publish',
    '/api/gf-studio/site',
    '/api/gf-studio/site/theme/preview',
    '/api/gf-studio/account/profile',
    '/api/gf-studio/presence',
    '/api/gf-studio/logout',
  ];
  for (const path of paths) {
    expect((await request.get(path)).status(), path).toBe(401);
    expect((await page.request.post(path, { headers: { origin: 'https://elsewhere.example' } })).status(), path).toBe(403);
  }
});

test('old studio API routes are removed', async ({ page }) => {
  await signIn(page);
  for (const path of [
    '/api/neo/rpc', '/api/neo/cover', '/api/neo/file/book-missing/cover.png',
    '/api/library/export', '/api/publish', '/api/site', '/api/account/profile', '/api/presence', '/api/logout',
  ]) {
    expect((await page.request.get(path)).status(), path).toBe(404);
  }
});

test('NEO opens, takes a first book, and keeps what is typed', async ({ page }) => {
  const errors = watch(page);
  await signIn(page);
  await firstRun(page);
  await newBook(page);

  await page.keyboard.type('It was "the best" of times -- it was the worst of times.');
  // NEO's own typing: curly quotes and an em dash
  await expect(body(page)).toContainText('It was “the best” of times — it was the worst of times.');

  // two Enters make a section break, three a new chapter
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('#chapters p.scene-break')).toHaveCount(1);
  await page.keyboard.type('After the break.');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('#chapters .chapter')).toHaveCount(2);
  await page.keyboard.type('A second chapter.');

  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('A second chapter.');
  const saved = await bookOnServer(page);
  expect(saved.order).toHaveLength(2);
  expect(saved.chapters[0]).toContain('It was “the best” of times — it was the worst of times.');

  await page.reload();
  await expect(page.locator('#editor-view')).toBeVisible();
  await expect(body(page, 0)).toContainText('After the break.');
  await expect(body(page, 1)).toContainText('A second chapter.');
  expect(errors).toEqual([]);
});

test('dialog choices and editor actions work from the keyboard', async ({ page }) => {
  await signIn(page);
  await firstRun(page);

  const trigger = page.locator('.new-book').first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  const chooser = page.getByRole('dialog', { name: 'What are you starting?' });
  const bookChoice = chooser.getByRole('button', { name: /^Book/ });
  const articleChoice = chooser.locator('.gs-choice[data-type="article"]');
  await expect(bookChoice).toBeFocused();
  await articleChoice.evaluate((choice) => { choice.setAttribute('hidden', ''); });
  await page.keyboard.press('ArrowRight');
  await expect(chooser.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await articleChoice.evaluate((choice) => { choice.removeAttribute('hidden'); });
  await page.keyboard.press('ArrowLeft');
  await expect(articleChoice).toBeFocused();
  await page.keyboard.press('Space');
  await expect(chooser.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  const title = page.getByRole('dialog', { name: 'Name your article' }).getByLabel('Title');
  await expect(title).toBeFocused();
  await page.keyboard.type('A title with spaces');
  await expect(title).toHaveValue('A title with spaces');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  await page.locator('.shelf-label').first().click({ button: 'right' });
  const editorDialog = page.locator('.modal-backdrop:not([hidden])').filter({ has: page.locator('.fr-choice') });
  const first = editorDialog.locator('.fr-choice').first();
  const cancel = editorDialog.locator('.m-cancel');
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Space');
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(editorDialog).toHaveCount(0);
});

test('the editor writes in the site’s own fonts, the same on every computer', async ({ page }) => {
  const errors = watch(page);
  const bodyFont = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--body-font').trim());
  await signIn(page);
  await expect(page.locator('#firstrun')).toBeVisible();
  await page.locator('#fr-name').fill('Amrita Panda');
  await page.locator('.fr-choice[data-style="pantser"]').click();
  // the first run offers them, the first chosen to begin with
  const SITE = ['Gelasio', 'Loggia', 'Libre Baskerville', 'EB Garamond', 'Charis SIL', 'Caladea', 'Fidela', 'Jost', 'iA Writer Quattro'];
  await expect(page.locator('#fr-bodyfonts .fr-font')).toHaveText(SITE);
  await expect(page.locator('#fr-bodyfonts .fr-font.sel')).toHaveText('Gelasio');
  await page.locator('#fr-done').click();
  await expect(page.locator('#firstrun')).toBeHidden();
  await expect.poll(async () => JSON.parse((await stored('library.json')) ?? '{}').fonts?.body).toBe('Gelasio');

  // Format → Body Font names the same, and nothing from this computer
  await newBook(page);
  const row = await menu(page, ['Format', 'Body Font'], { open: true });
  await row.hover();
  await expect(row.locator('.nwm-sub .nwm-label')).toHaveText(SITE);
  await closeMenu(page);
  await menu(page, ['Format', 'Body Font', 'Loggia']);
  await expect.poll(bodyFont).toBe('Loggia, serif');
  await expect.poll(async () => JSON.parse((await stored('library.json')) ?? '{}').fonts?.body).toBe('Loggia');
  expect(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px Loggia'); })).toBe(true);

  // a library from before (written in Baskerville on a Mac) reads in its match
  const lib = JSON.parse((await stored('library.json'))!);
  // (what the page is still saving finishes first: a reload would cut it off)
  await page.evaluate('window.GoldfishStore.settled(8000)');
  await writeAsOtherDevice('library.json', JSON.stringify({ ...lib, fonts: { ...lib.fonts, body: 'Baskerville' } }));
  await page.reload();
  await expect.poll(bodyFont).toBe('"Libre Baskerville", serif');
  expect(errors).toEqual([]);
});
