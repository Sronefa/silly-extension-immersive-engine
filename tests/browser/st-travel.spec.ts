import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSt } from './helpers';

/**
 * Phase 6 (W2) check in a real SillyTavern, against the stub model: an innkeeper tells the way to Velmar, the
 * player sets off, and each turn on the road is one beat the engine walks before the narrator writes (the narrator's
 * own idea of the time is dropped). A swipe retells the same beat. The travel strip, its options drawer and the
 * world map with the sky card show what the character knows.
 */
const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

type W = {
  clock: { seconds: number };
  geo: { sites: Record<string, { placeId: string; known: { level: string } }> };
  places: Record<string, { name: string }>;
  travel: { beat: number; journey: { to: string; km: number; state: string } | null };
};
type App = { idle(): Promise<void>; world: { value: unknown } };
type Log = { decider: number; main: { road?: number; outcome: string | null }[] };

const world = (page: Page) =>
  page.evaluate(async () => {
    const a = (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app;
    await a.idle();
    return structuredClone(a.world.value) as W;
  });
const chatLength = (page: Page) => page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { chat: unknown[] } } }).SillyTavern.getContext().chat.length);
const stubLog = async (): Promise<Log> => (await fetch(`${STUB}/stub/log`)).json() as Promise<Log>;

async function send(page: Page, text: string, expectLength: number) {
  await page.locator('#send_textarea').fill(text);
  await page.locator('#send_but').click();
  await expect.poll(() => chatLength(page), { timeout: 30_000 }).toBe(expectLength);
  await expect(page.locator('#chat .last_mes .mes_text')).not.toHaveText('...', { timeout: 30_000 });
}

test('a journey is walked in engine beats, shown on the strip and the map', async ({ page }) => {
  test.setTimeout(Number(process.env.IEE_TEST_TIMEOUT ?? 5 * 60_000));
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Immersive Engine')) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await page.locator('#options_button').click();
  await page.locator('#option_start_new_chat').click();
  await page.locator('dialog[open] .popup-button-ok').click();
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(1);
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });

  await send(page, 'I step into the inn. road 0', 3);
  await send(page, 'Which way to Velmar? road 1', 5);
  let w = await world(page);
  const vel = Object.values(w.geo.sites).find((s) => w.places[s.placeId]?.name === 'Velmar')!;
  expect(vel.known.level).toBe('told');
  await expect(page.getByTestId('iee-travel')).toHaveCount(0);

  await send(page, 'Then I set off for Velmar. road 2', 7);
  w = await world(page);
  expect(w.travel.journey?.to).toBe(vel.placeId);
  const strip = page.getByTestId('iee-travel');
  await expect(strip).toBeVisible();
  await expect(page.getByTestId('iee-travel-to')).toContainText('Velmar');
  await expect(page.getByTestId('iee-travel-words')).toContainText('to go');

  // Options drawer: one-hour beats.
  await strip.locator('summary').first().click();
  await strip.locator('.iee-travel__options summary').click();
  await page.getByTestId('iee-beat-60').click();
  await expect(page.getByTestId('iee-beat-60')).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: 'test-results/travel-strip.png' });
  await strip.locator('summary').first().click();

  // A beat on the road: the engine walks one hour; the narrator's five hours are dropped.
  // Mild weather: a live rain front could stop the beat early (seed-dependent).
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { act(p: unknown[]): unknown } } }).ImmersiveEngine.app.act([{ type: 'weather.set', payload: { mode: 'mild' } }]));
  const before = (await world(page)).clock.seconds;
  await send(page, 'I walk on. road 3', 9);
  let log = await stubLog();
  const told = log.main.filter((m) => m.road === 3).at(-1)?.outcome ?? '';
  expect(told).toMatch(/\[Travel, already decided by the engine/);
  expect(told).toMatch(/about 60 minutes/);
  w = await world(page);
  expect(w.clock.seconds - before).toBe(3600);
  const km = w.travel.journey!.km;
  expect(km).toBeGreaterThan(2);

  // Swipe: the same stretch is told again and lands the same.
  await page.locator('#chat .last_mes .swipe_right').click();
  await expect.poll(async () => (await stubLog()).main.filter((m) => m.road === 3).length, { timeout: 30_000 }).toBe(2);
  await expect(page.locator('#chat .last_mes .mes_text')).not.toHaveText('...', { timeout: 30_000 });
  log = await stubLog();
  expect(log.main.filter((m) => m.road === 3).at(-1)?.outcome).toBe(told);
  w = await world(page);
  expect(w.clock.seconds - before).toBe(3600);
  expect(w.travel.journey!.km).toBeCloseTo(km, 6);

  // The world map: Velmar where the innkeeper put it, the sky card with weather and light.
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-map').click();
  await expect(page.getByTestId('iee-map')).toBeVisible();
  await expect(page.getByTestId(`iee-map-site-${vel.placeId}`)).toBeVisible();
  await expect(page.getByTestId('iee-map-me')).toHaveCount(1);
  await expect(page.getByTestId('iee-weather-now')).not.toBeEmpty();
  await expect(page.getByTestId('iee-light-now')).not.toBeEmpty();
  await page.screenshot({ path: 'test-results/world-map.png' });

  // Stop from the strip: the journey halts, the stop card offers to press on.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { travelCommand(c: string): unknown } } }).ImmersiveEngine.app.travelCommand('halt'));
  await expect(page.getByTestId('iee-travel-words')).toContainText('stopped');

  expect(errors).toEqual([]);
});
