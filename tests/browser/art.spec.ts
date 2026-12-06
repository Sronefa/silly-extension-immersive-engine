import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp } from './helpers';

const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

/**
 * Next steps, phase D (real art) in a real SillyTavern on a phone-sized screen: the game's Art sheet paints the
 * room's props with the image source set in SillyTavern (the stub paints a purple box), the new art stands in the
 * room at once, and the player keeps one and sends another back to the drawn look.
 */

test.use({
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-G781B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
});

const APP = 'globalThis.ImmersiveEngine.app';
const G = 'globalThis.ImmersiveEngine.game';
const PACK = 'fantasy-iso';
const act = (page: Page, patches: unknown[]) => page.evaluate(([p]) => (globalThis as unknown as { ImmersiveEngine: { app: { act(x: unknown[]): string | null } } }).ImmersiveEngine.app.act(p as unknown[]), [patches] as const);
const artPrompts = async () => ((await (await fetch(`${STUB}/stub/log`)).json()) as { images: { prompt: string }[] }).images.filter((i) => i.prompt.includes('isometric game asset')).length;
const clearArt = (page: Page) =>
  page.evaluate(`(async () => { const b = ${APP}.host.bulk; const list = (await b.get('game-art:${PACK}')) ?? []; for (const id of list) await b.remove('game-art:${PACK}:' + id); await b.remove('game-art:${PACK}'); })()`);

test('paints the room with the image model, and the player judges it in the game', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  await clearArt(page);

  const run = Date.now().toString(36);
  const INN = { id: `art-inn-${run}`, name: 'The Painted Cup', knownAs: 'an inn', nameKnown: true, kind: 'building', parentId: null, description: 'An inn.', firstVisited: null };
  const ROOM = { id: `art-room-${run}`, name: 'the common room', knownAs: 'a common room', nameKnown: true, kind: 'room', parentId: INN.id, description: '', firstVisited: null };
  expect(await act(page, [{ type: 'place.upsert', payload: INN }, { type: 'place.upsert', payload: ROOM }, { type: 'player.move', payload: { placeId: ROOM.id } }, { type: 'scene.present', payload: { ids: [] } }])).toBeNull();

  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  expect(await page.evaluate(`${G}.renderer.baked.size`)).toBe(0);

  // Menu › Art: the room's things, all drawn; paint them.
  await page.getByTestId('iee-game-menu-btn').click();
  await page.getByTestId('iee-game-art').click();
  const sheet = page.getByTestId('iee-game-art-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('iee-art-chair')).toHaveAttribute('data-state', 'none');
  const rows = await sheet.locator('li').count();
  expect(rows).toBeGreaterThan(4);
  const before = await artPrompts();
  await sheet.getByTestId('iee-game-art-paint').click();
  await expect(sheet.getByTestId('iee-art-chair')).toHaveAttribute('data-state', 'new', { timeout: 60_000 });
  await expect(sheet.getByTestId('iee-game-art-paint')).toHaveCount(0, { timeout: 60_000 });
  expect((await artPrompts()) - before).toBe(rows);

  // The room is rebuilt with the new art in it.
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect.poll(() => page.evaluate(`globalThis.ImmersiveEngine.game?.renderer.baked.size ?? 0`), { timeout: 15_000 }).toBe(rows);
  await page.screenshot({ path: 'test-results/st-art-painted.png' });

  // Keep the chair; send the counter back to the drawn look.
  await sheet.getByTestId('iee-art-keep-chair').click();
  await expect(sheet.getByTestId('iee-art-chair')).toHaveAttribute('data-state', 'kept');
  await sheet.getByTestId('iee-art-drawn-counter').click();
  await expect(sheet.getByTestId('iee-art-counter')).toHaveAttribute('data-state', 'drawn');
  await expect.poll(() => page.evaluate(`(() => { const b = globalThis.ImmersiveEngine.game?.renderer.baked; return b ? [b.has('chair'), b.has('counter')] : null; })()`), { timeout: 15_000 }).toEqual([true, false]);
  expect(((await page.evaluate(`${APP}.host.bulk.get('game-art:${PACK}:chair')`)) as { kept: boolean }).kept).toBe(true);
  await page.getByTestId('iee-game-art-close').click();
  await page.getByTestId('iee-game-leave').click();

  await clearArt(page);
  expect(errors).toEqual([]);
});
