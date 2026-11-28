import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSt } from './helpers';
import { JOURNEY_TURNS, journeyMinutes } from './stub-llm.mjs';

/**
 * Phase 2 exit check in a real SillyTavern, against the stub model: a 3-day journey drains and restores needs,
 * a cut from a fight on day 1 is bandaged through the Self screen and heals over the days, items move in the
 * Inventory grid, and being cuffed behind the back really locks the Inventory (until the reply is swiped away).
 */
const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

test.describe.configure({ mode: 'serial' });

type Item = { id: string; name: string; template: string; loc: { at: string; containerId?: string; x?: number; y?: number } };
type W = {
  clock: { seconds: number };
  body: {
    status: string;
    lastUpdate: number;
    wounds: { part: string; healed: number; treatments: string[]; bleeding: number }[];
    needs: { waterDeficitL: number; fatigue: number; sleepNeedH: number; dirt: number; reserveKcal: number };
  };
  items: Record<string, Item>;
};

const world = (page: Page) =>
  page.evaluate(async () => {
    const app = (window as unknown as { ImmersiveEngine: { app: { idle(): Promise<void>; world: { value: unknown } } } }).ImmersiveEngine.app;
    await app.idle();
    return structuredClone(app.world.value) as W;
  });

const prompt = (page: Page) => page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { promptText(): string } } }).ImmersiveEngine.app.promptText());
const chatLength = (page: Page) => page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { chat: unknown[] } } }).SillyTavern.getContext().chat.length);

async function send(page: Page, text: string, expectLength: number) {
  await page.locator('#send_textarea').fill(text);
  await page.locator('#send_but').click();
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(expectLength);
  await expect(page.locator('#chat .last_mes .mes_text')).not.toHaveText('...', { timeout: 20_000 });
}

async function openTile(page: Page, tile: string) {
  await page.getByTestId('iee-menu').click();
  await page.getByTestId(`iee-tile-${tile}`).click();
  await expect(page.getByTestId('iee-sheet')).toBeVisible();
}

test('a 3-day journey: needs, a healing cut, the inventory grid and cuffs that lock it', async ({ page }) => {
  test.setTimeout(Number(process.env.IEE_TEST_TIMEOUT ?? 6 * 60_000));
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Immersive Engine')) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await page.locator('#options_button').click();
  await page.locator('#option_start_new_chat').click();
  await page.locator('dialog[open] .popup-button-ok').click();
  // The old chat stays on screen (and its HUD says ready) until the new one has loaded: wait for the fresh chat.
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(1);
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(async () => (await world(page)).clock.seconds, { timeout: 20_000 }).toBeGreaterThan(0);

  // Ordinary clothes and a satchel from the empty Inventory, then move the bread to another cell.
  await openTile(page, 'inventory');
  await page.getByTestId('iee-inv-starter').click();
  await expect(page.getByTestId('iee-doll')).toBeVisible();
  await expect(page.getByTestId('iee-slot-torso')).toContainText('cloak');
  const w0 = await world(page);
  const bread = Object.values(w0.items).find((i) => i.template === 'bread')!;
  const satchel = Object.values(w0.items).find((i) => i.template === 'satchel')!;
  await page.getByTestId(`iee-item-${bread.id}`).click();
  await page.getByTestId('iee-act-move').click();
  await page.getByTestId(`iee-cell-${satchel.id}-3-3`).click();
  expect((await world(page)).items[bread.id]!.loc).toMatchObject({ at: 'in', containerId: satchel.id, x: 3, y: 3 });
  await page.screenshot({ path: 'test-results/body-inventory.png' });
  await page.getByTestId('iee-sheet-close').click();

  // The journey.
  let prev = await world(page);
  const start = prev.clock.seconds;
  for (let n = 0; n < JOURNEY_TURNS - 1; n++) {
    await send(page, `journey ${n}`, 1 + 2 * (n + 1));
    const w = await world(page);
    expect(w.clock.seconds - prev.clock.seconds, `time after journey ${n}`).toBe(journeyMinutes(n) * 60);
    expect(w.body.lastUpdate, 'the body is in step with the clock').toBe(w.clock.seconds);
    expect(w.body.status, `alive after journey ${n}`).not.toBe('dead');
    if (n === 0) {
      // Six hours on the road: thirsty and tired legs.
      expect(w.body.needs.fatigue).toBeGreaterThan(30);
      expect(w.body.needs.waterDeficitL).toBeGreaterThan(0.4);
      expect(await page.getByTestId('iee-words').textContent()).toMatch(/thirst/i);
    }
    if (n === 2) {
      expect(w.body.wounds).toHaveLength(1);
      expect(w.body.wounds[0]!.part).toBe('left arm');
      expect(await prompt(page)).toMatch(/Wounds: moderate cut on the left arm/);
      // Clean and bandage it from the Self screen.
      await openTile(page, 'self');
      await page.getByTestId('iee-wound').locator('button').first().click();
      await page.getByTestId('iee-treat-cleaned').click();
      await page.getByTestId('iee-treat-bandaged').click();
      const t = await world(page);
      expect(t.body.wounds[0]!.treatments).toEqual(['cleaned', 'bandaged']);
      expect(t.clock.seconds - w.clock.seconds).toBe(10 * 60);
      await page.screenshot({ path: 'test-results/body-self.png' });
      await page.getByTestId('iee-sheet-close').click();
      prev = t;
      continue;
    }
    prev = w;
  }
  const end = await world(page);
  const hours = (end.clock.seconds - start) / 3600;
  expect(hours).toBeGreaterThan(71);
  expect(hours).toBeLessThan(74);
  // Three days on: the cut is healing but not yet gone, the body is fed, watered and rested enough, and grubby.
  expect(end.body.wounds[0]!.healed).toBeGreaterThan(0.2);
  expect(end.body.wounds[0]!.healed).toBeLessThan(1);
  expect(end.body.wounds[0]!.bleeding).toBe(0);
  expect(end.body.needs.sleepNeedH).toBeLessThan(10);
  expect(end.body.needs.waterDeficitL).toBeLessThan(2);
  await openTile(page, 'self');
  await expect(page.getByTestId('iee-self-wounds')).toContainText(/healing/);
  // Settings outlive the chat; switch the meters on whatever an earlier run left.
  if ((await page.getByTestId('iee-self-meters').getAttribute('aria-pressed')) !== 'true') await page.getByTestId('iee-self-meters').click();
  await expect(page.locator('.iee-meter').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/body-self-day3.png' });
  await page.getByTestId('iee-sheet-close').click();

  // Cuffed behind the back: the Inventory is locked, the HUD says it, the narrator knows.
  const last = JOURNEY_TURNS - 1;
  await send(page, `journey ${last}`, 1 + 2 * (last + 1));
  await expect(page.getByTestId('iee-words')).toContainText('Hands bound behind');
  // Long urgent words are cut with an ellipsis; the HUD never widens the page.
  const vw = page.viewportSize()!.width;
  for (const id of ['iee-hud', 'iee-words', 'iee-menu']) expect((await page.getByTestId(id).boundingBox())!.x + (await page.getByTestId(id).boundingBox())!.width, id).toBeLessThanOrEqual(vw + 1);
  await openTile(page, 'inventory');
  await expect(page.getByTestId('iee-inv-blocked')).toContainText('bound behind your back');
  await expect(page.getByTestId('iee-doll')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/body-cuffed.png' });
  await page.getByTestId('iee-sheet-close').click();
  expect(await prompt(page)).toMatch(/hands bound behind the back/);
  const cuffed = await world(page);

  // Swipe it away: hands free, the Inventory opens again; swipe back: cuffed again, exactly.
  await page.locator('#chat .last_mes .swipe_right').click();
  await expect(page.locator('#chat .last_mes .mes_text')).toContainText('slip away', { timeout: 20_000 });
  await openTile(page, 'inventory');
  await expect(page.getByTestId('iee-doll')).toBeVisible();
  await page.getByTestId('iee-sheet-close').click();
  await page.locator('#chat .last_mes .swipe_left').click();
  await expect(page.locator('#chat .last_mes .mes_text')).toContainText(`Journey ${last}:`);
  expect(await world(page)).toEqual(cuffed);

  // Reload: the same body and belongings come back from storage.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { flush(): Promise<void> } } }).ImmersiveEngine.app.flush());
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(async () => (await world(page)).clock.seconds, { timeout: 20_000 }).toBe(cuffed.clock.seconds);
  expect(await world(page)).toEqual(cuffed);
  expect(errors).toEqual([]);
});
