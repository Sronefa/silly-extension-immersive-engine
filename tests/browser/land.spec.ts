import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp } from './helpers';

/**
 * The land outdoors has height and its houses are real buildings: a farming village on rolling land, a hill
 * village on terraces above a river, a mountain hamlet among crags, a forest hamlet and a desert town. For each it
 * opens the game, checks the ground rises and falls (slopes and ledges), the houses are buildings with roofs, people
 * can walk, and takes a picture (noon, then dusk and night in the farming village: lit windows, chimney smoke).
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
  /** On the sea (a harbour town: its pier and boats get a close look). */
  coast?: boolean;
  /** Go and look at the landmarks out in the wild nearby (one of each kind). */
  marks?: boolean;
  climate?: string | null;
  /** Neighbors: [dx km, dy km, terrain, altM]. */
  around: [number, number, string, number][];
  river?: boolean;
  zoom?: number;
  /** Out in the wild instead of in a settlement (no houses). */
  wild?: boolean;
  /** Stand at the nearest lone farmstead (open country only). */
  farm?: boolean;
  /** A river runs from the settlement to this neighbor (through the village, crossed on bridges). */
  riverTo?: number;
}

const SCENES: Scene[] = [
  { name: 'Brookhollow', terrain: 'farmland', altM: 60, around: [[0.9, 0.2, 'hills', 160], [-0.8, -0.5, 'plains', 40], [0.2, -1, 'forest', 90]], river: true },
  { name: 'Highcairn', terrain: 'hills', altM: 320, marks: true, around: [[0.7, 0.4, 'mountains', 700], [-0.9, 0, 'hills', 200], [0, -0.9, 'forest', 260]], river: true },
  { name: 'Frostfang', terrain: 'mountains', altM: 1300, climate: 'alpine', around: [[0.6, 0.3, 'mountains', 1900], [-0.7, 0.2, 'mountains', 1100], [0.1, -0.8, 'forest', 900]] },
  { name: 'Mossdeep', terrain: 'forest', altM: 180, around: [[0.8, 0, 'forest', 230], [-0.7, 0.4, 'hills', 260], [0, -0.9, 'swamp', 150]] },
  { name: 'Sunspire', terrain: 'desert', altM: 220, walled: true, around: [[0.9, 0.3, 'desert', 300], [-0.8, -0.2, 'desert', 180]] },
  { name: 'Millbrook', terrain: 'farmland', altM: 80, around: [[0.9, -0.3, 'plains', 50], [-0.9, 0.4, 'hills', 150], [0.1, 0.9, 'farmland', 70]], riverTo: 1 },
  { name: 'Greenacre', terrain: 'farmland', altM: 90, wild: true, farm: true, around: [[0.9, 0.2, 'plains', 70], [-0.8, 0.5, 'farmland', 110], [0.2, -0.9, 'hills', 160]], zoom: 0.55 },
  { name: 'Wildwood', terrain: 'forest', altM: 140, wild: true, marks: true, around: [[0.6, 0.1, 'swamp', 120], [-0.8, 0.3, 'hills', 240], [0.1, -0.9, 'forest', 180]], river: true, zoom: 0.6 },
  { name: 'Kingsharbor', terrain: 'town', altM: 30, walled: true, coast: true, around: [[0.9, 0.3, 'coast', 5], [-0.8, -0.2, 'farmland', 60], [0.1, 0.9, 'hills', 140]] },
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
    { type: 'geo.site', payload: { placeId: VIL.id, x, y, altM: s.altM, terrain: s.terrain, climate: s.climate ?? null, coast: !!s.coast, walled: !!s.walled, known: known(x, y) } },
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
  if (s.farm) {
    // To the nearest farmstead's yard (a little south of it, to see the house and the barn).
    const farm = (await page.evaluate(`(() => { const a = ${APP}; const w = a.world.value; return a.outdoor.farmsNear(w, [-w.geo.pos.y * 1000, w.geo.pos.x * 1000], 900)[0] ?? null; })()`)) as [number, number] | null;
    expect(farm).not.toBeNull();
    expect(await act(page, [{ type: 'geo.pos', payload: { x: farm![1] / 1000, y: -(farm![0] + 6) / 1000 } }])).toBeNull();
  }
  return VIL.id;
}

async function openGame(page: Page) {
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
}

test('the land has height and houses are real buildings, in nine kinds of country', async ({ page }) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Immersive Engine|pixi/i.test(m.text())) errors.push(m.text());
  });
  await openApp(page);
  await page.evaluate(() => localStorage.setItem('iee.game.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('iee.game.prefs') ?? '{}'), quality: 'full' })));
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  const only = process.env.IEE_LAND ? SCENES.filter((s) => s.name === process.env.IEE_LAND) : SCENES;
  for (const [k, s] of only.entries()) {
    await toScene(page, s, k);
    await toHour(page, 11);
    await openGame(page);
    await page.waitForTimeout(2500);
    const info = (await page.evaluate(`(() => {
      const s = ${G}.session; const g = s.grid; const r = ${G}.renderer;
      let lo = 1e9, hi = -1e9, slopes = 0, ledges = 0;
      for (let i = 0; i < g.rows * g.cols; i++) {
        if (g.floor[i] === 'house') continue;
        lo = Math.min(lo, g.level[i]); hi = Math.max(hi, g.level[i]);
        if (g.slope[i]) slopes++;
      }
      for (let rr = 0; rr < g.rows; rr++) for (let c = 0; c + 1 < g.cols; c++) { const i = rr * g.cols + c; if (g.floor[i] !== 'house' && g.floor[i + 1] !== 'house' && Math.abs(g.level[i] - g.level[i + 1]) > 1) ledges++; }
      const keys = {}; for (const k of r.atlas.sources.keys()) { const p = k.split(':')[0]; keys[p] = (keys[p] || 0) + 1; }
      const uses = {}; for (const b of s.place.buildings) uses[b.use] = (uses[b.use] || 0) + 1;
      return { lo, hi, slopes, ledges, uses, buildings: s.place.buildings.length, stats: r.stats, keys, player: [s.player.x, s.player.y, s.player.z] };
    })()`)) as { lo: number; hi: number; slopes: number; ledges: number; buildings: number; stats: unknown };
    console.log(s.name, JSON.stringify(info));
    if (s.wild) expect(info.buildings).toBe(s.farm ? 2 : 0);
    else expect(info.buildings).toBeGreaterThan(3);
    // A lone farmstead on flat farmland may lie within one step of level ground; everywhere else the land rises.
    expect(info.hi - info.lo).toBeGreaterThan(s.farm ? 0 : 1);
    expect(info.slopes).toBeGreaterThan(30);
    await page.screenshot({ path: `test-results/land-${s.name.toLowerCase()}.png` });
    // Zoomed out: the lie of the land.
    await page.evaluate(`${G}.renderer.setZoom(${s.zoom ?? 0.45})`);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `test-results/land-${s.name.toLowerCase()}-wide.png` });
    if (k === 0) {
      // Up close to the church, the windmill and a town hall (the player stands in front of each).
      for (const use of ['mill', 'temple', 'hall']) {
        const at = (await page.evaluate(`(() => {
          const s = ${G}.session; const g = s.grid; const b = s.place.buildings.find((x) => x.use === '${use}');
          if (!b) return null;
          const r = b.at[0] + b.size[0] + 2; const c = b.at[1] + Math.floor(b.size[1] / 2);
          s.player.x = c + 0.5; s.player.y = r + 0.5; s.player.z = g.level[r * g.cols + c];
          return [r, c];
        })()`)) as [number, number] | null;
        if (!at) continue;
        await page.evaluate(`${G}.renderer.setZoom(0.75)`);
        await page.waitForTimeout(1500);
        await page.screenshot({ path: `test-results/land-${s.name.toLowerCase()}-${use}.png` });
      }
      await toHour(page, 19);
      await page.waitForTimeout(9000);
      await page.screenshot({ path: `test-results/land-${s.name.toLowerCase()}-dusk.png` });
      await toHour(page, 23);
      await page.waitForTimeout(9000);
      await page.screenshot({ path: `test-results/land-${s.name.toLowerCase()}-night.png` });
    }
    await page.getByTestId('iee-game-leave').click();
    await expect(page.getByTestId('iee-game')).toHaveCount(0);
    if (s.marks) {
      // Out to what there is to find nearby: standing stones, an old tower, a woodcutters' camp.
      const marks = (await page.evaluate(`(() => { const a = ${APP}; const w = a.world.value; return a.outdoor.marksNear(w, [-w.geo.pos.y * 1000, w.geo.pos.x * 1000], 2500); })()`)) as { kind: string; at: [number, number] }[];
      console.log(s.name, 'marks', JSON.stringify(marks.map((m) => m.kind)));
      expect(marks.length).toBeGreaterThan(0);
      const seen = new Set<string>();
      for (const m of marks) {
        if (seen.has(m.kind)) continue;
        seen.add(m.kind);
        expect(await act(page, [{ type: 'geo.pos', payload: { x: m.at[1] / 1000, y: -(m.at[0] + 9) / 1000 } }])).toBeNull();
        await toHour(page, 11);
        await openGame(page);
        await page.waitForTimeout(2000);
        await page.evaluate(`${G}.renderer.setZoom(0.6)`);
        await page.waitForTimeout(1200);
        await page.screenshot({ path: `test-results/land-${s.name.toLowerCase()}-${m.kind}.png` });
        await page.getByTestId('iee-game-leave').click();
        await expect(page.getByTestId('iee-game')).toHaveCount(0);
      }
    }
    if (s.coast) {
      // Down to the harbour: the shore, the pier running out, boats moored along it.
      const h = (await page.evaluate(`(() => { const a = ${APP}; const w = a.world.value; return a.outdoor.harboursNear(w, [-w.geo.pos.y * 1000, w.geo.pos.x * 1000], 300)[0] ?? null; })()`)) as { at: [number, number]; sea: [number, number] } | null;
      expect(h).not.toBeNull();
      const [hr, hc] = [h!.at[0] - h!.sea[1] * 6, h!.at[1] - h!.sea[0] * 6];
      expect(await act(page, [{ type: 'geo.pos', payload: { x: hc / 1000, y: -hr / 1000 } }])).toBeNull();
      await toHour(page, 11);
      await openGame(page);
      await page.waitForTimeout(2500);
      const sea = (await page.evaluate(`(() => {
        const s = ${G}.session; const g = s.grid; let water = 0, pier = 0, sand = 0;
        for (let i = 0; i < g.rows * g.cols; i++) { const f = g.floor[i]; if (f === 'water-deep' || f === 'water-shallow') water++; else if (f === 'bridge') pier++; else if (f === 'sand') sand++; }
        return { water, pier, sand, boats: s.place.props.filter((p) => p.id === 'boat').length };
      })()`)) as { water: number; pier: number; sand: number; boats: number };
      console.log(s.name, 'harbour', JSON.stringify(sea));
      expect(sea.water).toBeGreaterThan(300);
      expect(sea.pier).toBeGreaterThan(20);
      await page.evaluate(`${G}.renderer.setZoom(0.5)`);
      await page.waitForTimeout(1200);
      await page.screenshot({ path: `test-results/land-${s.name.toLowerCase()}-harbour.png` });
      await page.getByTestId('iee-game-leave').click();
      await expect(page.getByTestId('iee-game')).toHaveCount(0);
    }
    if (s.walled) {
      // Out along the road to the town gate: the wall stands high on both sides, with towers by the gate.
      const [dx, dy] = s.around[0]!;
      const n = Math.hypot(dx, dy);
      const x = 3000 + k * 50 + (dx / n) * 0.075;
      const y = 3000 + (dy / n) * 0.075;
      expect(await act(page, [{ type: 'geo.pos', payload: { x, y } }])).toBeNull();
      await toHour(page, 11);
      await openGame(page);
      await page.waitForTimeout(2500);
      const wall = (await page.evaluate(`(() => {
        const g = ${G}.session.grid; let n = 0, hi = 0;
        for (let i = 0; i < g.rows * g.cols; i++) if (g.floor[i] === 'flagstone') { n++; hi = Math.max(hi, g.level[i]); }
        return { n, hi };
      })()`)) as { n: number; hi: number };
      console.log(s.name, 'wall', JSON.stringify(wall));
      expect(wall.n).toBeGreaterThan(40);
      await page.evaluate(`${G}.renderer.setZoom(0.5)`);
      await page.waitForTimeout(1200);
      await page.screenshot({ path: `test-results/land-${s.name.toLowerCase()}-gate.png` });
      await page.getByTestId('iee-game-leave').click();
      await expect(page.getByTestId('iee-game')).toHaveCount(0);
    }
    if (s.river) {
      // Down to the river where the road crosses it, a little upstream of the bridge: the water lies level from
      // bank to bank and only steps down along its flow.
      const [dx, dy] = s.around[0]!;
      expect(await act(page, [{ type: 'geo.pos', payload: { x: 3000 + k * 50 + dx * 0.08 + 0.012, y: 3000 + dy * 0.08 } }])).toBeNull();
      await toHour(page, 11);
      await openGame(page);
      await page.waitForTimeout(2500);
      const river = (await page.evaluate(`(() => {
        const s = ${G}.session; const g = s.grid; let best = null; let bd = Infinity; let water = 0;
        for (let r = 2; r < g.rows - 2; r++) for (let c = 2; c < g.cols - 2; c++) {
          if (!String(g.floor[r * g.cols + c] ?? '').startsWith('water')) continue;
          water++;
          const d = Math.hypot(r - s.player.y, c - s.player.x);
          if (d < bd) { bd = d; best = [r, c]; }
        }
        if (!best) return { water };
        for (let k = 1; k < 12; k++) for (const [a, b] of [[k, 0], [0, k], [-k, 0], [0, -k]]) {
          const r = best[0] + a; const c = best[1] + b; const i = r * g.cols + c;
          if (r < 0 || c < 0 || r >= g.rows || c >= g.cols) continue;
          if (g.walk[i] && !String(g.floor[i] ?? '').startsWith('water')) { s.player.x = c + 0.5; s.player.y = r + 0.5; s.player.z = g.level[i]; return { water, at: [r, c] }; }
        }
        return { water };
      })()`)) as { water: number };
      console.log(s.name, 'river', JSON.stringify(river));
      expect(river.water).toBeGreaterThan(50);
      await page.evaluate(`${G}.renderer.setZoom(0.75)`);
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `test-results/land-${s.name.toLowerCase()}-river.png` });
      await page.getByTestId('iee-game-leave').click();
      await expect(page.getByTestId('iee-game')).toHaveCount(0);
    }
  }
  expect(errors).toEqual([]);
});
