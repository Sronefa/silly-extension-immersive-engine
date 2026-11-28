import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSt } from './helpers';

/**
 * Phase 5 (W1) check in a real SillyTavern, against the stub model: before each reply a small hidden call tags the
 * player's line, the rules resolve it, and the narrator is told the outcome once. A haggle opens the talk strip
 * (words only), a swipe keeps the same outcome without a new call, and a climb lands in Backstage with its factors.
 */
const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

type W = {
  scene: { present: string[] };
  mechanics: {
    social: { encounter: { game: string; haggle: { counter: number } | null } | null; profiles: Record<string, { wants: string[] }> };
    outcomes: { kind: string; what: string; grade: string; factors: string[] }[];
  };
};
type App = { idle(): Promise<void>; world: { value: unknown } };
type Log = { decider: number; main: { market?: number; outcome: string | null }[] };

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

test('the rules resolve a haggle and a climb before the narrator writes', async ({ page }) => {
  test.setTimeout(Number(process.env.IEE_TEST_TIMEOUT ?? 5 * 60_000));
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
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(1);
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });

  await send(page, 'I walk to the stalls. market 0', 3);
  let w = await world(page);
  expect(w.scene.present.length).toBe(1);
  await expect(page.getByTestId('iee-talk')).toHaveCount(0);

  // The haggle: the engine opens it, Tam's profile is made, the narrator hears the asking price.
  await send(page, 'How much for that lantern? market 1', 5);
  w = await world(page);
  expect(w.mechanics.social.encounter?.game).toBe('haggle');
  expect(w.mechanics.social.encounter?.haggle?.counter).toBe(20);
  expect(Object.values(w.mechanics.social.profiles)[0]?.wants).toContain('steady customers');
  let log = await stubLog();
  expect(log.main.find((m) => m.market === 1)?.outcome).toMatch(/haggling with Tam begins; they ask 20 silver/);
  // The talk strip: words only (no meters without Insight), the price on the table.
  const strip = page.getByTestId('iee-talk');
  await expect(strip).toBeVisible();
  await expect(strip).toContainText('Haggling with Tam');
  await expect(page.getByTestId('iee-talk-price')).toHaveText('Asking 20 silver');
  await strip.locator('summary').click();
  await expect(page.getByTestId('iee-talk-meters')).toHaveCount(0);
  await page.getByTestId('iee-chip-flattery').click();
  await expect(page.getByTestId('iee-chip-flattery')).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: 'test-results/talk-strip.png' });
  await strip.locator('summary').click();

  // An offer: the engine plays the line. The narrator gets the result once.
  await send(page, 'I can give you fourteen. market 2', 7);
  log = await stubLog();
  const offer = log.main.filter((m) => m.market === 2).at(-1)?.outcome ?? '';
  expect(offer).toMatch(/ENGINE \(social, haggle with Tam\)/);
  const decided = log.decider;
  const before = await world(page);

  // Swipe the reply: same outcome told again, no new decider call, same talk state after.
  await page.locator('#chat .last_mes .swipe_right').click();
  await expect.poll(async () => (await stubLog()).main.filter((m) => m.market === 2).length, { timeout: 30_000 }).toBe(2);
  await expect(page.locator('#chat .last_mes .mes_text')).not.toHaveText('...', { timeout: 30_000 });
  log = await stubLog();
  expect(log.decider).toBe(decided);
  expect(log.main.filter((m) => m.market === 2).at(-1)?.outcome).toBe(offer);
  const after = await world(page);
  expect(after.mechanics.social.encounter?.haggle?.counter ?? null).toBe(before.mechanics.social.encounter?.haggle?.counter ?? null);
  expect(after.mechanics.outcomes.length).toBe(before.mechanics.outcomes.length);

  // Walk away from the talk (once the swipe's re-read has settled).
  await world(page);
  if (after.mechanics.social.encounter) {
    await strip.locator('summary').click();
    await page.getByTestId('iee-talk-leave').click();
    await expect(page.getByTestId('iee-talk')).toHaveCount(0);
  }

  // A climb: a graded check, recorded with its factors, shown in Backstage.
  await send(page, 'I climb the warehouse wall. market 3', 9);
  w = await world(page);
  const climb = w.mechanics.outcomes.at(-1)!;
  expect(climb.kind).toBe('check');
  expect(climb.factors.join(' ')).toContain('wet stones');
  log = await stubLog();
  expect(log.main.filter((m) => m.market === 3).at(-1)?.outcome).toMatch(/ENGINE RESULT for the player's attempt \(climb the warehouse wall\)/);
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { updateSettings(f: (s: { backstage: boolean }) => unknown): void } } }).ImmersiveEngine.app.updateSettings((s) => ({ ...s, backstage: true })));
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-backstage').click();
  await page.getByText(/Rolls and outcomes/).click();
  await expect(page.getByTestId('iee-outcomes')).toContainText('climb the warehouse wall');
  await page.screenshot({ path: 'test-results/backstage-outcomes.png' });

  expect(errors).toEqual([]);
});
