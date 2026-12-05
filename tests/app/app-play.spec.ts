import { expect, test } from '@playwright/test';
import { turn } from '../browser/stub-llm.mjs';
import { chatLength, connectStub, send, STUB, world } from './helpers';
import type { W } from './helpers';

/**
 * Phase A of the standalone app: first launch connects a provider (key saved on the native side, Test passes), the
 * engine runs on the app host exactly as on SillyTavern (state tracked every turn from the stub, the narrator gets
 * the state in words), swipes regenerate from the state before the reply and swiping back restores it, edits and
 * deletes rewind, and the story survives a restart.
 */
const TURNS = Number(process.env.IEE_TURNS ?? 8);

test('first launch, a story of several turns, swipes, edits, deletes and a restart', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });
  await connectStub(page, { key: 'sk-test-not-real' });
  // The key never comes back to the page.
  const leaked = await page.evaluate(async () => JSON.stringify(await (await indexedDB.databases()).length) + document.documentElement.outerHTML);
  expect(leaked).not.toContain('sk-test-not-real');

  await page.screenshot({ path: 'test-results/app-title.png' });
  // This test stays in the chat; the game view landing is tested in app-slice.spec.ts.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { updateSettings(f: (s: { game: object }) => object): void } } }).ImmersiveEngine.app.updateSettings((s) => ({ ...s, game: { ...s.game, autoOpen: false } })));
  await page.getByTestId('iee-title-new').click();
  // This test plays with the default character.
  await expect(page.getByTestId('app-chat')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => chatLength(page)).toBe(1);
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });

  const stubLog = async () => (await (await fetch(`${STUB}/stub/log`)).json()) as { main: { turn: number | null; state: string | null }[]; extraction: number };
  const after: W[] = [];
  let prev = await world(page);
  for (let n = 0; n < TURNS; n++) {
    await send(page, `turn ${n}`, 1 + 2 * (n + 1));
    const w = await world(page);
    const t = turn(n);
    expect(w.clock.seconds - prev.clock.seconds, `time after turn ${n}`).toBe(t.minutes * 60);
    expect(w.places[w.player.placeId!]!.name).toBe(t.where);
    expect(w.scene.present.map((id) => w.npcs[id]!.name).sort()).toEqual([...t.present].sort());
    after[2 * (n + 1)] = w;
    prev = w;
  }
  await page.screenshot({ path: 'test-results/app-story.png' });

  // The narrator got the state in words before every reply (from the second turn on, the place it was told).
  const log = await stubLog();
  const mains = log.main.filter((m) => m.turn !== null);
  expect(mains).toHaveLength(TURNS);
  for (const m of mains.slice(1)) expect(m.state, `state for turn ${m.turn}`).toContain(`Place: ${turn(m.turn! - 1).where}, in Saltmere`);

  // Write the last reply again: generated from the state before it; swiping back restores the state exactly.
  const last = 2 * TURNS;
  await page.getByTestId('app-regenerate').click();
  await expect(page.locator(`#chat .mes[mesid="${last}"] .mes_text`)).toContainText('thief', { timeout: 20_000 });
  await expect(page.locator(`#chat .mes[mesid="${last}"] .iee-app-swipes`)).toContainText('2/2');
  const swiped = await world(page);
  expect(swiped.places[swiped.player.placeId!]!.name).toBe('Alley');
  expect((await stubLog()).main.at(-1)!.state).toContain(`Place: ${turn(TURNS - 2).where}, in Saltmere`);
  await page.locator(`#chat .mes[mesid="${last}"] [aria-label="Previous version"]`).click();
  await expect(page.locator(`#chat .mes[mesid="${last}"] .mes_text`)).toContainText(`Reply ${TURNS - 1}`);
  expect(await world(page)).toEqual(after[last]);

  // Delete the last exchange: the state goes back to the reply before.
  await page.locator(`#chat .mes[mesid="${last}"]`).getByTestId('app-delete').click();
  await expect.poll(() => chatLength(page)).toBe(last);
  await page.locator(`#chat .mes[mesid="${last - 1}"]`).getByTestId('app-delete').click();
  await expect.poll(() => chatLength(page)).toBe(last - 1);
  expect(await world(page)).toEqual(after[last - 2]);

  // Restart the app: the story, the world and the AI setup are still there.
  const before = await world(page);
  await page.reload();
  await expect(page.getByTestId('iee-title')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('iee-title-continue').click();
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(last - 1);
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  expect(await world(page)).toEqual(before);
  await send(page, `turn ${TURNS}`, last + 1);
  const resumed = await world(page);
  expect(resumed.places[resumed.player.placeId!]!.name).toBe(turn(TURNS).where);

  // Settings: AI models and the engine's own panel.
  await page.getByTestId('app-open-settings').click();
  await expect(page.getByTestId('app-provider')).toContainText('Stub');
  await page.getByTestId('app-tab-engine').click();
  await expect(page.locator('#iee-engine-settings')).toBeVisible();
  await page.screenshot({ path: 'test-results/app-settings.png' });
  await page.getByTestId('app-settings-close').click();

  expect(errors).toEqual([]);
});
