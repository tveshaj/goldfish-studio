import { expect, test, type Page } from '@playwright/test';
import { mkdir, rmdir } from 'node:fs/promises';
import path from 'node:path';
import postgres from 'postgres';
import { firstRun, resetStudio, signIn, tab } from './helpers';
import { E2E_DATABASE_URL } from './env';

async function streamCleanupDownload(page: Page) {
  await page.evaluate(() => {
    const fetch = window.fetch.bind(window);
    const fixture = window as Window & { cleanupSetupStream?: ReadableStreamDefaultController<Uint8Array> };
    window.fetch = (input, init) => {
      if (input === '/api/gf-studio/site/narration/cleanup/model' && init?.method === 'POST') {
        return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            fixture.cleanupSetupStream = controller;
            init.signal?.addEventListener('abort', () => controller.error(new DOMException('Cancelled', 'AbortError')), { once: true });
          },
        }), { headers: { 'Content-Type': 'application/x-ndjson' } }));
      }
      return fetch(input, init);
    };
  });
}

async function cleanupProgress(page: Page, event: object, close = false) {
  await page.evaluate(({ event, close }) => {
    const fixture = window as Window & { cleanupSetupStream?: ReadableStreamDefaultController<Uint8Array> };
    if (!fixture.cleanupSetupStream) throw new Error('Cleanup setup did not start.');
    fixture.cleanupSetupStream.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
    if (close) fixture.cleanupSetupStream.close();
  }, { event, close });
}

test('narration settings explain availability and manage a model file', async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  let state = 'missing';
  await page.route('**/api/gf-studio/site/narration/model', async (route) => {
    if (route.request().method() === 'POST') {
      state = 'downloaded';
      await route.fulfill({ contentType: 'application/x-ndjson', body: '{"bytes":50}\n{"done":true}\n' });
    } else if (route.request().method() === 'DELETE') {
      state = 'missing';
      await route.fulfill({ json: { result: true } });
    } else {
      await route.fulfill({ json: { result: { state, size: state === 'missing' ? 0 : 100, version: '1.0', expectedSize: 100 } } });
    }
  });
  await tab(page, 'Studio', 'Narration');
  await expect(page.getByText('Add recordings to published articles and book chapters.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recording cleanup', exact: true })).toBeVisible();
  await expect(page.getByText(/not downloaded/)).toBeVisible();
  await page.getByRole('button', { name: 'Download model' }).click();
  await expect(page.locator('[aria-labelledby="settings-narration-model-heading"]').getByRole('status')).toHaveText('Model file downloaded and verified.');
  await expect(page.getByText(/model file downloaded/)).toBeVisible();
  await page.reload();
  await expect(page.locator('.sa-subtabs a[aria-current]')).toHaveText('Narration');
  await expect(page.getByText(/model file downloaded/)).toBeVisible();
  await page.getByRole('button', { name: 'Delete model' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete model' }).click();
  await expect(page.getByText(/not downloaded/)).toBeVisible();
});

test('Clear setup requires explicit consent and exposes server requirements without downloading', async ({ page, request }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  const endpoint = '/api/gf-studio/site/narration/cleanup/model';
  expect((await request.get(endpoint)).status()).toBe(401);
  const denied = await page.request.post(endpoint, {
    headers: { origin: 'http://localhost:3210' }, data: {},
  });
  expect(denied.status()).toBe(409);
  expect((await denied.json()).error).toContain('Explicit acceptance');
  let installs = 0;
  await page.route('**/api/gf-studio/site/narration/cleanup/model', async (route) => {
    if (route.request().method() === 'POST') {
      installs++;
      expect(route.request().postDataJSON().acceptTerms).toBe('https://license.desertant.com/1.2');
      await route.fulfill({ status: 409, json: { error: 'Setup fixture failure; no licensed files downloaded.' } });
    } else await route.fulfill({ json: { result: {
      enabled: false, accepted: false, ready: false, size: 0, partialSize: 0,
      version: '6.0.0', supported: true, missing: [], terms: 'https://license.desertant.com/1.2',
    } } });
  });
  await tab(page, 'Studio', 'Narration');
  const group = page.locator('[aria-labelledby="settings-cleanup-heading"]');
  await expect(group.getByRole('checkbox')).toHaveCount(0);
  await expect(group.getByRole('button', { name: 'Cancel download' })).toBeHidden();
  const toggle = group.getByRole('switch', { name: 'Offer recording cleanup' });
  await toggle.check();
  const dialog = page.getByRole('dialog', { name: 'Set up recording cleanup' });
  await expect(dialog.getByText(/required licensing and usage identifiers/)).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', 'https://license.desertant.com/terms');
  await expect(dialog.getByRole('button', { name: 'Accept and enable cleanup' })).toBeDisabled();
  await expect(dialog.getByRole('checkbox', { name: /I am authorized to accept/ })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(dialog.getByRole('button', { name: 'Accept and enable cleanup' })).toBeEnabled();
  await page.keyboard.press('Space');
  await expect(dialog.getByRole('button', { name: 'Accept and enable cleanup' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(installs).toBe(0);
  await page.keyboard.press('Escape');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await dialog.getByRole('checkbox', { name: /I am authorized to accept/ }).check();
  await dialog.getByRole('button', { name: 'Accept and enable cleanup' }).click();
  await expect(group.getByRole('status')).toContainText('Setup fixture failure');
  await expect(group.getByRole('switch', { name: 'Offer recording cleanup' })).not.toBeChecked();
  expect(installs).toBe(1);
});

test('development cleanup setup needs consent but no server credentials', async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  const info = {
    enabled: false, accepted: false, ready: false, size: 0, partialSize: 0,
    version: '6.0.0', supported: true, missing: [], development: true, terms: 'https://license.desertant.com/1.2',
  };
  await page.route('**/api/gf-studio/site/narration/cleanup/model', async (route) => {
    if (route.request().method() === 'PATCH') {
      info.enabled = route.request().postDataJSON().enabled;
    }
    await route.fulfill({ json: { result: info } });
  });
  await tab(page, 'Studio', 'Narration');
  const group = page.locator('[aria-labelledby="settings-cleanup-heading"]');
  const toggle = group.getByRole('switch', { name: 'Offer recording cleanup' });
  await streamCleanupDownload(page);
  await expect(toggle).toHaveAttribute('aria-describedby', /settings-cleanup-details/);
  await page.setViewportSize({ width: 390, height: 844 });
  await toggle.check();
  const dialog = page.getByRole('dialog', { name: 'Set up recording cleanup' });
  await expect(dialog.getByText('Development and evaluation do not require an API key.')).toBeVisible();
  await dialog.getByRole('checkbox', { name: /I am authorized to accept/ }).check();
  await dialog.getByRole('button', { name: 'Accept and enable cleanup' }).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  const progress = group.getByRole('progressbar', { name: 'Cleanup model download progress' });
  await expect(progress).toBeVisible();
  await expect(progress).not.toHaveAttribute('value');
  await cleanupProgress(page, { stage: 'runtime' });
  await expect(group.getByRole('status')).toHaveText('Installing cleanup software…');
  await cleanupProgress(page, { stage: 'download', progress: 0.4 });
  await expect(progress).toHaveAttribute('value', '0.4');
  await expect(group.getByRole('status')).toContainText('40%');
  await cleanupProgress(page, { stage: 'verify' });
  await expect(progress).not.toHaveAttribute('value');
  await expect(group.getByRole('status')).toHaveText('Verifying the cleanup model…');
  info.accepted = info.ready = true;
  await cleanupProgress(page, { done: true }, true);
  await expect(group.getByRole('status')).toHaveText('Recording cleanup is on.');
  await expect(toggle).toBeChecked();
  await expect(progress).toBeHidden();
  await expect(group.getByRole('button', { name: 'Download cleanup model' })).toBeHidden();
  await page.reload();
  await expect(toggle).toBeChecked();
  await expect(group.getByRole('checkbox')).toHaveCount(0);
});

test('cancelled, failed and interrupted cleanup setup leave the preference off and permit retry', async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  await page.route('**/api/gf-studio/site/narration/cleanup/model', (route) => route.fulfill({ json: { result: {
    enabled: false, accepted: true, ready: false, size: 0, partialSize: 0,
    version: '6.0.0', supported: true, missing: [], development: true, terms: 'https://license.desertant.com/1.2',
  } } }));
  await tab(page, 'Studio', 'Narration');
  await streamCleanupDownload(page);
  const group = page.locator('[aria-labelledby="settings-cleanup-heading"]');
  const toggle = group.getByRole('switch', { name: 'Offer recording cleanup' });
  await toggle.check();
  await expect(group.getByRole('progressbar')).toBeVisible();
  await group.getByRole('button', { name: 'Cancel download' }).click();
  await expect(group.getByRole('status')).toContainText('Download cancelled');
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeEnabled();
  await expect(group.getByRole('button', { name: 'Download cleanup model' })).toBeEnabled();
  await expect(group.getByRole('progressbar')).toBeHidden();
  await toggle.check();
  await cleanupProgress(page, { error: 'Download fixture failed.' }, true);
  await expect(group.getByRole('status')).toHaveText('Download fixture failed.');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await cleanupProgress(page, { stage: 'verify' }, true);
  await expect(group.getByRole('status')).toContainText('download was interrupted');
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeEnabled();
});

test('model status is private and a failed download can be retried', async ({ page, request }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  expect((await request.get('/api/gf-studio/site/narration/model')).status()).toBe(401);
  const actual = await page.request.get('/api/gf-studio/site/narration/model');
  expect(actual.ok()).toBe(true);
  expect((await actual.json()).result.version).toBe('1.0');
  await page.route('**/api/gf-studio/site/narration/model', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({ contentType: 'application/x-ndjson', body: '{"error":"Download failed. Try again."}\n' });
    } else {
      await route.fulfill({ json: { result: { state: 'missing', size: 0, version: '1.0', expectedSize: 100 } } });
    }
  });

  await tab(page, 'Studio', 'Narration');
  await page.getByRole('button', { name: 'Download model' }).click();
  await expect(page.locator('[aria-labelledby="settings-narration-model-heading"]').getByRole('status')).toHaveText('Download failed. Try again.');
  await expect(page.getByRole('button', { name: 'Download model' })).toBeEnabled();
});

test('cleanup can be disabled and its files deleted when the model is unavailable', async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  let enabled = true;
  let bytes = 100;
  await page.route('**/api/gf-studio/site/narration/cleanup/model', async (route) => {
    if (route.request().method() === 'PATCH') {
      expect(route.request().postDataJSON().enabled).toBe(false);
      enabled = false;
    } else if (route.request().method() === 'DELETE') {
      enabled = false;
      bytes = 0;
    }
    await route.fulfill({ json: { result: {
      enabled, accepted: true, ready: false, size: bytes, partialSize: 0,
      version: '6.0.0', supported: true, missing: ['DAL_API_KEY'], terms: 'https://license.desertant.com/1.2',
    } } });
  });
  await tab(page, 'Studio', 'Narration');
  const group = page.locator('[aria-labelledby="settings-cleanup-heading"]');
  const toggle = group.getByRole('switch', { name: 'Offer recording cleanup' });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(group.getByRole('status')).toHaveText('Recording cleanup is off.');
  await expect(toggle).not.toBeChecked();
  await group.getByRole('button', { name: 'Delete cleanup model' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete cleanup model' }).click();
  await expect(group.getByRole('status')).toHaveText('Cleanup model deleted.');
  await expect(group.getByRole('button', { name: 'Delete cleanup model' })).toBeHidden();
  await toggle.click();
  await expect(group.getByRole('status')).toContainText('Configure DAL_API_KEY');
  await expect(toggle).not.toBeChecked();
});

test('a model missing voice files offers to finish setup', async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  let state = 'incomplete';
  await page.route('**/api/gf-studio/site/narration/model', async (route) => {
    if (route.request().method() === 'POST') {
      state = 'downloaded';
      await route.fulfill({ contentType: 'application/x-ndjson', body: '{"bytes":100}\n{"done":true}\n' });
    } else {
      await route.fulfill({ json: { result: { state, size: 90, version: '1.0', expectedSize: 100 } } });
    }
  });
  await tab(page, 'Studio', 'Narration');
  await expect(page.getByText(/needs additional voice files/)).toBeVisible();
  await page.getByRole('button', { name: 'Finish download' }).click();
  await expect(page.getByText(/model file downloaded/)).toBeVisible();
});

test('narration uses the settings layout on desktop and narrow screens', async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await tab(page, 'Studio', 'Profile');
  const profileFields = await page.locator('.sa-profile-group .sg-fields').first().boundingBox();
  const profileLayout = await page.locator('.sa-profile-layout').boundingBox();
  await tab(page, 'Studio', 'Narration');
  const narrationLayout = await page.locator('.sa-narration-layout').boundingBox();
  const group = page.locator('[aria-labelledby="settings-narration-heading"]');
  const about = await group.locator('.sg-about').boundingBox();
  const fields = await group.locator('.sg-fields').boundingBox();
  expect(profileFields).not.toBeNull();
  expect(about).not.toBeNull();
  expect(fields).not.toBeNull();
  expect(Math.abs((fields!.x - narrationLayout!.x) - (profileFields!.x - profileLayout!.x))).toBeLessThan(2);
  expect(fields!.x).toBeGreaterThan(about!.x + about!.width);
  const first = await page.getByRole('switch', { name: 'Enable narration', exact: true }).boundingBox();
  const second = await page.getByRole('switch', { name: 'Enable AI narration' }).boundingBox();
  expect(Math.abs(first!.x - second!.x)).toBeLessThan(2);
  const remove = await page.getByRole('button', { name: 'Delete model' }).boundingBox();
  const download = await page.getByRole('button', { name: 'Download model' }).boundingBox();
  expect(download!.x).toBeGreaterThan(remove!.x);

  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 812 });
    const narrowAbout = await group.locator('.sg-about').boundingBox();
    const narrowFields = await group.locator('.sg-fields').boundingBox();
    expect(narrowFields!.y).toBeGreaterThanOrEqual(narrowAbout!.y + narrowAbout!.height);
    const overflow = await page.locator('.sa-narration-layout').evaluate((node) => node.scrollWidth > node.clientWidth);
    expect(overflow).toBe(false);
  }
});

test('narration preference persists and turning it off requires confirmation', async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  await tab(page, 'Studio', 'Narration');
  const enabled = page.getByRole('switch', { name: 'Enable narration', exact: true });
  await expect(enabled).not.toBeChecked();
  await enabled.check();
  await expect(page.getByText('Preference saved.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(enabled).toBeChecked();
  await enabled.uncheck();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Existing backups and downloaded copies will keep any recordings');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(enabled).toBeChecked();
  await enabled.uncheck();
  await dialog.getByRole('button', { name: 'Turn off narration' }).click();
  await expect(enabled).not.toBeChecked();
  await expect(page.getByText('Preference saved.', { exact: true })).toBeVisible();
  await expect(enabled).toBeEnabled();
  await page.reload();
  await expect(enabled).not.toBeChecked();
});

test('enabling AI prepares the model and disabling it retains the file', async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  let downloaded = false;
  let aiEnabled = false;
  let downloads = 0;
  let failDownload = true;
  await page.route('**/api/gf-studio/site/narration', async (route) => {
    if (route.request().method() === 'POST') aiEnabled = route.request().postDataJSON().aiEnabled;
    await route.fulfill({ json: { result: { enabled: false, aiEnabled } } });
  });
  await page.route('**/api/gf-studio/site/narration/model', async (route) => {
    if (route.request().method() === 'POST') {
      downloads++;
      if (failDownload) {
        failDownload = false;
        await route.fulfill({ contentType: 'application/x-ndjson', body: '{"error":"Download failed. Try again."}\n' });
        return;
      }
      downloaded = true;
      await route.fulfill({ contentType: 'application/x-ndjson', body: '{"bytes":100}\n{"done":true}\n' });
    } else {
      await route.fulfill({ json: { result: { state: downloaded ? 'downloaded' : 'missing', size: downloaded ? 100 : 0, version: '1.0', expectedSize: 100 } } });
    }
  });
  await tab(page, 'Studio', 'Narration');
  const ai = page.getByRole('switch', { name: 'Enable AI narration' });
  await ai.click();
  await expect(page.getByText('AI narration was not enabled.')).toBeVisible();
  await expect(ai).not.toBeChecked();
  expect(aiEnabled).toBe(false);
  await ai.check();
  await expect(page.getByText('Preference saved.', { exact: true })).toBeVisible();
  expect(downloads).toBe(2);
  expect(aiEnabled).toBe(true);
  await ai.uncheck();
  await expect(ai).not.toBeChecked();
  expect(aiEnabled).toBe(false);
  expect(downloaded).toBe(true);
  await ai.check();
  await expect(ai).toBeChecked();
  expect(downloads).toBe(2);
});

test('real model download and deletion', async ({ page }) => {
  test.skip(process.env.TEST_KOKORO_DOWNLOAD !== '1' || !process.env.GOLDFISH_MODEL_DIR, 'Requires a disposable model directory and a real download.');
  test.setTimeout(180_000);
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  await tab(page, 'Studio', 'Narration');
  const ai = page.getByRole('switch', { name: 'Enable AI narration' });
  await ai.check();
  await expect(page.getByText('Preference saved.', { exact: true })).toBeVisible({ timeout: 150_000 });
  await page.reload();
  await expect(ai).toBeChecked();
  await page.getByRole('button', { name: 'Delete model' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete model' }).click();
  await expect(page.getByText('Model file deleted.')).toBeVisible();
  await expect(ai).not.toBeChecked();
  await page.reload();
  await expect(ai).not.toBeChecked();
});

test('a failed model deletion still turns AI off', async ({ page }) => {
  test.skip(process.env.TEST_NARRATION_FAILURE !== '1' || !process.env.GOLDFISH_MODEL_DIR, 'Requires a disposable model directory.');
  const directory = process.env.GOLDFISH_MODEL_DIR!;
  await mkdir(directory, { recursive: true });
  const invalidFile = path.join(directory, 'kokoro-1.0-q8.onnx');
  await mkdir(invalidFile);
  try {
    await resetStudio();
    await signIn(page);
    await firstRun(page);
    const sql = postgres(E2E_DATABASE_URL, { max: 1 });
    try {
      await sql`insert into site_settings (key, value) values ('narration_ai_enabled', '1')`;
    } finally { await sql.end(); }
    await tab(page, 'Studio', 'Narration');
    const ai = page.getByRole('switch', { name: 'Enable AI narration' });
    await expect(ai).toBeChecked();
    await page.getByRole('button', { name: 'Delete model' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete model' }).click();
    await expect(page.locator('.sa-actions [role="status"]')).toContainText('unlink');
    await expect(ai).not.toBeChecked();
    await page.reload();
    await expect(ai).not.toBeChecked();
  } finally {
    await rmdir(invalidFile);
  }
});

test('Narration tab is hidden in Studio when narration is unavailable on the server', async ({ page }) => {
  await resetStudio();
  await signIn(page);
  await firstRun(page);
  await page.route('**/api/gf-studio/site/narration', (route) =>
    route.fulfill({ json: { result: { available: false, enabled: false, aiEnabled: false } } }),
  );
  await tab(page, 'Studio');
  await expect(page.locator('.sa-subtabs a')).toHaveText(['Profile', 'Connected apps', 'Backups', 'Options', 'Shortcuts', 'About']);
  await page.goto('/studio/#studio/narration');
  await expect(page).toHaveURL(/#studio$/);
  await expect(page.locator('.sa-subtabs a[aria-current]')).toHaveText('Profile');
  await expect(page.locator('.sa-subtabs a', { hasText: 'Narration' })).toHaveCount(0);
  await page.goto('/studio/#settings/narration');
  await expect(page).toHaveURL(/#studio$/);
  await expect(page.locator('.sa-subtabs a[aria-current]')).toHaveText('Profile');
});

