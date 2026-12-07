import { expect, test } from '@playwright/test';
import { allowAppConnections, body, bookOnServer, connectApp, firstRun, mcpTool, newBook, resetStudio, signIn } from './helpers';

// An AI app edits the open chapter while the writer is in it (docs/mcp-connector.md,
// Editing alongside the writer): no twin chapter, nothing lost, the editor shows the app's words.

test.beforeEach(async ({ page }) => {
  await resetStudio();
  await allowAppConnections();
  await signIn(page);
  await firstRun(page);
  await newBook(page);
  await page.keyboard.type('The cyclone came in the night.');
  await expect.poll(async () => (await bookOnServer(page)).chapters[0]).toContain('The cyclone came in the night.');
});

async function connectAndRead(page: import('@playwright/test').Page, request: import('@playwright/test').APIRequestContext) {
  const { id, order } = await bookOnServer(page);
  const studio = page.url();
  // the sign-in page is its own tab, so the book stays open in this one
  const consent = await page.context().newPage();
  const { token } = await connectApp(consent, request, 'E2E Assistant');
  await consent.close();
  expect(page.url()).toBe(studio);
  const read = await mcpTool(request, token, 'read_chapter', { item_id: id, chapter_id: order[0] });
  return { token, id, chapter: order[0], refs: read.paragraphs.map((p: { ref: string }) => p.ref) as string[] };
}

test('an app’s edit to the open chapter shows up in the editor, with who made it', async ({ page, request }) => {
  const { token, id, chapter, refs } = await connectAndRead(page, request);
  const r = await mcpTool(request, token, 'insert_paragraphs', { item_id: id, chapter_id: chapter, after: refs[0], content: 'By morning the river had risen.' });
  expect(r.changed).toBe(true);

  await expect(body(page)).toContainText('By morning the river had risen.', { timeout: 30_000 });
  await expect(page.locator('#hint')).toContainText('E2E Assistant is editing');
  await expect(page.locator('#chapters .chapter')).toHaveCount(1);
});

test('the writer keeps typing while an app edits elsewhere in the chapter: both are kept, in one chapter', async ({ page, request }) => {
  const { token, id, chapter } = await connectAndRead(page, request);
  await page.bringToFront();
  await page.locator('#chapters .chapter-body').first().click();
  await page.keyboard.press('ControlOrMeta+End');

  const typing = (async () => {
    for (const w of ' The radio went quiet, and nobody slept.'.split(/(?= )/)) {
      await page.keyboard.type(w, { delay: 40 });
    }
  })();
  const r = await mcpTool(request, token, 'insert_paragraphs', { item_id: id, chapter_id: chapter, after: 'start', content: 'Chapter weather: wind from the south.' });
  expect(r.changed).toBe(true);
  await typing;

  await expect.poll(async () => (await bookOnServer(page)).chapters[0], { timeout: 30_000 })
    .toBe('<p>Chapter weather: wind from the south.</p><p>The cyclone came in the night. The radio went quiet, and nobody slept.</p>');
  await expect(body(page)).toContainText('Chapter weather: wind from the south.', { timeout: 30_000 });
  await expect(body(page)).toContainText('nobody slept.');
  await expect(page.locator('#chapters .chapter')).toHaveCount(1);
  expect((await bookOnServer(page)).order).toHaveLength(1);
});
