import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export const ST_URL = process.env.ST_URL ?? 'http://127.0.0.1:8000';

export async function openSt(page: Page, { waitForEngine = true } = {}) {
  // Sandboxed test machines have no internet; SillyTavern's AI Horde status check would then fail its startup.
  await page.route('**/api/horde/**', (r) => r.fulfill({ json: r.request().url().includes('models') ? [] : {} }));
  await page.goto(ST_URL);
  await page.waitForFunction(() => typeof (window as { SillyTavern?: unknown }).SillyTavern !== 'undefined');
  // A fresh SillyTavern asks for a persona name once and holds its startup until it is saved.
  // The extension boots on APP_READY, after which ImmersiveEngine.app exists.
  const onboarding = page.locator('dialog:has-text("Your Persona")').getByText('Save', { exact: true });
  const booted = () =>
    page.evaluate((engine) => {
      const w = window as { ImmersiveEngine?: { app?: unknown }; SillyTavern?: { getContext(): { eventSource: { autoFireLastArgs: Map<string, unknown> } } } };
      return engine ? !!w.ImmersiveEngine?.app : !!w.SillyTavern?.getContext().eventSource.autoFireLastArgs.has('app_ready');
    }, waitForEngine);
  await expect
    .poll(
      async () => {
        if (await onboarding.isVisible().catch(() => false)) await onboarding.click();
        return booted();
      },
      { timeout: 30_000 },
    )
    .toBe(true);
}
