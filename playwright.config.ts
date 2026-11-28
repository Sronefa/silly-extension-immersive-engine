import { defineConfig, devices } from '@playwright/test';

// Browser smoke tests against a real SillyTavern (see tests/browser/st-smoke.spec.ts and docs/TESTING.md).
// Runs on a phone-sized Chromium, since the extension is mobile first.
export default defineConfig({
  testDir: 'tests/browser',
  timeout: 90_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off', screenshot: 'only-on-failure' },
  projects: [{ name: 'phone', use: { ...devices['Galaxy S9+'], browserName: 'chromium' } }],
});
