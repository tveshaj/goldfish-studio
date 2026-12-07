import { expect, test, type Page } from '@playwright/test';
import { bookOnServer, firstRun, newBook, newArticle, openPublish, resetStudio, sayYes, signIn, tab, watch } from './helpers';

test.beforeEach(resetStudio);

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function addSection(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add a section', exact: true }).click();
  await page.getByRole('dialog', { name: 'Add a section' }).getByRole('button', { name: `Add ${name}` }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function publishedPost(page: Page) {
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  await newArticle(page, 'On Leaving');
  await page.keyboard.type('The house was quiet when I left it.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The house was quiet');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');
  await panel.getByRole('button', { name: 'Close' }).click();
  await page.evaluate('backToShelf()');
}

test('a publish confirmation starts on its primary action and can be cancelled by keyboard', async ({ page }) => {
  await signIn(page);
  await firstRun(page);
  await tab(page, 'Site', 'Home page');
  await addSection(page, 'About');
  await page.locator('.hb-inspector').getByLabel('Text', { exact: true }).fill('About the writer.');
  const publish = page.locator('.hb-publish');
  await expect(publish).toBeEnabled();
  await publish.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Publish your home page?' });
  await expect(dialog.getByRole('button', { name: 'Publish' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(publish).toBeFocused();
  await expect(page.locator('.hb-status')).toContainText('Changes not published');
});

test('the home page is built of sections, and kept as a draft until it is published', async ({ page, request }) => {
  const errors = watch(page);
  await publishedPost(page);
  await tab(page, 'Site', 'Home page');
  const rows = page.locator('.hb-row');
  const row = (type: string) => page.locator(`.hb-row[data-type="${type}"]`);
  const said = page.locator('.hb-status');
  const side = page.locator('.hb-inspector');
  // to begin with, the page the site always had, and the first section's settings on the right
  await expect(rows.locator('.hb-name strong')).toHaveText(['Hero', 'Latest writing', 'Books']);
  await expect(said).toContainText('This is the page readers see');
  await expect(side.getByRole('tab')).toHaveCount(0);
  // open from the start, on the first section
  await expect(row('hero')).toHaveClass(/selected/);
  await expect(side.locator('.hb-panel-head h4')).toHaveText('Hero');

  // every kind of section, in a dialog, grouped; it goes in after the section chosen
  await row('books').locator('.hb-name').click();
  const adder = page.getByRole('button', { name: 'Add a section', exact: true });
  // (from the keyboard: a click focuses no button in Safari, so it would have nothing to hand back to)
  await adder.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add a section' });
  await expect(dialog.locator('h3')).toHaveText(['Openings', 'Your writing', 'Invitations', 'About you', 'From readers']);
  await expect(dialog.locator('.hb-kind')).toHaveCount(10);
  await expect(dialog).toContainText('It goes after Books.');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(adder).toBeFocused();

  // a section added: chosen, its form on the right, ready to fill in
  await addSection(page, 'Testimonials');
  await expect(rows).toHaveCount(4);
  await expect(rows.last()).toHaveAttribute('data-type', 'testimonials');
  const praise = row('testimonials');
  await expect(praise).toHaveClass(/selected/);
  await expect(page).toHaveURL(new RegExp(`#site/home/${await praise.getAttribute('data-id')}$`));
  await side.getByRole('button', { name: 'Add an entry' }).click();
  await side.getByLabel('What they said').fill('A book that stays with you.');
  await side.getByLabel('Who').fill('A Reader');
  await expect(praise.locator('.hb-sum')).toHaveText('1 entry');

  // and one after the first section
  await row('hero').locator('.hb-name').click();
  await addSection(page, 'About');
  await expect(rows.nth(1)).toHaveAttribute('data-type', 'about');
  await expect(row('about')).toHaveClass(/selected/);
  await expect(praise).not.toHaveClass(/selected/);
  await side.getByLabel('Text', { exact: true }).fill('I write about the sea.\n\nAnd about leaving.');
  const chooser = page.waitForEvent('filechooser');
  await side.getByRole('button', { name: 'Choose a picture…' }).click();
  await (await chooser).setFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
  await expect(side.locator('.hb-image img')).toBeVisible();

  // moved, and taken away
  await page.getByRole('button', { name: 'Move About down' }).click();
  await expect(rows.nth(2)).toHaveAttribute('data-type', 'about');
  await page.getByRole('button', { name: 'Move About up' }).click();
  await expect(rows.nth(1)).toHaveAttribute('data-type', 'about');
  await rows.getByRole('button', { name: 'Remove Books' }).click();
  await expect(rows.locator('.hb-name strong')).toHaveText(['Hero', 'About', 'Latest writing', 'Testimonials']);
  await expect(said).toContainText('Changes not published');

  // readers see the page as it was; the writer can look at the draft
  expect(await (await request.get('/')).text()).not.toContain('A book that stays with you.');
  const draft = await (await page.request.get('/?preview=1')).text();
  expect(draft).toContain('A book that stays with you.');
  expect(draft).toContain('This is your unpublished home page.');
  expect(await (await request.get('/?preview=1')).text()).not.toContain('A book that stays with you.');

  await page.locator('.hb-publish').click();
  await expect(said).toContainText('Published. Readers see this page now.');
  const live = await (await request.get('/')).text();
  expect(live).toContain('A book that stays with you.');
  expect(live).toContain('I write about the sea.');
  expect(live).toContain('id="about"');
  expect(live).toContain('href="/articles"');
  expect(live).not.toContain('href="/books"');
  expect(live).not.toContain('id="books"');
  expect(live.indexOf('I write about the sea.')).toBeLessThan(live.indexOf('The house was quiet'));
  const picture = await request.get(live.match(/\/media\/[a-f0-9]{32}/)![0]);
  expect(picture.status()).toBe(200);
  expect(picture.headers()['content-type']).toBe('image/png');

  // a change thought better of
  await row('hero').locator('.hb-name').click();
  await expect(row('hero')).toHaveClass(/selected/);
  await side.getByLabel('Heading', { exact: true }).fill('Not this');
  await expect(row('hero').locator('.hb-sum')).toHaveText('Not this');
  await expect(said).toContainText('Changes not published');
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(said).toContainText('Changes discarded.');
  await expect(row('hero').locator('.hb-sum')).toHaveText('Empty, so not shown');

  // a button that goes nowhere stops Publish, marks its section, and says why
  await row('testimonials').locator('.hb-name').click();
  await addSection(page, 'Call to action');
  await side.getByLabel('Button', { exact: true }).fill('Go');
  await side.getByLabel('Button goes to').fill('javascript:alert(1)');
  await expect(said).toContainText('is not an address');
  await expect(page.locator('.hb-publish')).toBeDisabled();
  await expect(row('cta')).toHaveClass(/has-problem/);
  await row('hero').locator('.hb-name').click();
  await said.getByRole('button', { name: /is not an address/ }).click();
  await expect(row('cta')).toHaveClass(/selected/);
  await side.getByRole('button', { name: 'Remove Call to action' }).click();
  await expect(said).toContainText('This is the page readers see');
  // (the one before it is open now)
  await expect(row('testimonials')).toHaveClass(/selected/);
  await expect(side.locator('.hb-panel-head h4')).toHaveText('Testimonials');

  // one piece of writing, shown large
  await addSection(page, 'Featured');
  await side.getByLabel('Book or article').selectOption({ label: 'On Leaving (article)' });
  await expect(row('featured').locator('.hb-sum')).toHaveText('On Leaving');
  // a reload comes back to the section chosen
  await expect(said).toContainText('Changes not published');
  await page.reload();
  await expect(row('featured')).toHaveClass(/selected/);
  await expect(side.getByLabel('Book or article')).toHaveValue(/.+/);
  await page.locator('.hb-publish').click();
  await expect(said).toContainText('Published.');
  expect(await (await request.get('/')).text()).toMatch(/class="sec sec-featured"[\s\S]*On Leaving/);
  expect(errors).toEqual([]);
});

test('the site wears the theme the writer activates, and lets them try another first', async ({ page, request }) => {
  const errors = watch(page);
  await publishedPost(page);
  const themeOf = async (path: string) => (await (await request.get(path)).text()).match(/class="site" data-theme="(\w+)"/)?.[1];
  expect(await themeOf('/')).toBe('paper');

  await tab(page, 'Site', 'Theme');
  await expect(page.locator('.th-card')).toHaveCount(2);
  await expect(page.locator('.th-card.active h4')).toContainText('Paper');

  // tried first: only the writer sees it
  const [trying] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('link', { name: 'Try the Ink theme' }).click()]);
  await expect(trying.locator('.site')).toHaveAttribute('data-theme', 'ink');
  await expect(trying.locator('.preview-bar')).toContainText('You are trying the Ink theme.');
  await trying.goto('/articles/on-leaving');
  await expect(trying.locator('.site')).toHaveAttribute('data-theme', 'ink');
  expect(await themeOf('/')).toBe('paper');
  await trying.getByRole('link', { name: 'Stop trying it' }).click();
  await expect(trying.locator('.site')).toHaveAttribute('data-theme', 'paper');
  await expect(trying.locator('.preview-bar')).toHaveCount(0);
  await trying.close();

  await page.getByRole('button', { name: 'Activate the Ink theme' }).click();
  await expect(page.locator('.th-status')).toHaveText('Ink is the site’s theme now.');
  await expect(page.locator('.th-card.active h4')).toContainText('Ink');
  expect(await themeOf('/')).toBe('ink');
  expect(await themeOf('/articles/on-leaving')).toBe('ink');
  await page.goto('/articles/on-leaving');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(18, 19, 20)');

  const origin = new URL(page.url()).origin;
  for (const path of ['/api/gf-studio/site/theme', '/api/gf-studio/site/home', '/api/gf-studio/site/theme/preview?theme=ink']) expect((await request.get(path)).status(), path).toBe(401);
  for (const path of ['/api/gf-studio/site/theme', '/api/gf-studio/site/home', '/api/gf-studio/site/home/publish', '/api/gf-studio/site/media']) {
    expect((await request.post(path, { headers: { origin }, data: {} })).status(), path).toBe(401);
  }
  expect(errors).toEqual([]);
});

test('entry editors collapse and keep their order and content', async ({ page }) => {
  const errors = watch(page);
  await page.setViewportSize({ width: 1400, height: 1200 });
  await publishedPost(page);
  await tab(page, 'Site', 'Home page');
  await addSection(page, 'Testimonials');
  const side = page.locator('.hb-inspector');
  const cards = side.locator('.hb-entry');
  for (const name of ['First reader', 'Second reader']) {
    await side.getByRole('button', { name: 'Add an entry' }).click();
    const card = cards.last();
    await expect(card.locator('.hb-entry-toggle')).toHaveAttribute('aria-expanded', 'true');
    await card.getByLabel('What they said').fill(`Praise from ${name}`);
    await card.getByLabel('Who').fill(name);
    await expect(card.locator('.hb-entry-summary')).toHaveText(name);
  }
  await page.locator('.hb-row[data-type="hero"] .hb-name').click();
  await page.locator('.hb-row[data-type="testimonials"] .hb-name').click();
  for (const toggle of await cards.locator('.hb-entry-toggle').all()) await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(cards.first().getByLabel('Who')).toBeHidden();

  await expect(cards.locator('.hb-entry-grip')).toHaveCount(2);
  await cards.last().locator('.hb-entry-grip').dragTo(cards.first(), { targetPosition: { x: 10, y: 1 } });
  await expect(cards.locator('.hb-entry-summary')).toHaveText(['Second reader', 'First reader']);
  await cards.first().locator('.hb-entry-toggle').click();
  const lastHeight = (await cards.last().boundingBox())!.height;
  await cards.first().locator('.hb-entry-grip').dragTo(cards.last(), { targetPosition: { x: 30, y: lastHeight - 8 } });
  await expect(cards.locator('.hb-entry-summary')).toHaveText(['First reader', 'Second reader']);
  await expect(cards.last().getByLabel('Who')).toHaveValue('Second reader');
  await expect(cards.last().locator('.hb-entry-toggle')).toHaveAttribute('aria-expanded', 'true');
  await cards.last().locator('.hb-entry-toggle').click();

  await cards.last().getByRole('button', { name: 'Move entry 2 up' }).click();
  await expect(cards.locator('.hb-entry-summary')).toHaveText(['Second reader', 'First reader']);
  await expect(cards.first().locator('.hb-entry-toggle')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cards.first().getByLabel('Who')).toHaveValue('Second reader');
  await expect(cards.first().locator('.hb-entry-toggle')).toHaveAttribute('aria-expanded', 'true');
  await cards.first().getByRole('button', { name: 'Move entry 1 down' }).click();
  await expect(cards.last().getByLabel('Who')).toHaveValue('Second reader');
  await expect(cards.last().locator('.hb-entry-toggle')).toHaveAttribute('aria-expanded', 'true');
  await cards.first().getByRole('button', { name: 'Remove entry 1' }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first().getByLabel('Who')).toHaveValue('Second reader');
  await page.locator('.hb-publish').click();
  await expect(page.locator('.hb-status')).toContainText('Published.');
  await page.locator('.hb-row[data-type="testimonials"] .hb-name').click();
  await expect(cards.first().locator('.hb-entry-toggle')).toHaveAttribute('aria-expanded', 'false');
  await cards.first().locator('.hb-entry-toggle').click();
  await expect(cards.first().getByLabel('Who')).toHaveValue('Second reader');

  await addSection(page, 'FAQ');
  await side.getByRole('button', { name: 'Add a question' }).click();
  await side.getByLabel('Question', { exact: true }).fill('What next?');
  await side.locator('.hb-entry-toggle').click();
  await expect(side.getByLabel('Question', { exact: true })).toBeHidden();
  await expect(side.locator('.hb-entry-summary')).toHaveText('What next?');
  await side.getByRole('button', { name: 'Add a question' }).click();
  await cards.last().getByLabel('Question', { exact: true }).fill('Why?');
  await cards.last().locator('.hb-entry-grip').dragTo(cards.first(), { targetPosition: { x: 10, y: 1 } });
  await expect(cards.locator('.hb-entry-summary')).toHaveText(['Why?', 'What next?']);
  await expect(cards.first().getByLabel('Question', { exact: true })).toHaveValue('Why?');
  await page.locator('.hb-publish').click();
  await expect(page.locator('.hb-status')).toContainText('Published.');
  await page.locator('.hb-row[data-type="faq"] .hb-name').click();
  await expect(cards.locator('.hb-entry-summary')).toHaveText(['Why?', 'What next?']);
  expect(errors).toEqual([]);
});

test('a long section scrolls into view with the pointer over it, clear of the foot', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await publishedPost(page);
  await tab(page, 'Site', 'Home page');
  await addSection(page, 'Testimonials');
  const side = page.locator('.hb-inspector');
  for (let n = 0; n < 3; n++) await side.getByRole('button', { name: 'Add an entry' }).click();
  const last = side.getByRole('button', { name: 'Add an entry' });
  // (from the top, as a writer arrives: the clicks above scrolled the page)
  await page.evaluate(() => { document.getElementById('bookshelf-view')!.scrollTop = 0; document.querySelector('.hb-inspector')!.scrollTop = 0; });
  const box = (await side.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, 400);
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 300);
  const footTop = await page.locator('.hb-foot').evaluate((e) => e.getBoundingClientRect().top);
  await expect.poll(async () => (await last.boundingBox())!.y + (await last.boundingBox())!.height).toBeLessThanOrEqual(footTop);
});

test('testimonials stand side by side up to three, and turn like pages past that', async ({ page, request }) => {
  const errors = watch(page);
  await publishedPost(page);
  await tab(page, 'Site', 'Home page');
  await addSection(page, 'Testimonials');
  const praise = page.locator('.hb-inspector');
  await praise.getByLabel('Title').fill('What early readers are saying');
  const add = async (n: number) => {
    await praise.getByRole('button', { name: 'Add an entry' }).click();
    await praise.getByLabel('What they said').last().fill(`Words of praise number ${n}.`);
    await praise.getByLabel('Who').last().fill(`Reader ${n}`);
    await praise.getByLabel('Where').last().fill(`Review ${n}`);
  };
  for (const n of [1, 2, 3]) await add(n);
  await page.locator('.hb-publish').click();
  await expect(page.locator('.hb-status')).toContainText('Published.');

  const reader = await page.context().browser()!.newPage({ viewport: { width: 1280, height: 900 } });
  await reader.goto(new URL('/', page.url()).href);
  const section = reader.locator('.sec-testimonials');
  await expect(section.locator('.sec-eyebrow')).toHaveText('Praise');
  await expect(section.locator('h2')).toHaveText('What early readers are saying');
  await expect(section.locator('figcaption').first()).toHaveText('Reader 1, Review 1');
  // three: side by side, and still
  await expect(section.locator('.sec-quotes > li')).toHaveCount(3);
  await expect(section.locator('.sec-carousel')).toHaveCount(0);
  const tops = await section.locator('.sec-quotes > li').evaluateAll((li) => li.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);

  // a fourth and a fifth: a carousel, three at a time
  await add(4);
  await add(5);
  await page.locator('.hb-publish').click();
  await expect(page.locator('.hb-status')).toContainText('Published.');
  await reader.reload();
  const track = section.locator('.sec-quotes.is-carousel');
  await expect(track.locator('> li')).toHaveCount(5);
  const visible = () => track.evaluate((ul) => {
    const r = ul.getBoundingClientRect();
    return [...ul.children].filter((e) => { const b = e.getBoundingClientRect(); return b.left >= r.left - 1 && b.right <= r.right + 1; })
      .map((e) => e.querySelector('figcaption')!.textContent);
  });
  await expect.poll(visible).toEqual(['Reader 1, Review 1', 'Reader 2, Review 2', 'Reader 3, Review 3']);
  const prev = section.getByRole('button', { name: 'Previous testimonials' });
  const next = section.getByRole('button', { name: 'Next testimonials' });
  await expect(section.locator('.sec-carousel-at')).toHaveText('1 of 2');
  await expect(prev).toBeDisabled();
  await next.click();
  await expect.poll(visible).toEqual(['Reader 3, Review 3', 'Reader 4, Review 4', 'Reader 5, Review 5']);
  await expect(next).toBeDisabled();
  await expect(section.locator('.sec-carousel-at')).toHaveText('2 of 2');
  await prev.click();
  await expect.poll(visible).toEqual(['Reader 1, Review 1', 'Reader 2, Review 2', 'Reader 3, Review 3']);

  // on a phone, one at a time
  await reader.setViewportSize({ width: 390, height: 800 });
  await expect.poll(visible).toEqual(['Reader 1, Review 1']);
  await expect(section.locator('.sec-carousel-at')).toHaveText('1 of 5');
  await reader.close();
  expect(errors).toEqual([]);
});

test('a story, questions answered, a book shown large with its first chapter, and the fonts NEO writes in', async ({ page, request }) => {
  const errors = watch(page);
  await publishedPost(page);
  await newBook(page, 'The Salt Road');
  await page.keyboard.type('The road began at the sea.');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(page.locator('#chapters .chapter')).toHaveCount(2);
  await page.keyboard.type('Not yet.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Not yet.');
  await openPublish(page);
  await page.locator('#goldfish-publish').getByLabel('Publish Chapter 1', { exact: true }).check();
  await page.locator('#goldfish-publish .sp-go').click();
  await expect(page.locator('#goldfish-publish .sp-summary')).toContainText('Published.');
  await page.locator('#goldfish-publish').getByRole('button', { name: 'Close' }).click();
  await page.evaluate('backToShelf()');

  await tab(page, 'Site', 'Home page');
  const row = (type: string) => page.locator(`.hb-row[data-type="${type}"]`);
  const side = page.locator('.hb-inspector');
  await row('hero').locator('.hb-name').click();
  await side.getByLabel('Button', { exact: true }).fill('Read the latest');
  await side.getByLabel('Button goes to').fill('/articles');
  await side.getByLabel('Show the newest article under it').check();
  await addSection(page, 'Story');
  await side.getByLabel('Title').fill('Sixty-two years under.');
  await side.getByLabel('Text').fill('A house under the sea.\n\nAnd the woman who left it.');
  await expect(row('story').locator('.hb-sum')).toHaveText('Sixty-two years under.');
  await addSection(page, 'FAQ');
  const faq = row('faq');
  await expect(faq.locator('.hb-sum')).toHaveText('No answered questions yet, so not shown');
  for (const [q, a] of [['Is it finished?', 'Not yet.\n\nA chapter a month.'], ['Can I write to you?', 'Yes, always.']]) {
    await side.getByRole('button', { name: 'Add a question' }).click();
    await side.getByLabel('Question', { exact: true }).last().fill(q);
    await side.getByLabel('Answer').last().fill(a);
  }
  await expect(faq.locator('.hb-sum')).toHaveText('2 questions');
  await addSection(page, 'Featured');
  await side.getByLabel('Book or article').selectOption({ label: 'The Salt Road (book)' });
  await side.getByLabel('Second button', { exact: true }).fill('Write to me');
  await side.getByLabel('Second button goes to').fill('mailto:amrita@example.com');
  await addSection(page, 'About');
  await side.getByLabel('Text', { exact: true }).fill('I write about the sea.');
  await side.getByLabel('Button', { exact: true }).fill('Say hello');
  await side.getByLabel('Button goes to').fill('/#faq');
  await side.getByLabel('Small note under the button').fill('Book clubs welcome.');
  await page.locator('.hb-publish').click();
  await expect(page.locator('.hb-status')).toContainText('Published.');

  const reader = await page.context().browser()!.newPage();
  await reader.goto(new URL('/', page.url()).href);
  await expect(reader.locator('.hero .sec-latest a')).toHaveText('On Leaving');
  await expect(reader.locator('.sec-story h2')).toHaveText('Sixty-two years under.');
  await expect(reader.locator('.sec-story-text p')).toHaveCount(2);
  const featured = reader.locator('.sec-featured');
  await expect(featured.getByRole('link', { name: 'Read chapter one' })).toHaveAttribute('href', '/books/the-salt-road/chapter-1');
  await expect(featured.getByRole('link', { name: 'Write to me' })).toHaveAttribute('href', 'mailto:amrita@example.com');
  await expect(featured.locator('.sec-facts')).toContainText('1 chapter');
  await expect(reader.locator('.sec-about').getByRole('link', { name: 'Say hello' })).toHaveAttribute('href', '/#faq');
  await expect(reader.locator('.sec-about .sec-note')).toHaveText('Book clubs welcome.');
  await expect(reader.locator('.article-list .article-meta')).toContainText('min read');
  // the home header links only to published archive pages (no section anchors, RSS, or hero CTA)
  await expect(reader.locator('.hero').getByRole('link', { name: 'Read the latest' })).toHaveAttribute('href', '/articles');
  await expect(reader.locator('.site-header nav a')).toHaveText(['Articles', 'Books']);
  await expect(reader.locator('.site-header').getByRole('link', { name: 'Articles' })).toHaveAttribute('href', '/articles');
  await expect(reader.locator('.site-header').getByRole('link', { name: 'Books' })).toHaveAttribute('href', '/books');
  await expect(reader.locator('.site-header').getByRole('link', { name: 'Read the latest' })).toHaveCount(0);
  const articlesPage = await (await request.get('/articles')).text();
  expect(articlesPage).toContain('On Leaving');
  const booksPage = await (await request.get('/books')).text();
  expect(booksPage).toContain('The Salt Road');
  const answers = reader.locator('.sec-faq details');
  await expect(answers.nth(0)).toHaveAttribute('open', '');
  await expect(answers.nth(1)).not.toHaveAttribute('open', '');
  await answers.nth(1).locator('summary').focus();
  await reader.keyboard.press('Enter');
  await expect(answers.nth(1)).toHaveAttribute('open', '');
  await expect(answers.nth(1)).toContainText('Yes, always.');
  const data = await reader.locator('script[type="application/ld+json"]').allTextContents();
  const faqData = data.map((d) => JSON.parse(d)).find((d) => d['@type'] === 'FAQPage');
  expect(faqData.mainEntity.map((q: { name: string }) => q.name)).toEqual(['Is it finished?', 'Can I write to you?']);

  // fonts: the site's own, matching the one the writer writes in, until others are chosen and activated
  const book = () => reader.locator('.site').evaluate((e) => getComputedStyle(e).getPropertyValue('--book'));
  // (the faces the page has drawn with: the site's own, whatever the device has)
  const drawn = () => reader.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')); });
  expect(await book()).toMatch(/^\s*Gelasio, serif/);
  expect(await drawn()).toContain('Gelasio');
  await tab(page, 'Site', 'Theme');
  await expect(page.locator('.th-font-summary p')).toHaveText(['Headings: Gelasio, the theme’s own', 'Text: Gelasio, as you write']);
  const change = page.getByRole('button', { name: 'Change fonts…' });
  await change.click();
  const dialog = page.getByRole('dialog', { name: 'Site fonts' });
  const text = dialog.getByRole('radiogroup', { name: 'Text font' });
  const heading = dialog.getByRole('radiogroup', { name: 'Heading font' });
  await expect(text.getByRole('radio', { name: 'As you write (Gelasio)' })).toHaveAttribute('aria-checked', 'true');
  await expect(heading.getByRole('radio', { name: /^The theme’s own/ })).toBeFocused();
  await expect(dialog.locator('.sf-label')).toHaveText(['Heading font', 'Text font']);
  // only the site's own fonts are offered
  await expect(text.getByRole('radio')).toHaveText(['As you write (Gelasio)', 'Gelasio', 'Loggia', 'Libre Baskerville', 'EB Garamond', 'Charis SIL', 'Caladea', 'Fidela', 'Jost', 'iA Writer Quattro']);
  await text.getByRole('radio', { name: 'Jost' }).click();
  await expect(text.getByRole('radio', { name: 'Jost' })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.locator('.sf-sample p')).toHaveCSS('font-family', /Jost/);
  await heading.getByRole('radio', { name: 'Libre Baskerville' }).click();
  // chosen, not yet active: the site is as it was
  await reader.reload();
  expect(await book()).toMatch(/^\s*Gelasio/);
  // tried first: only the writer sees it
  const [trying] = await Promise.all([page.context().waitForEvent('page'), dialog.getByRole('link', { name: 'Preview the site in these fonts' }).click()]);
  await expect(trying.locator('.preview-bar')).toContainText('You are trying other fonts.');
  expect(await trying.locator('.site').evaluate((e) => getComputedStyle(e).getPropertyValue('--book'))).toContain('Jost');
  await reader.reload();
  expect(await book()).toMatch(/^\s*Gelasio/);
  await trying.getByRole('link', { name: 'Stop trying them' }).click();
  await expect(trying.locator('.preview-bar')).toHaveCount(0);
  await trying.close();
  await dialog.getByRole('button', { name: 'Activate' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.th-font-status')).toHaveText('The new fonts are active. Readers see them now.');
  await expect(change).toBeFocused();
  await reader.reload();
  expect(await book()).toContain('Jost');
  expect(await reader.locator('.sec-story h2').evaluate((e) => getComputedStyle(e).fontFamily)).toContain('Libre Baskerville');
  expect(await drawn()).toEqual(expect.arrayContaining(['Jost', 'Libre Baskerville']));
  expect((await request.get('/site-fonts/jost-latin-400-normal.woff2')).status()).toBe(200);
  expect(await reader.locator('link[rel="stylesheet"][href="/site-fonts/faces.css"]').count()).toBe(1);
  const faces = await (await request.get('/site-fonts/faces.css')).text();
  for (const family of ['Gelasio', 'Loggia', 'Libre Baskerville', 'EB Garamond', 'Charis SIL', 'Caladea', 'Fidela']) expect(faces, family).toContain(`font-family: '${family}'`);
  const loggia = faces.match(/\/site-fonts\/loggia-[\w-]+\.woff2/)![0];
  expect((await request.get(loggia)).headers()['content-type']).toBe('font/woff2');

  // thought better of: Escape leaves the fonts as they were
  await change.click();
  await text.getByRole('radio', { name: 'Jost' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(text.getByRole('radio', { name: 'Fidela' })).toHaveAttribute('aria-checked', 'true');
  await expect(text.getByRole('radio', { name: 'Fidela' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await reader.reload();
  expect(await book()).toContain('Jost');
  // and back to the font written in
  await change.click();
  await text.getByRole('radio', { name: 'As you write (Gelasio)' }).click();
  await dialog.getByRole('button', { name: 'Activate' }).click();
  await expect(dialog).toBeHidden();
  await reader.reload();
  expect(await book()).toMatch(/^\s*Gelasio/);
  await reader.close();
  expect(errors).toEqual([]);
});

// (the studio opened at another address than the server's own name, as from another computer)
test('trying a theme stays at the address the studio was opened at', async ({ browser, baseURL }) => {
  const other = baseURL!.replace('localhost', '127.0.0.1');
  const context = await browser.newContext({ baseURL: other });
  const page = await context.newPage();
  await signIn(page);
  await firstRun(page);
  await page.goto('/api/gf-studio/site/theme/preview?theme=ink');
  expect(new URL(page.url()).origin).toBe(new URL(other).origin);
  await expect(page.locator('.site')).toHaveAttribute('data-theme', 'ink');
  await page.getByRole('link', { name: 'Stop trying it' }).click();
  expect(new URL(page.url()).origin).toBe(new URL(other).origin);
  await expect(page.locator('.site')).toHaveAttribute('data-theme', 'paper');
  await context.close();
});
