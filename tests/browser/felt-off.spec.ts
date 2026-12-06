import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { openApp } from './helpers';

/**
 * Next steps, phase F ("this felt off") in a real SillyTavern on a phone-sized screen: from the game menu, a short
 * note and one tap keep the last turn, the engine's state, what the game view saw and a screenshot of the map, on
 * the device and as a downloaded file.
 */

test.use({
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-G781B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
});

const APP = 'globalThis.ImmersiveEngine.app';

test('one tap keeps the last turn, the state and a screenshot as a report', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  await page.evaluate(`(async () => { const b = ${APP}.host.bulk; for (const id of (await b.get('reports:index')) ?? []) await b.remove('reports:' + id); await b.remove('reports:index'); })()`);

  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });

  await page.getByTestId('iee-game-menu-btn').click();
  await page.getByTestId('iee-game-felt-off').click();
  await page.getByTestId('iee-game-felt-off-text').fill('The barmaid walked through the table.');
  const download = page.waitForEvent('download');
  await page.getByTestId('iee-game-felt-off-save').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^immersive-report-\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d\.json$/);
  await expect(page.locator('.iee-game__toast')).toContainText('Saved for later');

  const report = JSON.parse(await readFile((await file.path())!, 'utf8')) as Record<string, unknown> & { game: { place: { id: string }; player: { x: number } }; world: { id: string }; lastTurn: unknown[]; screenshot: string };
  expect(report.kind).toBe('immersive-engine-report');
  expect(report.note).toBe('The barmaid walked through the table.');
  expect(report.lastTurn.length).toBeGreaterThan(0);
  expect(report.world.id).toBe(await page.evaluate(`${APP}.world.value.id`));
  expect(typeof report.game.place.id).toBe('string');
  expect(typeof report.game.player.x).toBe('number');
  expect(report.screenshot).toMatch(/^data:image\/jpeg;base64,/);
  expect(report.screenshot.length).toBeGreaterThan(5000);
  // Kept on the device as well.
  expect(await page.evaluate(`${APP}.host.bulk.get('reports:index')`)).toEqual([file.suggestedFilename().replace(/\.json$/, '')]);

  await page.getByTestId('iee-game-leave').click();
  await page.evaluate(`(async () => { const b = ${APP}.host.bulk; for (const id of (await b.get('reports:index')) ?? []) await b.remove('reports:' + id); await b.remove('reports:index'); })()`);
  expect(errors).toEqual([]);
});
