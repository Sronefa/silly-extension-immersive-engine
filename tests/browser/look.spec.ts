import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp } from './helpers';

/**
 * Play core, the look: living light in a real SillyTavern on a phone-sized screen. A village at noon casts sun
 * shadows from its houses and trees, the low sun turns the light warm, night falls blue and dark, and a carried
 * torch lights the way; in the tavern at night the lamps and the hearth light the room and walls stop the light.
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
const toHour = async (page: Page, hour: number) => {
  const now = (await page.evaluate(`${APP}.world.value.clock.seconds`)) as number;
  expect(await act(page, [{ type: 'clock.advance', payload: { seconds: hourIn(now, hour) || 86400 } }])).toBeNull();
};
/** Put the player in a village of their own on the map (a fresh id each run). */
const toVillage = async (page: Page) => {
  const run = Date.now().toString(36);
  const VIL = { id: `look-vil-${run}`, name: 'Brightwater', knownAs: '', nameKnown: true, kind: 'settlement', parentId: null, description: '', firstVisited: null };
  const known = { level: 'seen', bx: 700, by: 700, r: 0, source: 'seen', at: 0 };
  expect(
    await act(page, [
      { type: 'place.upsert', payload: VIL },
      { type: 'player.move', payload: { placeId: VIL.id } },
      { type: 'geo.site', payload: { placeId: VIL.id, x: 700, y: 700, altM: 40, terrain: 'farmland', climate: null, coast: false, walled: false, known } },
      { type: 'geo.pos', payload: { x: 700, y: 700 } },
    ]),
  ).toBeNull();
};
const TORCH = {
  id: `look-torch-${Date.now().toString(36)}`,
  name: 'torch',
  template: 'torch',
  weightKg: 1,
  size: [1, 1],
  qty: 1,
  uses: 1,
  tags: ['light'],
  twoHanded: false,
  loc: { at: 'hand', hand: 'right' },
  garment: null,
  container: null,
  restraint: null,
  food: null,
  state: { wet: 0, bloody: false, torn: false, broken: false },
  description: '',
  gear: null,
  kind: 'tool',
};

test('living light: a village by day, at sunset and at night with a torch; the tavern by lamplight', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Immersive Engine|pixi/i.test(m.text())) errors.push(m.text());
    if (/shader|ERROR|glsl/i.test(m.text())) console.log('CONSOLE', m.text().slice(0, 600));
  });
  await openApp(page);
  // The cloud test machine draws in software: hold the full look for the pictures (the real check is on the phone).
  await page.evaluate(() => localStorage.setItem('iee.game.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('iee.game.prefs') ?? '{}'), quality: 'full' })));
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  await toVillage(page);
  await toHour(page, 12);
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await page.waitForTimeout(2500);
  const noon = (await page.evaluate(`({ amb: ${G}.renderer.ambient, sky: ${G}.sky() })`)) as { amb: number; sky: { sunAlt: number; outdoors: boolean } };
  console.log('noon', JSON.stringify(noon));
  await page.screenshot({ path: 'test-results/look-village-noon.png' });

  await toHour(page, 19);
  await page.waitForTimeout(9000);
  console.log('dusk', JSON.stringify(await page.evaluate(`({ amb: ${G}.renderer.ambient.toString(16), sky: ${G}.sky() })`)));
  await page.screenshot({ path: 'test-results/look-village-dusk.png' });
  // The light field's cost on this (software-drawn) machine: the sun's shadows worked out again, and one compose.
  const cost = (await page.evaluate(`(() => {
    const r = ${G}.renderer; const f = r.field; const t0 = performance.now(); f.sun(250, 9); const t1 = performance.now();
    for (let i = 0; i < 10; i++) f.compose(r.fieldBuf, [100, 100, 100], [80, 70, 60], []); const t2 = performance.now();
    return { samples: f.w * f.h, sunMs: t1 - t0, composeMs: (t2 - t1) / 10, stats: r.stats };
  })()`)) as { samples: number; sunMs: number; composeMs: number };
  console.log('cost', JSON.stringify(cost));

  await toHour(page, 23);
  expect(await act(page, [{ type: 'item.add', payload: TORCH }, { type: 'light.set', payload: { itemId: TORCH.id, lit: true } }])).toBeNull();
  await page.waitForTimeout(9000);
  const night = (await page.evaluate(`({ amb: ${G}.renderer.ambient, carried: ${G}.renderer.carriedLight, sky: ${G}.sky() })`)) as { amb: number; carried: boolean };
  console.log('night', JSON.stringify(night));
  await page.screenshot({ path: 'test-results/look-village-night.png' });
  expect(night.amb).toBeLessThan(noon.amb);
  expect(errors).toEqual([]);
});

test('weather you see: rain with lightning, snow, fog; and the finishing pass', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  // The cloud test machine draws in software: hold the full look for the pictures (the real check is on the phone).
  await page.evaluate(() => localStorage.setItem('iee.game.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('iee.game.prefs') ?? '{}'), quality: 'full' })));
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  await toVillage(page);
  await toHour(page, 15);
  await page.evaluate(() => localStorage.setItem('iee:game:weather', JSON.stringify({ rain: 0.9, snow: 0, wind: 0.6, fog: 0, cloud: 1, thunder: true })));
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await page.waitForTimeout(3000);
  const post = (await page.evaluate(`${G}.renderer.postNow`)) as { wet: number; tilt: number };
  console.log('post', JSON.stringify(post));
  expect(post.wet).toBeGreaterThan(0.5);
  await page.screenshot({ path: 'test-results/look-rain.png' });
  await page.evaluate(() => localStorage.setItem('iee:game:weather', JSON.stringify({ rain: 0, snow: 0.8, wind: 0.3, fog: 0.1, cloud: 0.8 })));
  await page.waitForTimeout(4000);
  await page.screenshot({ path: 'test-results/look-snow.png' });
  await page.evaluate(() => localStorage.setItem('iee:game:weather', JSON.stringify({ rain: 0, snow: 0, wind: 0.2, fog: 0.8, cloud: 0.6 })));
  await page.waitForTimeout(4000);
  await page.screenshot({ path: 'test-results/look-fog.png' });
  await page.evaluate(() => localStorage.removeItem('iee:game:weather'));
  expect(errors).toEqual([]);
});

test('the tavern at night: lamps and the hearth light the room, walls stop the light', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await page.evaluate(() => localStorage.setItem('iee.game.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('iee.game.prefs') ?? '{}'), quality: 'full' })));
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  const STREET = { id: `look-street-${Date.now().toString(36)}`, name: 'Harbor Street', knownAs: 'a street', nameKnown: true, kind: 'outdoors', parentId: null, description: '', firstVisited: null };
  expect(await act(page, [{ type: 'place.upsert', payload: STREET }, { type: 'player.move', payload: { placeId: STREET.id } }])).toBeNull();
  await toHour(page, 23);
  await page.evaluate(() => localStorage.setItem('iee:game:tavern', '1'));
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await page.waitForTimeout(3000);
  const amb = (await page.evaluate(`${G}.renderer.ambient`)) as number;
  console.log('tavern night ambient', amb.toString(16));
  await page.screenshot({ path: 'test-results/look-tavern-night.png' });
  await page.evaluate(() => localStorage.removeItem('iee:game:tavern'));
  expect(errors).toEqual([]);
});
