import { expect, test } from '@playwright/test';
import { allowAppConnections, bookOnServer, connectApp, firstRun, mcpCall, mcpTool, newBook, resetStudio, signIn, stored } from './helpers';

// Pictures come only from the writer (docs/mcp-connector.md, Images and covers)

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test.beforeEach(async ({ page }) => {
  await resetStudio();
  await allowAppConnections();
  await signIn(page);
  await firstRun(page);
  await newBook(page);
  await page.keyboard.type('The cyclone came in the night.');
  await expect.poll(async () => (await bookOnServer(page)).chapters[0]).toContain('The cyclone came in the night.');
});

test('a home picture and a cover, given by the writer; a picture from the site is refused', async ({ page, request }) => {
  const { id } = await bookOnServer(page);
  const consent = await page.context().newPage();
  const { token } = await connectApp(consent, request);

  // a home picture the app holds the bytes of
  const up = await mcpTool(request, token, 'upload_image', { purpose: 'home_section', data: PNG.toString('base64') });
  const home = await mcpTool(request, token, 'get_home');
  const about = await mcpTool(request, token, 'add_home_section', { type: 'about', data: { text: 'Hello.', image: up.image_id }, base_version: home.version });
  expect(about.version).toBeTruthy();
  const media = (await mcpTool(request, token, 'get_home')).sections.find((s: { type: string }) => s.type === 'about').data.image;
  expect(media).toMatch(/^[a-f0-9]{32}$/);
  expect((await mcpTool(request, token, 'upload_image', { purpose: 'home_section', data: Buffer.from('<svg/>').toString('base64') + 'AAAAAAAAAAAAAAAA' })).error.error).toBe('image_not_allowed');

  // a cover the writer chooses on the upload page
  const link = await mcpTool(request, token, 'create_image_upload_link', { purpose: 'cover', item_id: id });
  expect((await mcpTool(request, token, 'get_upload', { upload_id: link.upload_id })).error.error).toBe('upload_pending');
  await consent.goto(link.url);
  await expect(consent.getByRole('heading', { name: 'Give E2E Assistant a picture' })).toBeVisible();
  await expect(consent.getByText('the cover of “Red Pill, Blue Pill”')).toBeVisible();
  await consent.getByLabel('Picture').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: PNG });
  await consent.getByRole('button', { name: 'Send picture' }).click();
  await expect(consent.getByRole('heading', { name: 'Picture received' })).toBeVisible();
  const got = await mcpTool(request, token, 'get_upload', { upload_id: link.upload_id });
  const set = await mcpTool(request, token, 'set_cover', { item_id: id, image: got.image_id });
  expect(set.cover).toBe('own');
  const meta = JSON.parse((await stored(`${id}/book.json`))!);
  expect(meta.coverMode).toBe('image');
  expect(meta.coverImage).toMatch(/^cover-\d+\.png$/);
  // used once; and the link page says so
  expect((await mcpTool(request, token, 'set_cover', { item_id: id, image: got.image_id, replace_existing: true })).error.error).toBe('image_not_allowed');
  await consent.goto(link.url);
  await expect(consent.getByRole('heading', { name: 'This link has been used' })).toBeVisible();

  // replacing the writer's own cover needs their say-so
  const again = await mcpTool(request, token, 'upload_image', { purpose: 'cover', item_id: id, data: PNG.toString('base64') });
  expect((await mcpTool(request, token, 'set_cover', { item_id: id, image: again.image_id })).error.error).toBe('cover_exists');
  expect((await mcpTool(request, token, 'set_cover', { item_id: id, image: again.image_id, replace_existing: true })).cover).toBe('own');

  // back to the built-in cover, in another design
  const before = JSON.parse((await stored(`${id}/book.json`))!).coverSeed;
  await mcpTool(request, token, 'set_cover', { item_id: id, image: 'default', new_design: true });
  const after = JSON.parse((await stored(`${id}/book.json`))!);
  expect(after.coverMode).toBe('abstract');
  expect(after.coverSeed).not.toBe(before);

  // the open editor's next save keeps what the app set
  await mcpTool(request, token, 'update_item', { item_id: id, title: 'The Salt Road' });
  const setAt = JSON.parse((await stored(`${id}/book.json`))!).modified;
  await page.bringToFront();
  await page.locator('#chapters .chapter-body').first().click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' Nobody slept.');
  await expect.poll(async () => (await bookOnServer(page)).chapters[0]).toContain('Nobody slept.');
  await page.waitForTimeout(2500);
  // (the editor saved its own copy of the metadata since, with the old title in it)
  await expect.poll(async () => JSON.parse((await stored(`${id}/book.json`))!).modified, { timeout: 15_000 }).not.toBe(setAt);
  const kept = JSON.parse((await stored(`${id}/book.json`))!);
  expect(kept.title).toBe('The Salt Road');
  expect(kept.coverSeed).toBe(after.coverSeed);

  // resources and prompts, by scope
  const res = await (await mcpCall(request, token, 'resources/read', { uri: `goldfish://item/${id}` })).json();
  expect(JSON.parse(res.result.contents[0].text).title).toBe('The Salt Road');
  const prompts = await (await mcpCall(request, token, 'prompts/list')).json();
  expect(prompts.result.prompts.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(['refresh-home', 'new-cover', 'continuity-check']));
});
