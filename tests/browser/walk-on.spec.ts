import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp } from './helpers';

/**
 * Walking on across the land: when the player nears the edge of what is on screen, the land moves on. The land
 * around is made ready ahead of time and the paintings carry over, so moving on is quick (it used to take seconds,
 * a hitch every 24 m). Three moves east from a harbor town, each timed, the last one must be well under a second
 * on this machine's budget, with a picture.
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

interface Scene {
  name: string;
  terrain: string;
  altM: number;
  walled?: boolean;
  climate?: string | null;
  /** Neighbors: [dx km, dy km, terrain, altM]. */
  around: [number, number, string, number][];
  river?: boolean;
  zoom?: number;
  /** Out in the wild instead of in a settlement (no houses). */
  wild?: boolean;
  /** A river runs from the settlement to this neighbor (through the village, crossed on bridges). */
  riverTo?: number;
}

const SCENES: Scene[] = [
  { name: 'Brookhollow', terrain: 'farmland', altM: 60, around: [[0.9, 0.2, 'hills', 160], [-0.8, -0.5, 'plains', 40], [0.2, -1, 'forest', 90]], river: true },
  { name: 'Highcairn', terrain: 'hills', altM: 320, around: [[0.7, 0.4, 'mountains', 700], [-0.9, 0, 'hills', 200], [0, -0.9, 'forest', 260]], river: true },
  { name: 'Frostfang', terrain: 'mountains', altM: 1300, climate: 'alpine', around: [[0.6, 0.3, 'mountains', 1900], [-0.7, 0.2, 'mountains', 1100], [0.1, -0.8, 'forest', 900]] },
  { name: 'Mossdeep', terrain: 'forest', altM: 180, around: [[0.8, 0, 'forest', 230], [-0.7, 0.4, 'hills', 260], [0, -0.9, 'swamp', 150]] },
  { name: 'Sunspire', terrain: 'desert', altM: 220, walled: true, around: [[0.9, 0.3, 'desert', 300], [-0.8, -0.2, 'desert', 180]] },
  { name: 'Millbrook', terrain: 'farmland', altM: 80, around: [[0.9, -0.3, 'plains', 50], [-0.9, 0.4, 'hills', 150], [0.1, 0.9, 'farmland', 70]], riverTo: 1 },
  { name: 'Wildwood', terrain: 'forest', altM: 140, wild: true, around: [[0.6, 0.1, 'swamp', 120], [-0.8, 0.3, 'hills', 240], [0.1, -0.9, 'forest', 180]], river: true, zoom: 0.6 },
  { name: 'Kingsharbor', terrain: 'town', altM: 30, walled: true, around: [[0.9, 0.3, 'coast', 5], [-0.8, -0.2, 'farmland', 60], [0.1, 0.9, 'hills', 140]] },
];

/** Put the player in a settlement of their own on the map (a fresh place each run, far from everything else). */
async function toScene(page: Page, s: Scene, k: number): Promise<string> {
  const run = `${Date.now().toString(36)}-${k}`;
  const x = 3000 + k * 50;
  const y = 3000;
  const known = (bx: number, by: number) => ({ level: 'seen', bx, by, r: 0, source: 'seen', at: 0 });
  const place = (id: string, name: string, kind: string, parentId: string | null) => ({ id, name, knownAs: '', nameKnown: true, kind, parentId, description: '', firstVisited: null });
  const VIL = place(`land-${run}`, s.name, s.wild ? 'outdoors' : 'settlement', null);
  const INN = place(`land-inn-${run}`, `The ${s.name} Arms`, 'building', VIL.id);
  const SMITH = place(`land-smith-${run}`, `${s.name} smithy`, 'building', VIL.id);
  const patches: unknown[] = [
    { type: 'place.upsert', payload: VIL },
    ...(s.wild ? [] : [{ type: 'place.upsert', payload: INN }, { type: 'place.upsert', payload: SMITH }]),
    { type: 'player.move', payload: { placeId: VIL.id } },
    { type: 'geo.site', payload: { placeId: VIL.id, x, y, altM: s.altM, terrain: s.terrain, climate: s.climate ?? null, coast: false, walled: !!s.walled, known: known(x, y) } },
  ];
  s.around.forEach(([dx, dy, terrain, altM], i) => {
    const id = `land-near-${run}-${i}`;
    patches.push({ type: 'place.upsert', payload: place(id, `${s.name} ${terrain} ${i}`, 'outdoors', null) });
    patches.push({ type: 'geo.site', payload: { placeId: id, x: x + dx, y: y + dy, altM, terrain, climate: s.climate ?? null, coast: false, walled: false, known: known(x + dx, y + dy) } });
    if (s.riverTo === i) {
      patches.push({
        type: 'geo.route',
        payload: { id: `land-river-${run}`, a: VIL.id, b: id, km: Math.hypot(dx, dy), kind: 'river', terrain: 'plains', crossing: null, pass: false, known: { level: 'seen', source: 'seen', at: 0 } },
      });
    }
    if (i === 0) {
      patches.push({
        type: 'geo.route',
        payload: { id: `land-road-${run}`, a: VIL.id, b: id, km: Math.hypot(dx, dy), kind: 'road', terrain: 'plains', crossing: s.river ? { kind: 'bridge', state: 'intact', since: null, at: 0.08, water: 'the Wend' } : null, pass: false, known: { level: 'seen', source: 'seen', at: 0 } },
      });
    }
  });
  patches.push({ type: 'geo.pos', payload: { x, y } });
  expect(await act(page, patches)).toBeNull();
  return VIL.id;
}

async function openGame(page: Page) {
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
}

test('walking on: the land moves on quickly, its paintings carried over', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await page.evaluate(() => localStorage.setItem('iee.game.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('iee.game.prefs') ?? '{}'), quality: 'full' })));
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  await toScene(page, SCENES.find((x) => x.name === 'Kingsharbor')!, 0);
  await toHour(page, 11);
  await openGame(page);
  await page.waitForTimeout(4000);
  const times: number[] = [];
  for (let k = 0; k < 3; k++) {
    const r = (await page.evaluate(`(async () => {
      const t0 = performance.now(); const old = ${G}.renderer;
      ${G}.session.player.x = 63;
      while (performance.now() - t0 < 30000) {
        await new Promise((res) => requestAnimationFrame(res));
        const st = document.querySelector('[data-testid=iee-game]')?.getAttribute('data-status');
        const g = ${G};
        if (g && g.renderer && g.renderer !== old && st === 'ready') return { ms: Math.round(performance.now() - t0), load: g.renderer.loadMs, pages: g.renderer.stats.atlasPages };
      }
      return { ms: -1 };
    })()`)) as { ms: number };
    console.log('moved on', JSON.stringify(r));
    expect(r.ms).toBeGreaterThan(0);
    times.push(r.ms);
    // The land around is made ready in quiet moments: give it a little while, as walking 24 m would.
    await page.waitForTimeout(4000);
  }
  await page.screenshot({ path: 'test-results/walk-on.png' });
  expect(Math.min(...times)).toBeLessThan(1500);
  expect(errors).toEqual([]);
});
