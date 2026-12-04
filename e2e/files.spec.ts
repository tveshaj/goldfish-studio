import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';
import { backupDays, body, bookOnServer, emptyLibrary, firstRun, menu, newArticle, newBook, resetStudio, signIn, stored, storedPaths, tab, watch } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// what Google Docs' "Download as Word" holds, as far as the import reads it
async function docx(): Promise<Buffer> {
  const p = (text: string, style = '', run = '') =>
    `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r>${run ? `<w:rPr>${run}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${[
    p('The Salt Road', 'Title'),
    p('Chapter 1', 'Heading1'),
    p('The first chapter opens here.'),
    p('It has a second paragraph.'),
    p('The Long Way Home', 'Heading1'),
    p('She walked back alone.'),
    p('slowly', '', '<w:i/>'),
  ].join('')}</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

test.beforeEach(async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
});

test('a Word file from Google Docs comes in as a book, a chapter per heading', async ({ page }) => {
  const errors = watch(page);
  await page.getByRole('button', { name: 'Import manuscript' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import manuscript' });
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose files' }).click();
  await (await chooser).setFiles({ name: 'The Salt Road.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await docx() });
  await expect(dialog).toContainText('The Salt Road.docx');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();

  await expect(page.locator('.book')).toHaveCount(1);
  await page.locator('.book').first().click();
  await expect(page.locator('#tp-title')).toHaveText('The Salt Road');
  await expect(page.locator('#chapters .chapter')).toHaveCount(2);
  await expect(body(page, 0)).toContainText('The first chapter opens here.');
  await expect(page.locator('#chapters .chapter').nth(1).locator('.chapter-head')).toContainText('The Long Way Home');
  await expect(body(page, 1).locator('i')).toHaveText('slowly');

  const saved = await bookOnServer(page);
  expect(saved.id).toMatch(/^book-[0-9A-F]{2}[1-9ABC][a-z]{2,}$/);
  expect(saved.chapters[0]).toBe('<p>The first chapter opens here.</p><p>It has a second paragraph.</p>');
  expect(errors).toEqual([]);
});

test('a screenplay keeps its own formatting and export choices in the editor header', async ({ page }) => {
  await page.getByRole('button', { name: 'Import manuscript' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import manuscript' });
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose files' }).click();
  await (await chooser).setFiles({
    name: 'Scene.fountain', mimeType: 'text/plain',
    buffer: Buffer.from('Title: Scene\n\nINT. ROOM - DAY\n\nSomeone enters.\n')
  });
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.locator('.book')).toHaveCount(1);
  await page.locator('.book').first().click();
  await expect(page.locator('#editor-view')).toHaveClass(/script-mode/);
  const element = await menu(page, ['Format', 'Scene Heading'], { open: true });
  await expect(element).toBeVisible();
  await expect(page.locator('#gs-menu .nwm-top.open')).not.toContainText('Body Font');
  await page.keyboard.press('Escape');
  const fountain = await menu(page, ['Document', 'Export', 'Fountain (.fountain)'], { open: true });
  await expect(fountain).toBeVisible();
});

test('manuscript dialog validates drops, cancels and imports only after confirmation', async ({ page }) => {
  const trigger = page.getByRole('button', { name: 'Import manuscript' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Import manuscript' });
  await expect(dialog.getByRole('button', { name: 'Choose files' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose a file to import.');
  const drop = dialog.locator('.gs-import-drop');
  await drop.evaluate((target) => {
    const data = new DataTransfer();
    data.items.add(new File(['not a manuscript'], 'backup.zip'));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: data }));
  });
  await expect(dialog.getByRole('alert')).toContainText('not a supported file');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.locator('.book')).toHaveCount(0);

  await trigger.click();
  await drop.evaluate((target) => {
    const data = new DataTransfer();
    data.items.add(new File(['First imported line.'], 'Draft.txt', { type: 'text/plain' }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: data }));
  });
  await expect(dialog).toContainText('Draft.txt');
  await expect(page.locator('.book')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.locator('.book')).toHaveCount(1);
});

test('chapter import adds to a book and is unavailable for articles', async ({ page }) => {
  await tab(page, 'Settings', 'Options');
  await page.getByRole('switch', { name: 'More exports' }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await tab(page, 'Library');
  await newBook(page, 'Original book');
  await page.keyboard.type('Original writing.');
  await menu(page, ['Document', 'Import Chapters…']);
  const dialog = page.getByRole('dialog', { name: 'Import chapters' });
  await dialog.locator('.gs-import-drop').evaluate((target) => {
    const data = new DataTransfer();
    data.items.add(new File(['Imported writing.'], 'New chapter.txt', { type: 'text/plain' }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: data }));
  });
  await expect(dialog).toContainText('New chapter.txt');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.locator('#chapters .chapter')).toHaveCount(2);
  await expect(body(page, 0)).toContainText('Original writing.');
  await expect(body(page, 1)).toContainText('Imported writing.');
  await page.locator('#back-to-shelf').click();
  await newArticle(page);
  const row = await menu(page, ['Document', 'Import Chapters…'], { open: true });
  await expect(row).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#gs-menu .nwm-top.open')).not.toContainText('Import Manuscripts…');
  expect(await page.evaluate(async () => (await (window as unknown as {
    Studio: { shortcuts: () => Promise<{ sections: { rows: { label: string }[] }[] }> }
  }).Studio.shortcuts()).sections.flatMap((section) => section.rows.map((item) => item.label)))).not.toContain('Import manuscripts');
  await page.keyboard.press('Escape');
  const before = await bookOnServer(page);
  expect(await page.evaluate('importChaptersIntoBook([{ name: "test", chapters: [{ paras: [{ text: "unwanted" }] }] }], null)')).toBe(0);
  expect((await bookOnServer(page)).order).toEqual(before.order);
});

test('a book leaves as an EPUB and as a Word file', async ({ page }) => {
  await newBook(page, 'Red Pill, Blue Pill');
  await page.keyboard.type('The agony of awareness.');

  let download = page.waitForEvent('download');
  await menu(page, ['Document', 'Export', 'EPUB (.epub)']);
  const epub = await download;
  expect(epub.suggestedFilename()).toMatch(/\.epub$/);
  const book = await JSZip.loadAsync(readFileSync(await epub.path()));
  expect(await book.file('mimetype')!.async('string')).toBe('application/epub+zip');
  const pages = await Promise.all(Object.keys(book.files).filter((n) => /\.x?html$/.test(n)).map((n) => book.file(n)!.async('string')));
  expect(pages.join('\n')).toContain('The agony of awareness.');

  download = page.waitForEvent('download');
  await menu(page, ['Document', 'Export', 'Word (.docx)']);
  const word = await download;
  expect(word.suggestedFilename()).toMatch(/\.docx$/);
  const doc = await JSZip.loadAsync(readFileSync(await word.path()));
  expect(await doc.file('word/document.xml')!.async('string')).toContain('The agony of awareness.');

  // a PDF is the browser's own printing, from a frame that holds the book
  await page.evaluate(() => {
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n instanceof HTMLIFrameElement) n.addEventListener('load', () => { (window as unknown as { printed?: string }).printed = n.contentDocument?.body.textContent ?? ''; });
      }
    }).observe(document.body, { childList: true });
  });
  await menu(page, ['Document', 'Export', 'PDF (.pdf)']);
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: string }).printed ?? '')).toContain('The agony of awareness.');
});

test('what only the desktop app can do says so', async ({ page }) => {
  await newBook(page);
  await page.keyboard.type('A page.');
  const answers = await page.evaluate(async () => {
    const neo = (window as unknown as { neo: Record<string, (...a: unknown[]) => Promise<unknown>> }).neo;
    return {
      paint: await neo.paintCover('b', 'text', {}),
      email: await neo.emailDraft({}),
      update: await neo.checkForUpdate(),
      paperback: await neo.printPaperback({}).catch((e: Error) => e.message),
      secret: await neo.hasSecret('openai'),
    };
  });
  expect(answers.paint).toEqual({ error: expect.stringContaining('desktop app') });
  expect(answers.email).toEqual({ ok: false });
  expect(answers.update).toMatchObject({ hasUpdate: false, currentVersion: '2.0.0' });
  expect(answers.paperback).toContain('desktop app');
  expect(answers.secret).toBe(false);

  await menu(page, ['More', 'Options…']);
  await expect(page.locator('.options-modal')).toBeVisible();
  await expect(page.locator('.options-modal [data-opt="feature:cards"]')).toBeVisible();
  await expect(page.locator('.options-modal [data-opt="feature:covers"]')).toBeHidden();
});

test('a picture becomes a book\'s cover, and only a picture', async ({ page }) => {
  await newBook(page);
  const { id } = await bookOnServer(page);
  await page.locator('#back-to-shelf').click();
  const tile = page.locator('.book').first();

  const chooser = page.waitForEvent('filechooser');
  await tile.click({ button: 'right' });
  await page.locator('.pop-menu button', { hasText: 'Cover' }).click();
  await page.locator('.pop-menu button', { hasText: 'Set cover art' }).click();
  await (await chooser).setFiles({ name: 'cover.png', mimeType: 'image/png', buffer: PNG });

  await expect(page.locator('.book.has-cover')).toHaveCount(1);
  const [cover] = (await storedPaths(`${id}/cover-`)).map((p) => p.split('/').pop());
  expect(cover).toMatch(/^cover-\d+\.png$/);
  const picture = await page.request.get(`/api/gf-studio/library/file/${id}/${cover}`);
  expect(picture.status()).toBe(200);
  expect(picture.headers()['content-type']).toBe('image/png');
  // a book's other files are not served from there
  expect((await page.request.get(`/api/gf-studio/library/file/${id}/book.json`)).status()).toBe(404);

  const origin = new URL(page.url()).origin;
  const notPicture = await page.request.post(`/api/gf-studio/library/cover?book=${id}`, { headers: { origin, 'content-type': 'image/png' }, data: Buffer.from('<svg onload=alert(1)>') });
  expect(notPicture.status()).toBe(415);
});

test('the spellcheck pass finds a misspelling, with the dictionary in a worker', async ({ page }) => {
  const errors = watch(page);
  await newBook(page);
  await page.keyboard.type('The wether turned.');
  await menu(page, ['Edit', 'Spellcheck Pass']);
  await expect.poll(() => page.evaluate(() => {
    const marks = CSS.highlights.get('neo-spell');
    return marks ? [...marks].map((r) => r.toString()) : [];
  })).toEqual(['wether']);
  expect(errors).toEqual([]);
});

test('books and articles survive a Goldfish library ZIP round trip', async ({ page }) => {
  await newBook(page, 'Red Pill, Blue Pill');
  await page.keyboard.type('The agony of awareness.');
  const { id, order } = await bookOnServer(page);
  await expect.poll(() => stored(`${id}/chapters/${order[0]}.html`)).toContain('The agony of awareness.');
  await page.evaluate('backToShelf()');
  await newArticle(page, 'The Sea');
  await page.keyboard.type('The sea is quiet.');
  const article = await bookOnServer(page);
  expect(article.id).toMatch(/^article-[0-9A-F]{2}[1-9ABC][a-z]{2,}$/);
  await expect.poll(() => stored(`${article.id}/chapters/${article.order[0]}.html`)).toContain('The sea is quiet.');
  await page.evaluate('backToShelf()');
  await tab(page, 'Settings', 'Backups');
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download library (.zip)' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^Goldfish Studio Library \d{4}-\d{2}-\d{2}\.zip$/);
  const bytes = readFileSync(await file.path());
  const zip = await JSZip.loadAsync(bytes);
  expect(Object.keys(zip.files)).toEqual(expect.arrayContaining([
    'Goldfish Studio Library/library.json', 'Goldfish Studio Library/_catalog.txt',
    `Goldfish Studio Library/${id}/book.json`, `Goldfish Studio Library/${id}/chapters/${order[0]}.html`,
    `Goldfish Studio Library/${article.id}/article.json`, `Goldfish Studio Library/${article.id}/chapters/${article.order[0]}.html`,
    `Goldfish Studio Library/${id}/notes.html`, `Goldfish Studio Library/${id}/outline.html`, `Goldfish Studio Library/${id}/darlings.json`, `Goldfish Studio Library/${id}/stickies.json`,
  ]));
  expect(JSON.parse(await zip.file(`Goldfish Studio Library/${id}/book.json`)!.async('string'))).toMatchObject({ id, title: 'Red Pill, Blue Pill', chapterOrder: order });
  expect(JSON.parse(await zip.file(`Goldfish Studio Library/${article.id}/article.json`)!.async('string'))).toMatchObject({ id: article.id, title: 'The Sea', goldfish: { type: 'article' } });
  expect(zip.file(`Goldfish Studio Library/${article.id}/book.json`)).toBeNull();
  expect(await zip.file('Goldfish Studio Library/_catalog.txt')!.async('string')).toContain(`Red Pill, Blue Pill  —  ${id}  —  shelf:`);

  await page.getByRole('button', { name: 'Add books and articles from a library .zip…' }).click();
  let dialog = page.getByRole('dialog', { name: 'Import library backup' });
  await dialog.locator('.gs-import-drop').evaluate((target, data) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(data)], 'library.zip', { type: 'application/zip' }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
  }, [...bytes]);
  const reloaded = page.waitForEvent('load');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.locator('#hint')).toContainText('2 not imported because their IDs already exist');
  await reloaded;
  await expect(page.locator('.sa-backups')).toBeVisible();
  await emptyLibrary();
  await page.getByRole('button', { name: 'Add books and articles from a library .zip…' }).click();
  dialog = page.getByRole('dialog', { name: 'Import library backup' });
  await dialog.locator('input[type=file]').setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog.getByRole('alert')).not.toBeEmpty();
  await dialog.locator('input[type=file]').setInputFiles({ name: 'library.zip', mimeType: 'application/zip', buffer: bytes });
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.locator('#hint')).toContainText('2 items added');
  await expect.poll(() => stored(`${article.id}/chapters/${article.order[0]}.html`)).toContain('The sea is quiet.');
  const origin = new URL(page.url()).origin;
  expect(await stored(`${id}/chapters/${order[0]}.html`)).toContain('The agony of awareness.');
  expect(await stored(`${article.id}/chapters/${article.order[0]}.html`)).toContain('The sea is quiet.');
  const junk = await page.request.post('/api/gf-studio/library/import', { headers: { origin, 'content-type': 'application/zip' }, data: Buffer.from('not a zip') });
  expect(junk.status()).toBe(400);
});

test('backups are created and deleted by the writer, including multiple on one day', async ({ page }) => {
  expect(await backupDays()).toEqual([]);
  await newBook(page);
  await page.keyboard.type('Something worth keeping.');
  await expect.poll(async () => (await bookOnServer(page)).chapters[0]).toContain('Something worth keeping.');
  await page.reload();
  await expect(page.locator('#editor-view')).toBeVisible();
  expect(await backupDays()).toEqual([]);
  await page.locator('#back-to-shelf').click();
  await tab(page, 'Settings', 'Backups');
  await expect(page.locator('.sa-backups')).toContainText('No backups yet');
  await page.getByRole('button', { name: 'Create backup' }).click();
  await expect(page.locator('.sa-backups a')).toHaveCount(1);
  await page.getByRole('button', { name: 'Create backup' }).click();
  await expect(page.locator('.sa-backups a')).toHaveCount(2);
  await expect(page.locator('.sa-backups li').first()).toContainText(/KB|MB/);
  expect(await backupDays()).toHaveLength(2);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    const row = page.locator('.sa-backups li').first();
    const bounds = await row.evaluate((el) => {
      const row = el.getBoundingClientRect();
      const link = el.querySelector('a')!.getBoundingClientRect();
      const button = el.querySelector('button')!.getBoundingClientRect();
      return { rowRight: row.right, linkRight: link.right, buttonLeft: button.left, buttonRight: button.right };
    });
    expect(bounds.buttonLeft - bounds.linkRight).toBeGreaterThanOrEqual(0);
    expect(bounds.buttonLeft - bounds.linkRight).toBeLessThanOrEqual(16);
    expect(Math.abs(bounds.rowRight - bounds.buttonRight)).toBeLessThanOrEqual(1);
  }
  const response = await page.request.get(await page.locator('.sa-backups a').first().getAttribute('href') || '');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('application/zip');

  await page.locator('.sa-backups button').first().click();
  const dialog = page.getByRole('dialog', { name: 'Delete this backup?' });
  await dialog.getByRole('button', { name: 'Delete backup' }).click();
  await expect(page.locator('.sa-backups a')).toHaveCount(1);
  expect(await backupDays()).toHaveLength(1);
});
