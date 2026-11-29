import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSt } from './helpers';

/**
 * Phase 9 (W5) check in a real SillyTavern, against the stub model (`life N` lines): the story gives the player a
 * lodging and work at the Crooked Mug; the Life screen shows the home, the job and the mood; the player keeps a
 * suggested routine, writes to Tobin, lets a day of routine pass (a shift is worked, wages build up, the letter
 * arrives), reads the town and its notice board, and a reload keeps it all.
 */
type Job = { id: string; title: string; status: string; shifts: number; owedSg: number; readySg: number };
type W = {
  clock: { seconds: number };
  life: { home: { name: string; tenure: string } | null; jobs: Record<string, Job>; routine: { on: boolean; slots: unknown[] }; letters: Record<string, { state: string; to: { name: string } }>; ambitions: Record<string, { text: string }> };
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

async function openLife(page: Page) {
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-life').click();
}

test('a lodging and a job from the story, a routine day, a letter on its way, and the town', async ({ page }) => {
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

  await send(page, 'I look around. life 0', 3);
  await send(page, 'Could I lodge and work here? life 1', 5);
  let w = await world(page);
  expect(w.life.home).toMatchObject({ name: 'The Crooked Mug', tenure: 'lodging' });
  const job = Object.values(w.life.jobs)[0]!;
  expect(job).toMatchObject({ title: 'serving girl', status: 'employed' });

  // Home and work.
  await openLife(page);
  await page.getByTestId('iee-life-tab-home').click();
  await expect(page.getByTestId('iee-life-home')).toContainText('The Crooked Mug');
  await expect(page.getByTestId('iee-life-job')).toContainText('serving girl for Mira');
  await page.screenshot({ path: 'test-results/life-home.png' });

  // Today: the mood, and a suggested routine kept.
  await page.getByTestId('iee-life-tab-today').click();
  await expect(page.getByTestId('iee-life-mood')).toContainText('glad to have a roof and work');
  await page.getByTestId('iee-life-routine-suggest').click();
  await page.getByTestId('iee-life-routine-save').click();
  w = await world(page);
  expect(w.life.routine.on).toBe(true);
  await page.screenshot({ path: 'test-results/life-today.png' });

  // A letter to Tobin, who has gone up the north road.
  await page.getByTestId('iee-life-tab-letters').click();
  await page.getByTestId('iee-life-letter-to').selectOption({ label: 'Tobin' });
  await page.getByTestId('iee-life-letter-text').fill('Dear Tobin, I have work at the Mug now. Write when you reach Velmar.');
  await page.getByTestId('iee-life-letter-send').click();
  await expect(page.getByTestId('iee-life-sent')).toContainText('To Tobin');
  w = await world(page);
  const letter = Object.values(w.life.letters)[0]!;
  expect(letter).toMatchObject({ state: 'travelling', to: { name: 'Tobin' } });
  await page.screenshot({ path: 'test-results/life-letters.png' });

  // A day of routine: a shift is worked and the letter gets there.
  await page.getByTestId('iee-life-tab-today').click();
  const start = w.clock.seconds;
  await page.getByTestId('iee-life-day').click();
  await expect.poll(async () => (await world(page)).clock.seconds, { timeout: 20_000 }).toBeGreaterThan(start + 12 * 3600);
  w = await world(page);
  const worked = w.life.jobs[job.id]!;
  expect(worked.shifts).toBeGreaterThan(0);
  expect(worked.owedSg + worked.readySg).toBeGreaterThan(0);
  expect(Object.values(w.life.letters)[0]!.state).not.toBe('travelling');

  // The town: its rhythm, customs and the notice board.
  await page.getByTestId('iee-life-tab-town').click();
  await expect(page.getByTestId('iee-life-town')).toBeVisible();
  await expect(page.getByTestId('iee-life-board')).toBeVisible();
  await page.screenshot({ path: 'test-results/life-town.png' });

  // Goals.
  await page.getByTestId('iee-life-tab-people').click();
  await expect(page.getByTestId('iee-life-goals')).toContainText('to save enough for a cottage');
  await page.getByTestId('iee-life-goal').fill('learn to read');
  await page.getByTestId('iee-life-goal-add').click();
  await expect(page.getByTestId('iee-life-goals')).toContainText('learn to read');
  await page.screenshot({ path: 'test-results/life-people.png' });
  await page.getByTestId('iee-sheet-close').click();

  // The narrator hears of the life on the next reply.
  await send(page, 'I start my shift. life 2', 7);

  // A reload keeps it all.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { flush(): Promise<void> } } }).ImmersiveEngine.app.flush());
  const before = await world(page);
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(async () => (await world(page))?.life.jobs[job.id]?.shifts ?? null, { timeout: 20_000 }).toBe(before.life.jobs[job.id]!.shifts);
  w = await world(page);
  expect(w).toEqual(before);

  expect(errors).toEqual([]);
});
