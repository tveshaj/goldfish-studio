import { expect, test } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { answerAppCallback, firstRun, mcpCall, resetStudio, signIn } from './helpers';
import { E2E_PORT } from './env';

test.beforeEach(resetStudio);

const BASE = `http://localhost:${E2E_PORT}`;
const CALLBACK = 'http://127.0.0.1:9999/cb';

const mcp = mcpCall;

test('an AI app connects with the writer’s yes, shows up in Connected apps, and is revoked', async ({ page, request }) => {
  // off until the writer turns it on: nothing to discover, nothing to call
  expect((await request.get('/.well-known/oauth-protected-resource')).status()).toBe(404);
  expect((await request.post('/api/mcp', { data: {} })).status()).toBe(404);

  await signIn(page);
  await firstRun(page);
  await page.goto('/studio/#studio/connected-apps');
  const enabled = page.getByRole('switch', { name: 'Allow AI apps to connect' });
  await expect(enabled).not.toBeChecked();
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  await enabled.click();
  await expect(page.getByRole('heading', { name: 'Connect your first app' })).toBeVisible();

  // the prompt carries this studio's own address
  await page.getByRole('button', { name: 'Connect an app' }).click();
  await page.getByRole('button', { name: /^Claude/ }).click();
  // named after the site, so several studios can be told apart
  await expect(page.getByLabel('Prompt for Claude')).toHaveValue(/named "[a-z0-9-]+-goldfish"/);
  await expect(page.getByLabel('Prompt for Claude')).toHaveValue(new RegExp(`${BASE}/api/mcp`.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')));
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();

  // an app registers, sends the writer to the sign-in page, and gets a code
  expect((await request.get('/.well-known/oauth-protected-resource/api/mcp')).status()).toBe(200);
  const reg = await (await request.post('/oauth/register', { data: { client_name: 'E2E Assistant', redirect_uris: [CALLBACK] } })).json();
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: 'S256', state: 'e2e', scope: 'goldfish:read goldfish:draft goldfish:publish' });
  await answerAppCallback(page);
  await page.goto(`/oauth/authorize?${q}`);
  await expect(page.getByRole('heading', { name: 'E2E Assistant wants to connect to your studio' })).toBeVisible();
  const headers = (await page.request.get(`/oauth/authorize?${q}`)).headers();
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  // editing drafts is chosen to begin with; publishing is the writer's to add
  await expect(page.getByRole('radio', { name: /Read and edit drafts/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: /Read, edit and publish with my yes/ })).not.toBeChecked();
  const back = page.waitForRequest((r) => r.url().startsWith(CALLBACK));
  await page.getByRole('button', { name: 'Allow' }).click();
  const code = new URL((await back).url()).searchParams.get('code')!;

  const tokens = await (await request.post('/oauth/token', { form: { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: CALLBACK } })).json();
  expect(tokens.scope).toBe('goldfish:draft');
  expect((await mcp(request, tokens.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } })).status()).toBe(200);
  const listed = await (await mcp(request, tokens.access_token, 'tools/call', { name: 'list_items', arguments: {} })).json();
  expect(JSON.parse(listed.result.content[0].text)).toEqual({ items: [] });
  // drafts only: the publish tools aren't there to call
  const tools = (await (await mcp(request, tokens.access_token, 'tools/list')).json()).result.tools.map((t: { name: string }) => t.name);
  expect(tools).toContain('insert_paragraphs');
  expect(tools).not.toContain('publish');
  expect(tools).not.toContain('prepare_publish');
  expect(tools).not.toContain('publish_home');
  const refused = await (await mcp(request, tokens.access_token, 'tools/call', { name: 'prepare_publish', arguments: { item_id: 'book-x' } })).json();
  expect(refused.result?.isError ?? !!refused.error).toBe(true);

  // the writer sees it, and what it did, and ends it (in a tab of its own: this one is on the app's
  // page now, and a strict session cookie isn't sent from there)
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:9999\//);
  const studio = await page.context().newPage();
  await studio.goto('/studio/#studio/connected-apps');
  const card = studio.locator('.sc-card').filter({ hasText: 'E2E Assistant' });
  await expect(card).toContainText('Edit drafts');
  await expect(studio.locator('#sc-history')).toContainText('Listed 0 books and articles');
  await card.getByRole('button', { name: 'Revoke E2E Assistant' }).click();
  await studio.locator('dialog .gs-btn--danger', { hasText: 'Revoke' }).click();
  await expect(studio.getByRole('heading', { name: 'Connect your first app' })).toBeVisible();
  expect((await mcp(request, tokens.access_token, 'tools/list')).status()).toBe(401);
});
