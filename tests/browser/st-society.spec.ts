import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSt } from './helpers';

/**
 * Phase 7 (W3) check in a real SillyTavern, against the stub model: wages paid in the local coin, Hesk the
 * provisioner shows up on the market strip, a loaf is bought from the wares drawer and an item sold, a loan is taken
 * in the story and repaid from the Money screen, and a theft in plain sight goes on record with Hesk as witness.
 */
const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

type W = {
  economy: { debts: Record<string, { id: string; state: string; owing: boolean }>; merchants: Record<string, unknown>; prices: { source: string }[] };
  law: { crimes: Record<string, { offense: string; witnesses: { npcId: string }[] }>; jurisdictions: Record<string, { name: string }> };
  scene: { present: string[] };
  actions: { text: string }[];
};
type App = { idle(): Promise<void>; world: { value: unknown } };
type Log = { main: { society?: number; state: string | null }[] };

const world = (page: Page) =>
  page.evaluate(async () => {
    const a = (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app;
    await a.idle();
    return structuredClone(a.world.value) as W;
  });
const chatLength = (page: Page) => page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { chat: unknown[] } } }).SillyTavern.getContext().chat.length);
const stubLog = async (): Promise<Log> => (await fetch(`${STUB}/stub/log`)).json() as Promise<Log>;

async function send(page: Page, text: string, expectLength: number) {
  await page.locator('#send_textarea').fill(text);
  await page.locator('#send_but').click();
  await expect.poll(() => chatLength(page), { timeout: 30_000 }).toBe(expectLength);
  await expect(page.locator('#chat .last_mes .mes_text')).not.toHaveText('...', { timeout: 30_000 });
}

test('a market, a loan and a theft: strip, wares, money screen and the law', async ({ page }) => {
  test.setTimeout(Number(process.env.IEE_TEST_TIMEOUT ?? 5 * 60_000));
  const errors: string[] = [];
  page.on('console', (m) => {
    if (process.env.IEE_DEBUG && (m.type() === 'error' || m.type() === 'warning')) console.log('console:', m.text());
    if (m.type() === 'error' && m.text().includes('Immersive Engine')) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await page.locator('#options_button').click();
  await page.locator('#option_start_new_chat').click();
  await page.locator('dialog[open] .popup-button-ok').click();
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(1);
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });

  // Paid in local coin; Hesk sells for a living, so the market strip appears.
  await send(page, 'I collect my pay and walk to the market. society 0', 3);
  const strip = page.getByTestId('iee-market');
  await expect(strip).toBeVisible({ timeout: 20_000 });
  await expect(strip.locator('.iee-talk__who')).toContainText('Hesk');
  const purse0 = (await page.getByTestId('iee-market-purse').textContent()) ?? '';
  expect(purse0).not.toMatch(/nothing/);

  // The wares drawer: tap a ware for its card (asking price, appraisal), then buy it.
  await strip.locator('summary').first().click();
  await expect(page.getByTestId('iee-market-wares')).toBeVisible();
  await page.getByTestId('iee-ware').first().click();
  await expect(page.getByTestId('iee-ware-card')).toBeVisible();
  await expect(page.getByTestId('iee-ware-ask')).toContainText('Asks');
  await page.screenshot({ path: 'test-results/market-strip.png' });
  await page.getByTestId('iee-ware-buy').click();
  await expect(page.getByTestId('iee-market-error')).toHaveCount(0);
  let w = await world(page);
  expect(w.actions.map((a) => a.text).join(' ')).toMatch(/bought .+ from Hesk/);
  expect(w.economy.prices.some((p) => p.source.includes('Hesk'))).toBe(true);
  await expect(page.getByTestId('iee-market-purse')).not.toHaveText(purse0);

  // The sell drawer lists what we carry with an offer.
  await page.getByTestId('iee-market-sell').locator('summary').click();
  await expect(page.getByTestId('iee-market-sell').locator('li').first()).toBeVisible();
  await strip.locator('summary').first().click();

  // A loan in the story; the narrator was told about the purchase on this turn.
  await send(page, 'Could you lend me a little? society 1', 5);
  const told = (await stubLog()).main.filter((m) => m.society === 1).at(-1)?.state ?? '';
  expect(told).toMatch(/bought .+ from Hesk/);
  expect(told).toMatch(/purse/i);
  w = await world(page);
  const debt = Object.values(w.economy.debts)[0]!;
  expect(debt).toMatchObject({ owing: true, state: 'open' });

  // Repay it from the Money screen while Hesk is here.
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-society').click();
  await expect(page.getByTestId('iee-society-debts')).toContainText('You owe Hesk');
  await page.screenshot({ path: 'test-results/money-sheet.png' });
  await page.getByTestId('iee-debt-repay').click();
  await expect(page.getByTestId('iee-society-debts')).toContainText('You owe nothing');
  w = await world(page);
  expect(w.economy.debts[debt.id]!.state).toBe('paid');
  await page.getByTestId('iee-society-tab-law').click();
  await expect(page.getByTestId('iee-jurisdiction').first()).toBeVisible();
  await page.getByTestId('iee-sheet-close').click();

  // A theft in plain sight: on record, Hesk a witness.
  await send(page, 'I palm an apple. society 2', 7);
  w = await world(page);
  const crime = Object.values(w.law.crimes)[0]!;
  expect(crime.offense).toBe('theft');
  expect(crime.witnesses.some((x) => w.scene.present.includes(x.npcId))).toBe(true);

  expect(errors).toEqual([]);
});
