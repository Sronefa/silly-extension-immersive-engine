import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { connectStub } from './helpers';

const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

/**
 * Next steps, phase C (the slice's feel) in the standalone app on a phone-sized screen (ported from tests/browser/st-slice.spec.ts): the Tallow Candle in the
 * evening fills with patrons, the keeper greets you and reacts to you coming in soaked (and remembers it), the
 * fire takes a log, the plates job earns a meal and a bed, a friendly game of dice, and at closing time the keeper
 * asks you to take a room or leave.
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
const stubLog = async () => (await (await fetch(`${STUB}/stub/log`)).json()) as { barks?: number; main: unknown[] };
const act = (page: Page, patches: unknown[]) => page.evaluate(([p]) => (globalThis as unknown as { ImmersiveEngine: { app: { act(x: unknown[]): string | null } } }).ImmersiveEngine.app.act(p as unknown[]), [patches] as const);
const toast = (page: Page) => page.locator('.iee-game__toast');
/** Act on the first prop whose id matches, once the player stands still (a tap mid-walk would be a new walk). */
const onProp = async (page: Page, re: string, verb: string) => {
  await expect.poll(() => page.evaluate(`!${G}.session.player.moving && !${G}.session.player.tween && !${G}.session.pending`), { timeout: 15_000 }).toBe(true);
  await page.evaluate(`(() => { const s = ${G}.session; const pr = s.grid.props.find((p) => /${re}/.test(p.id)); s.act({ kind: 'prop', index: pr.index }, '${verb}'); })()`);
};
const hourIn = (seconds: number, hour: number) => (((hour * 3600 - (seconds % 86400)) % 86400) + 86400) % 86400;

test('the Tallow Candle: patrons, a soaked stranger noticed, plates for a bed, dice and closing time', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await connectStub(page);
  // Stay in the chat: the test opens the game view itself.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { updateSettings(f: (s: { game: object }) => object): void } } }).ImmersiveEngine.app.updateSettings((s) => ({ ...s, game: { ...s.game, autoOpen: false } })));
  await page.getByTestId('iee-title-new').click();
  await expect(page.getByTestId('app-chat')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  await page.waitForTimeout(800);
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });

  // Hollowmere's inn at seven in the evening, Odo Brack behind the counter, and the player in from the rain.
  const run = Date.now().toString(36);
  const VIL = { id: `slice-hm-${run}`, name: 'Hollowmere', knownAs: 'a village', nameKnown: true, kind: 'settlement', parentId: null, description: 'A village.', firstVisited: null };
  const INN = { id: `slice-inn-${run}`, name: 'The Tallow Candle', knownAs: 'an inn', nameKnown: true, kind: 'building', parentId: VIL.id, description: 'A low inn.', firstVisited: null };
  const ROOM = { id: `slice-room-${run}`, name: 'the common room', knownAs: 'a common room', nameKnown: true, kind: 'room', parentId: INN.id, description: '', firstVisited: null };
  const now = (await page.evaluate(`${APP}.world.value.clock.seconds`)) as number;
  const ODO = { id: `slice-odo-${run}`, name: 'Odo Brack', knownAs: 'the innkeeper', nameKnown: true, description: 'the innkeeper, broad and balding', placeId: ROOM.id, status: 'alive', importance: 'important', firstSeen: now, lastSeen: now, secret: '' };
  expect(
    await act(page, [
      { type: 'clock.advance', payload: { seconds: hourIn(now, 19) || 1 } },
      { type: 'place.upsert', payload: VIL },
      { type: 'place.upsert', payload: INN },
      { type: 'place.upsert', payload: ROOM },
      { type: 'player.move', payload: { placeId: ROOM.id } },
      { type: 'npc.upsert', payload: ODO },
      { type: 'scene.present', payload: { ids: [ODO.id] } },
      { type: 'body.wet', payload: { wet: 90 } },
    ]),
  ).toBeNull();
  const wid = (await page.evaluate(`${APP}.world.value.id`)) as string;
  await page.evaluate(`${APP}.host.bulk.remove('barks:${wid}:${ODO.id}')`);

  // A fixed quality tier: on a slow runner the auto tier steps down and its toast would hide the slice's own toasts.
  await page.evaluate(() => localStorage.setItem('iee.game.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('iee.game.prefs') ?? '{}'), quality: 'balanced' })));
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });

  // Evening: the room is full (five patrons besides the keeper), candles lit, the fire low with no log yet.
  await expect.poll(() => page.evaluate(`${G}.session.actors.filter((a) => a.id.startsWith('patron:')).length`), { timeout: 10_000 }).toBe(5);
  expect(await page.evaluate(`${G}.renderer.lightLevels.candle`)).toBeGreaterThan(0.6);
  const fireBefore = (await page.evaluate(`${G}.renderer.lightLevels.fire`)) as number;
  expect(fireBefore).toBeLessThan(0.8);

  // Odo greets the stranger, then sees how wet they are; he remembers it.
  await expect.poll(() => page.evaluate(`${G}.session.actors.some((a) => a.id === 'npc:${ODO.id}')`), { timeout: 10_000 }).toBe(true);
  await page.evaluate(`(() => { const s = ${G}.session; const a = s.actors.find((x) => x.id === 'npc:${ODO.id}'); const f = s.nearestFree(s.player, a.x + 1, a.y, 3); s.placePlayer(f.x, f.y); })()`);
  await expect(page.getByTestId('iee-game-bubble').first()).toContainText('Evening, stranger', { timeout: 20_000 });
  await expect(page.getByTestId('iee-game-bubble').first()).toContainText('soaked through', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`JSON.stringify(${APP}.world.value.people).includes('soaked to the skin')`)).toBe(true);
  await page.screenshot({ path: 'test-results/st-slice-noticed.png' });

  // A log on the fire: it burns up full.
  const verbs = (await page.evaluate(`(() => { const s = ${G}.session; const pr = s.grid.props.find((p) => /hearth/.test(p.id)); return s.verbsFor({ kind: 'prop', index: pr.index }).map((v) => v.id); })()`)) as string[];
  expect(verbs).toContain('x:log');
  expect(verbs).not.toContain('story:add wood');
  // The player was put beside Odo, wherever his round had taken him (behind the counter at times, where the
  // hearth cannot be reached from); walk over from the middle of the room, as a player would.
  // (A spot in front of the hearth that has a way to it: the nearest free tile can be a pocket behind the bar.)
  // Every open tile of the room, nearest the hearth first (the hearth can stand on any wall, so no one direction).
  const placed = await page.evaluate(`(() => {
    const s = ${G}.session;
    const g = s.grid;
    const pr = g.props.find((p) => /hearth/.test(p.id));
    const tiles = [];
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c < g.cols; c++) {
        const d = Math.hypot(c - pr.c, r - pr.r);
        if (g.walk[r * g.cols + c] && d >= 1.5) tiles.push([d, c + 0.5, r + 0.5]);
      }
    tiles.sort((a, b) => a[0] - b[0]);
    for (const [, x, y] of tiles) {
      const f = s.nearestFree(s.player, x, y, 0);
      if (!f) continue;
      s.placePlayer(f.x, f.y);
      // The same test the verb makes: a spot beside the hearth with a way to it.
      const spot = s.approach({ kind: 'prop', index: pr.index });
      if (spot && s.goTo(spot.x, spot.y)) { s.stop(); return true; }
    }
    return false;
  })()`);
  expect(placed).toBe(true);
  await onProp(page, 'hearth', 'x:log');
  await expect(toast(page)).toContainText('set a log on the fire', { timeout: 15_000 });
  await expect.poll(() => page.evaluate(`${G}.renderer.lightLevels.fire`), { timeout: 5_000 }).toBeGreaterThan(0.95);

  // Ask Odo for work: three plates from the counter to the tables, then a meal and a bed.
  const keeper = `{ kind: 'actor', id: 'npc:${ODO.id}' }`;
  expect(await page.evaluate(`${G}.session.verbsFor(${keeper}).map((v) => v.id)`)).toContain('x:work');
  await page.evaluate(`${G}.session.act(${keeper}, 'x:work')`);
  await expect(toast(page)).toContainText('Three tables waiting', { timeout: 15_000 });
  for (let i = 1; i <= 3; i++) {
    await onProp(page, 'counter', 'x:plate');
    await expect(toast(page)).toContainText('steaming plate', { timeout: 15_000 });
    await onProp(page, 'table', 'x:serve');
    await expect(toast(page)).toContainText(i < 3 ? `${i} of 3` : 'job done', { timeout: 15_000 });
  }
  const stomachBefore = (await page.evaluate(`${APP}.world.value.body.needs.stomachKcal`)) as number;
  await page.evaluate(`${G}.session.act(${keeper}, 'x:paid')`);
  await expect(toast(page)).toContainText('Room at the top of the stairs', { timeout: 15_000 });
  expect(await page.evaluate(`${APP}.world.value.body.needs.stomachKcal`)).toBeGreaterThan(stomachBefore);

  // A friendly game of dice with a patron.
  await page.evaluate(`${G}.session.act({ kind: 'actor', id: 'patron:0' }, 'x:dice')`);
  await expect(toast(page)).toContainText('You throw', { timeout: 15_000 });

  // Eleven at night: Odo calls closing time; take a room, which goes to the story.
  const t = (await page.evaluate(`${APP}.world.value.clock.seconds`)) as number;
  expect(await act(page, [{ type: 'clock.advance', payload: { seconds: hourIn(t, 23) + 60 } }])).toBeNull();
  await expect(page.getByTestId('iee-game-closing')).toContainText('Odo Brack is closing up', { timeout: 10_000 });
  await expect.poll(() => page.evaluate(`${G}.session.actors.filter((a) => a.id.startsWith('patron:')).length`), { timeout: 10_000 }).toBe(1);
  await page.screenshot({ path: 'test-results/st-slice-closing.png' });
  const mainBefore = (await stubLog()).main.length;
  await page.getByTestId('iee-game-closing-room').click();
  await expect(page.getByTestId('iee-game-closing')).toHaveCount(0);
  await expect.poll(async () => (await stubLog()).main.length, { timeout: 30_000 }).toBeGreaterThan(mainBefore);

  // Calm motion is a menu toggle.
  await page.getByTestId('iee-game-menu-btn').click();
  await page.getByTestId('iee-game-motion').click();
  expect(await page.evaluate(`${G}.renderer.calm`)).toBe(true);
  await page.getByTestId('iee-game-motion').click();
  await page.locator('.iee-game__scrim').first().click({ position: { x: 30, y: 600 } });
  await page.getByTestId('iee-game-leave').click();

  await act(page, [{ type: 'scene.present', payload: { ids: [] } }]);
  expect(errors).toEqual([]);
});
