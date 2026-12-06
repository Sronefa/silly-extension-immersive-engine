import { defineConfig, devices } from '@playwright/test';

// Browser tests of the standalone app's web side (tests/app): the app served by scripts/app-serve.mjs, which plays
// the native side, against the stub model. Phone-sized first, like the extension's tests.
const STUB_PORT = Number(process.env.STUB_PORT ?? 5005);
const APP_PORT = Number(process.env.APP_PORT ?? 5173);

export default defineConfig({
  testDir: 'tests/app',
  timeout: 120_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off', screenshot: 'only-on-failure', baseURL: `http://127.0.0.1:${APP_PORT}` },
  projects: [{ name: 'phone', use: { ...devices['Galaxy S9+'], browserName: 'chromium' } }],
  webServer: [
    { command: 'node tests/browser/stub-llm.mjs', url: `http://127.0.0.1:${STUB_PORT}/stub/log`, reuseExistingServer: true },
    { command: 'node scripts/app-serve.mjs --build', url: `http://127.0.0.1:${APP_PORT}/`, reuseExistingServer: true, timeout: 60_000 },
  ],
});
