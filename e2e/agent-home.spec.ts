import { expect, test } from '@playwright/test';
import { allowAppConnections, connectApp, firstRun, mcpTool, resetStudio, signIn } from './helpers';

// An AI app arranges the home page: strict fields, a warning while Site → Home is open, and a
// publish with the writer's yes (docs/mcp-connector.md, Home page)

test.beforeEach(async ({ page }) => {
  await resetStudio();
  await allowAppConnections();
  await signIn(page);
  await firstRun(page);
});

test('the home page is changed only as asked, and published with the writer’s yes', async ({ page, request }) => {
  const consent = await page.context().newPage();
  const { token } = await connectApp(consent, request, 'E2E Assistant', 'publish');
  await consent.close();

  const kinds = await mcpTool(request, token, 'list_home_section_types');
  expect(kinds.types.map((t: { type: string }) => t.type)).toContain('quote');
  let home = await mcpTool(request, token, 'get_home');
  expect(home.sections.map((s: { type: string }) => s.type)).toEqual(['hero', 'articles', 'books']);
  expect(home.open_in_studio).toBe(false);

  // values that don't fit are refused, not trimmed into fitting
  const v = home.version;
  expect((await mcpTool(request, token, 'add_home_section', { type: 'quote', data: { text: 'x', colour: 'red' }, base_version: v })).error.error).toBe('field_not_allowed');
  expect((await mcpTool(request, token, 'add_home_section', { type: 'cta', data: { buttonLink: 'javascript:alert(1)' }, base_version: v })).error.error).toBe('field_not_allowed');
  expect((await mcpTool(request, token, 'add_home_section', { type: 'hero', data: { heading: 'two\nlines' }, base_version: v })).error.error).toBe('field_not_allowed');
  expect((await mcpTool(request, token, 'add_home_section', { type: 'articles', data: { count: 99 }, base_version: v })).error.error).toBe('field_not_allowed');
  expect((await mcpTool(request, token, 'add_home_section', { type: 'featured', data: { item: 'book-nope' }, base_version: v })).error.error).toBe('field_not_allowed');
  expect((await mcpTool(request, token, 'add_home_section', { type: 'about', data: { image: 'a'.repeat(32) }, base_version: v })).error.error).toBe('image_not_allowed');
  expect((await mcpTool(request, token, 'add_home_section', { type: 'quote', base_version: 'old' })).error.error).toBe('version_conflict');

  // the writer has Site → Home open: the app must ask before writing
  await page.goto('/studio/#site/home');
  await expect(page.getByRole('heading', { name: 'Home page' })).toBeVisible();
  await expect.poll(async () => (await mcpTool(request, token, 'get_home')).open_in_studio).not.toBe(false);
  const blocked = await mcpTool(request, token, 'add_home_section', { type: 'quote', data: { text: 'Every tide returns.' }, after_section_id: 'hero', base_version: v });
  expect(blocked.error.error).toBe('home_open_in_studio');
  expect(blocked.error.say_to_writer).toContain('Shall I go ahead and overwrite the draft?');
  const added = await mcpTool(request, token, 'add_home_section', { type: 'quote', data: { text: 'Every tide returns.', attribution: 'Amrita Panda' }, after_section_id: 'hero', base_version: v, overwrite_open_draft: true });
  const moved = await mcpTool(request, token, 'move_home_section', { section_id: 'books', after_section_id: 'hero', base_version: added.version, overwrite_open_draft: true });
  const changed = await mcpTool(request, token, 'update_home_section', { section_id: 'hero', data: { heading: 'Stories from the coast' }, base_version: moved.version, overwrite_open_draft: true });
  expect(changed.sections.map((s: { type: string }) => s.type)).toEqual(['hero', 'books', 'quote', 'articles']);

  const prepared = await mcpTool(request, token, 'prepare_home_publish');
  expect(prepared.review_text).toContain('• Adding: Quote (“Every tide returns.”) at 3rd');
  expect(prepared.review_text).toContain('• Moving: Books from 3rd to 2nd');
  expect(prepared.review_text).toContain('• Changing Hero (“Stories from the coast”): Heading (blank) → “Stories from the coast”');
  expect(prepared.preview.preview_url).toMatch(/\/\?preview=1$/);
  const done = await mcpTool(request, token, 'publish_home', { publish_token: prepared.publish_token, confirmed_by_writer: true, writer_reply: 'Yes, publish', preview: 'checked_in_studio' });
  expect(done.published).toBe(true);
  await expect.poll(async () => (await (await request.get('/')).text())).toContain('Every tide returns.');

  // put back as it was, from the copy the app kept
  home = await mcpTool(request, token, 'get_home');
  const back = await mcpTool(request, token, 'replace_home_sections', {
    sections: [{ section_id: 'hero', type: 'hero', data: {} }, { section_id: 'writing', type: 'articles', data: { count: 20 } }, { section_id: 'books', type: 'books', data: {} }],
    base_version: home.version, overwrite_open_draft: true,
  });
  expect(back.sections.map((s: { type: string }) => s.type)).toEqual(['hero', 'articles', 'books']);
  expect((await mcpTool(request, token, 'prepare_home_publish')).review_text).toContain('• Removing: Quote');
});
