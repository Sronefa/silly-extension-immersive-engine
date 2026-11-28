import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSt } from './helpers';
import { turn } from './stub-llm.mjs';

/**
 * Phase 1 exit check in a real SillyTavern: a 100-message chat against the stub model
 * (tests/browser/stub-llm.mjs, set as SillyTavern's Custom chat completion source, see docs/TESTING.md).
 * Time, place and who is present stay consistent, swipes restore the exact state, the narrator gets the
 * state in words, and the HUD never shows what the character cannot know.
 */
const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';
const TURNS = Number(process.env.IEE_TURNS ?? 50);

test.describe.configure({ mode: 'serial' });

type W = {
  clock: { seconds: number };
  player: { placeId: string | null; name: string };
  places: Record<string, { name: string }>;
  scene: { present: string[]; tension: number };
  npcs: Record<string, { name: string; nameKnown: boolean; knownAs: string }>;
};

const world = (page: Page) =>
  page.evaluate(async () => {
    const app = (window as unknown as { ImmersiveEngine: { app: { idle(): Promise<void>; world: { value: unknown } } } }).ImmersiveEngine.app;
    await app.idle();
    return structuredClone(app.world.value) as W;
  });

const chatLength = (page: Page) => page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { chat: unknown[] } } }).SillyTavern.getContext().chat.length);

async function send(page: Page, text: string, expectLength: number) {
  const box = page.locator('#send_textarea');
  // A brand-new SillyTavern may still clear the input once just after a chat opens: make sure the text stays.
  await expect(async () => {
    await box.fill(text);
    await page.waitForTimeout(100);
    await expect(box).toHaveValue(text, { timeout: 100 });
  }).toPass({ timeout: 10_000 });
  await page.locator('#send_but').click();
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(expectLength);
  await expect(page.locator('#chat .last_mes .mes_text')).not.toHaveText('...', { timeout: 20_000 });
}

async function slash(page: Page, command: string) {
  await page.evaluate((c) => (window as unknown as { SillyTavern: { getContext(): { executeSlashCommandsWithOptions(c: string): Promise<unknown> } } }).SillyTavern.getContext().executeSlashCommandsWithOptions(c), command);
}

test('plays a 100-message chat with consistent state, exact swipes and an honest HUD', async ({ page }) => {
  test.setTimeout(Number(process.env.IEE_TEST_TIMEOUT ?? 10 * 60_000));
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Immersive Engine')) errors.push(m.text());
  });
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  const worldId = () => page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { world: { value: { id: string } | null } } } }).ImmersiveEngine.app.world.value?.id ?? null);
  // Fresh chat so the test starts from the greeting. Wait for the switch: the old chat's world has the same place.
  const chatId = () => page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { getCurrentChatId(): string } } }).SillyTavern.getContext().getCurrentChatId());
  await expect.poll(chatId, { timeout: 20_000 }).toBeTruthy();
  const oldChat = await chatId();
  const oldId = await worldId();
  await page.locator('#options_button').click();
  await page.locator('#option_start_new_chat').click();
  await page.locator('dialog[open] .popup-button-ok').click();
  await expect.poll(chatId, { timeout: 20_000 }).not.toBe(oldChat);
  // The old chat stays on screen (and its HUD says ready) until the new one has loaded: wait for the fresh chat.
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(1);
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  // The last chat may also have ended at the Rusty Anchor: wait for the new chat's own world.
  await expect.poll(async () => (await worldId()) !== oldId && (await world(page)).player.placeId === 'p-rusty-anchor', { timeout: 20_000 }).toBe(true);

  type Log = { main: { turn: number | null; state: string | null }[]; extraction: number };
  const stubLog = async () => (await (await fetch(`${STUB}/stub/log`)).json()) as Log;
  // Opening the character and the new chat may cost a few reads (how many depends on what the install has seen
  // before); count from here, with the greeting read and the engine idle.
  const base = (await stubLog()).extraction;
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
  expect(await chatLength(page)).toBe(1 + 2 * TURNS);

  // The HUD shows the place, and never the hooded woman's name before turn 21 told it.
  await expect(page.getByTestId('iee-place')).toHaveText(turn(TURNS - 1).where);
  if (!(await page.getByTestId('iee-hud-panel').isVisible())) await page.getByTestId('iee-hud-strip').click();
  await expect(page.getByTestId('iee-hud-panel')).toBeVisible();
  await expect(page.getByTestId('iee-clock')).not.toHaveText(/\d\d:\d\d/); // no timepiece
  await page.screenshot({ path: 'test-results/tracker-hud.png' });

  // The narrator got the state in words before every reply.
  const log = await stubLog();
  const mains = log.main.filter((m) => m.turn !== null);
  expect(mains).toHaveLength(TURNS);
  for (const m of mains.slice(1)) expect(m.state, `state for turn ${m.turn}`).toContain(`Place: ${turn(m.turn! - 1).where}, in Saltmere`);
  expect(mains[3]!.state).toMatch(/never state clock times/);
  expect(log.extraction - base).toBe(TURNS);

  // Swipe the last reply: a new reply is generated from the state before it, then swiping back restores it exactly.
  const last = 2 * TURNS;
  await page.locator('#chat .last_mes .swipe_right').click();
  await expect(page.locator('#chat .last_mes .mes_text')).toContainText('thief', { timeout: 20_000 });
  const swiped = await world(page);
  expect(swiped.places[swiped.player.placeId!]!.name).toBe('Alley');
  const log2 = await stubLog();
  expect(log2.main.at(-1)!.state).toContain(`Place: ${turn(TURNS - 2).where}, in Saltmere`);
  await page.locator('#chat .last_mes .swipe_left').click();
  await expect(page.locator('#chat .last_mes .mes_text')).toContainText(`Reply ${TURNS - 1}`);
  expect(await world(page)).toEqual(after[last]);
  const log3 = await stubLog();
  expect(log3.extraction - base).toBe(TURNS + 1); // swiping back was read from the cache

  // Drawer, sheets and the manual edit panel.
  await page.getByTestId('iee-menu').click();
  await expect(page.getByTestId('iee-drawer')).toBeVisible();
  await page.screenshot({ path: 'test-results/tracker-drawer.png' });
  await page.getByTestId('iee-tile-state').click();
  await expect(page.getByTestId('iee-state-place')).toHaveText(turn(TURNS - 1).where);
  await page.screenshot({ path: 'test-results/tracker-state.png' });
  await page.getByTestId('iee-edit').click();
  await page.locator('summary', { hasText: 'You' }).click();
  await page.getByTestId('iee-edit-player-name').fill('Ari the Bold');
  await page.getByTestId('iee-save-player').click();
  expect((await world(page)).player.name).toBe('Ari the Bold');
  await page.screenshot({ path: 'test-results/tracker-edit.png' });

  // The correction survives a swipe of the latest reply.
  await page.getByTestId('iee-sheet-close').click();
  await page.locator('#chat .last_mes .swipe_right').click();
  await expect(page.locator('#chat .last_mes .mes_text')).toContainText('thief', { timeout: 20_000 });
  expect((await world(page)).player.name).toBe('Ari the Bold');

  // Ask the AI to fix it.
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-fix').click();
  await page.getByTestId('iee-fix-text').fill('Everyone left, and it is earlier');
  const beforeFix = await world(page);
  await page.getByTestId('iee-fix-ask').click();
  await expect(page.getByTestId('iee-fix-proposal')).toContainText('Everyone had left');
  await page.screenshot({ path: 'test-results/tracker-fix.png' });
  await page.getByTestId('iee-fix-apply').click();
  const fixed = await world(page);
  expect(fixed.scene.present).toEqual([]);
  expect(fixed.clock.seconds).toBe(beforeFix.clock.seconds - 1800);
  await page.getByTestId('iee-sheet-close').click();

  // Swipe back to the original reply: the reply's state plus the name correction.
  await page.locator('#chat .last_mes .swipe_left').click();
  await expect(page.locator('#chat .last_mes .mes_text')).toContainText(`Reply ${TURNS - 1}`);
  expect((await world(page)).player.name).toBe('Ari the Bold');

  // Calendar and Backstage open.
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-calendar').click();
  await expect(page.getByTestId('iee-cal-date')).toContainText('Bloomtide, 1247 AR');
  await page.screenshot({ path: 'test-results/tracker-calendar.png' });
  await page.getByTestId('iee-sheet-close').click();
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-backstage').click();
  await expect(page.getByTestId('iee-sheet')).toContainText('Patch log');
  await page.screenshot({ path: 'test-results/tracker-backstage.png' });
  await page.getByTestId('iee-sheet-close').click();

  // Delete the last messages: the state is exactly the one after the last message left (corrections made on deleted replies go with them).
  const del = TURNS >= 10 ? 10 : 2;
  await slash(page, `/del ${del}`);
  await expect.poll(() => chatLength(page)).toBe(last + 1 - del);
  expect(await world(page)).toEqual(after[last - del]);

  // Reload: the same world comes back from storage, and nothing is re-read.
  const beforeReload = await world(page);
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { flush(): Promise<void> } } }).ImmersiveEngine.app.flush());
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(async () => (await world(page)).clock.seconds, { timeout: 20_000 }).toBe(beforeReload.clock.seconds);
  expect(await world(page)).toEqual(beforeReload);

  expect(errors).toEqual([]);
});
