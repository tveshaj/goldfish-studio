import { expect, test, type Locator, type Page } from '@playwright/test';
import { askMe, body, bookOnServer, confirmBox, firstRun, newBook, newArticle, openPublish, published, resetStudio, sayYes, signIn, stored, storedPaths, tab, watch } from './helpers';

test.beforeEach(resetStudio);

const panel = (page: Page) => page.locator('#goldfish-publish');
const row = (page: Page, name: string) => panel(page).locator('.sp-row').filter({ hasText: name });
const closePanel = async (page: Page) => {
  await panel(page).getByRole('button', { name: 'Close' }).click();
  await expect(panel(page)).toHaveCount(0);
};
const caretAtEndOf = (target: Locator) => target.evaluate((el: HTMLElement) => {
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
});
const caretToEnd = (page: Page, n = 0) => caretAtEndOf(body(page, n));

test('publish details section shortcuts stay in reach while scrolling', async ({ page, browserName }) => {
  await signIn(page);
  await firstRun(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const kind of ['book', 'article'] as const) {
    await page.setViewportSize({ width: 1280, height: 800 });
    if (kind === 'book') await newBook(page, 'Sticky book');
    else await newArticle(page, 'Sticky article');
    await openPublish(page);
    const scroller = panel(page).locator('.sp-main');
    const strip = panel(page).getByRole('navigation', { name: 'Parts of the details' });
    await expect(strip.getByRole('button')).toHaveCount(5);
    await expect(strip.getByRole('button').first()).toHaveCSS('font-size', '12px');
    await expect(strip.getByRole('button').first()).toHaveCSS('border-top-width', '0px');

    for (const [width, height, light] of [[1280, 800, false], [375, 700, true]] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate((light) => document.body.classList.toggle('light', light), light);
      await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight / 2; });
      await expect.poll(async () => {
        const bounds = await strip.boundingBox();
        const main = await scroller.boundingBox();
        return Math.abs(bounds!.y - main!.y);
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
      await strip.getByRole('button', { name: 'Address', exact: true }).click();
      const heading = panel(page).locator('#sp-g-address h3');
      await expect.poll(async () => {
        const bar = await strip.boundingBox();
        const target = await heading.boundingBox();
        return target!.y - (bar!.y + bar!.height);
      }).toBeGreaterThanOrEqual(0);
      await expect(heading).toBeInViewport();

      await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await expect.poll(async () => {
        const bounds = await strip.boundingBox();
        const main = await scroller.boundingBox();
        return Math.abs(bounds!.y - main!.y);
      }).toBeLessThanOrEqual(2);
      const summary = panel(page).getByRole('textbox', { name: 'Summary' });
      await summary.focus();
      await expect.poll(async () => {
        const bar = await strip.boundingBox();
        const field = await summary.boundingBox();
        return field!.y - (bar!.y + bar!.height);
      }).toBeGreaterThanOrEqual(0);
    }
    await closePanel(page);
    await page.evaluate('backToShelf()');
    await expect(page.locator('#shelves')).toBeVisible();
  }
});

test('an article is a draft until it is published, and its changes wait to be published too', async ({ page, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'On Leaving');
  await page.keyboard.type('The house was quiet when I left it.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The house was quiet');

  // written, saved, and not on the site
  expect((await request.get('/articles/on-leaving')).status()).toBe(404);
  expect(await published()).toEqual([]);

  await openPublish(page);
  // Details first, as for a book; the article is one place to go, with nothing to tick
  await expect(row(page, 'Details').locator('.sp-row-name')).toHaveAttribute('aria-current', 'page');
  await expect(panel(page).locator('.sp-side input[type="checkbox"]')).toHaveCount(0);
  await expect(panel(page).locator('.sp-list-head')).toHaveCount(0);
  await expect(row(page, 'Article').locator('.sp-state')).toHaveText('Not published');
  // its text goes with Publish; details typed can be kept without it
  await expect(panel(page).locator('.sp-summary')).toHaveText('The article and its details go public');
  await expect(panel(page).locator('.sp-details-only')).toHaveCount(0);
  await panel(page).getByRole('textbox', { name: 'Summary' }).fill('Leaving a house.');
  await panel(page).getByRole('button', { name: 'Save details' }).click();
  await expect(panel(page).locator('.sp-summary')).toHaveText('Details saved.');
  expect(await published()).toEqual([]);
  await expect(row(page, 'Article').locator('.sp-state')).toHaveText('Not published');
  await row(page, 'Article').locator('.sp-row-name').click();
  await expect(panel(page).locator('.sp-doc-head h3')).toHaveText('Article');
  await expect(panel(page).locator('.sp-doc')).toContainText('The house was quiet when I left it.');
  await expect(panel(page).locator('.sp-go')).toHaveText('Publish');
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');
  await expect(row(page, 'Article').locator('.sp-state')).toHaveText('Published');

  let res = await request.get('/articles/on-leaving');
  expect(res.status()).toBe(200);
  expect(await res.text()).toContain('The house was quiet when I left it.');
  await closePanel(page);

  // more words are the draft's alone
  await caretToEnd(page);
  await page.keyboard.type(' Nobody waved.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Nobody waved.');
  res = await request.get('/articles/on-leaving');
  expect(await res.text()).not.toContain('Nobody waved.');

  await openPublish(page);
  await expect(row(page, 'Article').locator('.sp-state')).toHaveText('Changed');
  await expect(panel(page).locator('.sp-summary')).toHaveText('The changes to the article go public');
  await row(page, 'Article').locator('.sp-row-name').click();
  await expect(panel(page).locator('.sp-doc ins')).toContainText('Nobody waved.');
  await expect(panel(page).locator('.sp-doc-head .sp-hint')).toContainText('2 words added');
  await expect(panel(page).locator('.sp-go')).toHaveText('Publish changes');
  await panel(page).locator('.sp-go').click();
  await expect(row(page, 'Article').locator('.sp-state')).toHaveText('Published');
  expect(await (await request.get('/articles/on-leaving')).text()).toContain('Nobody waved.');
  expect((await published())[0].revision).toBe(2);

  // and it comes off the site without the draft being touched
  await panel(page).getByRole('button', { name: 'Unpublish' }).click();
  await expect(panel(page).locator('.sp-summary')).toHaveText('Taken off the site.');
  expect((await request.get('/articles/on-leaving')).status()).toBe(404);
  await closePanel(page);
  await expect(body(page)).toContainText('Nobody waved.');
  expect(errors).toEqual([]);
});

test('reading navigation stays accessible and shares the public article', async ({ page, browser }) => {
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'On Leaving');
  await page.keyboard.type('The house was quiet.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The house was quiet.');
  const { id } = await bookOnServer(page);
  const preview = await page.context().newPage();
  await preview.goto(`/preview/${id}`);
  await expect(preview.locator('.reading-header').getByRole('button', { name: /share/i })).toHaveCount(0);
  await openPublish(page);
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');
  await preview.reload();
  await preview.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('Denied')) } });
  });
  await preview.getByRole('button', { name: 'Share published page' }).click();
  await expect(preview.getByRole('textbox', { name: 'Public link' })).toHaveValue(`${new URL(preview.url()).origin}/articles/on-leaving`);
  await preview.close();

  const home = await (await page.request.get('/api/gf-studio/site/home')).json();
  const sections: { type: string; data: Record<string, unknown> }[] = home.result.sections;
  const hero = sections.find((section) => section.type === 'hero')!;
  hero.data.buttonLabel = 'A rather long invitation to keep reading';
  hero.data.buttonLink = '/#writing';
  const origin = new URL(page.url()).origin;
  expect((await page.request.post('/api/gf-studio/site/home', { headers: { origin }, data: { sections } })).ok()).toBe(true);
  expect((await page.request.post('/api/gf-studio/site/home/publish', { headers: { origin } })).ok()).toBe(true);

  const reader = await page.context().newPage();
  await reader.setViewportSize({ width: 375, height: 700 });
  await reader.goto('/articles/on-leaving');
  const header = reader.locator('.reading-header');
  await expect(reader.locator('.site-footer').getByRole('link', { name: 'Studio' })).toHaveCount(0);
  await expect(header.getByRole('link', { name: 'Amrita Panda' })).toHaveAttribute('href', '/');
  await expect(header.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  await expect(header.getByRole('button', { name: 'Menu' })).toHaveCount(0);
  await expect(header.getByRole('link', { name: 'A rather long invitation to keep reading' })).toHaveAttribute('href', '/#writing');
  await expect(header.getByRole('link', { name: 'A rather long invitation to keep reading' })).toBeVisible();
  for (const name of ['arrow-left', 'share']) {
    expect((await reader.request.get(`/studio/icons/${name}.svg`)).status()).toBe(200);
  }
  for (const control of [header.getByRole('link', { name: 'Back to home' }), header.getByRole('button', { name: 'Share' })]) {
    await expect(control.locator('.reading-icon')).toHaveAttribute('aria-hidden', 'true');
    expect((await control.boundingBox())!.width).toBeGreaterThanOrEqual(44);
    await expect(control.locator('.reading-icon')).toHaveCSS('mask-image', /studio\/icons\/.+\.svg/);
  }
  expect(await reader.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await header.locator('.reading-site-name').evaluate((el) => { el.textContent = 'A publication with an exceptionally long name for readers everywhere'; });
  expect(await reader.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const positions = await header.locator('.reading-header-row > *').evaluateAll((els) => els.map((el) => {
    const box = el.getBoundingClientRect();
    return { left: box.left, right: box.right };
  }));
  expect(positions[0].right).toBeLessThanOrEqual(positions[1].left);
  expect(positions[1].right).toBeLessThanOrEqual(positions[2].left);

  await reader.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => {
      sessionStorage.setItem('copied-link', text);
      return Promise.resolve();
    } } });
  });
  await header.getByRole('button', { name: 'Share' }).click();
  await expect(header.getByRole('status')).toHaveText('Link copied.');
  expect(await reader.evaluate(() => sessionStorage.getItem('copied-link'))).toBe(`${new URL(reader.url()).origin}/articles/on-leaving`);
  await reader.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: (data: ShareData) => {
      sessionStorage.setItem('shared-link', data.url ?? '');
      return Promise.resolve();
    } });
  });
  await header.getByRole('button', { name: 'Share' }).click();
  expect(await reader.evaluate(() => sessionStorage.getItem('shared-link'))).toBe(`${new URL(reader.url()).origin}/articles/on-leaving`);
  await reader.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: () => Promise.reject(new DOMException('Cancelled', 'AbortError')) });
  });
  await header.getByRole('button', { name: 'Share' }).click();
  await expect(header.getByRole('status')).toHaveCount(0);

  await reader.evaluate(() => {
    (document.activeElement as HTMLElement).blur();
    document.querySelector('main')!.style.minHeight = '2500px';
    window.scrollTo(0, 500);
  });
  await expect(header).toHaveClass(/is-hidden/);
  await reader.evaluate(() => window.scrollTo(0, 300));
  await expect(header).not.toHaveClass(/is-hidden/);
  await expect.poll(async () => (await header.boundingBox())?.y).toBeCloseTo(0, 0);
  await reader.emulateMedia({ reducedMotion: 'reduce' });
  await expect(header).toHaveCSS('transition-duration', '0s');
  await reader.setViewportSize({ width: 1280, height: 800 });
  await expect(header.getByRole('link', { name: 'A rather long invitation to keep reading' })).toBeVisible();
  await header.getByRole('link', { name: 'Back to home' }).click();
  await expect(reader).toHaveURL('/');
  await expect(reader.locator('.site-header')).toBeVisible();
  await expect(reader.locator('.reading-header')).toHaveCount(0);
  await expect(reader.locator('.site-footer').getByRole('link', { name: 'Studio' })).toHaveCount(0);
  await reader.close();

  const noScript = await browser.newContext({ javaScriptEnabled: false });
  const staticPage = await noScript.newPage();
  await staticPage.goto('http://localhost:3210/articles/on-leaving');
  await expect(staticPage.locator('.reading-header').getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  await expect(staticPage.locator('.reading-header').getByRole('link', { name: 'View published page' })).toHaveAttribute('href', 'http://localhost:3210/articles/on-leaving');
  await noScript.close();
});

test('an article is one piece in the editor: no Chapters pane, no cards, and no third Enter', async ({ page }) => {
  const errors = watch(page);
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'On Leaving');
  const breaks = page.locator('#chapters p.scene-break');

  // two Enters are still a section break; a third leaves the article whole
  await page.keyboard.type('One.');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(breaks).toHaveCount(1);
  await page.keyboard.type('Two alpha beta');
  // and so in the middle of a line
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(breaks).toHaveCount(2);
  await expect(page.locator('#chapters .chapter')).toHaveCount(1);
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('beta');
  expect((await bookOnServer(page)).order).toHaveLength(1);

  for (const hidden of ['#nav-pane', '#nav-hotzone', '#side-cards', '.tab[data-tab="outline"]']) await expect(page.locator(hidden)).toHaveCSS('display', 'none');
  // nothing opens the Outline, and the tab keys go round without it
  await page.evaluate("switchTab('outline')");
  expect(await page.evaluate('currentTab')).toBe('manuscript');
  await page.keyboard.press('ControlOrMeta+Alt+ArrowRight');
  await page.keyboard.press('ControlOrMeta+Alt+ArrowRight');
  expect(await page.evaluate('currentTab')).toBe('darlings');
  await page.keyboard.press('ControlOrMeta+Alt+ArrowRight');
  expect(await page.evaluate('currentTab')).toBe('manuscript');
  await body(page).focus();
  // the keyboard's way round the window steps past the pane that is not there
  await page.keyboard.press('F6');
  await expect(page.locator('#side-pane')).toHaveClass(/open/);
  await page.keyboard.press('Shift+F6');
  await expect(body(page)).toBeFocused();

  // a book keeps all of it
  await page.evaluate('backToShelf()');
  await expect(page.locator('#shelves')).toBeVisible();
  await newBook(page, 'The Salt Road');
  for (const shown of ['#nav-pane', '#nav-hotzone']) await expect(page.locator(shown)).toHaveCSS('display', 'block');
  await expect(page.locator('.tab[data-tab="outline"]')).toBeVisible();
  await expect(page.locator('#side-cards')).not.toHaveCSS('display', 'none');
  await page.keyboard.type('One.');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(page.locator('#chapters .chapter')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('an article deleted from the shelf leaves the site, and waits in the Trash', async ({ page, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'On Leaving');
  await page.keyboard.type('The house was quiet when I left it.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The house was quiet');
  await openPublish(page);
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');
  await closePanel(page);
  expect((await request.get('/articles/on-leaving')).status()).toBe(200);

  await page.evaluate('backToShelf()');
  const toTrash = async () => {
    await page.locator('#shelves .book').first().click({ button: 'right' });
    // one way off a shelf
    await expect(page.locator('.pop-menu')).not.toContainText('Remove from bookshelf');
    await page.locator('.pop-menu button.danger').click();
    await expect(page.locator('#shelves .book')).toHaveCount(0);
  };
  await toTrash();
  expect((await request.get('/articles/on-leaving')).status()).toBe(404);
  expect(await (await request.get('/')).text()).not.toContain('On Leaving');
  expect(await published()).toEqual([]);

  // it comes back from the Trash to its shelf, as a draft
  const trash = page.locator('#goldfish-view .goldfish-trash');
  const trashLink = page.locator('#goldfish-trash-link');
  await expect(trashLink).toHaveText('Trash (1)');
  await trashLink.click();
  await expect(page.locator('#shelves')).toBeHidden();
  await expect(trash.locator('.st-row')).toHaveCount(1);
  await expect(trash.locator('.st-title')).toHaveText('On Leaving');
  await expect(trash.locator('.st-meta')).toContainText('Article');
  await trash.getByRole('button', { name: 'Restore' }).click();
  await expect(trash.locator('.st-status')).toContainText('is back on');
  await expect(trash).toContainText('The Trash is empty.');
  await trash.getByRole('link', { name: 'Library' }).click();
  await expect(trashLink).toHaveText('Trash');
  await expect(page.locator('#shelves .book')).toHaveCount(1);
  expect((await request.get('/articles/on-leaving')).status()).toBe(404);
  await page.locator('#shelves .book').first().click();
  await expect(page.locator('#editor-view')).toBeVisible();
  await expect(body(page)).toContainText('The house was quiet when I left it.');
  // public again, with a redirect of the writer's own leading to it
  await openPublish(page);
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');
  await closePanel(page);
  const origin = new URL(page.url()).origin;
  const redirectsNow = async () => (await (await page.request.get('/api/gf-studio/site/redirects')).json()).result.map((r: { from: string }) => r.from);
  expect((await page.request.post('/api/gf-studio/site/redirects', { headers: { origin }, data: { from: '/leaving', to: '/articles/on-leaving' } })).status()).toBe(200);
  await page.evaluate('backToShelf()');

  // or is erased for good, and the redirects that led to it with it
  await toTrash();
  expect(await redirectsNow()).toEqual(['/leaving']);
  await trashLink.click();
  await trash.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(trash).toContainText('The Trash is empty.');
  expect(await storedPaths('Deleted Books/')).toEqual([]);
  expect(await redirectsNow()).toEqual([]);
  expect((await request.get('/leaving')).status()).toBe(404);
  expect(errors).toEqual([]);
});

test('details typed and not saved can be discarded, and are not lost to Close without asking', async ({ page }) => {
  const errors = watch(page);
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'The Salt Road');
  await page.keyboard.type('The road began at the sea.');
  await openPublish(page);
  const blurb = panel(page).getByRole('textbox', { name: 'Summary' });
  const discard = panel(page).getByRole('button', { name: 'Discard' });
  await expect(discard).toHaveCount(0);
  await blurb.fill('A road, and the sea at its end.');
  await discard.click();
  await expect(blurb).toHaveValue('');
  await expect(discard).toHaveCount(0);

  // Close (or Esc) asks first; saying no keeps the panel and the words
  await askMe(page);
  await blurb.fill('Kept, for now.');
  // (from the keyboard: a click focuses no button in Safari, so it would have nothing to hand back to)
  await panel(page).getByRole('button', { name: 'Close' }).focus();
  await page.keyboard.press('Enter');
  const ask = confirmBox(page);
  await expect(ask.getByRole('heading')).toHaveText('Close without saving the details?');
  await expect(ask.getByRole('button', { name: 'Close without saving' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  // the browser hands the focus back to what asked, and the page behind the panel stays out of reach
  await expect(panel(page).getByRole('button', { name: 'Close' })).toBeFocused();
  expect(await panel(page).evaluate((el) => el.matches(':modal'))).toBe(true);
  await expect(blurb).toHaveValue('Kept, for now.');
  await panel(page).getByRole('button', { name: 'Close' }).click();
  await ask.getByRole('button', { name: 'Close without saving' }).click();
  await expect(panel(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a book’s narration has its own place, listing the chapters on the site', async ({ page }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  const on = await page.request.post('/api/gf-studio/site/narration', { headers: { origin: 'http://localhost:3210' }, data: { enabled: true } });
  expect(on.ok()).toBe(true);
  await newBook(page, 'The Salt Road');
  await page.keyboard.type('The road began at the sea.');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('It went inland.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('It went inland.');
  await openPublish(page);

  // in the sidebar after Details, before the chapters; nothing to narrate until a chapter is public
  await expect(panel(page).locator('.sp-side .sp-row-name')).toHaveText(['Details', 'Narration', 'Chapter 1', 'Chapter 2']);
  await row(page, 'Narration').locator('.sp-row-name').click();
  await expect(panel(page).locator('.sp-voice-page .gs-empty')).toHaveText('Publish a chapter, then add a recording to it here.');

  await panel(page).getByLabel('Publish Chapter 1', { exact: true }).check();
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');
  // only what is on the site can be narrated
  const list = panel(page).getByRole('list', { name: 'Published chapters' });
  await expect(list.locator('.sp-voice-name')).toHaveText(['Chapter 1']);
  await expect(list.locator('.sp-state')).toHaveText(['No recording']);
  await list.getByRole('button', { name: 'Chapter 1' }).click();
  await expect(panel(page).locator('.sp-voice-page h3')).toHaveText('Chapter 1');
  await expect(panel(page).getByRole('heading', { name: 'Upload a recording' })).toBeVisible();
  await panel(page).getByRole('button', { name: 'All chapters' }).click();
  await expect(list).toBeVisible();

  // a chapter's page leads to its narration in one line, and keeps its text in view
  await row(page, 'Chapter 1').locator('.sp-row-name').click();
  await expect(panel(page).locator('.sp-voice-line')).toHaveText(/Narration:\s*No recording\s*Open narration/);
  await expect(panel(page).getByRole('heading', { name: 'Upload a recording' })).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Open narration' }).click();
  await expect(panel(page).locator('.sp-voice-page h3')).toHaveText('Chapter 1');
  await expect(row(page, 'Narration').locator('.sp-row-name')).toHaveAttribute('aria-current', 'page');
  await row(page, 'Chapter 2').locator('.sp-row-name').click();
  await expect(panel(page).locator('.sp-voice-line')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a book goes out chapter by chapter', async ({ page, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'The Salt Road');
  await page.keyboard.type('The road began at the sea.');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(page.locator('#chapters .chapter')).toHaveCount(2);
  await page.keyboard.type('Nobody has read this yet.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Nobody has read this yet.');
  const { id, order } = await bookOnServer(page);
  const snapshots = (await storedPaths(`${id}/snapshots/`)).length;

  await openPublish(page);
  await expect(panel(page).locator('.sp-row[data-chapter]')).toHaveCount(2);
  // narration is off: nothing in the sidebar asks for it
  await expect(row(page, 'Narration')).toHaveCount(0);
  await expect(panel(page).locator('input[name="slug"]')).toHaveValue('the-salt-road');
  await panel(page).getByLabel('Publish Chapter 1', { exact: true }).check();
  await expect(panel(page).locator('.sp-go')).toHaveText('Publish 1 chapter');
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');
  await expect(row(page, 'Chapter 1').locator('.sp-state')).toHaveText('Published');
  await expect(row(page, 'Chapter 2').locator('.sp-state')).toHaveText('Not published');
  // the address can change later (the old one sends readers on)
  await expect(panel(page).locator('input[name="slug"]')).toBeEnabled();

  const rows = await published();
  expect(rows.map((r) => r.slug + '/' + r.chapter)).toEqual(['the-salt-road/chapter-1']);
  // what went public is in the book's own history
  await expect.poll(async () => (await storedPaths(`${id}/snapshots/`)).length).toBeGreaterThan(snapshots);

  const home = await (await request.get('/')).text();
  expect(home).toContain('The Salt Road');
  const bookPage = await (await request.get('/books/the-salt-road')).text();
  expect(bookPage).toContain('Chapter 1');
  expect(bookPage).not.toContain('Chapter 2');
  const chapter = await (await request.get('/books/the-salt-road/chapter-1')).text();
  expect(chapter).toContain('The road began at the sea.');
  expect((await request.get('/books/the-salt-road/chapter-2')).status()).toBe(404);
  const cover = await request.get('/covers/the-salt-road');
  expect(cover.status()).toBe(200);
  expect(cover.headers()['content-type']).toBe('image/jpeg');
  for (const path of ['/', '/books/the-salt-road', '/feed.xml', '/books/the-salt-road/feed.xml', '/sitemap.xml']) {
    expect(await (await request.get(path)).text(), path).not.toContain('Nobody has read this yet.');
  }
  await closePanel(page);

  const reader = await page.context().newPage();
  for (const theme of ['paper', 'ink']) {
    if (theme === 'ink') await reader.goto('/api/gf-studio/site/theme/preview?theme=ink');
    await reader.goto('/books/the-salt-road');
    await expect(reader.locator('.site')).toHaveAttribute('data-theme', theme);
    await expect(reader.locator('.reading-header').getByRole('button', { name: 'Share' })).toBeVisible();
    await expect(reader.locator('.reading-header').getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
    await reader.goto('/books/the-salt-road/chapter-1');
    await expect(reader.locator('.reading-header').getByRole('link', { name: 'Back to contents' })).toHaveAttribute('href', '/books/the-salt-road#contents-label');
    await reader.locator('.reading-header').getByRole('link', { name: 'Back to contents' }).click();
    await expect(reader).toHaveURL(/\/books\/the-salt-road#contents-label$/);
    const image = reader.locator('.book-head > img');
    await expect(image).toBeVisible();
    const transform = () => image.evaluate((el) => {
      const matrix = new DOMMatrix(getComputedStyle(el).transform);
      return { angle: matrix.b, lift: matrix.f };
    });
    expect((await transform()).angle).toBeLessThan(-0.02);
    expect(await image.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
    const corners = await image.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        left: parseFloat(style.borderTopLeftRadius),
        topRight: parseFloat(style.borderTopRightRadius),
        bottomRight: parseFloat(style.borderBottomRightRadius),
      };
    });
    expect(corners.topRight).toBeGreaterThan(corners.left);
    expect(corners.bottomRight).toBe(corners.topRight);
    await image.hover();
    await expect.poll(async () => (await transform()).lift).toBeCloseTo(-5, 1);
    expect((await transform()).angle).toBeCloseTo(0, 2);
    await reader.emulateMedia({ reducedMotion: 'reduce' });
    await expect(image).toHaveCSS('transform', 'none');
    await reader.emulateMedia({ reducedMotion: 'no-preference' });
    await reader.mouse.move(0, 0);
    await reader.setViewportSize({ width: 375, height: 812 });
    await expect(image).toBeVisible();
    expect(await reader.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await reader.setViewportSize({ width: 1280, height: 720 });
  }
  await reader.goto('/api/gf-studio/site/theme/preview?stop');
  await reader.close();

  // a published chapter that has moved on is marked, in the Chapters pane and on the shelf
  await caretToEnd(page, 0);
  await page.keyboard.type(' It did not end there.');
  const dot = () => page.evaluate((chapterId) => {
    const item = document.querySelector(`#nav-list .nav-item[data-id="${chapterId}"]`);
    return item ? getComputedStyle(item, '::before').content : 'missing';
  }, order[0]);
  await expect.poll(dot, { timeout: 15_000 }).toBe('""');
  expect(await (await request.get('/books/the-salt-road/chapter-1')).text()).not.toContain('It did not end there.');
  expect(errors).toEqual([]);
});

test('the editor header previews the draft, and links to the page on the site once it is public', async ({ page, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'The Salt Road');
  await page.keyboard.type('The road began at the sea.');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('Nobody has read this yet.');
  const header = page.locator('#gs-menu');
  const live = header.locator('.nwm-live');
  const preview = header.getByRole('button', { name: 'Preview' });

  // not on the site: there is a draft to preview and no page to visit
  await expect(live).toBeHidden();
  await expect(preview).toBeVisible();
  const openPreview = async () => {
    const [tab] = await Promise.all([page.waitForEvent('popup'), preview.click()]);
    await expect(tab).toHaveURL(/\/preview\/[^/]+\/[^/]+$/);
    return tab;
  };
  // (the words just typed are saved before the preview reads them)
  let tab = await openPreview();
  await expect(tab.locator('.reading h1')).toHaveText('Chapter 2');
  await expect(tab.locator('.prose')).toContainText('Nobody has read this yet.');
  await expect(tab.locator('.preview-bar')).toContainText('It is not on the site yet.');
  await expect(tab.locator('.reading-header').getByRole('button', { name: /share/i })).toHaveCount(0);
  await tab.getByRole('link', { name: /Back to the contents/ }).click();
  await expect(tab.locator('.contents li')).toHaveCount(2);
  await tab.close();
  const { id, order } = await bookOnServer(page);
  // the writer's alone
  const stranger = await request.get(`/preview/${id}/${order[1]}`, { maxRedirects: 0 });
  expect(stranger.status()).toBe(307);
  expect(stranger.headers().location).toContain('/login');

  await openPublish(page);
  await panel(page).getByLabel('Publish Chapter 1', { exact: true }).check();
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');
  await closePanel(page);

  // public: the page on the site, then Preview, then Publish
  await expect(live).toBeVisible();
  const order3 = await header.locator('.nwm-live, .nwm-preview, .nwm-publish').evaluateAll((els) => els.map((el) => [...el.classList].find((c) => c.startsWith('nwm-'))));
  expect(order3).toEqual(['nwm-live', 'nwm-preview', 'nwm-publish']);
  await expect(live).toHaveAccessibleName('View on site');
  await expect(live).toHaveAttribute('target', '_blank');
  const actionBoxes = await Promise.all([live, live.locator('.nwm-out'), preview, header.locator('.nwm-publish')].map((el) => el.boundingBox()));
  const [liveBox, iconBox, previewBox, publishBox] = actionBoxes;
  if (!liveBox || !iconBox || !previewBox || !publishBox) throw new Error('Editor header actions are not visible');
  expect(Math.abs((liveBox.y + liveBox.height / 2) - (iconBox.y + iconBox.height / 2))).toBeLessThanOrEqual(1);
  expect(previewBox.height).toBeCloseTo(publishBox.height);
  // the chapter in hand, where it is public, and the book's page where it is not
  await caretToEnd(page, 0);
  await expect(live).toHaveAttribute('href', '/books/the-salt-road/chapter-1');
  await caretToEnd(page, 1);
  await page.keyboard.type(' Still a draft.');
  await expect(live).toHaveAttribute('href', '/books/the-salt-road');
  tab = await openPreview();
  await expect(tab.locator('.prose')).toContainText('Nobody has read this yet. Still a draft.');
  await expect(tab.locator('.reading-header').getByRole('button', { name: /share/i })).toHaveCount(0);
  await tab.close();

  // a chapter that is public: its preview points at the published page
  await caretToEnd(page, 0);
  await page.keyboard.type(' Then it turned inland.');
  tab = await openPreview();
  await expect(tab.locator('.prose')).toContainText('Then it turned inland.');
  await expect(tab.locator('.preview-bar')).toContainText('Readers see the published version.');
  await expect(tab.getByRole('link', { name: 'See the published page' })).toHaveAttribute('href', '/books/the-salt-road/chapter-1');
  await tab.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('Denied')) } });
  });
  await tab.getByRole('button', { name: 'Share published page' }).click();
  await expect(tab.getByRole('status').filter({ hasText: 'Could not copy' })).toBeVisible();
  await expect(tab.getByRole('textbox', { name: 'Public link' })).toHaveValue(`${new URL(tab.url()).origin}/books/the-salt-road/chapter-1`);
  await tab.locator('.reading-header').getByRole('link', { name: 'Back to contents' }).click();
  await expect(tab).toHaveURL(new RegExp(`/preview/${id}#contents-label$`));
  await tab.getByRole('button', { name: 'Share published page' }).click();
  await expect(tab.getByRole('textbox', { name: 'Public link' })).toHaveValue(`${new URL(tab.url()).origin}/books/the-salt-road`);
  await tab.close();
  expect(await (await request.get('/books/the-salt-road/chapter-1')).text()).not.toContain('Then it turned inland.');

  // a narrow header keeps both in its menu
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(header).toHaveClass(/compact/);
  await expect(live).toBeHidden();
  await expect(preview).toBeHidden();
  await header.getByRole('button', { name: 'Menu', exact: true }).click();
  const compactLive = page.getByRole('menuitem', { name: 'View on site' });
  await expect(compactLive).toBeVisible();
  await expect(compactLive.locator('.nwm-out')).toHaveAttribute('aria-hidden', 'true');
  await expect.poll(() => compactLive.locator('.nwm-out').evaluate((el) => getComputedStyle(el).maskImage)).toContain('/studio/icons/external-link.svg');
  await expect(page.getByRole('menuitem', { name: 'Preview' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('a mistaken edit is put back, and the title page and the cover wait to be published as a chapter does', async ({ page, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'The Salt Road');
  await page.keyboard.type('The road began at the sea.');
  const draft = async () => (await bookOnServer(page)).chapters.join(' ');
  await expect.poll(draft).toContain('The road began at the sea.');
  const { id } = await bookOnServer(page);
  const details = row(page, 'Details').locator('.sp-state');
  const bookPage = async () => (await request.get('/books/the-salt-road')).text();

  await openPublish(page);
  await panel(page).getByLabel('Publish The story').check();
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');
  await expect(details).toHaveCount(0);
  await closePanel(page);

  // words typed by mistake go back out of the draft, to what readers have
  await caretToEnd(page);
  await page.keyboard.type(' Then a cat walked over the keys.');
  await expect.poll(draft).toContain('a cat walked');
  await openPublish(page);
  await row(page, 'The story').locator('.sp-row-name').click();
  await expect(panel(page).locator('.sp-doc ins')).toContainText('a cat walked');
  await panel(page).getByRole('button', { name: 'Restore published version' }).click();
  await expect(panel(page).locator('.sp-summary')).toContainText('back to the published version');
  await expect(row(page, 'The story').locator('.sp-state')).toHaveText('Published');
  await expect(panel(page).getByRole('button', { name: 'Restore published version' })).toHaveCount(0);
  await closePanel(page);
  await expect(body(page)).toContainText('The road began at the sea.');
  await expect(body(page)).not.toContainText('a cat walked');
  expect(await draft()).not.toContain('a cat walked');

  // a new title on the title page is the draft's, until it is published
  await caretAtEndOf(page.locator('#tp-title'));
  await page.keyboard.type(' Home');
  await expect.poll(() => stored(`${id}/book.json`)).toContain('The Salt Road Home');
  await openPublish(page);
  await expect(details).toHaveText('Changed');
  await expect(panel(page).locator('input[name="title"]')).toHaveCount(0);
  await expect(panel(page).locator('.sp-title-changed')).toContainText('The Salt Road Home');
  await expect(panel(page).locator('.sp-was del')).toHaveText('The Salt Road');
  await expect(panel(page).locator('.sp-go')).toHaveText('Publish details');
  expect(await bookPage()).not.toContain('The Salt Road Home');
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toHaveText('Details published.');
  await expect(details).toHaveCount(0);
  expect(await bookPage()).toContain('The Salt Road Home');
  // (the cover NEO draws carries the title: it went out again with it)
  expect(await bookPage()).toContain('/covers/the-salt-road?v=2');
  await closePanel(page);

  // and so is a new cover
  await page.evaluate('(book.coverSeed = "another", saveMeta())');
  await expect.poll(() => stored(`${id}/book.json`)).toContain('"another"');
  await openPublish(page);
  await expect(details).toHaveText('Changed');
  await expect(panel(page).locator('.sp-covers figure')).toHaveCount(2);
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toHaveText('Details published.');
  await expect(panel(page).locator('.sp-covers figure')).toHaveCount(1);
  expect(await bookPage()).toContain('/covers/the-salt-road?v=3');
  expect(errors).toEqual([]);
});

test('a book moves to a new address, the old one sends readers on, and redirects are kept under Site', async ({ page, request }) => {
  const errors = watch(page);
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newBook(page, 'The Salt Road');
  await page.keyboard.type('The road began at the sea.');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('It went inland.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('It went inland.');
  await openPublish(page);
  await panel(page).getByLabel('Publish Chapter 1', { exact: true }).check();
  await panel(page).getByLabel('Publish Chapter 2', { exact: true }).check();
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toContainText('Published.');

  const slug = panel(page).locator('input[name="slug"]');
  await slug.fill('Inland');
  await expect(row(page, 'Details').locator('.sp-state')).toHaveText('Changed');
  // the title is one click away
  await panel(page).getByRole('button', { name: 'Match the title' }).click();
  await expect(slug).toHaveValue('the-salt-road');
  await expect(panel(page).locator('.sp-go')).toBeDisabled();
  await slug.fill('Inland');
  await panel(page).locator('.sp-go').click();
  await expect(panel(page).locator('.sp-summary')).toHaveText('Details published.');
  await expect(slug).toHaveValue('inland');
  await expect(panel(page).locator('.sp-former')).toHaveText('Addresses it had before: the-salt-road');
  await expect(panel(page).locator('.sp-view')).toHaveAttribute('href', '/books/inland');
  await closePanel(page);

  const goes = async (path: string) => {
    const res = await request.get(path, { maxRedirects: 0 });
    return res.status() === 308 ? res.headers().location : res.status();
  };
  expect(await goes('/books/inland')).toBe(200);
  expect(await goes('/books/the-salt-road')).toBe('/books/inland');
  // a chapter keeps its own part of the address, under the new one
  expect(await goes('/books/the-salt-road/chapter-2')).toBe('/books/inland/chapter-2');
  expect(await goes('/books/the-salt-road/feed.xml')).toBe('/books/inland/feed.xml');
  expect(await goes('/covers/the-salt-road')).toBe('/covers/inland');
  expect(await goes('/books/the-salt-road/chapter-9')).toBe('/books/inland/chapter-9');
  expect(await goes('/books/inland/chapter-9')).toBe(404);
  expect(await (await request.get('/books/the-salt-road/chapter-1')).text()).toContain('The road began at the sea.');
  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).toContain('/books/inland/chapter-1');
  expect(sitemap).not.toContain('the-salt-road');

  await page.evaluate('backToShelf()');
  await tab(page, 'Site', 'Redirects');
  const rows = page.locator('.sr-row');
  const form = page.locator('.sa-redirect');
  const said = form.locator('.sa-status');
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('.sr-from')).toHaveText('/books/the-salt-road/*');
  await expect(rows.locator('.sr-to')).toHaveText('/books/inland/*');
  await expect(rows.locator('.sr-meta')).toContainText('Moved: The Salt Road');
  await expect(rows.locator('.sr-meta')).toContainText('used 5 times');

  // one of the writer's own, to a page here and to somewhere else
  const add = async (from: string, to: string) => {
    await form.locator('[name="from"]').fill(from);
    await form.locator('[name="to"]').fill(to);
    await form.getByRole('button', { name: 'Add redirect' }).click();
  };
  await add('/books/inland', '/elsewhere');
  await expect(said).toContainText('A page is live at that address');
  await add('/old-essay', '/books/inland/chapter-1');
  await expect(said).toHaveText('Added.');
  await add('/journal/*', 'https://example.com/journal/*');
  await expect(rows).toHaveCount(3);
  expect(await goes('/old-essay')).toBe('/books/inland/chapter-1');
  expect(await goes('/journal/2019/may')).toBe('https://example.com/journal/2019/may');
  expect(await goes('/nothing-here')).toBe(404);

  // deleted, an old address stops sending readers on, and is free again
  await page.getByRole('button', { name: 'Delete the redirect from /books/the-salt-road/*' }).click();
  await expect(rows).toHaveCount(2);
  expect(await goes('/books/the-salt-road')).toBe(404);
  expect(await goes('/books/the-salt-road/chapter-1')).toBe(404);

  const origin = new URL(page.url()).origin;
  expect((await request.get('/api/gf-studio/site/redirects')).status()).toBe(401);
  expect((await request.post('/api/gf-studio/site/redirects', { headers: { origin }, data: { from: '/x', to: '/' } })).status()).toBe(401);
  // (the refused redirect is the one thing the browser notes)
  expect(errors.filter((e) => !e.includes('400 (Bad Request)'))).toEqual([]);
});

test('publishing is the writer’s alone, and the site says nothing it was not given', async ({ page, request, baseURL }) => {
  await signIn(page);
  const origin = new URL(baseURL!).origin;
  expect((await request.get('/api/gf-studio/publish')).status()).toBe(401);
  expect((await request.get('/api/gf-studio/publish/anything')).status()).toBe(401);
  expect((await request.post('/api/gf-studio/publish/anything', { data: { publish: [''] }, headers: { origin } })).status()).toBe(401);
  expect((await request.post('/api/gf-studio/publish/anything', { data: {}, headers: { origin: 'https://elsewhere.example' } })).status()).toBe(403);

  for (const path of ['/articles/nothing-here', '/books/nothing-here', '/books/nothing-here/chapter-1', '/covers/nothing-here', '/books/nothing-here/feed.xml']) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
  const feed = await request.get('/feed.xml');
  expect(feed.headers()['content-type']).toContain('application/rss+xml');
  expect(await feed.text()).toContain('<rss version="2.0"');
  expect(await (await request.get('/articles/feed.xml')).text()).not.toContain('<item>');
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Disallow: /studio/');
  expect(robots).toContain('Sitemap: ');
  expect(await (await request.get('/sitemap.xml')).text()).toContain('<urlset');
});
