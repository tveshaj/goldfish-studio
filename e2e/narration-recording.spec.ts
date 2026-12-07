import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { askMe, body, bookOnServer, confirmBox, firstRun, newArticle, newBook, openPublish, resetStudio, sayYes, signIn } from './helpers';
import { E2E_DATABASE_URL } from './env';

function wave() {
  const samples = 24000;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(24000, 24);
  bytes.writeUInt32LE(48000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(6000 * Math.sin(i * 2 * Math.PI * 440 / 24000)), 44 + i * 2);
  return bytes;
}

test.beforeEach(resetStudio);

test('AI narration is generated privately and published only after review', async ({ page, browser }) => {
  test.skip(!process.env.TEST_KOKORO_DIRECTORY || process.env.GOLDFISH_MODEL_DIR !== process.env.TEST_KOKORO_DIRECTORY, 'Requires a verified disposable Kokoro fixture.');
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  for (const data of [{ enabled: true }, { aiEnabled: true }]) {
    const response = await page.request.post('/api/gf-studio/site/narration', { headers: { origin: 'http://localhost:3210' }, data });
    expect(response.ok(), await response.text()).toBe(true);
  }
  await newArticle(page, 'The Quiet Shore');
  await page.keyboard.type('The morning began with a song.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The morning began');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');
  await panel.getByRole('button', { name: 'Narration', exact: true }).click();
  await panel.getByRole('button', { name: 'Generate narration' }).click();
  await expect(panel.getByText('Ready for review', { exact: true })).toBeVisible({ timeout: 60_000 });
  const reader = await browser.newContext();
  const readerPage = await reader.newPage();
  await readerPage.goto('/articles/the-quiet-shore');
  await expect(readerPage.getByRole('button', { name: 'Listen' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Publish recording' }).click();
  await expect(panel.getByText('Published recording', { exact: true })).toBeVisible();
  await readerPage.reload();
  await expect(readerPage.getByRole('button', { name: 'Listen' })).toBeVisible();
  await panel.getByRole('button', { name: 'Close' }).click();
  await body(page).evaluate((node: HTMLElement) => {
    node.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.type(' The light returned.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The light returned.');
  await openPublish(page);
  await askMe(page);
  await panel.locator('.sp-go').click();
  const confirmation = confirmBox(page);
  await expect(confirmation).toContainText('replacement will be generated privately');
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  await readerPage.reload();
  await expect(readerPage.getByRole('button', { name: 'Listen' })).toBeVisible();
  await panel.locator('.sp-go').click();
  await confirmation.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');
  await readerPage.reload();
  await expect(readerPage.getByRole('button', { name: 'Listen' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Narration', exact: true }).click();
  await expect(panel.getByText('Ready for review', { exact: true })).toBeVisible({ timeout: 60_000 });
  await readerPage.reload();
  await expect(readerPage.getByRole('button', { name: 'Listen' })).toHaveCount(0);
  await reader.close();
});

test('a recording is reviewed privately before readers can listen', async ({ page, browser }) => {
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  const settings = await page.request.post('/api/gf-studio/site/narration', {
    headers: { origin: 'http://localhost:3210' }, data: { enabled: true },
  });
  expect(settings.ok()).toBe(true);
  await newArticle(page, 'A narrated story');
  await page.keyboard.type('The morning began with a song.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The morning began');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');
  await panel.getByRole('button', { name: 'Narration', exact: true }).click();
  await panel.getByLabel('Recording', { exact: true }).setInputFiles({
    name: 'voice.wav', mimeType: 'audio/wav', buffer: wave(),
  });
  await panel.getByLabel('Recording quality').selectOption('32');
  await panel.getByRole('button', { name: 'Upload recording' }).click();
  await expect(panel.getByText('Ready for review')).toBeVisible();
  const preview = panel.getByLabel('Recording preview');
  const recording = panel.locator('.sp-narration-recording');
  const uploadSection = panel.locator('.sp-narration-source').filter({ has: page.getByRole('heading', { name: 'Upload a recording' }) });
  const recordingBox = await recording.boundingBox();
  const uploadBox = await uploadSection.boundingBox();
  const previewBox = await preview.boundingBox();
  const publishBox = await panel.getByRole('button', { name: 'Publish recording' }).boundingBox();
  expect(recordingBox!.y).toBeLessThan(uploadBox!.y);
  expect(previewBox!.width).toBeGreaterThan(recordingBox!.width / 2);
  expect(Math.abs(publishBox!.x + publishBox!.width - (previewBox!.x + previewBox!.width))).toBeLessThan(2);
  await page.setViewportSize({ width: 650, height: 900 });
  await expect(preview).toBeVisible();
  expect(await recording.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  const previewUrl = await preview.getAttribute('src');
  expect(previewUrl).toBeTruthy();
  const downloaded = page.waitForEvent('download');
  await panel.getByRole('link', { name: 'Download recording' }).click();
  expect((await downloaded).suggestedFilename()).toBe('narration.mp3');

  const reader = await browser.newContext();
  const readerPage = await reader.newPage();
  const previewResponse = await readerPage.request.get(previewUrl!, { maxRedirects: 0 });
  expect(previewResponse.status()).not.toBe(200);
  await readerPage.goto('/articles/a-narrated-story');
  await expect(readerPage.getByRole('button', { name: 'Listen' })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Publish recording' }).click();
  await expect(panel.getByText('Published recording', { exact: true })).toBeVisible();
  const requests: string[] = [];
  readerPage.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/narration/')) requests.push(request.url()); });
  await readerPage.reload();
  const listen = readerPage.getByRole('button', { name: 'Listen' });
  await expect(listen).toBeVisible();
  expect(requests).toEqual([]);
  await listen.click();
  await expect(readerPage.getByLabel('Audio narration')).toBeVisible();
  await expect(readerPage.getByLabel('Audio narration')).toBeFocused();
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  const response = await readerPage.request.get(requests[0], { headers: { Range: 'bytes=0-9' } });
  expect(response.status()).toBe(206);
  expect((await response.body()).length).toBe(10);

  const exported = await page.request.get('/api/gf-studio/library/export');
  expect(exported.ok()).toBe(true);
  const archive = await exported.body();
  const bookId = (await bookOnServer(page)).id;
  const rpc = (method: string, args: unknown[]) => page.request.post('/api/gf-studio/library/rpc', {
    headers: { origin: 'http://localhost:3210' }, data: { method, args },
  });
  const listed = await page.request.get('/api/gf-studio/site/narration/recordings', {
    params: { book: bookId, forDeletion: '1' },
  });
  const ids = (await listed.json()).result;
  expect(ids).toHaveLength(1);
  const unconfirmed = await rpc('deleteBook', [bookId]);
  expect(unconfirmed.status()).toBe(400);
  expect((await readerPage.request.get(requests[0])).status()).toBe(200);
  const removed = await rpc('deleteBook', [bookId, ids]);
  expect(removed.ok()).toBe(true);
  expect((await removed.json()).result).toBe(true);
  expect((await readerPage.request.get(requests[0])).status()).toBe(404);

  const imported = await page.request.post('/api/gf-studio/library/import', {
    headers: { origin: 'http://localhost:3210', 'content-type': 'application/zip' },
    data: archive,
  });
  expect(imported.ok(), await imported.text()).toBe(true);
  expect((await imported.json()).result).toEqual({ added: 1, skipped: 0 });
  await page.goto('/studio/');
  await page.locator('#shelves .book').first().click();
  await openPublish(page);
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');
  await panel.getByRole('button', { name: 'Narration', exact: true }).click();
  await expect(panel.getByText('Restored recording: review before attaching')).toBeVisible();
  await expect(panel.getByLabel('Recording preview')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Publish recording' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Attach to this text' }).click();
  await expect(panel.getByRole('button', { name: 'Publish recording' })).toBeVisible();
  await panel.getByRole('button', { name: 'Publish recording' }).click();
  await expect(panel.getByText('Published recording', { exact: true })).toBeVisible();
  await reader.close();
});

test('upload offers optional cleanup and a private comparison before acceptance', async ({ page, request }) => {
    await sayYes(page);
    await signIn(page);
    await firstRun(page);
    await page.request.post('/api/gf-studio/site/narration', {
      headers: { origin: 'http://localhost:3210' }, data: { enabled: true },
    });
    const sql = postgres(E2E_DATABASE_URL, { max: 1 });
    try {
      await sql`insert into site_settings (key, value) values ('narration_cleanup_enabled', '1')`;
      await page.route('**/api/gf-studio/site/narration/cleanup/model', (route) => route.fulfill({ json: { result: {
        enabled: true, accepted: true, ready: true, supported: true, missing: [],
      } } }));
      let runs = 0;
      // Exercise the real candidate/review APIs with an audio fixture, not licensed inference.
      await page.route('**/api/gf-studio/site/narration/cleanup?*', async (route) => {
        if (route.request().method() !== 'POST') { await route.continue(); return; }
        runs++;
        if (runs === 1) {
          await route.fulfill({ status: 409, json: { error: 'Cleanup fixture failed. Your original recording is unchanged.' } });
          return;
        }
        expect(route.request().headers()['x-goldfish-device-id']).toMatch(/^[a-f0-9-]{36}$/);
        const id = new URL(route.request().url()).searchParams.get('id')!;
        const [candidate] = await sql`
          insert into narration_cleanups (recording_id, generation, pending_id, bytes)
          select id, generation, id, bytes from narration_recordings where id::text = ${id}
          returning id, recording_id as "recordingId"`;
        await route.fulfill({ json: { result: candidate } });
      });
      await newArticle(page, 'A cleaned recording');
      await page.keyboard.type('The morning began with a song.');
      await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('The morning began');
      await openPublish(page);
      const panel = page.locator('#goldfish-publish');
      await panel.locator('.sp-go').click();
      await expect(panel.locator('.sp-summary')).toContainText('Published.');
      await panel.getByRole('button', { name: 'Narration', exact: true }).click();
      await askMe(page);
      await panel.getByLabel('Recording', { exact: true }).setInputFiles({ name: 'voice.wav', mimeType: 'audio/wav', buffer: wave() });
      await panel.getByRole('button', { name: 'Upload recording' }).click();
      const invitation = confirmBox(page);
      await expect(invitation).toContainText('Clean this recording?');
      expect(runs).toBe(0);
      await invitation.getByRole('button', { name: 'Keep original' }).click();
      const original = await panel.getByLabel('Recording preview', { exact: true }).getAttribute('src');
      await panel.getByRole('button', { name: 'Clean recording', exact: true }).click();
      await expect(panel.locator('.sp-narration').getByRole('status')).toContainText('Cleanup fixture failed');
      expect(await panel.getByLabel('Recording preview', { exact: true }).getAttribute('src')).toBe(original);
      await panel.getByRole('button', { name: 'Clean recording', exact: true }).click();
      const comparison = panel.getByLabel('Cleaned recording preview');
      await expect(comparison).toBeVisible();
      expect(await panel.getByLabel('Recording preview', { exact: true }).getAttribute('src')).toBe(original);
      expect((await request.get((await comparison.getAttribute('src'))!)).status()).toBe(401);
      await panel.getByRole('button', { name: 'Keep original', exact: true }).click();
      await expect(comparison).toHaveCount(0);
      expect(await panel.getByLabel('Recording preview', { exact: true }).getAttribute('src')).toBe(original);
      await panel.getByRole('button', { name: 'Clean recording', exact: true }).click();
      await expect(comparison).toBeVisible();
      await panel.getByRole('button', { name: 'Use cleaned recording', exact: true }).click();
      await confirmBox(page).getByRole('button', { name: 'Use cleaned recording', exact: true }).click();
      await expect(comparison).toHaveCount(0);
      expect(await panel.getByLabel('Recording preview', { exact: true }).getAttribute('src')).not.toBe(original);
      await expect(panel.getByRole('button', { name: 'Publish recording', exact: true })).toBeVisible();
      expect(await sql`select id from narration_recordings where state = 'published'`).toHaveLength(0);
    } finally { await sql.end(); }
});

test('a chapter recording is available only on its published chapter', async ({ page, browser }) => {
  await sayYes(page);
  await signIn(page);
  await firstRun(page);
  const settings = await page.request.post('/api/gf-studio/site/narration', {
    headers: { origin: 'http://localhost:3210' }, data: { enabled: true },
  });
  expect(settings.ok()).toBe(true);
  await newBook(page, 'The Listening Road');
  await page.keyboard.type('The road began at the sea.');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(page.locator('#chapters .chapter')).toHaveCount(2);
  await page.keyboard.type('Another chapter.');
  await expect.poll(async () => (await bookOnServer(page)).chapters.join(' ')).toContain('Another chapter.');
  await openPublish(page);
  const panel = page.locator('#goldfish-publish');
  await panel.getByLabel('Publish Chapter 1', { exact: true }).check();
  await panel.locator('.sp-go').click();
  await expect(panel.locator('.sp-summary')).toContainText('Published.');
  await panel.getByRole('button', { name: 'Chapter 1', exact: true }).click();
  await panel.getByRole('button', { name: 'Open narration' }).click();
  await panel.getByLabel('Recording', { exact: true }).setInputFiles({
    name: 'voice.wav', mimeType: 'audio/wav', buffer: wave(),
  });
  await panel.getByRole('button', { name: 'Upload recording' }).click();
  await expect(panel.getByText('Ready for review')).toBeVisible();
  await panel.getByRole('button', { name: 'Publish recording' }).click();
  await expect(panel.getByText('Published recording', { exact: true })).toBeVisible();

  const reader = await browser.newContext();
  const readerPage = await reader.newPage();
  await readerPage.goto('/books/the-listening-road');
  await expect(readerPage.getByRole('button', { name: 'Listen' })).toHaveCount(0);
  const requests: string[] = [];
  readerPage.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/narration/')) requests.push(request.url()); });
  await readerPage.goto('/books/the-listening-road/chapter-1');
  const listen = readerPage.getByRole('button', { name: 'Listen' });
  await expect(listen).toBeVisible();
  expect(requests).toEqual([]);
  await listen.click();
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  expect((await readerPage.request.get(requests[0])).status()).toBe(200);

  await askMe(page);
  // the chapter's own page, with its narration one line above the text
  await panel.locator('.sp-side').getByRole('button', { name: 'Chapter 1', exact: true }).click();
  await expect(panel.locator('.sp-voice-status')).toHaveText('Published');
  await panel.getByRole('button', { name: 'Unpublish' }).click();
  const confirmation = page.getByRole('dialog', { name: /take .* off the site/i });
  await expect(confirmation).toContainText('recordings will be deleted');
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  expect((await readerPage.request.get(requests[0])).status()).toBe(200);
  await panel.getByRole('button', { name: 'Unpublish' }).click();
  await confirmation.getByRole('button', { name: 'Unpublish' }).click();
  await expect(panel.locator('.sp-summary')).toContainText('Taken off the site.');
  expect((await readerPage.request.get(requests[0])).status()).toBe(404);
  expect((await readerPage.request.get('/books/the-listening-road/chapter-1')).status()).toBe(404);
  await reader.close();
});
