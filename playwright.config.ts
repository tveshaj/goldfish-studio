import { defineConfig, devices } from '@playwright/test';
import { E2E_DATABASE_URL, E2E_PORT } from './e2e/env';

export default defineConfig({
  testDir: './e2e',
  // one library on the server: one test at a time
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { baseURL: `http://localhost:${E2E_PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    // the production build: what will be deployed, and no dev-server reloads mid-test
    command: `node scripts/build-studio.mjs && node scripts/migrate.mjs && pnpm exec next build && pnpm exec next start -p ${E2E_PORT}`,
    url: `http://localhost:${E2E_PORT}/`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      NEXT_DIST_DIR: '.next-e2e',
      DATABASE_URL: E2E_DATABASE_URL,
      SESSION_SECRET: 'e2e-only-session-secret-e2e-only-session-secret',
    },
  },
});
