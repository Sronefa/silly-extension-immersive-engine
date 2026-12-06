import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp } from './helpers';

const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

/**
 * Next steps, phase E (sound and touch) in a real SillyTavern on a phone-sized screen: after the first tap the
 * inn's ambience runs (a crowd, the fire), a door creaks, a hard fall thuds and the phone vibrates, a grave wound
 * brings a heartbeat you hear and feel, and with voices on, a greeting is read aloud through SillyTavern's TTS.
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
const act = (page: Page, patches: unknown[]) => page.evaluate(([p]) => (globalThis as unknown as { ImmersiveEngine: { app: { act(x: unknown[]): string | null } } }).ImmersiveEngine.app.act(p as unknown[]), [patches] as const);
const recent = (page: Page) => page.evaluate(`${G}.audio.recent.slice()`) as Promise<string[]>;
const setVoices = (page: Page, on: boolean) => page.evaluate(`${APP}.updateSettings((s) => ({ ...s, game: { ...s.game, voices: ${on} } }))`);

test('the inn sounds alive, doors creak, falls thud and buzz, a heartbeat when badly hurt, voices read aloud', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Record the phone's vibrations.
  await page.addInitScript(() => {
    const w = window as unknown as { __buzz: number[][] };
    w.__buzz = [];
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p: number[]) => (w.__buzz.push(p), true) });
  });
  await openApp(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(`${APP}.activity.value`), { timeout: 60_000 }).toBeNull();
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });

  const run = Date.now().toString(36);
  const INN = { id: `snd-inn-${run}`, name: 'The Bell', knownAs: 'an inn', nameKnown: true, kind: 'building', parentId: null, description: 'A noisy inn.', firstVisited: null };
  const ROOM = { id: `snd-room-${run}`, name: 'the taproom', knownAs: 'a taproom', nameKnown: true, kind: 'room', parentId: INN.id, description: '', firstVisited: null };
  const now = (await page.evaluate(`${APP}.world.value.clock.seconds`)) as number;
  const KEEP = { id: `snd-keep-${run}`, name: 'Hobb', knownAs: 'the innkeeper', nameKnown: true, description: 'the innkeeper', placeId: ROOM.id, status: 'alive', importance: 'important', firstSeen: now, lastSeen: now, secret: '' };
  expect(
    await act(page, [
      { type: 'place.upsert', payload: INN },
      { type: 'place.upsert', payload: ROOM },
      { type: 'player.move', payload: { placeId: ROOM.id } },
      { type: 'npc.upsert', payload: KEEP },
      { type: 'scene.present', payload: { ids: [KEEP.id] } },
    ]),
  ).toBeNull();
  const wid = (await page.evaluate(`${APP}.world.value.id`)) as string;
  await page.evaluate(`${APP}.host.bulk.remove('barks:${wid}:${KEEP.id}')`);
  // Voices on, and SillyTavern's TTS stands in as a list of what it was asked to say.
  await setVoices(page, true);
  await page.evaluate(`(() => { globalThis.__spoken = []; ${APP}.host.speak = (v, t) => (globalThis.__spoken.push([v, t]), Promise.resolve()); })()`);

  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });

  // The first tap starts the sound; the inn's crowd and fire are in the ambience.
  await page.getByTestId('iee-game-pause').click();
  await page.getByTestId('iee-game-pause').click();
  await expect.poll(() => page.evaluate(`${G}.audio.running`), { timeout: 10_000 }).toBe(true);
  await expect.poll(() => page.evaluate(`${G}.audio.ambience.crowd`), { timeout: 10_000 }).toBeGreaterThan(0);
  expect(await page.evaluate(`${G}.audio.ambience.fire`)).toBeGreaterThan(0);

  // Hobb greets you, and the line is read aloud in his voice.
  await expect.poll(() => page.evaluate(`${G}.session.actors.some((a) => a.id === 'npc:${KEEP.id}')`), { timeout: 10_000 }).toBe(true);
  await page.evaluate(`(() => { const s = ${G}.session; const a = s.actors.find((x) => x.id === 'npc:${KEEP.id}'); const f = s.nearestFree(s.player, a.x + 1, a.y, 3); s.placePlayer(f.x, f.y); })()`);
  await expect(page.getByTestId('iee-game-bubble').first()).toContainText('Evening, stranger', { timeout: 20_000 });
  await expect.poll(() => page.evaluate('globalThis.__spoken')).toContainEqual(['Hobb', 'Evening, stranger. Hobb at your service.']);

  // The door creaks.
  const door = (await page.evaluate(`${G}.session.grid.props.find((p) => p.id === 'door').index`)) as number;
  await page.evaluate(`${G}.session.act({ kind: 'prop', index: ${door} }, 'door')`);
  await expect.poll(() => recent(page), { timeout: 20_000 }).toContain('door');

  // A hard fall: a thud, and the phone vibrates.
  await page.evaluate(`(() => { const p = ${G}.session.player; p.air = true; p.vz = 0; p.z = p.ground + 10; p.peak = p.z; })()`);
  await expect.poll(() => recent(page), { timeout: 5000 }).toContain('buzz:fall');
  expect(await recent(page)).toContain('fall');
  expect(await page.evaluate('globalThis.__buzz')).toContainEqual([45, 40, 25]);

  // Badly hurt: a heartbeat to hear and feel.
  expect(await act(page, [{ type: 'body.wound.add', payload: { type: 'cut', part: 'belly', severity: 5, cause: 'a test' } }])).toBeNull();
  await expect.poll(() => recent(page), { timeout: 10_000 }).toContain('heart');
  expect(await page.evaluate('globalThis.__buzz')).toContainEqual([35, 110, 50]);

  // Sound off from the game menu.
  await page.getByTestId('iee-game-menu-btn').click();
  await page.getByTestId('iee-game-sound').click();
  expect(await page.evaluate(`${G}.audio.prefs.sound`)).toBe(false);
  await page.getByTestId('iee-game-sound').click();
  await page.locator('.iee-game__scrim').first().click({ position: { x: 30, y: 600 } });
  await page.getByTestId('iee-game-leave').click();

  await setVoices(page, false);
  const wound = (await page.evaluate(`${APP}.world.value.body.wounds.at(-1).id`)) as string;
  await act(page, [{ type: 'body.wound.remove', payload: { id: wound } }, { type: 'scene.present', payload: { ids: [] } }]);
  expect(errors).toEqual([]);
});
