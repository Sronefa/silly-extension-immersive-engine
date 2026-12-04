import { expect, test } from '@playwright/test';
import { openSt } from './helpers';

/** The settings drawer in SillyTavern's Extensions tab: it shows, opens, and the enable switch works. */
test('shows a settings drawer with an enable switch in the Extensions tab', async ({ page }) => {
  await openSt(page);
  await page.locator('#extensions-settings-button .drawer-toggle').click();
  const panel = page.getByTestId('iee-ext-panel');
  await expect(panel).toBeVisible();
  await panel.locator('.inline-drawer-toggle').click();
  const enabled = page.getByTestId('iee-ext-enabled');
  await expect(enabled).toBeVisible();
  await expect(enabled).toBeChecked();
  await expect(page.getByTestId('iee-ext-extraction')).toBeVisible();
  // SillyTavern slides the drawer open; let it settle before tapping inside.
  await expect(panel.locator('.inline-drawer-content')).not.toHaveAttribute('style', /height|overflow/);
  await page.screenshot({ path: 'test-results/st-settings-on.png' });

  await enabled.uncheck();
  await expect(page.getByTestId('iee-ext-status')).toContainText('Switched off');
  await expect(page.getByTestId('iee-ext-extraction')).toHaveCount(0);
  const saved = await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { extensionSettings: Record<string, { enabled?: boolean }> } } }).SillyTavern.getContext().extensionSettings.immersive_engine?.enabled);
  expect(saved).toBe(false);
  await page.screenshot({ path: 'test-results/st-settings-off.png' });

  await enabled.check();
  await expect(page.getByTestId('iee-ext-extraction')).toBeVisible();
});
