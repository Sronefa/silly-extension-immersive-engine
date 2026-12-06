import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp } from './helpers';

const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

/**
 * Next steps, phase B (seamless play) in a real SillyTavern on a phone-sized screen: the story's people stand on the
 * map and greet you from their bark bank (written by a side call), drinking from a mug in hand is the engine's alone
 * (no AI call), small things pile up and a discovery makes the narrator write one short beat covering them, the beat
 * comes back as a caption with reply chips ready, and the stick moves to the other thumb.
 */

const S20FE = {
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-G781B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};
test.use(S20FE);

const APP = 'globalThis.ImmersiveEngine.app';
const G = 'globalThis.ImmersiveEngine.game';
type StubLog = { barks?: number; chips?: number; beats?: number; beatPrompts?: string[]; main: unknown[] };
const stubLog = async () => (await (await fetch(`${STUB}/stub/log`)).json()) as StubLog;

const act = (page: Page, patches: unknown[]) => page.evaluate(([p]) => (globalThis as unknown as { ImmersiveEngine: { app: { act(x: unknown[]): string | null } } }).ImmersiveEngine.app.act(p as unknown[]), [patches] as const);

test('people greet you, small things pile into one beat, and reply chips are ready', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  await page.waitForTimeout(800);
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });

  // An inn's taproom with Wenna the barmaid, and a mug of ale in hand.
  const run = Date.now().toString(36);
  const INN = { id: `seam-inn-${run}`, name: 'The Lantern', knownAs: 'an inn', nameKnown: true, kind: 'building', parentId: null, description: 'A warm inn.', firstVisited: null };
  const TAP = { id: `seam-tap-${run}`, name: 'the taproom', knownAs: 'a taproom', nameKnown: true, kind: 'room', parentId: INN.id, description: '', firstVisited: null };
  const now = (await page.evaluate(`${APP}.world.value.clock.seconds`)) as number;
  const NPC = { id: `seam-wenna-${run}`, name: 'Wenna', knownAs: 'the barmaid', nameKnown: true, description: 'a barmaid with a stained apron', placeId: TAP.id, status: 'alive', importance: 'background', firstSeen: now, lastSeen: now, secret: '' };
  const MUG = {
    id: `seam-mug-${run}`,
    name: 'mug of ale',
    template: 'mug',
    kind: 'drink',
    weightKg: 0.6,
    size: [1, 1],
    qty: 1,
    uses: 3,
    tags: ['alcohol'],
    twoHanded: false,
    loc: { at: 'hand', hand: 'right' },
    garment: null,
    container: null,
    restraint: null,
    food: { kcal: 150, waterL: 0.4 },
    state: { wet: 0, bloody: false, torn: false, broken: false },
    description: '',
    gear: null,
  };
  expect(
    await act(page, [
      { type: 'place.upsert', payload: INN },
      { type: 'place.upsert', payload: TAP },
      { type: 'player.move', payload: { placeId: TAP.id } },
      { type: 'npc.upsert', payload: NPC },
      { type: 'scene.present', payload: { ids: [NPC.id] } },
      { type: 'item.add', payload: MUG },
    ]),
  ).toBeNull();
  const wid = (await page.evaluate(`${APP}.world.value.id`)) as string;
  await page.evaluate(`${APP}.host.bulk.remove('barks:${wid}:${NPC.id}')`);

  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });

  // Wenna stands on the map, and greets you from her bark bank (a side call, played without waiting on it again).
  await expect.poll(() => page.evaluate(`${G}.session.actors.some((a) => a.id === 'npc:${NPC.id}')`), { timeout: 10_000 }).toBe(true);
  await page.evaluate(`(() => { const s = ${G}.session; const a = s.actors.find((x) => x.id === 'npc:${NPC.id}'); const f = s.nearestFree(s.player, a.x + 1, a.y, 3); s.placePlayer(f.x, f.y); })()`);
  await expect(page.getByTestId('iee-game-bubble')).toContainText('Evening, stranger', { timeout: 20_000 });
  expect((await stubLog()).barks).toBe(1);
  await page.screenshot({ path: 'test-results/st-seamless-bark.png' });

  // Drinking is the engine's alone: no narrator call, the body takes it in, and it goes on the beat log.
  const mainBefore = (await stubLog()).main.length;
  const ring = (await page.evaluate(`${G}.session.verbsFor({ kind: 'self' }, [{ id: '${MUG.id}', name: 'mug of ale', use: 'drink' }]).map((v) => v.id)`)) as string[];
  expect(ring).toContain(`use:${MUG.id}`);
  await page.evaluate(`${G}.session.act({ kind: 'self' }, 'use:${MUG.id}')`);
  await expect(page.locator('.iee-game__toast')).toContainText('You drank from the mug of ale');
  expect(await page.evaluate(`${APP}.world.value.items['${MUG.id}'].uses`)).toBe(2);
  expect((await stubLog()).main.length).toBe(mainBefore);

  // A search (three tries read as one) and putting the mug down: with the drink, a run of small things. A found
  // secret would be a beat at once; here the pause after the run writes it, covering all three.
  await page.evaluate(`${G}.session.act({ kind: 'self' }, 'search')`);
  await page.evaluate(`${G}.session.act({ kind: 'self' }, 'search')`);
  await page.evaluate(`${G}.session.act({ kind: 'self' }, 'drop:${MUG.id}')`);
  await expect.poll(async () => (await stubLog()).beats ?? 0, { timeout: 45_000 }).toBeGreaterThanOrEqual(1);
  const prompt = (await stubLog()).beatPrompts?.[0] ?? '';
  expect(prompt).toContain('drank from the mug of ale');
  expect(prompt).toContain('searched');
  expect(prompt).toContain('put down mug of ale');
  await expect(page.getByTestId('iee-game-caption')).toContainText('Make yourself at home', { timeout: 20_000 });
  // Wenna spoke in the beat: three reply chips are ready above the composer.
  await expect(page.getByTestId('iee-game-quick-chips')).toContainText('Who is asking?', { timeout: 20_000 });
  await page.screenshot({ path: 'test-results/st-seamless-beat.png' });
  await page.getByTestId('iee-game-quick-chips').getByText('Who is asking?').click();
  await expect(page.getByTestId('iee-game-describe-text')).toHaveValue('Who is asking?');
  await page.getByTestId('iee-game-describe').getByText('Cancel').click();

  // One thumb: the stick moves to the right.
  await page.getByTestId('iee-game-menu-btn').click();
  await page.getByTestId('iee-game-stick-side').click();
  await expect(page.getByTestId('iee-game')).toHaveClass(/is-stick-right/);
  await page.getByTestId('iee-game-stick-side').click();
  await page.locator('.iee-game__scrim').first().click({ position: { x: 30, y: 600 } });
  await page.getByTestId('iee-game-leave').click();

  await act(page, [{ type: 'scene.present', payload: { ids: [] } }]);
  expect(errors).toEqual([]);
});
