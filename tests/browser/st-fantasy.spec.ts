import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSt } from './helpers';

/**
 * Phase 10 (W6) check in a real SillyTavern, against the stub model (`fantasy N` lines): Wenna teaches the player a
 * small light, the decider routes a cast from chat to the spell engine, the Magic screen casts it again, the player
 * swears to a god for life and prays, a crypt costs sanity, the Crafts screen says what is missing, and a reload keeps
 * it all.
 */
type W = {
  magic: { mana: number; grimoire: Record<string, { id: string; name: string }>; echoes: unknown[] };
  faith: { god: string | null; favor: number };
  psyche: { sanity: number };
};
type App = { idle(): Promise<void>; world: { value: unknown } };

const world = (page: Page) =>
  page.evaluate(async () => {
    const a = (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app;
    await a.idle();
    return structuredClone(a.world.value) as W;
  });
const chatLength = (page: Page) => page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { chat: unknown[] } } }).SillyTavern.getContext().chat.length);

async function send(page: Page, text: string, expectLength: number) {
  await page.locator('#send_textarea').fill(text);
  await page.locator('#send_but').click();
  await expect.poll(() => chatLength(page), { timeout: 30_000 }).toBe(expectLength);
  await expect(page.locator('#chat .last_mes .mes_text')).not.toHaveText('...', { timeout: 30_000 });
}

async function open(page: Page, tile: string) {
  await page.getByTestId('iee-menu').click();
  await page.getByTestId(`iee-tile-${tile}`).click();
}

test('a spell learned and cast, a god for life, a mind shaken, and crafts that need real materials', async ({ page }) => {
  test.setTimeout(Number(process.env.IEE_TEST_TIMEOUT ?? 5 * 60_000));
  const errors: string[] = [];
  page.on('console', (m) => {
    if (process.env.IEE_DEBUG && (m.type() === 'error' || m.type() === 'warning')) console.log('console:', m.text());
    if (m.type() === 'error' && m.text().includes('Immersive Engine')) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await page.locator('#options_button').click();
  await page.locator('#option_start_new_chat').click();
  await page.locator('dialog[open] .popup-button-ok').click();
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(1);
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });

  await send(page, 'I climb the tower stairs. fantasy 0', 3);
  await send(page, 'Teach me a little light? fantasy 1', 5);
  let w = await world(page);
  const glow = Object.values(w.magic.grimoire).find((s) => s.name === 'Glow');
  expect(glow).toBeTruthy();

  // A cast from chat goes through the spell engine.
  await send(page, 'I cast Glow on my staff. fantasy 2', 7);
  w = await world(page);
  expect(w.magic.echoes.length).toBeGreaterThan(0);

  // The Magic screen: the grimoire, a cast, a god for life, a prayer.
  await open(page, 'magic');
  await expect(page.getByTestId('iee-magic-spells')).toContainText('Glow');
  await expect(page.getByTestId('iee-magic-mana')).toBeVisible();
  await page.screenshot({ path: 'test-results/fantasy-spells.png' });
  await page.getByTestId(`iee-magic-cast-${glow!.id}`).click();
  await expect(page.getByTestId('iee-magic-note')).toBeVisible();

  await page.getByTestId('iee-magic-tab-research').click();
  await expect(page.getByTestId('iee-magic-new')).toBeVisible();
  await page.getByTestId('iee-magic-research-name').fill('Frost dart');
  await page.getByTestId('iee-magic-essence').selectOption('frost');
  await page.getByTestId('iee-magic-research-start').click();
  await expect(page.getByTestId('iee-magic-project')).toContainText('Frost dart');
  await page.screenshot({ path: 'test-results/fantasy-research.png' });

  await page.getByTestId('iee-magic-tab-faith').click();
  await page.getByTestId('iee-magic-god').selectOption('aurel');
  await page.getByTestId('iee-magic-swear').click();
  await expect(page.getByTestId('iee-magic-faith')).toBeVisible();
  await page.getByTestId('iee-magic-pray').click();
  w = await world(page);
  expect(w.faith.god).toBe('aurel');
  await page.screenshot({ path: 'test-results/fantasy-faith.png' });
  await page.getByTestId('iee-sheet-close').click();

  // The crypt shakes the mind.
  await send(page, 'We go down to the crypt. fantasy 3', 9);
  w = await world(page);
  expect(w.psyche.sanity).toBeLessThan(100);
  await open(page, 'magic');
  await page.getByTestId('iee-magic-tab-mind').click();
  await expect(page.getByTestId('iee-magic-sanity')).toBeVisible();
  await page.screenshot({ path: 'test-results/fantasy-mind.png' });
  await page.getByTestId('iee-sheet-close').click();

  // Crafts: stews are known to all; a knife needs a forge.
  await open(page, 'crafts');
  await expect(page.getByTestId('iee-crafts-make')).toContainText('stew');
  await page.getByTestId('iee-crafts-tab-try').click();
  await expect(page.getByTestId('iee-crafts-try')).toBeVisible();
  await page.screenshot({ path: 'test-results/fantasy-crafts.png' });
  await page.getByTestId('iee-sheet-close').click();

  // A reload keeps it all.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { flush(): Promise<void> } } }).ImmersiveEngine.app.flush());
  const before = await world(page);
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(async () => (await world(page))?.faith.god ?? null, { timeout: 20_000 }).toBe('aurel');
  w = await world(page);
  expect(w).toEqual(before);

  expect(errors).toEqual([]);
});
