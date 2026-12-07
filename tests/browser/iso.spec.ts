import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp } from './helpers';
const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

/**
 * G1 exit check in a real SillyTavern: the iso game view opens from the drawer, draws the painted tavern
 * with PixiJS, and the player moves by tap, by keyboard and by joystick. It also samples the frame budget
 * on a Samsung Galaxy S20 FE sized screen and checks the lighter mode.
 */

interface Pos {
  x: number;
  y: number;
  z: number;
}

type GameWin = Window & {
  ImmersiveEngine: {
    game?: {
      session: {
        player: Pos & { path: unknown; pose: string; heightM: number; spec: { garments: { shape: string; color: string }[]; held: { right: string | null } } };
        actors: { id: string; pose: string; heightM: number }[];
        paused: boolean;
        walkTo(x: number, y: number): boolean;
      };
      renderer: {
        stats: { fps: number; workMs: number; worstMs: number; sprites: number; atlasPages: number };
        screenOf(x: number, y: number): { x: number; y: number };
        getQuality(): string;
        app: { renderer: { resolution: number }; ticker: { maxFPS: number } };
      };
    } | null;
  };
  SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } };
};

type AppWin = Window & { ImmersiveEngine: { app: { act(patches: unknown[]): string | null } } };

const item = (id: string, template: string, name: string, loc: unknown, extra: Record<string, unknown>) => ({
  id,
  name,
  template,
  weightKg: 1,
  size: [1, 1],
  qty: 1,
  uses: null,
  tags: [],
  twoHanded: false,
  loc,
  garment: null,
  container: null,
  restraint: null,
  food: null,
  state: { wet: 0, bloody: false, torn: false, broken: false },
  description: '',
  gear: null,
  ...extra,
});
const CLOAK = item('iso-test-cloak', 'wool-cloak', 'crimson wool cloak', { at: 'worn' }, { kind: 'garment', garment: { slots: ['shoulders', 'torso'], layer: 'over', warmth: 0.7, fitCm: 170, locked: false } });
const TORCH = item('iso-test-torch', 'torch', 'torch', { at: 'hand', hand: 'right' }, { kind: 'tool', uses: 1 });
const playerLook = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as GameWin).ImmersiveEngine.game!.session.player.spec;
    return { cloak: s.garments.find((g) => g.shape === 'cloak')?.color ?? null, right: s.held.right };
  });

const S20FE = {
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-G781B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};

test.use(S20FE);

const pos = (page: Page) =>
  page.evaluate(() => {
    const p = (window as unknown as GameWin).ImmersiveEngine.game!.session.player;
    return { x: p.x, y: p.y, z: p.z };
  });

const dist = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.y - b.y);

const APP_JS = 'globalThis.ImmersiveEngine.app';
// A fresh id each run: a street the travel engine once put on the map (a journey's start) would show the land.
const STREET = { id: `iso-test-street-${Date.now().toString(36)}`, name: 'Harbor Street', knownAs: 'a street', nameKnown: true, kind: 'outdoors', parentId: null, description: '', firstVisited: null };

/** Put the player somewhere for the test (outdoors the hand-made tavern stands in; in a building the map agent builds it). */
async function moveTo(page: Page, places: unknown[], placeId: string) {
  // A tracker update still reading the last message (an earlier test's) could move the player after this.
  await expect.poll(() => page.evaluate(`${APP_JS}.activity.value`), { timeout: 60_000 }).toBeNull();
  const why = await page.evaluate(([ps, id]) => (window as unknown as AppWin).ImmersiveEngine.app.act([...(ps as unknown[]).map((p) => ({ type: 'place.upsert', payload: p })), { type: 'player.move', payload: { placeId: id } }]), [
    places,
    placeId,
  ] as const);
  expect(why).toBeNull();
}

async function openGame(page: Page) {
  await page.evaluate(() => (window as unknown as GameWin).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  // The hand-made tavern, asked for by name (outdoors would otherwise show the land from the world map).
  await page.evaluate(() => localStorage.setItem('iee:game:tavern', '1'));
  await moveTo(page, [STREET], STREET.id);
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
}

test('plays the painted tavern: tap, keys and joystick, within the phone budget', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Immersive Engine|pixi/i.test(m.text())) errors.push(m.text());
  });
  await openApp(page);
  await openGame(page);
  const canvas = page.locator('#iee-game-root canvas');
  await expect(canvas).toBeVisible();
  // The game layer covers SillyTavern completely.
  const box = await canvas.boundingBox();
  expect(box).toMatchObject({ x: 0, y: 0, width: 412, height: 915 });

  // Let the scene settle, then sample the frame budget for a few seconds.
  await page.waitForTimeout(4000);
  const full = await page.evaluate(() => ({ ...(window as unknown as GameWin).ImmersiveEngine.game!.renderer.stats }));
  console.log(`full quality: ${JSON.stringify(full)}`);
  expect(full.sprites).toBeGreaterThan(200);
  expect(full.atlasPages).toBeLessThanOrEqual(2);
  // CPU work per frame (simulation, sorting and draw calls) must leave most of the 16.7 ms to the GPU.
  expect(full.workMs).toBeLessThan(4);
  await page.screenshot({ path: 'test-results/iso-tavern-phone.png' });

  // Layered chibis: people from the place file keep their poses and sizes, and the player's chibi follows
  // the tracker. Putting on a cloak and taking a torch in hand repaints the map sprite.
  const people = await page.evaluate(() => (window as unknown as GameWin).ImmersiveEngine.game!.session.actors.map((a) => ({ id: a.id, pose: a.pose, h: a.heightM })));
  expect(people).toContainEqual({ id: 'tam', pose: 'sit', h: 1.7 });
  expect(people.find((p) => p.id === 'pip')!.h).toBeLessThan(0.2);
  const failed = await page.evaluate(
    ([c, t]) =>
      (window as unknown as AppWin).ImmersiveEngine.app.act([
        { type: 'item.add', payload: c },
        { type: 'item.add', payload: t },
      ]),
    [CLOAK, TORCH],
  );
  expect(failed).toBeNull();
  await expect.poll(() => playerLook(page), { timeout: 5000 }).toEqual({ cloak: '#9a1a2a', right: 'torch' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/iso-chibi-dressed-phone.png' });

  // Tap the floor: the player walks to the exact spot (not the tile center).
  const start = await pos(page);
  const target = { x: 8.4, y: 9.5, z: 0 }; // open floor between the tables, not hidden behind one (a tap there hits the table)
  expect(dist(start, target)).toBeGreaterThan(1.5);
  const tap = await page.evaluate(([x, y]) => (window as unknown as GameWin).ImmersiveEngine.game!.renderer.screenOf(x!, y!), [target.x, target.y]);
  await page.touchscreen.tap(tap.x, tap.y);
  await expect.poll(async () => dist(await pos(page), target), { timeout: 8000 }).toBeLessThan(0.05);

  // Keyboard: hold W, the player walks up the screen (on a French keyboard it is the same physical key, Z).
  const beforeKeys = await pos(page);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(600);
  await page.keyboard.up('KeyW');
  const afterKeys = await pos(page);
  // Up the screen is -x and -y in ground terms.
  expect(afterKeys.x).toBeLessThan(beforeKeys.x - 0.3);
  expect(afterKeys.y).toBeLessThan(beforeKeys.y - 0.3);

  // Joystick: drag the knob to the right; the player walks right on screen.
  const stick = page.getByTestId('iee-game-stick');
  await expect(stick).toBeVisible();
  const sb = (await stick.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const cx = sb.x + sb.width / 2;
  const cy = sb.y + sb.height / 2;
  const beforeStick = await pos(page);
  const screenBefore = await page.evaluate(([x, y]) => (window as unknown as GameWin).ImmersiveEngine.game!.renderer.screenOf(x!, y!), [beforeStick.x, beforeStick.y]);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 50, y: cy }] });
  await page.waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const afterStick = await pos(page);
  expect(dist(afterStick, beforeStick)).toBeGreaterThan(0.5);
  // Moving right on screen: x goes up, y goes down by the same amount.
  expect(afterStick.x - beforeStick.x).toBeGreaterThan(0.3);
  expect(afterStick.y - beforeStick.y).toBeLessThan(-0.3);
  void screenBefore;

  // Up the stairs to the gallery (four levels up), then pause stops the world.
  await page.evaluate(() => (window as unknown as GameWin).ImmersiveEngine.game!.session.walkTo(11.4, 1.6));
  await expect.poll(async () => (await pos(page)).z, { timeout: 20_000 }).toBeCloseTo(4, 1);
  await page.screenshot({ path: 'test-results/iso-gallery-phone.png' });
  await page.getByTestId('iee-game-pause').click();
  await page.evaluate(() => (window as unknown as GameWin).ImmersiveEngine.game!.session.walkTo(7.5, 12.5));
  const pausedAt = await pos(page);
  await page.waitForTimeout(800);
  expect(dist(await pos(page), pausedAt)).toBeLessThan(0.001);
  await page.getByTestId('iee-game-pause').click();
  await expect.poll(async () => dist(await pos(page), pausedAt), { timeout: 5000 }).toBeGreaterThan(0.2);

  // Lighter mode from the menu: 30 fps cap and screen resolution 1.
  await page.getByTestId('iee-game-menu-btn').click();
  await page.getByTestId('iee-game-quality').click(); // auto -> full
  await page.getByTestId('iee-game-quality').click(); // full -> balanced
  await page.getByTestId('iee-game-quality').click(); // balanced -> lighter
  await page.getByTestId('iee-game-fps').click(); // fps meter on
  await page.mouse.click(30, 600); // close the menu
  const light = await page.evaluate(() => {
    const r = (window as unknown as GameWin).ImmersiveEngine.game!.renderer;
    return { quality: r.getQuality(), resolution: r.app.renderer.resolution, maxFPS: r.app.ticker.maxFPS };
  });
  expect(light).toEqual({ quality: 'light', resolution: 1, maxFPS: 30 });
  await page.waitForTimeout(2500);
  await expect(page.getByTestId('iee-game-fps')).toContainText('lighter');
  const lightStats = await page.evaluate(() => ({ ...(window as unknown as GameWin).ImmersiveEngine.game!.renderer.stats }));
  console.log(`lighter mode: ${JSON.stringify(lightStats)}`);
  expect(lightStats.fps).toBeLessThanOrEqual(31);
  await page.screenshot({ path: 'test-results/iso-lighter-phone.png' });

  // Pose from the menu: the player sits down.
  await page.getByTestId('iee-game-menu-btn').click();
  await page.getByTestId('iee-game-pose').click();
  await expect(page.getByTestId('iee-game-pose')).toContainText('Sitting');
  expect(await page.evaluate(() => (window as unknown as GameWin).ImmersiveEngine.game!.session.player.pose)).toBe('sit');
  await page.mouse.click(30, 600);

  // G3: tap a thing for its verb ring and sit on a chair, pick an item up off the floor, open the door, jump,
  // and a hard fall wounds the body in the tracker. (Brenna, who follows you, waits by the door meanwhile.)
  const G = 'globalThis.ImmersiveEngine.game';
  const APP = 'globalThis.ImmersiveEngine.app';
  await page.evaluate(`(() => { const b = ${G}.session.actors.find((a) => a.id === 'brenna'); b.behavior = 'stand'; b.path = null; b.x = 12.5; b.y = 12.5; ${G}.session.setPose('stand'); })()`);
  await page.waitForTimeout(500);
  const chair = (await page.evaluate(`${G}.session.grid.props.find((p) => p.id === 'chair' && p.r === 8 && p.c === 4).index`)) as number;
  const chairAt = (await page.evaluate(`${G}.renderer.screenOfTarget({ kind: 'prop', index: ${chair} })`)) as { x: number; y: number };
  await page.touchscreen.tap(chairAt.x, chairAt.y);
  await expect(page.getByTestId('iee-game-ring')).toContainText('Chair');
  await page.screenshot({ path: 'test-results/iso-ring-phone.png' });
  await page.getByTestId('iee-verb-sit').click();
  await expect.poll(() => page.evaluate(`${G}.session.player.pose`), { timeout: 15_000 }).toBe('sit');
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/iso-sit-phone.png' });

  // An item the tracker says lies here shows on the floor; "Pick up" walks there and takes it.
  const placeId = await page.evaluate(`${APP}.world.value.player.placeId`);
  const MUG = item('iso-test-mug', 'ale', 'mug of ale', { at: 'place', placeId }, { kind: 'drink' });
  expect(await page.evaluate(([m]) => (window as unknown as AppWin).ImmersiveEngine.app.act([{ type: 'item.add', payload: m }]), [MUG])).toBeNull();
  await expect.poll(() => page.evaluate(`${G}.session.items.some((i) => i.id === 'iso-test-mug')`), { timeout: 5000 }).toBe(true);
  await page.evaluate(`${G}.session.act({ kind: 'self' }, 'stand')`);
  await expect.poll(() => page.evaluate(`${G}.session.player.seat === null && !${G}.session.player.tween`), { timeout: 10_000 }).toBe(true);
  await page.evaluate(`${G}.session.act({ kind: 'item', id: 'iso-test-mug' }, 'pickup')`);
  try {
    await expect.poll(() => page.evaluate(`${APP}.world.value.items['iso-test-mug'].loc.at`), { timeout: 30_000 }).not.toBe('place');
  } catch (err) {
    // Say why: where the player is, what they were doing, and what the game said.
    const state = await page.evaluate(
      `(() => { const s = ${G}.session; const m = s.items.find((i) => i.id === 'iso-test-mug'); return JSON.stringify({ player: [s.player.x, s.player.y, s.player.pose, !!s.player.seat, !!s.player.path], pending: s.pending, mug: m && [m.x, m.y], held: ${APP}.world.value.items['iso-test-mug'].loc, toast: document.querySelector('.iee-game__toast')?.textContent ?? null, fps: ${G}.renderer.stats.fps }); })()`,
    );
    throw new Error(`the mug should leave the floor: ${state}`, { cause: err });
  }
  await expect.poll(() => page.evaluate(`${G}.session.items.some((i) => i.id === 'iso-test-mug')`)).toBe(false);

  // The door opens, and stays open next time (saved per world).
  const door = (await page.evaluate(`${G}.session.grid.props.find((p) => p.id === 'door').index`)) as number;
  await page.evaluate(`${G}.session.act({ kind: 'prop', index: ${door} }, 'door')`);
  await expect.poll(() => page.evaluate(`${G}.session.grid.props[${door}].open`), { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/iso-door-phone.png' });

  // Space jumps (about half a meter).
  let peak = 0;
  await page.keyboard.press('Space');
  for (let i = 0; i < 12; i++) {
    peak = Math.max(peak, (await page.evaluate(`${G}.session.player.z - ${G}.session.player.ground`)) as number);
    await page.waitForTimeout(25);
  }
  expect(peak).toBeGreaterThan(0.3);

  // A 4 m fall: the tracker gets a wound with the cause.
  const before = (await page.evaluate(`${APP}.world.value.body.wounds.length`)) as number;
  await page.evaluate(`(() => { const p = ${G}.session.player; p.air = true; p.vz = 0; p.z = p.ground + 10; p.peak = p.z; })()`);
  await expect.poll(() => page.evaluate(`${APP}.world.value.body.wounds.length`), { timeout: 5000 }).toBe(before + 1);
  const wound = (await page.evaluate(`${APP}.world.value.body.wounds.at(-1)`)) as { id: string; cause: string };
  expect(wound.cause).toMatch(/fell 4\.0 m/);
  await expect(page.locator('.iee-game__toast')).toContainText('land hard');

  // A long press asks what you do, in your own words.
  // (Above the caption: a reply caption with chips may be showing low on the screen.)
  const cdp2 = await page.context().newCDPSession(page);
  await cdp2.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 420 }] });
  await page.waitForTimeout(800);
  await cdp2.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByTestId('iee-game-describe')).toBeVisible();
  await page.getByTestId('iee-game-describe').getByText('Cancel').click();
  await expect(page.getByTestId('iee-game-describe')).toHaveCount(0);
  await page.evaluate(
    ([w]) =>
      (window as unknown as AppWin).ImmersiveEngine.app.act([
        { type: 'body.wound.remove', payload: { id: w } },
        { type: 'item.remove', payload: { id: 'iso-test-mug' } },
      ]),
    [wound.id],
  );

  // Keys can be remapped, and the choice is kept for next time.
  await page.getByTestId('iee-game-menu-btn').click();
  await page.getByTestId('iee-game-controls').click();
  await page.getByTestId('iee-key-up').click();
  await page.keyboard.press('KeyI');
  await expect(page.getByTestId('iee-key-up')).toContainText('I');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('iee.game.prefs') ?? '{}'));
  expect(stored.keys.up[0]).toBe('KeyI');
  expect(stored.quality).toBe('light');

  // Take the test items off again so the chat is as it was.
  await page.evaluate(() =>
    (window as unknown as AppWin).ImmersiveEngine.app.act([
      { type: 'item.remove', payload: { id: 'iso-test-cloak' } },
      { type: 'item.remove', payload: { id: 'iso-test-torch' } },
    ]),
  );
  await expect.poll(() => playerLook(page), { timeout: 5000 }).toEqual({ cloak: null, right: null });

  // Leaving gives SillyTavern back and frees the GPU context.
  await page.getByTestId('iee-game-leave').click();
  await expect(page.locator('#iee-game-root')).toHaveCount(0);
  await expect(page.getByTestId('iee-hud')).toBeVisible();
  // The handle goes with the renderer's teardown, which can land a moment after the layer leaves the page.
  await expect.poll(() => page.evaluate(() => (window as unknown as GameWin).ImmersiveEngine.game ?? null)).toBeNull();

  // Opening it again works (fresh renderer), with the saved lighter mode.
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  expect(await page.evaluate(() => (window as unknown as GameWin).ImmersiveEngine.game!.renderer.getQuality())).toBe('light');
  // The door is still open from last time; shut it again so the next run starts the same.
  await expect.poll(() => page.evaluate(`${G}.session.grid.props[${door}].open`), { timeout: 5000 }).toBe(true);
  await page.evaluate(`${G}.session.act({ kind: 'prop', index: ${door} }, 'door')`);
  await expect.poll(() => page.evaluate(`${G}.session.grid.props[${door}].open`), { timeout: 20_000 }).toBe(false);
  await page.waitForTimeout(800);
  await page.evaluate(() => localStorage.removeItem('iee.game.prefs'));
  await page.getByTestId('iee-game-leave').click();

  expect(errors).toEqual([]);
});

test('the map agent plans an inn, and the game builds it: rooms, doors, stairs and a secret', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Immersive Engine|pixi/i.test(m.text())) errors.push(m.text());
  });
  await openApp(page);
  await page.evaluate(() => (window as unknown as GameWin).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  // Count only this test's map agent calls: wait out anything an earlier test left running, then reset.
  await expect.poll(() => page.evaluate(`${APP_JS}.activity.value`), { timeout: 60_000 }).toBeNull();
  await page.waitForTimeout(1000);
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });
  const G = 'globalThis.ImmersiveEngine.game';
  const INN = { id: 'iso-test-inn', name: 'The Gilded Gull', knownAs: 'a harbor inn', nameKnown: true, kind: 'building', parentId: null, description: 'A busy inn by the harbor.', firstVisited: null };
  const TAP = { id: 'iso-test-taproom', name: 'the taproom', knownAs: 'a taproom', nameKnown: true, kind: 'room', parentId: INN.id, description: '', firstVisited: null };
  const was = (await page.evaluate(`${APP_JS}.world.value.player.placeId`)) as string | null;
  const wid = (await page.evaluate(`${APP_JS}.world.value.id`)) as string;
  // Start from nothing built (an earlier run may have left the inn).
  await page.evaluate(`Promise.all(['iee:map:${wid}:${INN.id}', 'game-layout:${wid}:${INN.id}~0', 'game-layout:${wid}:${INN.id}~1'].map((k) => ${APP_JS}.host.bulk.remove(k)))`);
  await moveTo(page, [INN, TAP], TAP.id);

  // The map agent's background turn: a sketch at once, then the model's plan (from the stub) replaces it.
  await page.evaluate(`${APP_JS}.map.ensure(${APP_JS}.world.value)`);
  const log = (await (await fetch(`${STUB}/stub/log`)).json()) as { map: number };
  expect(log.map).toBe(1);

  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game-place')).toHaveText('The Gilded Gull, ground floor');
  const rooms = (await page.evaluate(`${G}.session.place.rooms.map((r) => r.name)`)) as string[];
  expect(rooms).toEqual(expect.arrayContaining(['the taproom', 'the kitchen', 'the pantry']));
  // The player starts in the taproom (the tracker's room), and only that room is in view.
  const here = await page.evaluate(`${G}.session.place.rooms[${G}.session.room].name`);
  expect(here).toBe('the taproom');
  expect(await page.evaluate(`${G}.session.visible.size`)).toBe(1);
  // Seen, so the building is locked: it never changes again.
  await expect.poll(() => page.evaluate(`${APP_JS}.host.bulk.get('iee:map:${wid}:${INN.id}').then((s) => s.locked)`)).toBe(true);
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/iso-inn-phone.png' });

  // Open the door to the kitchen: the kitchen comes into view.
  const kitchen = rooms.indexOf('the kitchen');
  const door = (await page.evaluate(
    `(() => { const g = ${G}.session.grid; return g.props.find((p) => p.id === 'door-inner' && !p.hidden && [g.room[p.r * g.cols + p.c], g.room[p.wall === 'top' ? (p.r - 1) * g.cols + p.c : p.r * g.cols + p.c - 1]].includes(${kitchen})).index; })()`,
  )) as number;
  // Stand by it on the taproom side first (the walk there is not what this checks).
  await page.evaluate(
    `(() => { const s = ${G}.session; const g = s.grid; const p = g.props[${door}]; const mine = g.room[p.r * g.cols + p.c] === s.room; if (p.wall === 'top') s.placePlayer(p.c + 0.5, mine ? p.r + 0.5 : p.r - 0.5); else s.placePlayer(mine ? p.c + 0.5 : p.c - 0.5, p.r + 0.5); })()`,
  );
  await page.evaluate(`${G}.session.act({ kind: 'prop', index: ${door} }, 'door')`);
  await expect.poll(() => page.evaluate(`${G}.session.visible.has(${kitchen})`), { timeout: 20_000 }).toBe(true);

  // Search the taproom: the keeper's stash turns up (an easy Perception check; a few tries at most).
  let found = false;
  let said = '';
  for (let n = 0; n < 12 && !found; n++) {
    await page.evaluate(`${G}.session.act({ kind: 'self' }, 'search')`);
    found = (await page.evaluate(`${G}.session.found.size`)) === 1;
    // Read the toast at once: on a slow machine the switch to the lighter mode can replace it moments later.
    if (found) said = (await page.locator('.iee-game__toast').textContent()) ?? '';
  }
  expect(found).toBe(true);
  expect(said).toContain('30 silver');
  expect(await page.evaluate(`${G}.session.grid.props.some((p) => p.id === 'loose-board' && !p.hidden)`)).toBe(true);

  // Up the stairs: the upper floor, one storey at a time.
  const up = (await page.evaluate(`${G}.session.place.exits.find((e) => e.label.startsWith('up'))`)) as { at: [number, number] };
  await page.evaluate(`${G}.session.walkTo(${up.at[1] + 0.5}, ${up.at[0] + 0.5})`);
  await expect(page.getByTestId('iee-game-place')).toHaveText('The Gilded Gull, upper floor', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  // The new storey's view takes a moment to hand itself over after the title changes.
  await expect.poll(() => page.evaluate(`!!${G} && ${G}.session.place.rooms.some((r) => r.name === 'guest room')`), { timeout: 15_000 }).toBe(true);
  expect(await page.evaluate(`${G}.session.place.rooms.map((r) => r.name)`)).toEqual(expect.arrayContaining(['guest room', "the keeper's room"]));
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/iso-upstairs-phone.png' });
  // And down again through the stair hole.
  const down = (await page.evaluate(`${G}.session.place.exits.find((e) => e.label.startsWith('down'))`)) as { at: [number, number] };
  await page.evaluate(`${G}.session.walkTo(${down.at[1] + 0.5}, ${down.at[0] + 0.5})`);
  await expect(page.getByTestId('iee-game-place')).toHaveText('The Gilded Gull, ground floor', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  // The stash stays found.
  expect(await page.evaluate(`${G}.session.found.has('secret-0')`)).toBe(true);
  await page.getByTestId('iee-game-leave').click();

  // Put the chat back as it was.
  if (was) await page.evaluate(`${APP_JS}.act([{ type: 'player.move', payload: { placeId: '${was}' } }])`);
  await page.evaluate(`${APP_JS}.act([{ type: 'place.remove', payload: { id: '${TAP.id}' } }, { type: 'place.remove', payload: { id: '${INN.id}' } }])`);
  expect(errors).toEqual([]);
});

test('walks the land outdoors: a village from the world map, in and out of a house, and on along the road', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Immersive Engine|pixi/i.test(m.text())) errors.push(m.text());
  });
  await openApp(page);
  await page.evaluate(() => (window as unknown as GameWin).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  const G = 'globalThis.ImmersiveEngine.game';
  const place = (id: string, name: string, kind: string, parentId: string | null) => ({ id, name, knownAs: '', nameKnown: true, kind, parentId, description: '', firstVisited: null });
  const VIL = place('iso-test-saltmere', 'Saltmere', 'settlement', null);
  const LANTERN = place('iso-test-lantern', 'The Drowned Lantern', 'building', VIL.id);
  const KELP = place('iso-test-kelp', 'Kelp Point', 'settlement', null);
  const known = { level: 'seen', bx: 0, by: 0, r: 0, source: 'seen', at: 0 };
  // Far from anything else on this chat's map.
  const site = (placeId: string, x: number, terrain: string) => ({ placeId, x, y: 900, altM: 40, terrain, climate: null, coast: false, walled: false, known: { ...known, bx: x, by: 900 } });
  const was = (await page.evaluate(`({ place: ${APP_JS}.world.value.player.placeId, pos: ${APP_JS}.world.value.geo.pos })`)) as { place: string | null; pos: { x: number; y: number } };
  await moveTo(page, [VIL, LANTERN, KELP], VIL.id);
  const why = await page.evaluate(
    ([a, b, crossing]) =>
      (window as unknown as AppWin).ImmersiveEngine.app.act([
        { type: 'geo.site', payload: a },
        { type: 'geo.site', payload: b },
        {
          type: 'geo.route',
          payload: { id: 'iso-test-road', a: (a as { placeId: string }).placeId, b: (b as { placeId: string }).placeId, km: 1.3, kind: 'road', terrain: 'farmland', crossing, pass: false, known: { level: 'seen', source: 'seen', at: 0 } },
        },
        { type: 'geo.pos', payload: { x: 900, y: 900 } },
      ]),
    [site(VIL.id, 900, 'farmland'), site(KELP.id, 901.2, 'forest'), { kind: 'ford', state: 'intact', since: null, at: 0.5, water: 'the Wend' }] as const,
  );
  expect(why).toBeNull();

  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game-place')).toHaveText('Saltmere');
  expect(await page.evaluate(`${G}.session.grid.props.some((p) => p.id === 'well')`)).toBe(true);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/iso-village-phone.png' });

  // The inn's door: go in, and the tracker has the player inside.
  const door = (await page.evaluate(`(() => { const p = ${G}.session.grid.props.find((p) => p.id === 'house-door' && p.params.building === '${LANTERN.id}'); return { index: p.index, r: p.r, c: p.c }; })()`)) as {
    index: number;
    r: number;
    c: number;
  };
  await page.evaluate(`${G}.session.placePlayer(${door.c + 0.5}, ${door.r + 0.9})`);
  await page.evaluate(`${G}.session.act({ kind: 'prop', index: ${door.index} }, 'enter')`);
  await expect(page.getByTestId('iee-game-place')).toHaveText('The Drowned Lantern, ground floor', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  expect(await page.evaluate(`${APP_JS}.world.value.player.placeId`)).toBe(LANTERN.id);

  // Out through the street door: back on the street, in front of the inn.
  const street = (await page.evaluate(`${G}.session.grid.props.find((p) => p.id === 'door').index`)) as number;
  await page.evaluate(`${G}.session.act({ kind: 'prop', index: ${street} }, 'leave')`);
  await expect(page.getByTestId('iee-game-place')).toHaveText('Saltmere', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  expect(await page.evaluate(`${APP_JS}.world.value.player.placeId`)).toBe(VIL.id);
  const front = (await page.evaluate(
    `(() => { const s = ${G}.session; const p = s.grid.props.find((p) => p.id === 'house-door' && p.params.building === '${LANTERN.id}'); return Math.hypot(s.player.x - p.c - 0.5, s.player.y - p.r - 0.5); })()`,
  )) as number;
  expect(front).toBeLessThan(1.5);

  // Walk east along the road: the land on screen moves on, and the map position with it.
  const first = (await page.evaluate(`${G}.session.place.id`)) as string;
  const goal = (await page.evaluate(
    `(() => { const s = ${G}.session; const g = s.grid; for (let c = g.cols - 9; c > g.cols - 13; c--) for (let r = 0; r < g.rows; r++) { const i = r * g.cols + c; if (g.walk[i] && s.walkTo(c + 0.5, r + 0.5)) return [c, r]; } return null; })()`,
  )) as [number, number] | null;
  expect(goal).not.toBeNull();
  await expect.poll(() => page.evaluate(`${G}?.session.place.id`), { timeout: 60_000 }).not.toBe(first);
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  const pos = (await page.evaluate(`${APP_JS}.world.value.geo.pos`)) as { x: number; y: number };
  // The path east may brush another edge first, so only the distance moved is checked (over 5 m).
  expect(Math.hypot(pos.x - 900, pos.y - 900)).toBeGreaterThan(0.005);
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/iso-country-phone.png' });
  await page.getByTestId('iee-game-leave').click();

  // Put the chat back as it was.
  await page.evaluate(`${APP_JS}.act([{ type: 'geo.pos', payload: { x: ${was.pos.x}, y: ${was.pos.y} } }])`);
  if (was.place) await page.evaluate(`${APP_JS}.act([{ type: 'player.move', payload: { placeId: '${was.place}' } }])`);
  await page.evaluate(`${APP_JS}.act([{ type: 'place.remove', payload: { id: '${LANTERN.id}' } }, { type: 'place.remove', payload: { id: '${VIL.id}' } }, { type: 'place.remove', payload: { id: '${KELP.id}' } }])`);
  expect(errors).toEqual([]);
});

type FightWin = Window & {
  ImmersiveEngine: {
    app: { world: { value: { mechanics: { combat: unknown; outcomes: { kind: string }[] } } } };
    game?: {
      session: { player: Pos; actors: { id: string; x: number; y: number; pose: string }[]; walkTo(x: number, y: number): boolean; decals: unknown[] };
      renderer: { screenOfTarget(t: unknown): { x: number; y: number }; screenOf(x: number, y: number): { x: number; y: number } };
      fight: { phase: string; active: boolean } | null;
    } | null;
  };
  SillyTavern: { getContext(): { chat: unknown[] } };
};

test('G6: a fight on the map, played from the tap menus to its end, then told in the chat', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Immersive Engine|pixi/i.test(m.text())) errors.push(m.text());
  });
  await openApp(page);
  await openGame(page);
  await page.waitForTimeout(1500);
  const chatBefore = await page.evaluate(() => (window as unknown as FightWin).SillyTavern.getContext().chat.length);
  // Walk up to the hooded stranger.
  await page.evaluate(() => (window as unknown as FightWin).ImmersiveEngine.game!.session.walkTo(11.2, 1.7));
  await expect.poll(() => pos(page).then((p) => dist(p, { x: 11.2, y: 1.7, z: 0 })), { timeout: 20_000 }).toBeLessThan(0.3);
  const at = (t: unknown) => page.evaluate((tt) => (window as unknown as FightWin).ImmersiveEngine.game!.renderer.screenOfTarget(tt), t);
  // Tap them: the ring offers Attack.
  let p = await at({ kind: 'actor', id: 'stranger' });
  await page.mouse.click(p.x, p.y + 10);
  await page.getByTestId('iee-verb-attack').click();
  await expect(page.getByTestId('iee-fight')).toBeVisible();
  await expect(page.getByTestId('iee-fight-bar')).toContainText('Next:');
  // The tap menus at the player's moment: yourself (stances), the ground (a move with its cost), the foe (odds in words).
  await expect(page.getByTestId('iee-fight-yours')).toBeVisible({ timeout: 20_000 });
  p = await at({ kind: 'self' });
  await page.mouse.click(p.x, p.y + 10);
  await expect(page.getByTestId('iee-fight-pop')).toHaveAttribute('data-kind', 'self');
  await expect(page.getByTestId('iee-fight-stance-aggressive')).toBeVisible();
  await page.getByTestId('iee-fight-stance-aggressive').click();
  await expect(page.getByTestId('iee-fight-yours')).toBeVisible({ timeout: 20_000 });
  const ground = await page.evaluate(() => {
    const g = (window as unknown as FightWin).ImmersiveEngine.game!;
    return g.renderer.screenOf(g.session.player.x - 1.5, g.session.player.y + 1.5);
  });
  await page.mouse.click(ground.x, ground.y);
  await expect(page.getByTestId('iee-fight-pop')).toHaveAttribute('data-kind', 'floor');
  await expect(page.getByTestId('iee-fight-pop')).toContainText(/m, about [\d.]+ s/);
  await page.getByTestId('iee-fight-pop-scrim').click({ position: { x: 5, y: 5 } });
  let shot = false;
  for (let round = 0; round < 60; round++) {
    const state = await page.evaluate(() => {
      const f = (window as unknown as FightWin).ImmersiveEngine.game!.fight!;
      return { phase: f.phase, active: f.active };
    });
    if (!state.active) break;
    if (state.phase !== 'yours') {
      await page.waitForTimeout(250);
      continue;
    }
    p = await at({ kind: 'actor', id: 'stranger' });
    await page.mouse.click(p.x, p.y + 10);
    const pop = page.getByTestId('iee-fight-pop');
    if (!(await pop.isVisible().catch(() => false))) continue;
    if ((await pop.getAttribute('data-kind')) !== 'foe') {
      await page.getByTestId('iee-fight-pop-scrim').click({ position: { x: 5, y: 5 } });
      continue;
    }
    await expect(page.getByTestId('iee-fight-strike')).toContainText(/ s/);
    if (!shot) {
      await page.screenshot({ path: 'test-results/iso-fight-phone.png' });
      shot = true;
    }
    await page.getByTestId('iee-fight-strike').click();
  }
  await expect(page.getByTestId('iee-fight')).toBeHidden({ timeout: 30_000 });
  const outcome = await page.evaluate(() => (window as unknown as FightWin).ImmersiveEngine.app.world.value.mechanics.outcomes.at(-1)?.kind);
  expect(outcome).toBe('combat');
  // One beat for the story: the narrator tells the fight in the chat.
  await expect.poll(() => page.evaluate(() => (window as unknown as FightWin).SillyTavern.getContext().chat.length), { timeout: 30_000 }).toBeGreaterThan(chatBefore);
  await page.screenshot({ path: 'test-results/iso-fight-after-phone.png' });
  // The told beat is a new message: let the tracker finish reading it before the next test moves the player.
  await page.waitForTimeout(1500);
  await expect.poll(() => page.evaluate(`${APP_JS}.activity.value`), { timeout: 60_000 }).toBeNull();
  expect(errors).toEqual([]);
});

test('G7: rides a horse through the village, then sails a ship and goes ashore', async ({ page }) => {
  test.setTimeout(200_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Immersive Engine|pixi/i.test(m.text())) errors.push(m.text());
  });
  await openApp(page);
  await page.evaluate(() => (window as unknown as GameWin).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await page.evaluate(() => localStorage.removeItem('iee:game:tavern'));
  const G = 'globalThis.ImmersiveEngine.game';
  const place = (id: string, name: string, kind: string, parentId: string | null) => ({ id, name, knownAs: '', nameKnown: true, kind, parentId, description: '', firstVisited: null });
  const tag = Date.now().toString(36);
  const VIL = place(`iso-g7-village-${tag}`, 'Oxbridge', 'settlement', null);
  const known = { level: 'seen', bx: 700, by: 700, r: 0, source: 'seen', at: 0 };
  await moveTo(page, [VIL], VIL.id);
  const HORSE = `ash-${tag}`;
  const SHIP = `gull-${tag}`;
  let why = await page.evaluate(
    ([site, horse, ship]) =>
      (window as unknown as AppWin).ImmersiveEngine.app.act([
        { type: 'geo.site', payload: site },
        { type: 'geo.pos', payload: { x: 700, y: 700 } },
        { type: 'vehicle.add', payload: { id: horse, name: 'Ash', type: 'horse', owner: 'player', pos: { x: 700.003, y: 700 }, nerves: 0 } },
        { type: 'vehicle.add', payload: { id: ship, name: 'Gull', type: 'cog', owner: 'player', pos: null } },
      ]),
    [{ placeId: VIL.id, x: 700, y: 700, altM: 30, terrain: 'farmland', climate: null, coast: false, walled: false, known }, HORSE, SHIP] as const,
  );
  expect(why).toBeNull();
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect.poll(() => page.evaluate(`${G}.session.vehicles.length`), { timeout: 10_000 }).toBe(1);
  // Walk to the horse and mount it from its ring.
  const horseAt = (await page.evaluate(`(() => { const v = ${G}.session.vehicles[0]; return { x: v.x, y: v.y }; })()`)) as { x: number; y: number };
  await page.evaluate(`${G}.session.act({ kind: 'vehicle', id: '${HORSE}' }, 'board')`);
  await expect.poll(() => page.evaluate(`${G}.session.riding?.id ?? null`), { timeout: 15_000 }).toBe(HORSE);
  await expect.poll(() => page.evaluate(`${APP_JS}.world.value.vehicles.riding`), { timeout: 5000 }).toBe(HORSE);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/iso-horse-phone.png' });
  // Ride with the keyboard for a moment: the horse covers ground.
  // (The village has townsfolk and market stalls about now: if one stands in the way, ride the other way.)
  const kb = page.keyboard;
  let rode = 0;
  for (const key of ['KeyD', 'KeyA', 'KeyS', 'KeyW']) {
    await kb.down(key);
    await page.waitForTimeout(1500);
    await kb.up(key);
    rode = (await page.evaluate(`(() => { const v = ${G}.session.riding; return Math.hypot(v.x - ${horseAt.x}, v.y - ${horseAt.y}); })()`)) as number;
    if (rode > 2) break;
  }
  expect(rode).toBeGreaterThan(2);
  // Dismount from the self ring: the horse stays where it was left, on the map.
  const me = (await page.evaluate(`${G}.renderer.screenOfTarget({ kind: 'self' })`)) as { x: number; y: number };
  await page.mouse.click(me.x, me.y);
  await page.getByTestId('iee-verb-unboard').click();
  await expect.poll(() => page.evaluate(`${APP_JS}.world.value.vehicles.riding`), { timeout: 5000 }).toBeNull();
  const left = (await page.evaluate(`${APP_JS}.world.value.vehicles.list['${HORSE}'].pos`)) as { x: number; y: number };
  expect(Math.hypot(left.x - 700.003, left.y - 700)).toBeGreaterThan(0.001);
  await page.getByTestId('iee-game-leave').click();

  // Aboard the Gull (as the story would put the player there): the deck is the place, the crew at work.
  const DECK = `ship-${SHIP}`;
  why = await page.evaluate(
    ([deck, ship]) =>
      (window as unknown as AppWin).ImmersiveEngine.app.act([
        { type: 'place.upsert', payload: deck },
        { type: 'vehicle.update', payload: { id: ship, set: { placeId: (deck as { id: string }).id } } },
        { type: 'vehicle.board', payload: { id: ship } },
        { type: 'player.move', payload: { placeId: (deck as { id: string }).id } },
      ]),
    [place(DECK, 'Gull', 'vehicle', VIL.id), SHIP] as const,
  );
  expect(why).toBeNull();
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game-place')).toHaveText('Gull');
  expect(await page.evaluate(`${G}.session.actors.filter((a) => a.id.startsWith('crew-')).length`)).toBe(6);
  // Tap the wheel: Steer walks the player to it and opens the helm.
  const wheel = (await page.evaluate(`${G}.session.grid.props.find((p) => p.id === 'helm').index`)) as number;
  const at = (await page.evaluate(`${G}.renderer.screenOfTarget({ kind: 'prop', index: ${wheel} })`)) as { x: number; y: number };
  await page.mouse.click(at.x, at.y + 6);
  await page.getByTestId('iee-verb-helm').click();
  await expect(page.getByTestId('iee-helm')).toBeVisible({ timeout: 20_000 });
  const pos0 = (await page.evaluate(`${APP_JS}.world.value.geo.pos`)) as { x: number; y: number };
  await page.getByTestId('iee-helm-E').click();
  await page.getByTestId('iee-helm-sail-1').click();
  await page.getByTestId('iee-helm-anchor').click();
  expect(await page.evaluate(`${APP_JS}.world.value.vehicles.list['${SHIP}']`)).toMatchObject({ heading: 90, sail: 1, anchored: false });
  // Under way: the map position moves east (whatever the wind, a sail and oars move her a little).
  await expect.poll(async () => ((await page.evaluate(`${APP_JS}.world.value.geo.pos.x`)) as number) - pos0.x, { timeout: 60_000 }).toBeGreaterThan(0.02);
  await expect(page.getByTestId('iee-helm-words')).toContainText(/knots|making way/);
  await page.screenshot({ path: 'test-results/iso-ship-phone.png' });
  // Drop anchor and go ashore by the gangplank.
  await page.getByTestId('iee-helm-anchor').click();
  await page.evaluate(`globalThis.document.querySelector('[data-testid=iee-helm] button[aria-label=Close]').click()`);
  await expect.poll(() => page.evaluate(`${APP_JS}.world.value.vehicles.list['${SHIP}'].anchored`)).toBe(true);
  const plank = (await page.evaluate(`${G}.session.grid.props.find((p) => p.id === 'gangplank').index`)) as number;
  await page.waitForTimeout(8000);
  await page.evaluate(`${G}.session.act({ kind: 'prop', index: ${plank} }, 'ashore')`);
  await expect.poll(() => page.evaluate(`${APP_JS}.world.value.player.placeId`), { timeout: 30_000 }).toBe(VIL.id);
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  expect(await page.evaluate(`${APP_JS}.world.value.vehicles.riding`)).toBeNull();
  await page.getByTestId('iee-game-leave').click();
  await page.evaluate(`${APP_JS}.act([{ type: 'place.remove', payload: { id: '${DECK}' } }])`);
  expect(errors).toEqual([]);
});

test('G8: a tiny player explores a table top, a giant tramples through the village', async ({ page }) => {
  test.setTimeout(200_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Immersive Engine|pixi/i.test(m.text())) errors.push(m.text());
  });
  const G = 'globalThis.ImmersiveEngine.game';
  const size = (cm: number) => page.evaluate(`${APP_JS}.act([{ type: 'body.profile', payload: { heightCm: ${cm} } }])`);
  await openApp(page);
  await openGame(page);
  const heightCm = (await page.evaluate(`${APP_JS}.world.value.body.heightCm`)) as number;
  await page.getByTestId('iee-game-leave').click();
  expect(await size(10)).toBeNull();
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  const room = (await page.getByTestId('iee-game-place').textContent()) ?? '';
  // A 10 cm player: the table offers its top.
  const table = (await page.evaluate(`${G}.session.grid.props.findIndex((p) => p.id.startsWith('table-'))`)) as number;
  expect(table).toBeGreaterThanOrEqual(0);
  const verbs = (await page.evaluate(`${G}.session.verbsFor({ kind: 'prop', index: ${table} }).map((v) => v.id)`)) as string[];
  expect(verbs[0]).toBe('micro');
  await page.evaluate(`${G}.session.act({ kind: 'prop', index: ${table} }, 'micro')`);
  await expect(page.getByTestId('iee-game-place')).toHaveText('the table top', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  expect(await page.evaluate(`${G}.session.unitM`)).toBe(0.05);
  expect(await page.evaluate(`Math.round(${G}.session.player.heightM * 10) / 10`)).toBe(2);
  expect(await page.evaluate(`${G}.session.grid.props.filter((p) => p.id.startsWith('micro-') && !p.id.endsWith('~solid')).length`)).toBeGreaterThan(5);
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/iso-micro-phone.png' });
  // Down a leg and back in the room, beside the table.
  const exit = (await page.evaluate(`${G}.session.place.exits[0].at`)) as [number, number];
  await page.evaluate(`${G}.session.walkTo(${exit[1] + 0.5}, ${exit[0] + 0.5})`);
  await expect(page.getByTestId('iee-game-place')).toHaveText(room, { timeout: 30_000 });
  // The room's view is built again (the game handle is briefly gone in between).
  await expect.poll(() => page.evaluate(`${G}?.session.unitM ?? null`), { timeout: 30_000 }).toBe(1);
  await page.getByTestId('iee-game-leave').click();

  // An 8 m giant in a village: houses are waist high, and the camera pulls back.
  await page.evaluate(() => localStorage.removeItem('iee:game:tavern'));
  const tag = Date.now().toString(36);
  const VIL = { id: `iso-g8-village-${tag}`, name: 'Stoneford', knownAs: '', nameKnown: true, kind: 'settlement', parentId: null, description: '', firstVisited: null };
  await moveTo(page, [VIL], VIL.id);
  const known = { level: 'seen', bx: 900, by: 900, r: 0, source: 'seen', at: 0 };
  const why = await page.evaluate(
    ([site]) =>
      (window as unknown as AppWin).ImmersiveEngine.app.act([
        { type: 'geo.site', payload: site },
        { type: 'geo.pos', payload: { x: 900, y: 900 } },
        { type: 'body.profile', payload: { heightCm: 800 } },
      ]),
    [{ placeId: VIL.id, x: 900, y: 900, altM: 30, terrain: 'farmland', climate: null, coast: false, walled: false, known }] as const,
  );
  expect(why).toBeNull();
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  expect(await page.evaluate(`${G}.session.player.heightM`)).toBe(8);
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(2500);
  await page.keyboard.up('KeyS');
  await page.waitForTimeout(800);
  expect(await page.evaluate(`${G}.renderer.scale < 0.5`)).toBe(true);
  await page.screenshot({ path: 'test-results/iso-giant-phone.png' });
  await page.getByTestId('iee-game-leave').click();
  expect(await size(heightCm)).toBeNull();
  expect(errors).toEqual([]);
});
