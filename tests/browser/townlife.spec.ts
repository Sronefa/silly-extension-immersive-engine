import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp } from './helpers';

/**
 * The living town in a real SillyTavern: a village on the world map is opened in the game at mid-morning and its
 * townsfolk are out on the street, walking about their day; talking to one makes them a story person standing with
 * the player; in the small hours the street is nearly empty.
 */

const S20FE = {
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-G781B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};
test.use(S20FE);

const APP_JS = 'globalThis.ImmersiveEngine.app';
const G = 'globalThis.ImmersiveEngine.game';
const SHOTS = process.env.IEE_SHOTS ?? 'test-results';

type AppWin = Window & { ImmersiveEngine: { app: { act(patches: unknown[]): string | null } } };
type StWin = Window & { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } };

const act = async (page: Page, patches: unknown[]) => {
  const why = await page.evaluate((ps) => (window as unknown as AppWin).ImmersiveEngine.app.act(ps), patches);
  expect(why).toBeNull();
};

/** Move the clock on to the next given hour of the day. */
async function toHour(page: Page, hour: number) {
  const now = (await page.evaluate(`${APP_JS}.world.value.clock.seconds`)) as number;
  const day = 86400;
  let at = Math.floor(now / day) * day + hour * 3600;
  if (at <= now) at += day;
  await act(page, [{ type: 'clock.set', payload: { seconds: at } }]);
}

const townsfolk = (page: Page) => page.evaluate(`${G}?.session.actors.filter((a) => a.id.startsWith('town:')).length ?? 0`) as Promise<number>;

async function play(page: Page) {
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
}

test('a living village: townsfolk out by day, met in the street, gone home at night', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Immersive Engine|pixi/i.test(m.text())) errors.push(m.text());
  });
  await openApp(page);
  await page.evaluate(() => (window as unknown as StWin).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP_JS}.activity.value`), { timeout: 60_000 }).toBeNull();
  await page.evaluate(() => localStorage.removeItem('iee:game:tavern'));

  const tag = Date.now().toString(36);
  const place = (id: string, name: string, kind: string, parentId: string | null) => ({ id, name, knownAs: '', nameKnown: true, kind, parentId, description: '', firstVisited: null });
  const VIL = place(`tl-test-village-${tag}`, 'Hollowmere', 'settlement', null);
  const INN = place(`tl-test-inn-${tag}`, 'The Sleeping Heron', 'building', VIL.id);
  const SMITHY = place(`tl-test-smithy-${tag}`, 'The Anvil', 'building', VIL.id);
  const known = { level: 'seen', bx: 950, by: 950, r: 0, source: 'seen', at: 0 };
  const was = (await page.evaluate(`({ place: ${APP_JS}.world.value.player.placeId, pos: ${APP_JS}.world.value.geo.pos, clock: ${APP_JS}.world.value.clock.seconds })`)) as {
    place: string | null;
    pos: { x: number; y: number };
    clock: number;
  };
  await act(page, [
    { type: 'place.upsert', payload: VIL },
    { type: 'place.upsert', payload: { ...INN, description: 'the village inn' } },
    { type: 'place.upsert', payload: { ...SMITHY, description: 'the village smithy' } },
    { type: 'player.move', payload: { placeId: VIL.id } },
    { type: 'geo.site', payload: { placeId: VIL.id, x: 950, y: 950, altM: 60, terrain: 'farmland', climate: null, coast: false, walled: false, known } },
    { type: 'geo.pos', payload: { x: 950, y: 950 } },
  ]);
  await toHour(page, 10.5);
  // Clear skies for the test: weather that day could keep folk indoors.
  await page.evaluate(() => localStorage.setItem('iee:game:weather', 'clear'));

  await play(page);
  await expect(page.getByTestId('iee-game-place')).toHaveText('Hollowmere');
  // Townsfolk come out onto the street around the player.
  await expect.poll(() => townsfolk(page), { timeout: 20_000 }).toBeGreaterThan(3);
  const busy = await townsfolk(page);
  // The narrator is told about the street too.
  expect(await page.evaluate(`${APP_JS}.promptText()`)).toMatch(/Street in Hollowmere: .*Nearby: /);
  // And they move: someone is walking somewhere.
  await expect
    .poll(() => page.evaluate(`${G}.session.actors.some((a) => a.id.startsWith('town:') && a.moving)`), { timeout: 20_000 })
    .toBe(true);
  // The town's animals are about: hens in the yards, a dog or a cat.
  expect(await page.evaluate(`${G}.session.critters.length`)).toBeGreaterThan(2);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/townlife-morning-phone.png` });
  // The street costs little per frame on a phone: time the crowd's own work for a few seconds.
  const cost = (await page.evaluate(async (g) => {
    const c = (globalThis as unknown as { ImmersiveEngine: { game: { crowd: { update: (dt: number, now: number) => void } } } }).ImmersiveEngine.game.crowd;
    const was = c.update.bind(c);
    let ms = 0;
    let n = 0;
    let worst = 0;
    c.update = (dt, now) => {
      const t = performance.now();
      was(dt, now);
      const d = performance.now() - t;
      ms += d;
      n++;
      worst = Math.max(worst, d);
    };
    await new Promise((r) => setTimeout(r, 4000));
    c.update = was;
    void g;
    return { avg: ms / Math.max(1, n), worst, n, walkers: (c as unknown as { walkers: Map<string, unknown> }).walkers.size };
  }, G)) as { avg: number; worst: number; n: number; walkers: number };
  console.log(`crowd cost: ${JSON.stringify(cost)}`);
  console.log(`street frame: ${JSON.stringify(await page.evaluate(`({ ...${G}.renderer.stats })`))}`);
  expect(cost.avg).toBeLessThan(2);
  // Among the animals: a look at a yard.
  const yard = (await page.evaluate(`(() => { const c = ${G}.session.critters.find((c) => c.kind === 'hen') ?? ${G}.session.critters[0]; return { x: c.home.x, y: c.home.y }; })()`)) as { x: number; y: number };
  const stand = (await page.evaluate(`${G}.session.nearestFree(${G}.session.player, ${yard.x + 2}, ${yard.y + 2}, 4)`)) as { x: number; y: number } | null;
  if (stand) await page.evaluate(`${G}.session.placePlayer(${stand.x}, ${stand.y})`);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/townlife-animals-phone.png` });

  // A downpour: the street empties as folk hurry home, and those still out pull up their hoods.
  await page.getByTestId('iee-game-leave').click();
  await page.evaluate(() => localStorage.setItem('iee:game:weather', JSON.stringify({ rain: 0.9, cloud: 1 })));
  await play(page);
  await page.waitForTimeout(4000);
  const wet = await townsfolk(page);
  console.log(`street by day: ${busy} out; in a downpour: ${wet}`);
  expect(wet).toBeLessThan(busy);
  await page.screenshot({ path: `${SHOTS}/townlife-rain-phone.png` });
  await page.getByTestId('iee-game-leave').click();
  await page.evaluate(() => localStorage.setItem('iee:game:weather', 'clear'));
  await play(page);

  // Talk to the nearest of them: they stop, and the story knows them now.
  const who = (await page.evaluate(
    `(() => { const s = ${G}.session; const p = s.player; const a = s.actors.filter((x) => x.id.startsWith('town:')).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0]; return { id: a.id, name: a.name }; })()`,
  )) as { id: string; name: string };
  await page.evaluate(`${G}.session.act({ kind: 'actor', id: '${who.id}' }, 'talk')`);
  await expect.poll(() => page.evaluate(`${APP_JS}.world.value.scene.present.some((id) => id.startsWith('tl-'))`), { timeout: 10_000 }).toBe(true);
  const met = (await page.evaluate(`(() => { const w = ${APP_JS}.world.value; const id = w.scene.present.find((x) => x.startsWith('tl-')); return w.npcs[id]; })()`)) as {
    id: string;
    knownAs: string;
    nameKnown: boolean;
    description: string;
  };
  expect(met.nameKnown).toBe(false);
  expect(met.knownAs).toBe(who.name);
  expect(met.description).toMatch(/Hollowmere/);
  // The same person stands there under their story id.
  expect(await page.evaluate(`${G}.session.actors.some((a) => a.id === 'npc:${met.id}')`)).toBe(true);
  expect(await page.evaluate(`${G}.session.actors.some((a) => a.id === '${who.id}')`)).toBe(false);
  // The talk box opens with their name; cancel it.
  await expect(page.getByTestId('iee-game-describe')).toBeVisible();
  await page.getByTestId('iee-game-describe').getByText('Cancel').click();

  // A theft in broad daylight: the street cries out and those who saw it become witnesses the law knows.
  await act(page, [
    {
      type: 'law.crime',
      payload: { offense: 'theft', jurisdiction: VIL.id, placeId: VIL.id, culprit: 'player', victim: { npcId: null, name: 'a stallholder' }, what: 'snatched a loaf from a stall', witnesses: [], evidence: [], state: 'unseen' },
    },
  ]);
  await expect
    .poll(() => page.evaluate(`Object.values(${APP_JS}.world.value.law.crimes).filter((c) => c.placeId === '${VIL.id}').flatMap((c) => c.witnesses).filter((w) => w.npcId.startsWith('tl-')).length`), { timeout: 15_000 })
    .toBeGreaterThan(0);
  await page.getByTestId('iee-game-leave').click();

  // The small hours: almost nobody about.
  await act(page, [{ type: 'scene.present', payload: { ids: [] } }]);
  await toHour(page, 2.5);
  await play(page);
  await page.waitForTimeout(2500);
  expect(await townsfolk(page)).toBeLessThan(busy);
  await page.screenshot({ path: `${SHOTS}/townlife-night-phone.png` });
  await page.getByTestId('iee-game-leave').click();

  // Evening: the inn fills with the same townsfolk, by their own days.
  await toHour(page, 20.5);
  await play(page);
  const door = (await page.evaluate(`(() => { const p = ${G}.session.grid.props.find((p) => p.id === 'house-door' && p.params.building === '${INN.id}'); return p ? { index: p.index, r: p.r, c: p.c } : null; })()`)) as {
    index: number;
    r: number;
    c: number;
  } | null;
  if (!door) console.log('DBG', JSON.stringify(await page.evaluate(`(() => { const s = ${G}.session; return { place: ${APP_JS}.world.value.player?.placeId, p: s.player && [s.player.x, s.player.y], doors: s.grid.props.filter((p) => /door/.test(p.id)).map((p) => [p.id, p.params.building]).slice(0, 20) }; })()`)));
  expect(door).not.toBeNull();
  await page.evaluate(`${G}.session.placePlayer(${door!.c + 0.5}, ${door!.r + 0.9})`);
  await page.evaluate(`${G}.session.act({ kind: 'prop', index: ${door!.index} }, 'enter')`);
  await expect(page.getByTestId('iee-game-place')).toContainText('The Sleeping Heron', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect.poll(() => townsfolk(page), { timeout: 15_000 }).toBeGreaterThan(1);
  expect(await page.evaluate(`${G}.session.actors.filter((a) => a.id.startsWith('town:') && a.pose === 'sit').length`)).toBeGreaterThan(0);
  expect(await page.evaluate(`${G}.session.actors.some((a) => a.id.startsWith('patron:'))`)).toBe(false);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOTS}/townlife-inn-phone.png` });
  await page.getByTestId('iee-game-leave').click();

  // Market day: the sellers' stalls stand around the square in the morning (one day in seven).
  let stalls = 0;
  await act(page, [{ type: 'player.move', payload: { placeId: VIL.id } }, { type: 'geo.pos', payload: { x: 950, y: 950 } }]);
  for (let d = 0; d < 7 && !stalls; d++) {
    await toHour(page, 9);
    await play(page);
    stalls = (await page.evaluate(`${G}.session.grid.props.filter((p) => p.id === 'market-stall').length`)) as number;
    if (stalls) {
      const s = (await page.evaluate(`(() => { const p = ${G}.session.grid.props.find((p) => p.id === 'market-stall'); return { x: p.c + 0.5, y: p.r + 2.5 }; })()`)) as { x: number; y: number };
      const stand = (await page.evaluate(`${G}.session.nearestFree(${G}.session.player, ${s.x}, ${s.y}, 4)`)) as { x: number; y: number } | null;
      if (stand) await page.evaluate(`${G}.session.placePlayer(${stand.x}, ${stand.y})`);
      await page.waitForTimeout(2500);
      await page.screenshot({ path: `${SHOTS}/townlife-market-phone.png` });
    }
    await page.getByTestId('iee-game-leave').click();
  }
  expect(stalls).toBeGreaterThan(0);

  // Any building of the town has its people in it: the smith at work in the morning (a work day: the
  // rest day closes the forge).
  let inForge = 0;
  // The smith steps out now and then (an errand, the midday meal): look in at a few hours over two days.
  for (const hour of [10.5, 15, 10.5, 15, 10.5, 15]) {
    if (inForge) break;
    await act(page, [{ type: 'player.move', payload: { placeId: SMITHY.id } }]);
    await toHour(page, hour);
    // Only an hour when the day's plan has someone at the forge (the smith's errands are their own).
    if (!((await page.evaluate(`globalThis.ImmersiveEngine.town.inside(${APP_JS}.world.value, '${SMITHY.id}')?.length ?? 0`)) as number)) continue;
    await play(page);
    await expect(page.getByTestId('iee-game-place')).toContainText('The Anvil', { timeout: 30_000 });
    await page.waitForTimeout(3000);
    // Townsfolk, or one met earlier in the street (a story person now, `npc:tl-…`).
    inForge = (await page.evaluate(`${G}.session.actors.filter((a) => a.id.startsWith('town:') || a.id.startsWith('npc:tl-')).length`)) as number;
    if (inForge) await page.screenshot({ path: `${SHOTS}/townlife-smithy-phone.png` });
    await page.getByTestId('iee-game-leave').click();
  }
  expect(inForge).toBeGreaterThan(0);

  // Happenings: find the next wedding and the next minstrel in the coming weeks, and look in on them.
  await act(page, [{ type: 'player.move', payload: { placeId: VIL.id } }, { type: 'geo.pos', payload: { x: 950, y: 950 } }]);
  const TOWN = 'globalThis.ImmersiveEngine.town';
  for (const [kind, hour, show] of [
    ['wedding', 11.5, 'wedding'],
    ['minstrel', 15, 'perform'],
  ] as const) {
    let found = false;
    for (let d = 0; d < 90 && !found; d++) {
      await toHour(page, hour);
      found = (await page.evaluate(`${TOWN}.today(${APP_JS}.world.value, [-950000, 950000]).some((h) => h.kind === '${kind}')`)) as boolean;
    }
    expect(found).toBe(true);
    await play(page);
    // Stand by the first of them on the land.
    const spot = (await page.evaluate(
      `(() => { const w = [...${G}.crowd.walkers.values()].find((w) => w.person.kind === '${show}'); return w ? { x: w.actor.x, y: w.actor.y } : null; })()`,
    )) as { x: number; y: number } | null;
    expect(spot).not.toBeNull();
    const stand = (await page.evaluate(`${G}.session.nearestFree(${G}.session.player, ${spot!.x + 1.5}, ${spot!.y + 2}, 4)`)) as { x: number; y: number } | null;
    if (stand) await page.evaluate(`${G}.session.placePlayer(${stand.x}, ${stand.y})`);
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${SHOTS}/townlife-${kind}-phone.png` });
    // A minstrel's tune plays near them.
    if (kind === 'minstrel') expect(await page.evaluate(`${G}.audio.recent.includes('lute')`)).toBe(true);
    // The street talks of it, and the narrator hears.
    expect(await page.evaluate(`${APP_JS}.promptText()`)).toMatch(/Street in Hollowmere/);
    await page.getByTestId('iee-game-leave').click();
  }

  // Put the chat back as it was.
  await page.evaluate(() => localStorage.removeItem('iee:game:weather'));
  await act(page, [{ type: 'geo.pos', payload: was.pos }, { type: 'clock.set', payload: { seconds: Math.max(was.clock, (await page.evaluate(`${APP_JS}.world.value.clock.seconds`)) as number) } }]);
  if (was.place) await act(page, [{ type: 'player.move', payload: { placeId: was.place } }]);
  const ours = (await page.evaluate(`Object.values(${APP_JS}.world.value.npcs).filter((n) => n.id.startsWith('tl-') && n.placeId === '${VIL.id}').map((n) => n.id)`)) as string[];
  await act(page, [...ours.map((id) => ({ type: 'npc.remove', payload: { id } })), { type: 'place.remove', payload: { id: INN.id } }, { type: 'place.remove', payload: { id: SMITHY.id } }, { type: 'place.remove', payload: { id: VIL.id } }]);
  expect(errors).toEqual([]);
});

test('a walled town: guards on their rounds, the crier on the square, beggars and their alms', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await page.evaluate(() => (window as unknown as StWin).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP_JS}.activity.value`), { timeout: 60_000 }).toBeNull();
  await page.evaluate(() => localStorage.removeItem('iee:game:tavern'));
  await page.evaluate(() => localStorage.setItem('iee:game:weather', 'clear'));
  const tag = Date.now().toString(36);
  const TOWN = { id: `tl-test-town-${tag}`, name: 'Greywater', knownAs: '', nameKnown: true, kind: 'settlement', parentId: null, description: '', firstVisited: null };
  const known = { level: 'seen', bx: 960, by: 960, r: 0, source: 'seen', at: 0 };
  const was = (await page.evaluate(`({ place: ${APP_JS}.world.value.player.placeId, pos: ${APP_JS}.world.value.geo.pos })`)) as { place: string | null; pos: { x: number; y: number } };
  await act(page, [
    { type: 'place.upsert', payload: TOWN },
    { type: 'player.move', payload: { placeId: TOWN.id } },
    { type: 'geo.site', payload: { placeId: TOWN.id, x: 960, y: 960, altM: 40, terrain: 'farmland', climate: null, coast: false, walled: true, known } },
    { type: 'geo.pos', payload: { x: 960, y: 960 } },
  ]);
  await toHour(page, 8.3);
  await play(page);
  await expect(page.getByTestId('iee-game-place')).toHaveText('Greywater');
  const kinds = async () => (await page.evaluate(`[...${G}.crowd.walkers.values()].map((w) => w.person.kind + (w.person.guard ? ':guard' : ''))`)) as string[];
  // The watch is about, and the crier calls the morning news on the square.
  await page.waitForTimeout(4000);
  const k = await kinds();
  expect(k.filter((x) => x.endsWith(':guard')).length).toBeGreaterThan(0);
  console.log(`walled town at 8:20: ${JSON.stringify(k.reduce((m, x) => ({ ...m, [x]: (m[x as never] ?? 0) + 1 }), {} as Record<string, number>))}`);
  expect(k.some((x) => x.startsWith('cry'))).toBe(true);
  // A beggar takes a coin, and blesses you for it.
  const beggar = (await page.evaluate(`(() => { const w = [...${G}.crowd.walkers.values()].find((w) => w.person.kind === 'beg'); return w ? w.actor.id : null; })()`)) as string | null;
  if (beggar) {
    const at = (await page.evaluate(`(() => { const a = ${G}.session.actors.find((a) => a.id === '${beggar}'); return { x: a.x, y: a.y }; })()`)) as { x: number; y: number };
    const stand = (await page.evaluate(`${G}.session.nearestFree(${G}.session.player, ${at.x + 1}, ${at.y}, 3)`)) as { x: number; y: number };
    await page.evaluate(`${G}.session.placePlayer(${stand.x}, ${stand.y})`);
    expect(await page.evaluate(`${G}.session.verbsFor({ kind: 'actor', id: '${beggar}' }).map((v) => v.id)`)).toContain('x:alms');
    await page.evaluate(`${G}.session.act({ kind: 'actor', id: '${beggar}' }, 'x:alms')`);
    await expect.poll(() => page.evaluate(`${APP_JS}.world.value.actions.some((a) => /coin to .* beggar/.test(a.text))`), { timeout: 10_000 }).toBe(true);
  }
  // Market day: a seller calls their wares to whoever comes by.
  const seller = (await page.evaluate(`(() => { const w = [...${G}.crowd.walkers.values()].find((w) => w.person.kind === 'stall' && !w.actor.path); return w ? { x: w.actor.x, y: w.actor.y } : null; })()`)) as { x: number; y: number } | null;
  if (seller) {
    const near = (await page.evaluate(`${G}.session.nearestFree(${G}.session.player, ${seller.x + 2}, ${seller.y + 1}, 3)`)) as { x: number; y: number };
    await page.evaluate(`${G}.session.placePlayer(${near.x}, ${near.y})`);
    await expect(page.getByTestId('iee-game-bubble').filter({ hasText: /bread|Apples|Turnips|field|look|prices|market/ }).first()).toBeVisible({ timeout: 30_000 });
  }
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/townlife-walled-town-phone.png` });
  // A theft under the watch's nose: the nearest guard runs the thief down and takes hold of them.
  const guard = (await page.evaluate(`(() => { const w = [...${G}.crowd.walkers.values()].find((w) => w.person.guard); return { x: w.actor.x, y: w.actor.y }; })()`)) as { x: number; y: number };
  const by = (await page.evaluate(`${G}.session.nearestFree(${G}.session.player, ${guard.x + 1.5}, ${guard.y}, 3)`)) as { x: number; y: number };
  await page.evaluate(`${G}.session.placePlayer(${by.x}, ${by.y})`);
  await act(page, [
    {
      type: 'law.crime',
      payload: { offense: 'theft', jurisdiction: TOWN.id, placeId: TOWN.id, culprit: 'player', victim: { npcId: null, name: 'a fruit seller' }, what: 'snatched apples from a barrow', witnesses: [], evidence: [], state: 'unseen' },
    },
  ]);
  await expect.poll(() => page.evaluate(`${APP_JS}.world.value.law.arrest?.text ?? ''`), { timeout: 20_000 }).toMatch(/caught the player .*apples/);
  await page.screenshot({ path: `${SHOTS}/townlife-caught-phone.png` });
  await act(page, [{ type: 'law.arrest.clear', payload: {} }]);
  await page.getByTestId('iee-game-leave').click();

  // After dark: the watch and the last folk about carry lanterns, and each lights the street around them.
  await toHour(page, 21.6);
  await play(page);
  await expect.poll(() => page.evaluate(`${G}.renderer.heldLights`), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/townlife-lanterns-phone.png` });
  await page.getByTestId('iee-game-leave').click();
  await page.evaluate(() => localStorage.removeItem('iee:game:weather'));
  await act(page, [{ type: 'geo.pos', payload: was.pos }]);
  if (was.place) await act(page, [{ type: 'player.move', payload: { placeId: was.place } }]);
  await act(page, [{ type: 'place.remove', payload: { id: TOWN.id } }]);
  expect(errors).toEqual([]);
});
