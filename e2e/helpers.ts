import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { E2E_DATABASE_URL, E2E_PASSWORD, E2E_USERNAME } from './env';

export async function emptyLibrary() {
  const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  await sql`truncate narration_jobs, narration_recordings, library_files, editor_presence, backups, error_log, login_attempts, publications, private_passwords, unlock_attempts, site_media, categories, tags, mcp_clients, mcp_audit, mcp_rate_hits cascade`;
  // (the session epoch only ever moves on: the server remembers it for a few seconds)
  await sql`delete from site_settings where key <> 'session_epoch'`;
  await sql.end();
}

export async function resetStudio() {
  await emptyLibrary();
  const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  await sql`truncate studio_account cascade`;
  await sql.end();
}

export async function stored(path: string): Promise<string | null> {
  const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  const [row] = await sql`select content from library_files where path = ${path}`;
  await sql.end();
  return row ? row.content : null;
}

export async function storedPaths(prefix: string): Promise<string[]> {
  const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  const rows = await sql`select path from library_files where starts_with(path, ${prefix}::text) order by path`;
  await sql.end();
  return rows.map((r) => r.path);
}

// another device's save, straight onto the server
export async function writeAsOtherDevice(path: string, content: string) {
  const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  await sql`update library_files set content = ${content}, size = ${Buffer.byteLength(content)}, mtime = mtime + 1000 where path = ${path}`;
  await sql.end();
}

export async function backupDays(): Promise<string[]> {
  const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  const rows = await sql`select day from backups order by day`;
  await sql.end();
  return rows.map((r) => r.day);
}

// Open an editor menu and walk to the item.
// Returns the last row (clicked unless `open` is set, which leaves it showing).
export async function menu(page: Page, path: string[], opts: { open?: boolean } = {}) {
  await page.mouse.move(300, 1);
  await expect(page.locator('#gs-menu')).toBeVisible();
  const [top, ...items] = path;
  const exact = (s: string) => new RegExp('^' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
  const title = page.locator('#gs-menu .nwm-top').filter({ has: page.locator('.nwm-name', { hasText: exact(top) }) });
  // (a click on the title of the menu already open closes it)
  if (!(await title.evaluate((el) => el.classList.contains('open')))) await title.click();
  let scope = page.locator('#gs-menu .nwm-top.open > .nwm-drop');
  let row = scope;
  for (const [i, label] of items.entries()) {
    // (a row holding an open submenu also "has" its labels: the last match is the row itself)
    row = scope.locator('.nwm-item').filter({ has: page.locator('.nwm-label', { hasText: exact(label) }) }).last();
    if (i < items.length - 1) {
      await row.hover();
      scope = row.locator('.nwm-sub');
    } else if (!opts.open) {
      await row.click();
    }
  }
  return row;
}

// Esc closes one level at a time, a submenu before its menu
export async function closeMenu(page: Page) {
  const open = page.locator('#gs-menu .nwm-top.open');
  for (let i = 0; i < 3 && await open.count(); i++) await page.keyboard.press('Escape');
  await expect(open).toHaveCount(0);
  await page.mouse.move(300, 300);
}

// every error the page raises, so a test can say there were none
// The studio asks "are you sure" in a <dialog> of its own (studio/dialog.js): from the next
// page load on, each is answered yes by pressing its action button, until told otherwise
export async function sayYes(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { goldfishSayYes: boolean };
    w.goldfishSayYes = true;
    new MutationObserver(() => {
      if (w.goldfishSayYes) document.querySelector<HTMLButtonElement>('dialog.goldfish-confirm[open] .gd-ok')?.click();
    }).observe(document, { subtree: true, childList: true });
  });
}
export const askMe = (page: Page, yes = false) =>
  page.evaluate((on) => { (window as unknown as { goldfishSayYes: boolean }).goldfishSayYes = on; }, yes);
export const confirmBox = (page: Page) => page.locator('dialog.goldfish-confirm');

export function watch(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + (err.stack || err.message)));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
  return errors;
}

export async function signIn(page: Page, password = E2E_PASSWORD, username = E2E_USERNAME) {
  await page.goto('/login?next=%2Fstudio%2F');
  if (new URL(page.url()).pathname === '/install') {
    await page.getByLabel('Name', { exact: true }).fill('Amrita Panda');
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Password again').fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/studio/');
    await expect(page.locator('#shelf-header h1')).toHaveText('Goldfish Studio');
    return;
  }
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/studio/');
  await expect(page.locator('#shelf-header h1')).toHaveText('Goldfish Studio');
}

// the shelf's own way around: Library, Site, Studio, and the tabs inside the last two
export async function tab(page: Page, name: 'Library' | 'Site' | 'Studio', sub?: string) {
  await page.locator('#goldfish-nav .sn-tabs a', { hasText: name }).click();
  await expect(page.locator('#goldfish-nav a[aria-current]')).toHaveText(name);
  if (!sub) return;
  await page.locator('.sa-subtabs a', { hasText: sub }).click();
  await expect(page.locator('.sa-subtabs a[aria-current]')).toHaveText(sub);
}

// NEO's welcome: a name, pantser, the default page
export async function firstRun(page: Page, name = 'Amrita Panda') {
  await expect(page.locator('#firstrun')).toBeVisible();
  await expect(page.locator('#fr-step1 h2')).toHaveText('Welcome to Goldfish Studio');
  await page.locator('#fr-name').fill(name);
  await page.locator('.fr-choice[data-style="pantser"]').click();
  await page.locator('#fr-done').click();
  await expect(page.locator('#firstrun')).toBeHidden();
}

// + asks what is being started and what it is called, then opens it on its first page
async function start(page: Page, type: 'book' | 'article', title: string) {
  await page.locator('.new-book').first().click();
  await page.locator(`.goldfish-new .gs-choice[data-type="${type}"]`).click();
  await page.locator('.goldfish-new input').fill(title);
  await page.getByRole('button', { name: 'Start writing' }).click();
  await expect(page.locator('#editor-view')).toBeVisible();
  await expect(page.locator('#chapters .chapter-body').first()).toBeFocused();
}
export const newBook = (page: Page, title = 'Red Pill, Blue Pill') => start(page, 'book', title);
export const newArticle = (page: Page, title = 'On Leaving') => start(page, 'article', title);

// The Publish panel for the open book, with the latest draft in it
export async function openPublish(page: Page) {
  await page.locator('#gs-menu .nwm-publish').click();
  await expect(page.locator('#goldfish-publish .sp-side')).toBeVisible();
}

// what the site holds, straight from the database
export async function published(): Promise<{ slug: string; chapter: string; html: string; revision: number }[]> {
  const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  const rows = await sql`
    select p.slug, c.slug as chapter, c.html, c.revision from published_chapters c
    join publications p on p.book_id = c.book_id order by p.slug, c.position`;
  await sql.end();
  return rows.map((r) => ({ slug: r.slug, chapter: r.chapter, html: r.html, revision: r.revision }));
}

export const body = (page: Page, n = 0) => page.locator('#chapters .chapter-body').nth(n);

// what the server holds for the open book's chapters, in order
export async function bookOnServer(page: Page): Promise<{ id: string; order: string[]; chapters: string[] }> {
  const id = await page.evaluate<string>('book.id');
  const meta = JSON.parse((await stored(`${id}/${id.startsWith('article-') ? 'article.json' : 'book.json'}`)) ?? '{}');
  const order: string[] = meta.chapterOrder ?? [];
  const chapters = [];
  for (const ch of order) chapters.push((await stored(`${id}/chapters/${ch}.html`)) ?? '');
  return { id, order, chapters };
}

// ---- an AI app connected over MCP (docs/mcp-connector.md) ----
export const APP_CALLBACK = 'http://127.0.0.1:9999/cb';

// the app's own page the writer is sent back to: answered here, so nothing is left loading
export const answerAppCallback = (page: Page) => page.route(/^http:\/\/127\.0\.0\.1:9999\//, (r) => r.fulfill({ contentType: 'text/plain', body: 'Connected.' }));

export async function mcpCall(request: APIRequestContext, token: string, method: string, params: Record<string, unknown> = {}) {
  return request.post('/api/mcp', {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
    data: { jsonrpc: '2.0', id: 1, method, params },
  });
}

// a tool's answer, parsed; isError answers come back as { error }
export async function mcpTool(request: APIRequestContext, token: string, name: string, args: Record<string, unknown> = {}) {
  const j = await (await mcpCall(request, token, 'tools/call', { name, arguments: args })).json();
  const text: string = j.result.content[0].text;
  // (inputs the tool's schema refuses are answered by the SDK, in words)
  let out;
  try { out = JSON.parse(text); } catch { out = { error: 'invalid_params', message: text }; }
  return j.result.isError ? { error: out } : out;
}

// the writer, signed in on `page` with connections on, approves an app; its access token.
// `page` ends on the app's page: use another tab for the studio after.
export async function connectApp(page: Page, request: APIRequestContext, name = 'E2E Assistant', access: 'read' | 'draft' | 'publish' = 'draft') {
  const scope = 'goldfish:read goldfish:draft goldfish:publish';
  const reg = await (await request.post('/oauth/register', { data: { client_name: name, redirect_uris: [APP_CALLBACK] } })).json();
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: APP_CALLBACK, code_challenge: challenge, code_challenge_method: 'S256', state: 'e2e', scope });
  await answerAppCallback(page);
  await page.goto(`/oauth/authorize?${q}`);
  await page.locator(`input[name="access"][value="${access}"]`).check();
  const back = page.waitForRequest((r) => r.url().startsWith(APP_CALLBACK));
  await page.getByRole('button', { name: 'Allow' }).click();
  const code = new URL((await back).url()).searchParams.get('code')!;
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:9999\//);
  const tokens = await (await request.post('/oauth/token', { form: { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: APP_CALLBACK } })).json();
  return { token: tokens.access_token as string, scope: tokens.scope as string, clientId: reg.client_id as string };
}

export async function allowAppConnections() {
  const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  try { await sql`insert into site_settings (key, value) values ('mcp_enabled', '1') on conflict (key) do update set value = '1'`; }
  finally { await sql.end(); }
}
