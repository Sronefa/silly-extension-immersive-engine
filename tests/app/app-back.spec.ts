import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { connectStub } from './helpers';

/**
 * Android's Back button (the app takes it over; Android would otherwise close the app mid-scene): each press closes
 * the topmost thing open, the game view's own menu included, and only a second press with nothing open leaves.
 */
const back = (page: Page) => page.evaluate(() => (window as unknown as { ImmersiveEngine: { back(): Promise<string> } }).ImmersiveEngine.back());

test("the phone's Back button steps back through what is open instead of closing the app", async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await connectStub(page);
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { updateSettings(f: (s: { game: object }) => object): void } } }).ImmersiveEngine.app.updateSettings((s) => ({ ...s, game: { ...s.game, autoOpen: false } })));
  await page.getByTestId('iee-title-new').click();
  await expect(page.getByTestId('app-chat')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });

  // The app's settings page closes.
  await page.getByTestId('app-open-settings').click();
  expect(await back(page)).toBe('page');
  await expect(page.getByTestId('app-open-settings')).toBeVisible();

  // In the game view: Back opens its menu (Leave is there), Back again closes it; the game stays open.
  await page.getByTestId('app-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  expect(await back(page)).toBe('game');
  await expect(page.getByTestId('iee-game-menu')).toBeVisible();
  expect(await back(page)).toBe('game');
  await expect(page.getByTestId('iee-game-menu')).toHaveCount(0);
  await expect(page.locator('#iee-game-root')).toHaveCount(1);

  // Out of the game, with nothing open: the first press only asks.
  await page.getByTestId('iee-game-leave').click();
  await expect(page.locator('#iee-game-root')).toHaveCount(0);
  expect(await back(page)).toBe('ask');
  await expect(page.getByText('Press back again to leave the game.')).toBeVisible();

  expect(errors).toEqual([]);
});
