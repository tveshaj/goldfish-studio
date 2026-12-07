import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { E2E_DATABASE_URL } from './env';
import { firstRun, resetStudio, signIn, tab } from './helpers';

// headless browsers announce themselves and are filtered as bots, so the readers here look like a desktop browser
const READER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
test.use({ userAgent: READER });

test('collects private reader analytics and stops when switched off', async ({ page, browser, baseURL }) => {
  await resetStudio();
  const clean = postgres(E2E_DATABASE_URL, { max: 1 });
  try {
    await clean`delete from analytics_events`;
  } finally { await clean.end(); }
  await signIn(page);
  if (await page.locator('#firstrun').isVisible()) await firstRun(page);
  await page.goto('/?preview=1');
  await expect(page.locator('script[src="/analytics.js"]')).toHaveCount(0);
  const writerEvent = await page.evaluate(async () => {
    const response = await fetch('/api/analytics/send', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'pageview', url: '/' }),
    });
    return response.json();
  });
  expect(writerEvent).toEqual({ disabled: true });

  const reader = await browser.newPage({ baseURL, userAgent: READER });
  try {
    const sent = reader.waitForResponse((response) => response.url().includes('/api/analytics/send') && response.request().method() === 'POST', { timeout: 60000 });
    await reader.goto('/?private=do-not-store', { referer: 'https://search.example/results?q=do-not-store' });
    expect((await sent).status()).toBe(200);
    const clicked = reader.waitForResponse((response) => response.url().includes('/api/analytics/send') && response.request().method() === 'POST');
    await reader.evaluate(() => {
      const link = document.createElement('a');
      link.href = 'https://outside.example/private?secret=hidden';
      link.addEventListener('click', (event) => event.preventDefault());
      document.body.append(link);
      link.click();
    });
    expect((await clicked).status()).toBe(200);
    const sql = postgres(E2E_DATABASE_URL, { max: 1 });
    try {
      const rows = await sql`select kind, path, referrer, target, visitor, visit from analytics_events order by id`;
      expect(rows.map(({ kind, path, referrer, target }) => ({ kind, path, referrer, target }))).toEqual([
        { kind: 'pageview', path: '/', referrer: 'search.example', target: null },
        { kind: 'link', path: '/', referrer: null, target: 'outside.example' },
      ]);
      expect(rows[1].visitor).toBe(rows[0].visitor);
      expect(rows[1].visit).toBe(rows[0].visit);
      expect(JSON.stringify(rows)).not.toMatch(/do-not-store|secret|hidden|127\.0\.0\.1|::1/);
    } finally { await sql.end(); }

    await page.goto('/');
    await page.locator('.site-footer').getByRole('link', { name: 'Privacy policy', exact: true }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole('heading', { name: 'Privacy policy', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'How visitors are counted' })).toBeVisible();
    await expect(page.getByText('This site does not set cookies for readers')).toBeVisible();
    await expect(page.getByText(/^This privacy policy applies to .+ \(“this site”\)/)).toBeVisible();
    await page.goto('/studio/');
    await tab(page, 'Site', 'Analytics');
    await expect(page.getByText('Pageviews', { exact: true })).toBeVisible({ timeout: 60000 });
    await expect(page.locator('.sa-analytics-summary li').filter({ hasText: 'Pageviews' })).toContainText('1');
    await expect(page.getByText('outside.example', { exact: true })).toBeVisible();
    const info = page.getByRole('button', { name: 'How counts work' });
    await info.click();
    const counts = page.locator('#site-analytics-counts');
    await expect(counts).toBeVisible();
    await expect(counts.getByRole('heading', { name: 'Why' })).toBeVisible();
    await expect(counts).toContainText('one-way code');
    await expect(counts).toContainText('13 months');
    const infoBox = await info.boundingBox();
    const countsBox = await counts.boundingBox();
    expect(countsBox!.y).toBeGreaterThanOrEqual(infoBox!.y + infoBox!.height - 1);
    await page.keyboard.press('Escape');
    await expect(counts).toBeHidden();
    const referrers = page.locator('.sa-analytics-panel').filter({ has: page.getByRole('heading', { name: 'Referrers' }) });
    await expect(referrers.getByText('Direct', { exact: true })).toHaveCount(0);
    const period = page.getByLabel('Time period');
    const summary = page.locator('.sa-analytics-summary');
    const periodBox = await period.boundingBox();
    const summaryBox = await summary.boundingBox();
    expect(periodBox).not.toBeNull();
    expect(summaryBox).not.toBeNull();
    expect(periodBox!.x + periodBox!.width).toBeCloseTo(summaryBox!.x + summaryBox!.width, 0);
    await page.getByRole('link', { name: 'General', exact: true }).click();
    const toggle = page.getByRole('switch', { name: 'Collect analytics' });
    const settings = page.getByRole('region', { name: 'Analytics' });
    const heading = settings.getByRole('heading', { name: 'Analytics' });
    const toggleRow = settings.locator('.gs-switch');
    const headingBox = await heading.boundingBox();
    const toggleBox = await toggleRow.boundingBox();
    expect(headingBox).not.toBeNull();
    expect(toggleBox).not.toBeNull();
    expect(toggleBox!.x).toBeGreaterThan(headingBox!.x + headingBox!.width);
    await expect(toggle).toBeChecked();
    const siteName = page.getByLabel('Site name', { exact: true });
    const originalName = await siteName.inputValue();
    await siteName.fill(originalName + ' draft');
    await page.route('**/api/gf-studio/site/analytics', (route) =>
      route.fulfill({ status: 500, json: { error: 'Could not save analytics.' } }));
    await toggle.click();
    await expect(settings.getByRole('status')).toHaveText('Could not save analytics.');
    await expect(toggle).toBeChecked();
    await expect(page.getByRole('link', { name: 'Analytics', exact: true })).toBeVisible();
    await page.unroute('**/api/gf-studio/site/analytics');
    await toggle.uncheck();
    await expect(page.getByText('Collection is off.')).toBeVisible();
    await expect(siteName).toHaveValue(originalName + ' draft');
    await expect(page.getByRole('link', { name: 'Analytics', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await page.evaluate(() => { location.hash = '#site/analytics'; });
    await expect(page).toHaveURL(/#site\/general$/);
    await expect(toggle).not.toBeChecked();
    await page.reload();
    await expect(toggle).not.toBeChecked();
    await expect(page.getByRole('link', { name: 'Analytics', exact: true })).toHaveCount(0);
    await reader.reload();
    await expect(reader.locator('script[src="/analytics.js"]')).toHaveCount(0);
    const disabled = await reader.evaluate(async () => {
      const response = await fetch('/api/analytics/send', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'pageview', url: '/' }),
      });
      return response.json();
    });
    expect(disabled).toEqual({ disabled: true });
    await reader.goto('/privacy');
    await expect(reader.getByText('The site does not collect analytics about your visit.')).toBeVisible();
    await expect(reader.getByRole('heading', { name: 'How visitors are counted' })).toHaveCount(0);
    await reader.goto('/', { referer: 'https://search.example/results?q=do-not-store' });
    await toggle.check();
    await expect(page.getByText('Collection is on.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Analytics', exact: true })).toBeVisible();
    await page.setViewportSize({ width: 375, height: 800 });
    const mobileHeading = await heading.boundingBox();
    const mobileToggle = await toggleRow.boundingBox();
    expect(mobileHeading).not.toBeNull();
    expect(mobileToggle).not.toBeNull();
    expect(mobileToggle!.y).toBeGreaterThan(mobileHeading!.y + mobileHeading!.height);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('link', { name: 'Analytics', exact: true }).click();
    await expect(page.locator('.sa-analytics-summary li').filter({ hasText: 'Pageviews' })).toContainText('1', { timeout: 60000 });
    const resumed = reader.waitForResponse((response) => response.url().includes('/api/analytics/send') && response.request().method() === 'POST');
    await reader.reload();
    expect((await resumed).status()).toBe(200);
    await page.reload();
    await expect(page.locator('.sa-analytics-summary li').filter({ hasText: 'Pageviews' })).toContainText('2', { timeout: 60000 });

    const userAgent = await reader.evaluate(() => navigator.userAgent);
    const directReader = await browser.newPage({ baseURL, userAgent: userAgent + ' GoldfishDirect/1.0' });
    try {
      const directSent = directReader.waitForResponse((response) =>
        response.url().includes('/api/analytics/send') && response.request().method() === 'POST');
      await directReader.goto('/');
      expect((await directSent).status()).toBe(200);
      const internalStatus = await reader.evaluate(async () => {
        const response = await fetch('/api/analytics/send', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'pageview', url: '/internal', referrer: '/' }),
        });
        return response.status;
      });
      expect(internalStatus).toBe(200);
      await page.reload();
      await expect(referrers.getByText('search.example', { exact: true })).toBeVisible({ timeout: 60000 });
      await expect(referrers.locator('li').filter({ hasText: 'Direct' })).toHaveText('Direct1');
      await expect(referrers.locator('li').filter({ hasText: 'search.example' })).toHaveText('search.example1');
    } finally { await directReader.close(); }

    const longPath = '/' + 'long-path'.repeat(30);
    await page.route('**/api/gf-studio/site/analytics?days=*', (route) => route.fulfill({
      json: { result: {
        stats: { visitors: 1, visits: 2, pageviews: 3 }, direct: 0,
        path: [{ x: longPath, y: 1 }], referrer: [], country: [], event: [],
      } },
    }));
    await period.selectOption('7');
    await expect(page.getByText(longPath, { exact: true })).toBeVisible();
    const panels = page.locator('.sa-analytics-panel');
    await expect(panels).toHaveCount(4);
    const desktop = await panels.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
    expect(desktop[0].y).toBe(desktop[1].y);
    expect(desktop[2].y).toBeGreaterThan(desktop[0].y);
    const bottomSpace = async () => {
      return page.locator('#bookshelf-view').evaluate((scrollport) => {
        scrollport.scrollTop = scrollport.scrollHeight;
        const lastPanel = scrollport.querySelector('.sa-analytics-panel:last-child')!;
        return scrollport.getBoundingClientRect().bottom - lastPanel.getBoundingClientRect().bottom;
      });
    };
    expect(await bottomSpace()).toBeGreaterThanOrEqual(48);
    await page.setViewportSize({ width: 375, height: 800 });
    const mobilePeriod = await period.boundingBox();
    const mobileSummary = await summary.boundingBox();
    expect(mobilePeriod).not.toBeNull();
    expect(mobileSummary).not.toBeNull();
    expect(mobilePeriod!.x + mobilePeriod!.width).toBeCloseTo(mobileSummary!.x + mobileSummary!.width, 0);
    const mobile = await panels.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
    expect(mobile[1].y).toBeGreaterThan(mobile[0].y);
    expect(await bottomSpace()).toBeGreaterThanOrEqual(48);
    expect(await page.locator('.sa-page').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

    const geoStatus = await reader.evaluate(async () => {
      const response = await fetch('/api/analytics/send', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '8.8.8.8' },
        body: JSON.stringify({ type: 'pageview', url: '/country-test' }),
      });
      return response.status;
    });
    expect(geoStatus).toBe(200);
    const geoSql = postgres(E2E_DATABASE_URL, { max: 1 });
    try {
      const [location] = await geoSql`select country from analytics_events where path = '/country-test'`;
      expect(location.country).toBe('US');
    } finally { await geoSql.end(); }
    await page.route('**/api/gf-studio/site/analytics?settings=1', (route) =>
      route.fulfill({ status: 503, json: { error: 'Setting unavailable.' } }));
    await page.reload();
    await expect(page.getByText('Setting unavailable.', { exact: true })).toBeVisible();
    await page.unroute('**/api/gf-studio/site/analytics?settings=1');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('link', { name: 'Analytics', exact: true })).toBeVisible();
    await expect(page.getByLabel('Time period')).toBeVisible();
    await page.route('**/api/gf-studio/site/analytics?settings=1', (route) =>
      route.fulfill({ status: 503, json: { error: 'Setting unavailable.' } }));
    await page.getByRole('link', { name: 'General', exact: true }).click();
    await expect(settings.getByRole('status')).toHaveText('Setting unavailable.');
    await expect(toggle).toBeDisabled();
    await page.unroute('**/api/gf-studio/site/analytics?settings=1');
    await settings.getByRole('button', { name: 'Retry analytics setting' }).click();
    await expect(toggle).toBeEnabled();
    await expect(toggle).toBeChecked();
    await expect(page.getByRole('link', { name: 'Analytics', exact: true })).toBeVisible();
  } finally { await reader.close(); }
});
