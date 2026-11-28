import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSt } from './helpers';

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

async function openGame(page: Page) {
  await page.evaluate(() => (window as unknown as GameWin).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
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
  await openSt(page);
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
  const failed = await page.evaluate(([c, t]) => (window as unknown as AppWin).ImmersiveEngine.app.act([{ type: 'item.add', payload: c }, { type: 'item.add', payload: t }]), [CLOAK, TORCH]);
  expect(failed).toBeNull();
  await expect.poll(() => playerLook(page), { timeout: 5000 }).toEqual({ cloak: '#9a1a2a', right: 'torch' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/iso-chibi-dressed-phone.png' });

  // Tap the floor: the player walks to the exact spot (not the tile center).
  const start = await pos(page);
  const target = { x: 8.2, y: 10.3, z: 0 }; // open floor between the tables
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
  await page.getByTestId('iee-game-quality').click(); // full -> lighter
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
  await page.evaluate(() => (window as unknown as AppWin).ImmersiveEngine.app.act([{ type: 'item.remove', payload: { id: 'iso-test-cloak' } }, { type: 'item.remove', payload: { id: 'iso-test-torch' } }]));
  await expect.poll(() => playerLook(page), { timeout: 5000 }).toEqual({ cloak: null, right: null });

  // Leaving gives SillyTavern back and frees the GPU context.
  await page.getByTestId('iee-game-leave').click();
  await expect(page.locator('#iee-game-root')).toHaveCount(0);
  await expect(page.getByTestId('iee-hud')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as GameWin).ImmersiveEngine.game ?? null)).toBeNull();

  // Opening it again works (fresh renderer), with the saved lighter mode.
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  expect(await page.evaluate(() => (window as unknown as GameWin).ImmersiveEngine.game!.renderer.getQuality())).toBe('light');
  await page.evaluate(() => localStorage.removeItem('iee.game.prefs'));
  await page.getByTestId('iee-game-leave').click();

  expect(errors).toEqual([]);
});
