import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp } from './helpers';

/**
 * Play core, part 2: the menus live inside Play and are diegetic. Tap yourself: your things (you kneel and rummage
 * a moment first), taking stock of yourself (the world dims; body, what is on your mind, the people you know, your
 * life as tabs). The time of day shows in words. Screens outside the world sit in the game menu under Backstage.
 */

test.use({
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: Number(process.env.IEE_DPR ?? 2.625),
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-G781B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
});

const APP = 'globalThis.ImmersiveEngine.app';
const G = 'globalThis.ImmersiveEngine.game';
const act = (page: Page, patches: unknown[]) => page.evaluate(([p]) => (globalThis as unknown as { ImmersiveEngine: { app: { act(x: unknown[]): string | null } } }).ImmersiveEngine.app.act(p as unknown[]), [patches] as const);
const hourIn = (seconds: number, hour: number) => (((hour * 3600 - (seconds % 86400)) % 86400) + 86400) % 86400;
const tapSelf = async (page: Page) => {
  await expect.poll(() => page.evaluate(`!${G}.session.player.moving && !${G}.session.player.tween`), { timeout: 15_000 }).toBe(true);
  // The camera can still be easing back from a sheet: tap where you stand now, and again if the view moved.
  for (let n = 0; n < 3; n++) {
    const at = (await page.evaluate(`${G}.renderer.screenOfTarget({ kind: 'self' })`)) as { x: number; y: number };
    await page.touchscreen.tap(at.x, at.y);
    if (await page.getByTestId('iee-game-ring').isVisible({ timeout: 2_000 }).catch(() => false)) break;
    await expect.poll(() => page.evaluate(`!${G}.session.player.moving && !${G}.session.player.tween`), { timeout: 15_000 }).toBe(true);
    await page.waitForTimeout(500);
  }
  await expect(page.getByTestId('iee-game-ring')).toBeVisible();
};

test('menus inside Play: your things, taking stock, time in words, Backstage', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  const run = Date.now().toString(36);
  const VIL = { id: `menus-vil-${run}`, name: 'Ashby', knownAs: '', nameKnown: true, kind: 'settlement', parentId: null, description: '', firstVisited: null };
  const known = { level: 'seen', bx: 640, by: 640, r: 0, source: 'seen', at: 0 };
  const now = (await page.evaluate(`${APP}.world.value.clock.seconds`)) as number;
  expect(
    await act(page, [
      { type: 'place.upsert', payload: VIL },
      { type: 'player.move', payload: { placeId: VIL.id } },
      { type: 'geo.site', payload: { placeId: VIL.id, x: 640, y: 640, altM: 40, terrain: 'farmland', climate: null, coast: false, walled: false, known } },
      { type: 'geo.pos', payload: { x: 640, y: 640 } },
      { type: 'clock.advance', payload: { seconds: hourIn(now, 15) || 86400 } },
    ]),
  ).toBeNull();
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game-time')).toContainText(/afternoon|midday/, { timeout: 5_000 });
  // The chat's HUD stays hidden behind the game.
  await expect(page.getByTestId('iee-hud')).toBeHidden();

  // Your things: down on one knee to rummage, a little time passes, then the Inventory opens over the game.
  const t0 = (await page.evaluate(`${APP}.world.value.clock.seconds`)) as number;
  await tapSelf(page);
  await expect(page.getByTestId('iee-verb-m-things')).toHaveText('Your things');
  await page.getByTestId('iee-verb-m-things').click();
  await expect.poll(() => page.evaluate(`${G}.session.player.pose`)).toBe('kneel');
  await expect(page.getByTestId('iee-sheet')).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId('iee-sheet')).toHaveAttribute('aria-label', 'Inventory');
  expect(((await page.evaluate(`${APP}.world.value.clock.seconds`)) as number) - t0).toBeGreaterThanOrEqual(20);
  await expect(page.getByTestId('iee-game')).toBeVisible();
  await page.screenshot({ path: 'test-results/menus-things.png' });
  await page.getByTestId('iee-sheet-close').click();
  await expect(page.getByTestId('iee-sheet')).toBeHidden();
  await expect.poll(() => page.evaluate(`${G}.session.player.pose`)).toBe('stand');

  // Taking stock: the world dims behind the Self screen; tabs for what is on your mind and the people you know.
  const drainBefore = (await page.evaluate(`${G}.renderer.postNow.drain`)) as number;
  await tapSelf(page);
  await page.getByTestId('iee-verb-m-self').click();
  await expect(page.getByTestId('iee-sheet')).toHaveAttribute('aria-label', 'Self');
  await expect(page.getByTestId('iee-mindtabs')).toBeVisible();
  await expect.poll(() => page.evaluate(`${G}.renderer.postNow.drain`), { timeout: 5_000 }).toBeGreaterThan(0.6);
  await page.screenshot({ path: 'test-results/menus-self.png' });
  await page.getByTestId('iee-mind-threads').click();
  await expect(page.getByTestId('iee-mind-threads')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('iee-mind-people').click();
  await expect(page.getByTestId('iee-mind-people')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('iee-sheet-close').click();
  await expect(page.getByTestId('iee-mindtabs')).toBeHidden();
  await expect.poll(() => page.evaluate(`${G}.renderer.postNow.drain`), { timeout: 5_000 }).toBeCloseTo(drainBefore, 2);

  // No map carried: no map on the ring.
  await tapSelf(page);
  await expect(page.getByTestId('iee-verb-m-map')).toHaveCount(0);
  // (A click in the first 350 ms is taken for the end of the opening tap, and ignored.)
  await page.waitForTimeout(400);
  await page.getByTestId('iee-game-ring').click({ position: { x: 10, y: 10 } });
  await expect(page.getByTestId('iee-game-ring')).toBeHidden();

  // Backstage screens from the game menu.
  await page.getByTestId('iee-game-menu-btn').click();
  await page.getByTestId('iee-game-bs-calendar').click();
  await expect(page.getByTestId('iee-sheet')).toBeVisible();
  await page.screenshot({ path: 'test-results/menus-backstage.png' });
  await page.getByTestId('iee-sheet-close').click();
  await page.getByTestId('iee-game-leave').click();
  await expect(page.getByTestId('iee-hud')).toBeVisible();
  expect(errors).toEqual([]);
});
