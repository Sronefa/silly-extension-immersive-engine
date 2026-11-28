import { defineConfig, devices } from '@playwright/test';

// Browser smoke tests. Phase 0 runs the built bundle inside a stub SillyTavern page (tests/browser/harness.html)
// on a phone-sized viewport; later phases add runs against a real SillyTavern install.
export default defineConfig({
  testDir: 'tests/browser',
  use: { trace: 'off' },
  projects: [{ name: 'phone', use: { ...devices['Galaxy S9+'], browserName: 'chromium' } }],
});
