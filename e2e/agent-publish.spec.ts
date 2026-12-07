import { expect, test } from '@playwright/test';
import { allowAppConnections, bookOnServer, connectApp, firstRun, mcpCall, mcpTool, newBook, published, resetStudio, signIn } from './helpers';

// An AI app publishes only what the server reviewed, after the writer's yes (docs/mcp-connector.md, Publishing)

test.beforeEach(async ({ page }) => {
  await resetStudio();
  await allowAppConnections();
  await signIn(page);
  await firstRun(page);
  await newBook(page);
  await page.keyboard.type('The cyclone came in the night, and by morning the river had found the road.');
  await expect.poll(async () => (await bookOnServer(page)).chapters[0]).toContain('found the road.');
});

test('prepare shows the review and the cover; publish needs the writer’s yes, and the token, unchanged', async ({ page, request }) => {
  const { id, order } = await bookOnServer(page);
  const consent = await page.context().newPage();
  const { token } = await connectApp(consent, request, 'E2E Assistant', 'publish');

  const prepared = await (await mcpCall(request, token, 'tools/call', { name: 'prepare_publish', arguments: { item_id: id, publish: 'all' } })).json();
  const r = JSON.parse(prepared.result.content[0].text);
  expect(r.review_text).toContain('Ready to publish “Red Pill, Blue Pill” (Book)');
  expect(r.review_text).toContain('Going live: 1 chapter of 1');
  expect(r.review_text).toContain('Cover: the built-in Goldfish cover');
  expect(r.warnings).toEqual(expect.arrayContaining([expect.stringContaining('words long'), expect.stringContaining('No blurb')]));
  expect(r.preview.new_chapters[0].opening).toContain('The cyclone came in the night');
  expect(r.preview.preview_url).toMatch(new RegExp(`/preview/${id}$`));
  // the cover, drawn on the server, comes with the review
  const image = prepared.result.content.find((c: { type: string }) => c.type === 'image');
  expect(image.mimeType).toBe('image/jpeg');
  expect(Buffer.from(image.data, 'base64').subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));

  // no yes, no publish
  const unconfirmed = await mcpTool(request, token, 'publish', { publish_token: r.publish_token, confirmed_by_writer: false, writer_reply: 'yes', preview: 'inline' });
  expect(JSON.stringify(unconfirmed)).toMatch(/confirmed_by_writer|invalid/i);
  expect(await published()).toEqual([]);

  // a change after the yes: nothing goes out, and the agent hears what changed
  const read = await mcpTool(request, token, 'read_chapter', { item_id: id, chapter_id: order[0] });
  await mcpTool(request, token, 'replace_text', { item_id: id, chapter_id: order[0], ref: read.paragraphs[0].ref, find: 'cyclone', replace: 'storm' });
  const stale = await mcpTool(request, token, 'publish', { publish_token: r.publish_token, confirmed_by_writer: true, writer_reply: 'Yes, publish it', preview: 'inline' });
  expect(stale.error.error).toBe('publish_stale');
  expect(stale.error.changed).toEqual(['the text']);
  expect(await published()).toEqual([]);

  // prepared again, and a clear yes: live, with the cover
  const again = await mcpTool(request, token, 'prepare_publish', { item_id: id, publish: 'all', details: { blurb: 'A river, a road.' } });
  expect(again.review_text).toContain('Blurb: (none) → “A river, a road.”');
  const done = await mcpTool(request, token, 'publish', { publish_token: again.publish_token, confirmed_by_writer: true, writer_reply: 'Yes, publish it', preview: 'inline' });
  expect(done.published).toBe(true);
  expect(done.address).toMatch(/\/books\/red-pill-blue-pill$/);
  const live = await published();
  expect(live).toHaveLength(1);
  expect(live[0].html).toContain('The storm came in the night');
  expect((await request.get('/covers/red-pill-blue-pill')).headers()['content-type']).toBe('image/jpeg');

  // a token is spent once
  const twice = await mcpTool(request, token, 'publish', { publish_token: again.publish_token, confirmed_by_writer: true, writer_reply: 'Yes', preview: 'inline' });
  expect(twice.error.error).toBe('publish_stale');
  // and nothing left to publish says so
  expect((await mcpTool(request, token, 'prepare_publish', { item_id: id, publish: 'all' })).error.error).toBe('nothing_to_publish');

  // taking the whole book off the site is the writer's to do, in the studio
  const off = await mcpTool(request, token, 'prepare_publish', { item_id: id, unpublish: [order[0]] });
  expect(off.defer.reasons[0]).toContain('off the site entirely');
  expect(off.defer.studio).toMatch(new RegExp(`/studio/#publish/${id}$`));
  expect(off.publish_token).toBeNull();

  // the History keeps the review the writer saw and their words
  await consent.close();
  const studio = await page.context().newPage();
  await studio.goto('/studio/#studio/connected-apps');
  const entry = studio.locator('.sc-entry').filter({ hasText: 'Published “Red Pill, Blue Pill”' });
  await entry.getByText('What you were shown').click();
  await expect(entry).toContainText('Going live: 1 chapter of 1');
  await expect(entry).toContainText('You said: “Yes, publish it”');
});
