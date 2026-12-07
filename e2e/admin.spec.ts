import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { E2E_PASSWORD } from './env';
import { bookOnServer, emptyLibrary, firstRun, menu, newArticle, openPublish, resetStudio, sayYes, signIn, tab, watch } from './helpers';

test.beforeEach(resetStudio);

const view = '#goldfish-view';

test('form section shortcuts stay in reach while Site General scrolls', async ({ page, browserName }) => {
  await signIn(page);
  await firstRun(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tab(page, 'Site', 'General');
  const scroller = page.locator('#bookshelf-view');
  const strip = page.getByRole('navigation', { name: 'On this page' });
  await expect(strip.getByRole('button')).toHaveCount(5);
  const shortcut = strip.getByRole('button').first();
  await expect(shortcut).toHaveCSS('font-size', '12px');
  await expect(page.locator('.sa-subtabs .gs-tab').first()).toHaveCSS('font-size', '13px');
  await expect(shortcut).toHaveCSS('border-top-width', '0px');

  for (const [width, height, zoom, light] of [[1280, 800, 1, false], [375, 700, 1.2, true]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(({ zoom, light }) => {
      document.documentElement.style.setProperty('--ui-zoom', String(zoom));
      document.body.classList.toggle('light', light);
    }, { zoom, light });
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight / 2; });
    await expect.poll(async () => {
      const bounds = await strip.boundingBox();
      const header = await page.locator('#goldfish-nav').boundingBox();
      return Math.abs(bounds!.y - (header!.y + header!.height));
    }).toBeLessThanOrEqual(2);

    if (width === 375) {
      expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      await strip.getByRole('button').first().focus();
      for (let i = 0; i < 4; i++) await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
      const last = strip.getByRole('button').last();
      await expect(last).toBeFocused();
      const visible = await last.evaluate((el) => {
        const button = el.getBoundingClientRect();
        const nav = el.parentElement!.getBoundingClientRect();
        return button.left >= nav.left && button.right <= nav.right;
      });
      expect(visible).toBe(true);
    }

    await strip.getByRole('button', { name: 'Search & sharing', exact: true }).click();
    const heading = page.locator('#sg-sharing h3');
    await expect.poll(async () => {
      const bar = await strip.boundingBox();
      const target = await heading.boundingBox();
      return target!.y - (bar!.y + bar!.height);
    }).toBeGreaterThanOrEqual(0);
    await expect(heading).toBeInViewport();

    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect.poll(async () => {
      const bounds = await strip.boundingBox();
      const header = await page.locator('#goldfish-nav').boundingBox();
      return Math.abs(bounds!.y - (header!.y + header!.height));
    }).toBeLessThanOrEqual(2);
    const title = page.locator('#sg-identity input[name="title"]');
    await title.focus();
    await expect.poll(async () => {
      const bar = await strip.boundingBox();
      const field = await title.boundingBox();
      return field!.y - (bar!.y + bar!.height);
    }).toBeGreaterThanOrEqual(0);
  }
  const title = page.locator('#sg-identity input[name="title"]');
  const original = await title.inputValue();
  await title.fill('Changed title');
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(title).toHaveValue(original);
  await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight / 2; });
  await expect(strip).toBeVisible();
  await strip.getByRole('button', { name: 'Search & sharing', exact: true }).click();
  await expect(page.locator('#sg-sharing h3')).toBeInViewport();
});

test('Studio Options section shortcuts stay in reach and jump to each group', async ({ page, browserName }) => {
  await signIn(page);
  await firstRun(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tab(page, 'Studio', 'Options');
  const strip = page.getByRole('navigation', { name: 'On this page' });
  const scroller = page.locator('#bookshelf-view');
  const groups = [
    ['Studio preferences', '#so-preferences'],
    ['Features', '#so-features'],
    ['Writing', '#so-writing'],
    ['Language and size', '#so-language'],
  ] as const;
  await expect(strip.getByRole('button')).toHaveText(groups.map(([name]) => name));

  for (const [width, height, zoom] of [[1280, 800, 1], [375, 700, 1.2], [375, 700, 0.9]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate((zoom) => document.documentElement.style.setProperty('--ui-zoom', String(zoom)), zoom);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight / 2; });
    await expect.poll(async () => {
      const bar = await strip.boundingBox();
      const header = await page.locator('#goldfish-nav').boundingBox();
      return Math.abs(bar!.y - (header!.y + header!.height));
    }).toBeLessThanOrEqual(2);

    if (width === 375) {
      await strip.getByRole('button').first().focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
      const last = strip.getByRole('button').last();
      await expect(last).toBeFocused();
      await expect.poll(() => last.evaluate((el) => {
        const button = el.getBoundingClientRect();
        const nav = el.parentElement!.getBoundingClientRect();
        return Math.max(nav.left - button.left, button.right - nav.right);
      })).toBeLessThanOrEqual(1);
    }

    for (const [name, id] of groups) {
      await strip.getByRole('button', { name, exact: true }).click();
      const heading = page.locator(`${id} h3`);
      await expect(heading).toBeInViewport();
      await expect.poll(async () => {
        const bar = await strip.boundingBox();
        const target = await heading.boundingBox();
        return target!.y - (bar!.y + bar!.height);
      }).toBeGreaterThanOrEqual(0);
    }
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const preference = page.getByRole('switch', { name: 'Enable dark mode' });
    await preference.focus();
    await expect.poll(async () => {
      const bar = await strip.boundingBox();
      const field = await preference.boundingBox();
      return field!.y - (bar!.y + bar!.height);
    }).toBeGreaterThanOrEqual(0);
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  }
});

test('Library header icons align with their labels', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await page.evaluate(() => document.fonts.ready);
  for (const id of ['import-btn', 'add-shelf-btn']) {
    const button = page.locator(`#${id}`);
    const bounds = await button.evaluate((element) => {
      const buttonRect = element.getBoundingClientRect();
      const spans = [...element.querySelectorAll('span')].map((span) => {
        const rect = span.getBoundingClientRect();
        return { left: rect.left - buttonRect.left, right: rect.right - buttonRect.left };
      });
      return { width: buttonRect.width, spans };
    });
    const screenshot = await button.screenshot();
    const centers = await page.evaluate(async ({ image, bounds }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${image}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const pixels = ctx.getImageData(0, 0, img.width, img.height).data;
      const scale = img.width / bounds.width;
      return bounds.spans.map(({ left, right }) => {
        let min = img.height, max = -1;
        for (let y = Math.ceil(2 * scale); y < img.height - 2 * scale; y++) {
          for (let x = Math.ceil(left * scale); x < Math.floor(right * scale); x++) {
            const i = (y * img.width + x) * 4;
            if (pixels[i] > 120 && pixels[i + 1] > 120 && pixels[i + 2] > 120) {
              min = Math.min(min, y);
              max = Math.max(max, y);
            }
          }
        }
        return max < 0 ? null : (min + max) / (2 * scale);
      });
    }, { image: screenshot.toString('base64'), bounds });
    expect(centers[0]).not.toBeNull();
    expect(centers[1]).not.toBeNull();
    expect(Math.abs(centers[0]! - centers[1]!)).toBeLessThanOrEqual(2);
  }
});

test('studio and editor publish icons use Lucide in both entry contexts', async ({ page }) => {
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  const mask = (selector: string, pseudo?: string) =>
    page.locator(selector).first().evaluate((element, p) => getComputedStyle(element, p).maskImage, pseudo);
  for (const [selector, icon] of [
    ['#import-btn > span:first-child', 'download'],
    ['#add-shelf-btn > span:first-child', 'plus'],
    ['#shelves .shelf-grip', 'grip-vertical'],
    ['#shelves .new-book', 'plus'],
  ]) {
    await expect.poll(() => mask(selector, '::before')).toContain(`/studio/icons/${icon}.svg`);
  }
  await expect(page.getByRole('link', { name: 'View site' })).toHaveAttribute('target', '_blank');
  await expect(page.locator('#goldfish-nav .gs-out--icon')).toHaveAttribute('aria-hidden', 'true');
  await expect.poll(() => mask('#goldfish-nav .gs-out--icon')).toContain('/studio/icons/external-link.svg');
  expect((await page.request.get('/studio/icons/external-link.svg')).ok()).toBe(true);
  await page.emulateMedia({ forcedColors: 'active' });
  if (await page.evaluate(() => CSS.supports('forced-color-adjust', 'none'))) {
    await expect(page.locator('#goldfish-nav .gs-out--icon')).toHaveCSS('forced-color-adjust', 'none');
  }
  await page.emulateMedia({ forcedColors: 'none' });

  await tab(page, 'Site', 'Home page');
  await expect.poll(() => mask('.hb-add-open', '::before')).toContain('plus.svg');
  await expect.poll(() => mask('.hb-row .gs-i-down', '::before')).toContain('arrow-down.svg');
  await expect(page.getByRole('button', { name: 'Move Hero down' })).toBeVisible();
  await tab(page, 'Library');
  await newArticle(page, 'Icon boundary');
  await page.keyboard.type('The story begins.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The story begins.');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');
  await expect(panel.getByRole('button', { name: 'Add a category' })).toBeVisible();
  await panel.getByLabel('Tags', { exact: true }).fill('Test');
  await panel.getByLabel('Tags', { exact: true }).press('Enter');
  const editorMask = await mask('#goldfish-publish .pm-chip-x', '::before');
  expect(editorMask).toContain('/studio/icons/x.svg');
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');
  await expect.poll(() => mask('#goldfish-publish .sp-view .gs-out')).toContain('square-arrow-up-right-exit.svg');
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => mask('#gs-menu .nwm-live .nwm-out')).toContain('/studio/icons/external-link.svg');
  await expect(page.locator('#gs-menu .nwm-live .nwm-out')).toHaveAttribute('aria-hidden', 'true');
  await page.evaluate('backToShelf()');

  await tab(page, 'Site', 'Content');
  await page.locator(`${view} .sp-item`).click();
  await expect(panel.getByRole('button', { name: 'Add a category' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Remove the tag Test' })).toBeVisible();
  await expect.poll(() => mask('#goldfish-publish .pm-chip-x', '::before')).toContain('/studio/icons/x.svg');
  await expect.poll(() => mask('#goldfish-publish .sp-view .gs-out')).toContain('square-arrow-up-right-exit.svg');
});

test('the shelf has its own way around, and a reload stays where it was', async ({ page }) => {
  const errors = watch(page);
  await signIn(page);
  await firstRun(page);
  await expect(page.locator('#goldfish-nav a[aria-current]')).toHaveText('Library');
  await expect(page.locator('#shelves')).toBeVisible();
  await expect(page.locator(view)).toBeHidden();

  await tab(page, 'Site');
  await expect(page.locator(`${view} h2`)).toHaveText('Site');
  await expect(page.locator('#shelves')).toBeHidden();
  await expect(page.locator('#shelf-header')).toBeHidden();
  // Site and Studio keep one thing in view at a time, each at an address of its own; Site opens on Analytics
  await expect(page.locator('.sa-subtabs a')).toHaveText(['Analytics', 'Content', 'Home page', 'Theme', 'Redirects', 'General']);
  await expect(page.locator('.sa-subtabs a[aria-current]')).toHaveText('Analytics');
  await expect(page).toHaveURL(/#site\/analytics$/);
  await tab(page, 'Site', 'Content');
  await expect(page).toHaveURL(/#site\/content$/);
  await expect(page.locator(`${view} h3`)).toHaveText(['On the site', 'Feeds']);
  await tab(page, 'Site', 'General');
  const general = ['Identity', 'Search & sharing', 'Links', 'Search engines and AI', 'Analytics'];
  await expect(page.locator(`${view} h3`)).toHaveText(general);
  await page.reload();
  await expect(page.locator(`${view} h3`)).toHaveText(general);
  await expect(page.locator('.sa-subtabs a[aria-current]')).toHaveText('General');
  await expect(page.locator('#goldfish-nav a[aria-current]')).toHaveText('Site');

  await tab(page, 'Studio');
  await expect(page.locator(`${view} h2`)).toHaveText('Studio');
  await expect(page.locator('.sa-subtabs a')).toHaveText(['Profile', 'Connected apps', 'Narration', 'Backups', 'Options', 'Shortcuts', 'About']);
  await expect(page.locator(`${view} h3`)).toHaveText(['Your details', 'Password']);
  await tab(page, 'Studio', 'About');
  await expect(page.locator(`${view} h3`)).toHaveText(['Goldfish Studio']);
  await page.goBack();
  await expect(page.locator(`${view} h3`)).toHaveText(['Your details', 'Password']);
  await page.goBack();
  await expect(page.locator(`${view} h2`)).toHaveText('Site');
  await tab(page, 'Library');
  await expect(page.locator('#shelves')).toBeVisible();
  // the Trash is a room of the Library
  await page.locator('#goldfish-trash-link').click();
  await expect(page.locator(`${view} h2`)).toHaveText('Trash');
  await expect(page.locator('#goldfish-nav a[aria-current]')).toHaveText('Library');
  expect(errors).toEqual([]);
});

test('Studio About presents Goldfish and opens the complete license', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await tab(page, 'Studio', 'About');
  const about = page.locator('.sa-about');
  await expect(page.locator(`${view} h3`)).toHaveText('Goldfish Studio');
  await expect(about.locator('.sa-about-logo .gs-logo-on-dark')).toBeVisible();
  await expect(about.locator('.sa-about-logo')).toHaveAttribute('aria-hidden', 'true');
  await expect(about.locator('h4')).toHaveText(['License', 'Credits']);
  await expect(about).toContainText('Goldfish is a publishing system for writers');
  await expect(about).toContainText('Goldfish Studio is open source under the MIT license.');
  await expect(about).toContainText('The editor is powered by NEO, a writing app by Hugh Howey.');
  await expect(about).not.toContainText('2.0.0');
  await expect(about.getByRole('link', { name: 'tveshaj.com' })).toHaveAttribute('href', 'https://tveshaj.com');
  await expect(about.getByRole('button', { name: 'About Goldfish Studio' })).toHaveCount(0);
  const license = about.getByRole('button', { name: 'NEO license (MIT)' });
  await page.setViewportSize({ width: 375, height: 812 });
  const bounds = await about.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(375);
  const goldfishLicense = about.getByRole('button', { name: 'Goldfish license (MIT)' });
  await goldfishLicense.focus();
  await page.keyboard.press('Enter');
  const goldfishDialog = page.getByRole('dialog', { name: 'Goldfish license (MIT)' });
  await expect.poll(() => goldfishDialog.getByRole('region', { name: 'Goldfish license text' }).textContent()).toBe(readFileSync('LICENSE', 'utf8'));
  await expect(goldfishDialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(goldfishDialog).toHaveCount(0);
  await expect(goldfishLicense).toBeFocused();
  await license.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'NEO license (MIT)' });
  const licenseText = dialog.getByRole('region', { name: 'NEO license text' });
  await expect.poll(() => licenseText.textContent()).toBe(readFileSync('vendor/neo/LICENSE', 'utf8'));
  expect(await licenseText.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(license).toBeFocused();

  await page.route('**/NEO-LICENSE.txt', (route) => route.fulfill({ status: 503 }));
  await license.click();
  await expect(dialog.getByRole('status')).toHaveText('Could not load the license: The server answered 503');
  await dialog.getByRole('button', { name: 'Close' }).click();
});

test('Studio → Options keeps changes in the page until saved, and resets to the defaults', async ({ page }) => {
  const errors = watch(page);
  await signIn(page);
  await firstRun(page);
  // the old address lands on the new tab
  await page.goto('/studio/#settings/writing');
  await expect(page.locator('.sa-subtabs a[aria-current]')).toHaveText('Options');
  await expect(page).toHaveURL(/#studio\/options$/);
  await expect(page.locator(`${view} h3`)).toHaveText(['Studio preferences', 'Features', 'Writing', 'Language and size']);
  const said = page.locator('.sg-said');
  const save = page.getByRole('button', { name: 'Save changes' });
  const reset = page.getByRole('button', { name: 'Reset to defaults' });
  const cards = page.getByRole('switch', { name: 'Outline cards' });
  const titles = page.getByRole('switch', { name: 'Chapter titles only' });
  const size = page.locator('.so-zoom');
  await expect(said).toHaveText('All changes saved.');
  await expect(save).toBeDisabled();
  await expect(reset).toBeDisabled();
  await expect(page.locator('[name="feature:covers"]')).toHaveCount(0);
  await expect(cards).toHaveAccessibleDescription('The outline as index cards, loose cards, and the cards beside the page.');

  // nothing reaches the editor until Save changes
  await cards.check();
  const opens = page.getByRole('group', { name: 'A new book or article opens to' });
  await expect(opens.getByRole('radio', { name: 'A blank page' })).toBeChecked();
  await opens.getByRole('radio', { name: 'The outline' }).check();
  await expect(titles).toBeHidden();
  await page.getByRole('switch', { name: 'More exports' }).check();
  await expect(titles).toBeVisible();
  await page.getByRole('button', { name: 'Larger' }).click();
  await page.getByRole('button', { name: 'Larger' }).click();
  await expect(size).toHaveText('120%');
  await expect(said).toHaveText('Unsaved changes. The editor works as before until you save.');
  expect(await page.evaluate('featureOn("cards")')).toBe(false);

  // leaving asks, and staying keeps the changes
  await page.locator('.sa-subtabs a', { hasText: 'Profile' }).click();
  await expect(page.locator('.gs-dialog')).toContainText('Your changes to Studio → Options have not been saved');
  await page.getByRole('button', { name: 'Stay' }).click();
  await expect(page.locator('.sa-subtabs a[aria-current]')).toHaveText('Options');
  await expect(cards).toBeChecked();

  await save.click();
  await expect(said).toHaveText('Saved. Every book follows these options now.');
  expect(await page.evaluate('[featureOn("cards"), featureOn("exports"), library.uiZoom, library.writingStyle]')).toEqual([true, true, 1.2, 'plotter']);
  await page.reload();
  await expect(cards).toBeChecked();
  await expect(size).toHaveText('120%');

  // Turn all on and Discard
  await page.getByRole('button', { name: 'Turn all on' }).click();
  await expect(page.getByRole('switch', { name: 'Vim keys' })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Turn all off' })).toBeVisible();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(said).toHaveText('Changes discarded.');
  await expect(page.getByRole('switch', { name: 'Vim keys' })).not.toBeChecked();

  // the defaults leave the languages alone
  const spell = page.getByRole('combobox', { name: 'Spellcheck language' });
  const language = await spell.inputValue();
  await reset.click();
  await expect(cards).not.toBeChecked();
  await expect(size).toHaveText('100%');
  await expect(page.getByRole('radio', { name: 'A blank page' })).toBeChecked();
  await expect(spell).toHaveValue(language);
  await save.click();
  await expect(said).toHaveText('Saved. Every book follows these options now.');
  expect(await page.evaluate('[featureOn("cards"), library.uiZoom]')).toEqual([false, 1]);
  await expect(reset).toBeDisabled();
  expect(errors).toEqual([]);
});

test('studio appearance is saved per browser across setup, sign-in and the editor, with separate page overrides and site themes', async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/install');
  await expect(page.locator('.gs-install')).toHaveClass(/gs-login--dark/);
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(25, 25, 25)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#191919');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(25, 25, 25)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await context.addCookies([{ name: 'goldfish_studio_appearance', value: 'light', url: page.url() }]);
  await page.reload();
  await expect(page.locator('.gs-install')).toHaveClass(/gs-login--light/);
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(239, 237, 232)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#efede8');
  await context.clearCookies({ name: 'goldfish_studio_appearance' });

  await signIn(page);
  await firstRun(page);
  const site = await context.newPage();
  await site.goto('/');
  const siteBackground = await site.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
  await tab(page, 'Studio', 'Options');
  const dark = page.getByRole('switch', { name: 'Enable dark mode' });
  const save = page.getByRole('button', { name: 'Save changes' });
  await expect(dark).toBeChecked();
  await expect(dark).toHaveAccessibleDescription('Applies throughout the studio, including the writing page and sign-in. The editor’s Page menu can change the writing page afterward.');
  await dark.focus();
  await page.keyboard.press('Space');
  await expect(dark).not.toBeChecked();
  await expect(page.locator('body')).not.toHaveClass(/light/);
  await page.locator('.sa-subtabs a', { hasText: 'Profile' }).click();
  await expect(page.locator('.gs-dialog')).toContainText('Your changes to Studio → Options have not been saved');
  await page.getByRole('button', { name: 'Stay' }).click();
  await expect(dark).not.toBeChecked();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(dark).toBeChecked();
  await dark.uncheck();
  await save.click();
  await expect(page.locator('body')).toHaveClass(/light/);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#efede8');
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'light');
  await page.reload();
  await expect(dark).not.toBeChecked();
  await expect(page.locator('body')).toHaveClass(/light/);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('body')).toHaveClass(/light/);
  const studioHtml = await (await page.request.get('/studio/')).text();
  expect(studioHtml).toContain('studio/appearance.js');
  // (the build adds ?v=<hash> to each file's address)
  expect(studioHtml).toContain('href="styles.css?v=');
  expect(studioHtml.indexOf('studio/appearance.js')).toBeLessThan(studioHtml.indexOf('href="styles.css?v='));
  await site.reload();
  await expect(site.locator('body')).toHaveCSS('background-color', siteBackground);
  await site.close();

  await tab(page, 'Library');
  await newArticle(page, 'Room and page');
  const paper = () => page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--paper').trim());
  await menu(page, ['View', 'Page', 'Paper']);
  const lightPaper = await paper();
  await menu(page, ['View', 'Page', 'Night']);
  await expect.poll(paper).not.toBe(lightPaper);
  await expect(page.locator('body')).toHaveClass(/light/);
  await menu(page, ['View', 'Page', 'Light']);
  await expect.poll(paper).toBe(lightPaper);
  await expect(page.locator('body')).toHaveClass(/light/);
  await menu(page, ['More', 'Options…']);
  await expect(page.locator('.options-modal')).not.toContainText('Studio preferences');
  await expect(page.locator('.options-modal').getByRole('switch', { name: 'Enable dark mode' })).toHaveCount(0);
  await page.locator('.options-modal .m-ok').click();
  await page.locator('#back-to-shelf').click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.locator('.gs-login')).toHaveClass(/gs-login--light/);
  await expect(page.locator('.gs-login h1 img')).toHaveAttribute('src', '/brand/goldfish-logo-on-light.svg');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(239, 237, 232)');
  await signIn(page);
  await tab(page, 'Studio', 'Options');
  await expect(dark).not.toBeChecked();
  const barLogo = (room: string) => page.locator(`#goldfish-nav .sn-logo .gs-logo-on-${room}`);
  await expect(page.locator('#goldfish-nav .sn-logo')).toHaveAccessibleName('Goldfish Studio');
  await expect(barLogo('light')).toBeVisible();
  await expect(barLogo('dark')).toBeHidden();
  await page.getByRole('button', { name: 'Reset to defaults' }).click();
  await expect(dark).toBeChecked();
  await expect(page.locator('body')).toHaveClass(/light/);
  await save.click();
  await expect(page.locator('body')).not.toHaveClass(/light/);
  await expect(barLogo('dark')).toBeVisible();
  await expect(barLogo('light')).toBeHidden();
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('body')).not.toHaveClass(/light/);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#191919');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('.gs-login')).toHaveClass(/gs-login--dark/);
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(25, 25, 25)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(25, 25, 25)');
  await signIn(page);
  await tab(page, 'Studio', 'Options');
  await expect(dark).toBeChecked();
  await expect(page.locator('body')).not.toHaveClass(/light/);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('body')).not.toHaveClass(/light/);
  await page.reload();
  await expect(dark).toBeChecked();
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('.gs-login')).toHaveClass(/gs-login--dark/);
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(25, 25, 25)');
});

test('Studio Shortcuts section jumps stay in reach', async ({ page, browserName }) => {
  await signIn(page);
  await firstRun(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tab(page, 'Studio', 'Shortcuts');
  const strip = page.getByRole('navigation', { name: 'On this page' });
  const groups = page.locator('.ss-group');
  const scroller = page.locator('#bookshelf-view');
  const names = ['Writing', 'Formatting', 'Outline', 'Editing', 'App & files', 'View & window'];
  await expect(strip.getByRole('button')).toHaveText(names);

  for (const [width, height] of [[1280, 800], [375, 700]] as const) {
    await page.setViewportSize({ width, height });
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight / 2; });
    await expect.poll(async () => {
      const bar = await strip.boundingBox();
      const header = await page.locator('#goldfish-nav').boundingBox();
      return Math.abs(bar!.y - (header!.y + header!.height));
    }).toBeLessThanOrEqual(2);
    if (width === 375) {
      expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      await strip.getByRole('button').first().focus();
      for (let i = 1; i < names.length; i++) await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
      const last = strip.getByRole('button').last();
      await expect(last).toBeFocused();
      await expect.poll(() => last.evaluate((el) => {
        const bounds = el.getBoundingClientRect();
        const nav = el.parentElement!.getBoundingClientRect();
        return Math.max(nav.left - bounds.left, bounds.right - nav.right);
      })).toBeLessThanOrEqual(1);
    }
    for (const [i, name] of names.entries()) {
      await strip.getByRole('button', { name, exact: true }).click();
      const heading = groups.nth(i).locator('h3');
      await expect(heading).toBeInViewport();
      await expect.poll(async () => {
        const bar = await strip.boundingBox();
        const target = await heading.boundingBox();
        return target!.y - (bar!.y + bar!.height);
      }).toBeGreaterThanOrEqual(0);
    }
  }
});

test('Studio → Shortcuts lists the editor’s keys for the features that are on', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await tab(page, 'Studio', 'Shortcuts');
  const groups = page.locator('.ss-group h3');
  await expect(groups).toHaveText(['Writing', 'Formatting', 'Outline', 'Editing', 'App & files', 'View & window']);
  const typewriter = page.locator('.ss-row').filter({ hasText: 'Toggle typewriter scrolling' });
  // the keys as NEO shows them, with their spoken names for screen readers
  const keys = await page.evaluate(async () => (await (window as any).Studio.shortcuts()).sections
    .flatMap((s: any) => s.rows).find((r: any) => r.label === 'Toggle typewriter scrolling').keys);
  expect(keys.length).toBeGreaterThan(0);
  await expect(typewriter.locator('.gs-kbd')).toHaveText(keys.map((k: any) => k.shown));
  await expect(typewriter.locator('.visually-hidden')).toHaveText(keys.map((k: any) => k.name));
  await expect(page.locator('.ss-row', { hasText: 'Add a footnote' })).toHaveCount(0);

  await tab(page, 'Studio', 'Options');
  await page.getByRole('switch', { name: 'Footnotes' }).check();
  await page.getByRole('switch', { name: 'Vim keys' }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await tab(page, 'Studio', 'Shortcuts');
  await expect(page.locator('.ss-row', { hasText: 'Add a footnote' })).toHaveCount(1);
  await expect(groups.last()).toHaveText('Vim keys');
  const jump = page.getByRole('navigation', { name: 'On this page' });
  await expect(jump.getByRole('button').last()).toHaveText('Vim keys');
  await jump.getByRole('button', { name: 'Vim keys' }).click();
  await expect(groups.last()).toBeInViewport();

  // the key shows the same reference over the page, in the studio's look
  await page.keyboard.press('ControlOrMeta+/');
  const sheet = page.locator('#keyboard-shortcuts');
  await expect(sheet.locator('.shortcuts-modal')).toBeVisible();
  const look = await sheet.locator('.shortcut-row kbd').first().evaluate((k) => {
    const probe = document.body.appendChild(document.createElement('kbd'));
    probe.className = 'gs-kbd';
    const a = getComputedStyle(k), b = getComputedStyle(probe);
    const same = ['backgroundColor', 'borderTopColor', 'borderRadius', 'height'].every((p) => a[p as 'height'] === b[p as 'height']);
    probe.remove();
    return same;
  });
  expect(look).toBe(true);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
});

test('the Site tab shows what readers can see, and names the site', async ({ page, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'On Leaving');
  await page.keyboard.type('The house was quiet when I left it.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The house was quiet');
  await page.evaluate('backToShelf()');

  await tab(page, 'Site', 'Content');
  const row = page.locator(`${view} .sp-item`);
  await expect(row).toHaveCount(1);
  await expect(row.locator('.sp-item-title')).toHaveText('On Leaving');
  await expect(row.locator('.sp-state')).toHaveText('Not published');
  // a row opens the Publish panel, and the list says what came of it
  await row.click();
  const panel = page.locator('#goldfish-publish');
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator(`${view} h2`)).toHaveText('Site');
  await expect(row.locator('.sp-state')).toHaveText('Public');

  await tab(page, 'Site', 'General');
  const form = page.locator('.sa-identity');
  const save = page.getByRole('button', { name: 'Save changes' });
  await expect(form.locator('[name="title"]')).toHaveValue('Amrita Panda');
  await expect(save).toBeDisabled();
  await form.locator('[name="title"]').fill('Amrita Writes');
  await page.locator('.sa-site-picture [name="description"]').fill('Stories from Odisha.');
  await save.click();
  await expect(page.locator('.sg-said')).toHaveText('Saved. The site shows it now.');
  const home = await (await request.get('/')).text();
  expect(home).toContain('Amrita Writes</h1>');
  expect(home).toContain('Stories from Odisha.');
  expect(await (await request.get('/feed.xml')).text()).toContain('<title>Amrita Writes</title>');
  expect(await (await request.get('/articles/on-leaving')).text()).toContain('<title>On Leaving — Amrita Writes</title>');

  const origin = new URL(page.url()).origin;
  expect((await page.request.post('/api/gf-studio/site', { headers: { origin }, data: { title: ' ', description: '' } })).status()).toBe(400);
  expect((await request.get('/api/gf-studio/site')).status()).toBe(401);
  expect((await request.post('/api/gf-studio/site', { headers: { origin }, data: { title: 'x', description: '' } })).status()).toBe(401);
  expect(errors).toEqual([]);
});

test('the password changes in Profile, and signs out everywhere else', async ({ page, browser, request }) => {
  const fresh = 'a-new-password-2026';
  await signIn(page);
  await firstRun(page);
  const other = await browser.newContext();
  const elsewhere = await other.newPage();
  await signIn(elsewhere);

  await tab(page, 'Studio');
  const form = page.locator('.sa-password');
  const fill = async (current: string, next: string, again: string) => {
    await form.locator('[name="current"]').fill(current);
    await form.locator('[name="next"]').fill(next);
    await form.locator('[name="again"]').fill(again);
    await form.getByRole('button', { name: 'Change password' }).click();
  };
  await fill(E2E_PASSWORD, 'short', 'short');
  await expect(form.locator('.sa-status')).toContainText('10 characters or more');
  await fill(E2E_PASSWORD, fresh, fresh + '!');
  await expect(form.locator('.sa-status')).toContainText('not the same');
  await fill('not the password', fresh, fresh);
  await expect(form.locator('.sa-status')).toHaveText('The current password is not right');
  await fill(E2E_PASSWORD, fresh, fresh);
  await expect(form.locator('.sa-status')).toContainText('Password changed.');

  // this tab carries on; the other is signed out
  expect((await page.request.get('/api/gf-studio/publish')).status()).toBe(200);
  await expect.poll(async () => (await elsewhere.request.get('/api/gf-studio/publish')).status(), { timeout: 20_000 }).toBe(401);
  const origin = new URL(page.url()).origin;
  expect((await request.post('/api/gf-studio/account/password', { headers: { origin }, data: { current: fresh, next: 'another-one-2026' } })).status()).toBe(401);

  // at the door: the old password no longer opens it, the new one does
  await elsewhere.goto('/login?next=%2Fstudio%2F');
  await elsewhere.getByLabel('Username').fill('writer');
  await elsewhere.getByLabel('Password').fill(E2E_PASSWORD);
  await elsewhere.getByRole('button', { name: 'Sign in' }).click();
  await expect(elsewhere.locator('p.error')).toHaveText('That username or password is not right.');
  await signIn(elsewhere, fresh);
  await other.close();
  // (the next test signs in with the first password again)
  await emptyLibrary();
});

test('Profile saves account details and a changed username signs in immediately', async ({ page, browser }) => {
  await signIn(page);
  await firstRun(page);
  await tab(page, 'Studio', 'Profile');
  const profileGroups = page.locator('.sa-profile-layout > .sg-group');
  await expect(profileGroups).toHaveCount(2);
  const aboutBox = await profileGroups.first().locator('.sg-about').boundingBox();
  const fieldsBox = await profileGroups.first().locator('.sg-fields').boundingBox();
  expect(aboutBox).not.toBeNull();
  expect(fieldsBox).not.toBeNull();
  if (aboutBox && fieldsBox) expect(fieldsBox.x).toBeGreaterThan(aboutBox.x + aboutBox.width);

  await page.setViewportSize({ width: 800, height: 900 });
  const narrowAboutBox = await profileGroups.first().locator('.sg-about').boundingBox();
  const narrowFieldsBox = await profileGroups.first().locator('.sg-fields').boundingBox();
  expect(narrowAboutBox).not.toBeNull();
  expect(narrowFieldsBox).not.toBeNull();
  if (narrowAboutBox && narrowFieldsBox) {
    expect(narrowFieldsBox.y).toBeGreaterThanOrEqual(narrowAboutBox.y + narrowAboutBox.height);
  }

  const form = page.locator('.sa-profile');
  await expect(form.locator('.sa-status')).toHaveText('');
  await form.getByLabel('Name', { exact: true }).fill('Amrita Writes');
  await form.getByLabel('Username').fill('NewWriter');
  await form.getByRole('button', { name: 'Save profile' }).click();
  await expect(form.locator('.sa-status')).toHaveText('Profile saved.');
  await page.reload();
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Amrita Writes');
  await expect(form.getByLabel('Username')).toHaveValue('newwriter');

  const other = await browser.newContext();
  const elsewhere = await other.newPage();
  await signIn(elsewhere, E2E_PASSWORD, 'NewWriter');
  await expect(elsewhere).toHaveURL(/\/studio\/$/);
  await other.close();
});
