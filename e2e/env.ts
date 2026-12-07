export const E2E_PORT = 3210;
export const E2E_USERNAME = 'writer';
export const E2E_PASSWORD = 'e2e-only-password';
export const E2E_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://localhost:5432/goldfish_test';
