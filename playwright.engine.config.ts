import { defineConfig, devices } from '@playwright/test';

// The engine's browser tests (tests/browser) on the standalone app: the app host, served by scripts/app-serve.mjs,
// against the stub model on a phone-sized Chromium.
const port = Number(process.env.APP_PORT ?? 5173);
export default defineConfig({
  testDir: 'tests/browser',
  timeout: 120_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off', screenshot: 'only-on-failure' },
  projects: [{ name: 'app', use: { ...devices['Galaxy S9+'], browserName: 'chromium' } }],
  webServer: [
    { command: 'node tests/browser/stub-llm.mjs', url: 'http://127.0.0.1:5005/stub/log', reuseExistingServer: true },
    { command: `node scripts/app-serve.mjs --build`, url: `http://127.0.0.1:${port}/`, reuseExistingServer: true, timeout: 60_000, env: { APP_PORT: String(port) } },
  ],
});
