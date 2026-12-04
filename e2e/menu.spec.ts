import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { body, bookOnServer, closeMenu, firstRun, menu, newBook, resetStudio, signIn, stored, storedPaths, tab, watch } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetStudio();
  await page.emulateMedia({ colorScheme: 'dark' });
  await signIn(page);
  await firstRun(page);
  await newBook(page);
  await page.keyboard.type('The cyclone came in the night.');
});

test('the bridge answers everything NEO\'s window may ask for', async ({ page }) => {
  const preload = readFileSync('vendor/neo/preload.js', 'utf8');
  const wanted = [...preload.matchAll(/^ {2}(\w+)(?=: |\()/gm)].map((m) => m[1]);
  const have = await page.evaluate(() => Object.keys((window as unknown as { neo: object }).neo));
  expect(wanted.length).toBeGreaterThan(60);
  expect(wanted.filter((k) => !have.includes(k))).toEqual([]);
  const version = JSON.parse(readFileSync('vendor/neo/package.json', 'utf8')).version;
  const versions = await page.evaluate(async () => {
    const neo = (window as unknown as { neo: { appVersion(): Promise<string>; checkForUpdate(): Promise<{ currentVersion: string }> } }).neo;
    return [await neo.appVersion(), (await neo.checkForUpdate()).currentVersion];
  });
  expect(versions).toEqual([version, version]);
});

test('changing studio appearance updates the editor page as well as its chrome', async ({ page }) => {
  await menu(page, ['View', 'Page', 'Night']);
  await expect(page.locator('body')).toHaveClass(/night/);
  await page.locator('#back-to-shelf').click();
  await tab(page, 'Settings', 'Options');
  await page.getByRole('switch', { name: 'Enable dark mode' }).uncheck();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await tab(page, 'Library');
  await page.locator('#shelves .book').first().click();
  await expect(page.locator('body')).toHaveClass(/light/);
  await expect(page.locator('.sheet').first()).toHaveCSS('background-color', 'rgb(251, 250, 247)', { timeout: 3000 });
  await expect(page.locator('.sheet').first()).toHaveCSS('color', 'rgb(28, 28, 28)');

  // An intentional page choice survives reload until the studio appearance changes.
  await menu(page, ['View', 'Page', 'Night']);
  await expect(page.locator('.sheet').first()).toHaveCSS('background-color', 'rgb(35, 34, 33)');
  await page.reload();
  await expect(page.locator('.sheet').first()).toHaveCSS('background-color', 'rgb(35, 34, 33)');

  // A browser upgrading from the old independent setting gets a matching page.
  await page.evaluate(() => localStorage.removeItem('goldfish-page-appearance'));
  await page.reload();
  await expect(page.locator('.sheet').first()).toHaveCSS('background-color', 'rgb(251, 250, 247)');

  await page.locator('#back-to-shelf').click();
  await tab(page, 'Settings', 'Options');
  await page.getByRole('switch', { name: 'Enable dark mode' }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await tab(page, 'Library');
  await page.locator('#shelves .book').first().click();
  await expect(page.locator('.sheet').first()).toHaveCSS('background-color', 'rgb(35, 34, 33)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('.sheet').first()).toHaveCSS('background-color', 'rgb(35, 34, 33)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('.sheet').first()).toHaveCSS('background-color', 'rgb(35, 34, 33)');
  await expect(page.locator('.sheet').first()).toHaveCSS('color', 'rgb(214, 210, 198)');
});

test('the editor header groups writing actions and returns safely to the library', async ({ page }) => {
  const errors = watch(page);
  const bar = page.locator('#gs-menu');
  const nav = page.locator('#goldfish-nav');
  const { id, order } = await bookOnServer(page);
  await expect(bar).toBeVisible();
  await expect(bar.locator('.nwm-groups .nwm-name')).toHaveText(['Document', 'Edit', 'Format', 'View', 'More']);
  await expect(bar.locator('#back-to-shelf')).toHaveAccessibleName('Library');
  await expect(bar.locator('#back-to-shelf')).toContainText('Library');
  await expect(bar.locator('#back-to-shelf .gs-i')).toHaveAttribute('aria-hidden', 'true');
  await expect.poll(() => bar.locator('#back-to-shelf .gs-i').evaluate((el) => getComputedStyle(el, '::before').maskImage)).toContain('/studio/icons/arrow-left.svg');
  await expect(bar.locator('#back-to-shelf')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await bar.locator('#back-to-shelf').hover();
  await expect(bar.locator('#back-to-shelf')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(bar.locator('#back-to-shelf')).toHaveCSS('text-decoration-line', 'underline');
  await expect(bar.locator('.nwm-publish')).toBeVisible();
  await expect(nav).toBeHidden();
  await bar.locator('#back-to-shelf').click();
  await expect(nav).toBeVisible();
  await expect(bar).toBeHidden();
  await expect.poll(() => stored(`${id}/chapters/${order[0]}.html`)).toContain('The cyclone came in the night.');
  await page.locator('#shelves .book').first().click();
  await expect(page.locator('#editor-view')).toBeVisible();
  await expect(nav).toBeHidden();
  await body(page).click();

  const snapshot = await menu(page, ['Document', 'Take Snapshot'], { open: true });
  await expect(snapshot).toBeVisible();
  const labels = await page.locator('#gs-menu .nwm-top.open > .nwm-drop > .nwm-item > .nwm-label').allTextContents();
  expect(labels).toEqual(expect.arrayContaining(['Export', 'Take Snapshot']));
  // what only the desktop can do is not offered, and the library's own business is in Settings
  for (const gone of ['Import Manuscripts…', 'Email Draft to Myself', 'Email Settings…', 'Library Folder…', 'Cover Art…', 'Download Library (.zip)']) expect(labels).not.toContain(gone);
  await closeMenu(page);
  await expect(bar).toBeVisible();

  // the caret stays in the chapter while a menu is used
  await menu(page, ['View', 'Page', 'Paper']);
  await expect(page.locator('body')).not.toHaveClass(/night/);
  await expect(body(page)).toBeFocused();
  await menu(page, ['View', 'Page', 'Light']);
  await expect(page.locator('body')).not.toHaveClass(/light/);
  // The page theme leaves the studio and browser UI in their chosen room.
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light dark');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#191919');
  const night = await menu(page, ['View', 'Page', 'Night'], { open: true });
  await expect(night).toHaveAttribute('aria-checked', 'false');
  await night.click();
  await expect(page.locator('body')).toHaveClass(/night/);

  // a tick follows what the window reports
  await menu(page, ['View', 'Typewriter Scrolling']);
  await expect(page.locator('body')).toHaveClass(/typewriter/);
  const tick = await menu(page, ['View', 'Typewriter Scrolling'], { open: true });
  await expect(tick).toHaveAttribute('aria-checked', 'true');
  await closeMenu(page);
  expect(errors).toEqual([]);
});

test('the header does not cover either editor panel', async ({ page }) => {
  const header = page.locator('#gs-menu');
  const headerBox = await header.boundingBox();
  if (!headerBox) throw new Error('Editor header is not visible');

  for (const [hotzone, head, pin] of [
    ['#nav-hotzone', '#nav-head', '#nav-pin'],
    ['#side-hotzone', '#side-head', '#side-pin'],
  ]) {
    await page.locator(hotzone).hover();
    const headBox = await page.locator(head).boundingBox();
    if (!headBox) throw new Error(`${head} is not visible`);
    expect(headBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
    await page.locator(pin).click();
    await expect(page.locator(pin)).toHaveAttribute('aria-pressed', 'true');
  }

  for (const zoom of [0.8, 1, 1.5]) {
    await page.evaluate((value) => document.documentElement.style.setProperty('--ui-zoom', String(value)), zoom);
    for (const pane of ['#nav-pane', '#side-pane']) {
      await expect.poll(async () => (await page.locator(pane).boundingBox())?.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1);
    }
  }

  await page.evaluate(() => document.body.classList.add('focus-mode'));
  for (const pane of ['#nav-pane', '#side-pane']) {
    await expect.poll(async () => (await page.locator(pane).boundingBox())?.y).toBeCloseTo(0);
  }
});

test('panel headings and pins stay aligned with space above the cards', async ({ page }) => {
  await menu(page, ['More', 'Options…']);
  await page.locator('.options-modal input[data-opt="feature:cards"]').check();
  await page.locator('.options-modal .m-ok').click();
  await body(page).focus();
  await page.locator('#nav-hotzone').hover();
  await page.locator('#nav-pin').click();
  await page.locator('#side-hotzone').hover();
  await page.locator('#side-pin').click();
  await expect(page.locator('#side-cards .side-card').first()).toBeVisible();

  for (const zoom of [0.8, 1, 1.5]) {
    await page.evaluate((value) => document.documentElement.style.setProperty('--ui-zoom', String(value)), zoom);
    const geometry = await page.evaluate(() => {
      const rect = (selector: string) => {
        const el = document.querySelector(selector);
        if (!el) throw new Error(`Missing ${selector}`);
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, center: (r.top + r.bottom) / 2 };
      };
      return {
        pane: rect('#nav-pane'), chapters: rect('#nav-head > span'), navPin: rect('#nav-pin'),
        cards: rect('.side-cards-title'), sidePin: rect('#side-pin'), card: rect('#side-cards .side-card'),
      };
    });
    expect(geometry.chapters.top - geometry.pane.top).toBeLessThan(30 * zoom);
    expect(Math.abs(geometry.chapters.center - geometry.navPin.center)).toBeLessThan(2 * zoom);
    expect(Math.abs(geometry.chapters.center - geometry.cards.center)).toBeLessThan(2 * zoom);
    expect(Math.abs(geometry.cards.center - geometry.sidePin.center)).toBeLessThan(2 * zoom);
    expect(geometry.card.top - geometry.cards.bottom).toBeGreaterThanOrEqual(7.5 * zoom);
  }

  await page.evaluate(() => document.documentElement.style.setProperty('--ui-zoom', '1'));
  await menu(page, ['More', 'Options…']);
  await page.locator('.options-modal input[data-opt="feature:cards"]').uncheck();
  await page.locator('.options-modal .m-ok').click();
  await expect(page.locator('#side-cards .side-card')).toHaveCount(0);
  const heading = await page.locator('#side-head > span:visible').first().boundingBox();
  const pin = await page.locator('#side-pin').boundingBox();
  if (!heading || !pin) throw new Error('Notes heading or pin is not visible');
  expect(Math.abs(heading.y + heading.height / 2 - pin.y - pin.height / 2)).toBeLessThan(2);
});

test('editor chrome follows studio tokens without changing the manuscript', async ({ page }) => {
  const manuscriptFont = await body(page).evaluate((el) => getComputedStyle(el).fontFamily);
  const pane = page.locator('#nav-pane');
  await page.locator('#nav-hotzone').hover();
  await page.locator('#nav-pin').click();

  for (const theme of ['Paper', 'Light', 'Night']) {
    await menu(page, ['View', 'Page', theme]);
    const colors = await pane.evaluate((el) => {
      const style = getComputedStyle(el);
      const probe = document.createElement('span');
      probe.style.color = style.getPropertyValue('--gs-surface');
      el.appendChild(probe);
      const token = getComputedStyle(probe).color;
      probe.remove();
      return { pane: style.backgroundColor, token };
    });
    expect(colors.pane).toBe(colors.token);
    await expect(body(page)).toHaveCSS('font-family', manuscriptFont);
  }

  await expect(page.locator('#nav-pin')).toHaveAccessibleName('Keep this pane open');
  await expect.poll(() => page.locator('#nav-pin').evaluate((el) => getComputedStyle(el, '::before').maskImage)).toContain('/studio/icons/pin.svg');
  await page.emulateMedia({ forcedColors: 'active' });
  const selectedBorder = await pane.locator('.nav-item.current').evaluate((el) => {
    const probe = document.createElement('span');
    probe.style.color = 'Highlight';
    el.appendChild(probe);
    const highlight = getComputedStyle(probe).color;
    probe.remove();
    return { border: getComputedStyle(el).borderLeftColor, highlight };
  });
  expect(selectedBorder.border).toBe(selectedBorder.highlight);
  await page.emulateMedia({ forcedColors: 'none' });

  await page.keyboard.press('ControlOrMeta+f');
  for (const [id, icon] of [['search-prev', 'arrow-up'], ['search-next', 'arrow-down'], ['search-close', 'x']]) {
    const button = page.locator(`#${id}`);
    await expect(button).toHaveAccessibleName(/.+/);
    await expect.poll(() => button.evaluate((el) => getComputedStyle(el, '::before').maskImage)).toContain(`/studio/icons/${icon}.svg`);
    expect((await page.request.get(`/studio/icons/${icon}.svg`)).ok()).toBe(true);
  }
  await page.setViewportSize({ width: 320, height: 844 });
  const search = await page.locator('#searchbar').boundingBox();
  if (!search) throw new Error('Find bar is not visible');
  expect(search.x).toBeGreaterThanOrEqual(0);
  expect(search.x + search.width).toBeLessThanOrEqual(320);
  await page.keyboard.press('Escape');
  const zoomIn = page.locator('#zoom-in');
  await zoomIn.focus();
  await expect(zoomIn).toBeFocused();
  const zoomBounds = await zoomIn.boundingBox();
  if (!zoomBounds) throw new Error('Zoom control is not visible');
  expect(zoomBounds.x).toBeGreaterThanOrEqual(0);
  expect(zoomBounds.x + zoomBounds.width).toBeLessThanOrEqual(320);

  await page.setViewportSize({ width: 1280, height: 720 });
  await menu(page, ['More', 'Options…']);
  const options = page.locator('.options-modal');
  await expect(options).toBeVisible();
  await expect(options.locator('input[data-opt="feature:pages"]')).toHaveCSS('width', '16px');
  await options.locator('.m-ok').click();
  await expect(options).toBeHidden();
  await expect(body(page)).toHaveCSS('font-family', manuscriptFont);
});

test('the menu bar behaves as one: pointing switches an open menu, and the dropdowns sit clear of the page', async ({ page }) => {
  const header = page.locator('#gs-menu');
  const top = (name: string) => header.locator('.nwm-top').filter({ has: page.locator('.nwm-name', { hasText: new RegExp(`^${name}$`) }) });
  const title = (name: string) => header.getByRole('menuitem', { name, exact: true });
  await expect(header.getByRole('menubar', { name: 'Editor menus' })).toBeVisible();
  await page.mouse.move(400, 300);
  // with nothing open, pointing at a title does nothing
  await title('Document').hover();
  await expect(top('Document')).not.toHaveClass(/open/);
  await title('Document').click();
  await expect(top('Document')).toHaveClass(/open/);
  // once one is open, pointing at another switches to it at once
  await title('View').hover();
  await expect(top('View')).toHaveClass(/open/);
  await expect(top('Document')).not.toHaveClass(/open/);
  const drop = top('View').locator('.nwm-drop');
  await expect(drop).toHaveJSProperty('popover', 'manual');
  expect(await drop.evaluate((el) => el.matches(':popover-open'))).toBe(true);
  // under its title, and its submenu beside the row that opened it
  const titleBox = await title('View').boundingBox();
  const dropBox = await drop.boundingBox();
  if (!titleBox || !dropBox) throw new Error('View menu is not visible');
  expect(Math.abs(dropBox.y - (titleBox.y + titleBox.height))).toBeLessThanOrEqual(2);
  expect(Math.abs(dropBox.x - titleBox.x)).toBeLessThanOrEqual(2);
  const page_ = drop.locator('.nwm-item').filter({ has: page.locator('.nwm-label', { hasText: /^Page$/ }) }).last();
  await page_.hover();
  const rowBox = await page_.boundingBox();
  const subBox = await page_.locator('.nwm-sub').boundingBox();
  if (!rowBox || !subBox) throw new Error('Page submenu is not visible');
  expect(subBox.x).toBeGreaterThanOrEqual(rowBox.x + rowBox.width - 2);
  // leaving the header leaves it open; a click on the page closes it
  await page.mouse.move(400, 400);
  await expect(top('View')).toHaveClass(/open/);
  await body(page).click();
  await expect(top('View')).not.toHaveClass(/open/);
  await expect(body(page)).toBeFocused();

  // at the right edge, a menu turns back to stay on screen
  await page.setViewportSize({ width: 760, height: 700 });
  await expect(header).not.toHaveClass(/compact/);
  await title('More').click();
  const moreBox = await top('More').locator('.nwm-drop').boundingBox();
  if (!moreBox) throw new Error('More menu is not visible');
  expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(760);
  await page.keyboard.press('Escape');
});

test('the menu bar is one Tab stop, and the keyboard shows each menu from its title', async ({ page }) => {
  const header = page.locator('#gs-menu');
  const title = (name: string) => header.getByRole('menuitem', { name, exact: true });
  const open = (name: string) => header.locator('.nwm-top.open .nwm-name', { hasText: new RegExp(`^${name}$`) });
  await expect(header.locator('[role="menubar"] [tabindex="0"]')).toHaveCount(1);
  await header.getByRole('button', { name: 'Library' }).focus();
  await page.keyboard.press('Tab');
  // landing on a title shows its menu, with the focus still on the title
  await expect(title('Document')).toBeFocused();
  await expect(open('Document')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(title('Edit')).toBeFocused();
  await expect(open('Edit')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(title('More')).toBeFocused();
  await expect(header.locator('[role="menubar"] [tabindex="0"]')).toHaveText('More');
  // ArrowDown goes in; Left and Right from inside only show the next menu
  await page.keyboard.press('ArrowDown');
  await expect(header.locator('.nwm-top.open .nwm-item').first()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(title('Document')).toBeFocused();
  await expect(open('Document')).toHaveCount(1);
  // Tab leaves the bar and closes it
  await page.keyboard.press('Tab');
  await expect(header.locator('.nwm-top.open')).toHaveCount(0);
  await expect(title('Document')).not.toBeFocused();
});

test('the editor header matches the bottom bar and wakes for interaction', async ({ page }) => {
  const header = page.locator('#gs-menu');
  const bottom = page.locator('#bottombar');
  await page.mouse.move(400, 300);
  const headerBox = await header.boundingBox();
  const bottomBox = await bottom.boundingBox();
  if (!headerBox || !bottomBox) throw new Error('Editor bars are not visible');
  expect(headerBox.height).toBeCloseTo(bottomBox.height);
  await expect(header).toHaveCSS('opacity', await bottom.evaluate((el) => getComputedStyle(el).opacity));

  await header.getByRole('menuitem', { name: 'Document', exact: true }).hover();
  await expect(header).toHaveCSS('opacity', '1');
  await header.getByRole('menuitem', { name: 'Document', exact: true }).click();
  await page.mouse.move(400, 300);
  await expect(header).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(header).toHaveCSS('opacity', '1');
  await body(page).focus();
  await expect(header).toHaveCSS('opacity', '0.35');
});

test('menu controls work with keyboard, narrow screens and focus mode', async ({ page }) => {
  const header = page.locator('#gs-menu');
  await page.getByRole('menuitem', { name: 'Document', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Export' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: 'Document', exact: true })).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(header).toHaveClass(/compact/);
  await expect(header.getByRole('button', { name: 'Library' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Publish…' })).toBeVisible();
  await header.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Find & Replace' }).click();
  await expect(page.locator('#searchbar')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 320, height: 844 });
  const publish = await header.getByRole('button', { name: 'Publish…' }).boundingBox();
  if (!publish) throw new Error('Publish is not visible');
  expect(publish.x + publish.width).toBeLessThanOrEqual(320);

  await page.evaluate(() => document.body.classList.add('focus-mode'));
  await page.mouse.move(200, 300);
  await expect(header).not.toHaveClass(/show/);
  await page.mouse.move(200, 1);
  await expect(header).toHaveClass(/show/);
  await page.mouse.move(200, 300);
  await expect(header).not.toHaveClass(/show/);
  await header.getByRole('button', { name: 'Library' }).focus();
  await expect(header.getByRole('button', { name: 'Library' })).toBeFocused();
});

test('menu organization is the same when the browser reports Windows', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true }));
  await page.reload();
  await expect(page.locator('#gs-menu .nwm-groups .nwm-name')).toHaveText(['Document', 'Edit', 'Format', 'View', 'More']);
  await menu(page, ['More', 'Options…']);
  await expect(page.locator('.options-modal')).toBeVisible();
});

test('page controls follow the feature setting and report their state', async ({ page }) => {
  await menu(page, ['More', 'Options…']);
  await page.locator('.options-modal input[data-opt="feature:pages"]').check();
  await page.locator('.options-modal .m-ok').click();
  const twoPages = await menu(page, ['View', 'Two Pages Side by Side'], { open: true });
  await expect(twoPages).toHaveAttribute('aria-disabled', 'true');
  await closeMenu(page);
  await menu(page, ['View', 'Show Pages']);
  const shown = await menu(page, ['View', 'Show Pages'], { open: true });
  await expect(shown).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#gs-menu .nwm-item', { hasText: 'Two Pages Side by Side' })).not.toHaveAttribute('aria-disabled', 'true');
});

test.describe('touch header', () => {
  test.use({ hasTouch: true });

  test('panel headings align with larger touch pins', async ({ page }) => {
    await menu(page, ['More', 'Options…']);
    await page.locator('.options-modal input[data-opt="feature:cards"]').check();
    await page.locator('.options-modal .m-ok').click();
    await body(page).focus();
    await page.keyboard.press('F6');
    await page.keyboard.press('F6');
    const title = await page.locator('.side-cards-title').boundingBox();
    const pin = await page.locator('#side-pin').boundingBox();
    if (!title || !pin) throw new Error('Cards heading or pin is not visible');
    expect(pin.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(title.y + title.height / 2 - pin.y - pin.height / 2)).toBeLessThan(2);
  });

  test('the focus-mode reveal and compact menu are usable without hover', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
    const header = page.locator('#gs-menu');
    await page.mouse.move(200, 300);
    await expect(header).toHaveCSS('opacity', '1');
    const menuButton = await header.getByRole('button', { name: 'Menu' }).boundingBox();
    if (!menuButton) throw new Error('Compact menu button is not visible');
    expect(menuButton.height).toBeGreaterThanOrEqual(44);
    await page.evaluate(() => document.body.classList.add('focus-mode'));
    const reveal = page.locator('#gs-menu-tab');
    await expect(reveal).toBeVisible();
    await reveal.tap();
    await expect(header).toHaveClass(/show/);
    await expect(header).toHaveCSS('opacity', '1');
    await header.getByRole('button', { name: 'Menu' }).tap();
    await header.getByRole('menuitem', { name: 'Edit', exact: true }).tap();
    await header.getByRole('menuitem', { name: 'Find & Replace' }).tap();
    await expect(page.locator('#searchbar')).toBeVisible();
  });
});

test('the keys the desktop menu owned work in a tab', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+f');
  await expect(page.locator('#searchbar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#searchbar')).toBeHidden();

  await body(page).click();
  // ⌘⇧T belongs to the browser: typewriter scrolling answers to ⌥⌘T here
  await page.keyboard.press('Alt+ControlOrMeta+t');
  await expect(page.locator('body')).toHaveClass(/typewriter/);
  await page.keyboard.press('Alt+ControlOrMeta+t');
  await expect(page.locator('body')).not.toHaveClass(/typewriter/);

  await page.keyboard.press('ControlOrMeta+/');
  const shortcut = page.locator('#keyboard-shortcuts .shortcut-row').filter({ hasText: 'Toggle typewriter scrolling' });
  const mac = await page.evaluate(() => navigator.platform.toLowerCase().includes('mac'));
  await expect(shortcut).toContainText(mac ? '⌥⌘T' : 'Ctrl+Alt+T');
  await page.locator('#keyboard-shortcuts .m-ok').click();

  await page.keyboard.press('ControlOrMeta+,');
  await expect(page.locator('.modal-backdrop:not([hidden])')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('snapshots, placeholders, Darlings, notes and the outline all save', async ({ page }) => {
  const errors = watch(page);
  const { id } = await bookOnServer(page);

  await menu(page, ['Document', 'Take Snapshot']);
  await expect.poll(() => storedPaths(`${id}/snapshots/`)).toEqual(expect.arrayContaining([expect.stringMatching(/snapshot\.json$/)]));

  // ⌘⇧X drops a placeholder and a note beside the page
  await page.keyboard.press('ControlOrMeta+Shift+x');
  await expect(page.locator('#chapters .ph-mark')).toHaveCount(1);
  await page.keyboard.press('Escape');

  // ⌘⇧D moves the selection to Darlings: out of the chapter, not gone
  await body(page).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+Shift+d');
  await expect.poll(async () => (await bookOnServer(page)).chapters[0]).not.toContain('cyclone');
  await page.locator('.tab[data-tab="darlings"]').click();
  await expect(page.locator('#darlings-list .darling')).toHaveCount(1);
  await expect(page.locator('#darlings-list')).toContainText('The cyclone came in the night.');

  await page.locator('.tab[data-tab="notes"]').click();
  await page.locator('#aux-editor').click();
  await page.keyboard.type('Ask Ma about the radio.');
  await page.locator('.tab[data-tab="outline"]').click();
  await expect(page.locator('#aux-paper')).toBeVisible();
  await page.locator('.tab[data-tab="manuscript"]').click();
  await expect.poll(() => stored(`${id}/notes.html`)).toContain('Ask Ma about the radio.');
  expect(errors).toEqual([]);
});

test('the studio goes by its own name, and says it is built on NEO', async ({ page }) => {
  await expect(page).toHaveTitle('Red Pill, Blue Pill — Goldfish Studio');
  const about = await menu(page, ['More', 'About Goldfish Studio'], { open: true });
  const help = await page.locator('#gs-menu .nwm-top.open > .nwm-drop > .nwm-item > .nwm-label').allTextContents();
  expect(help).toEqual(expect.arrayContaining(['Options…', 'Goldfish Studio Shortcuts', 'About Goldfish Studio', 'Sign Out']));
  await about.click();
  await page.setViewportSize({ width: 375, height: 600 });
  const dialog = page.getByRole('dialog', { name: 'Goldfish Studio' });
  await expect(dialog).toContainText('Goldfish is a publishing system for writers');
  await expect(dialog).toContainText('Goldfish Studio is open source under the MIT license.');
  await expect(dialog).toContainText('The editor is powered by NEO, a writing app by Hugh Howey.');
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expect(dialog).not.toContainText('2.0.0');
  await expect(dialog.getByRole('link', { name: 'tveshaj.com' })).toHaveAttribute('href', 'https://tveshaj.com');
  const goldfishLicense = dialog.getByRole('button', { name: 'Goldfish license (MIT)' });
  await goldfishLicense.focus();
  await page.keyboard.press('Enter');
  const goldfishDialog = page.getByRole('dialog', { name: 'Goldfish license (MIT)' });
  await expect.poll(() => goldfishDialog.getByRole('region', { name: 'Goldfish license text' }).textContent()).toBe(readFileSync('LICENSE', 'utf8'));
  await page.keyboard.press('Escape');
  await expect(goldfishDialog).toHaveCount(0);
  await expect(goldfishLicense).toBeFocused();
  const license = dialog.getByRole('button', { name: 'NEO license (MIT)' });
  await license.focus();
  await page.keyboard.press('Enter');
  const licenseDialog = page.getByRole('dialog', { name: 'NEO license (MIT)' });
  await expect.poll(() => licenseDialog.getByRole('region', { name: 'NEO license text' }).textContent()).toBe(readFileSync('vendor/neo/LICENSE', 'utf8'));
  await page.keyboard.press('Escape');
  await expect(licenseDialog).toHaveCount(0);
  await expect(license).toBeFocused();
  await dialog.getByRole('button', { name: 'Back to writing' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(body(page)).toBeFocused();
  await page.keyboard.type(' And the morning followed.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('And the morning followed.');
  // the name changes in NEO's own words, never in a name the writer gave
  expect(await page.evaluate('[t("NEO is up to date"), t("Exported: {file}", { file: "NEO.epub" })]')).toEqual(['Goldfish Studio is up to date', 'Exported: NEO.epub']);
});
