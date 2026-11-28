import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSt } from './helpers';

/**
 * Phase 8 (W4) check in a real SillyTavern, against the stub model (`story N` lines): Mira asks the player to find her
 * brother and a thread opens; the Threads screen shows it under way with its deadline in words; the player turns the
 * director up in the Director tab; a night passes and the director lets a grounded event through (and refuses one
 * with no cause); the narrator is told it on the next reply; the thread gains a lead, is closed, and sits in the
 * chronicle with its epilogue; the Backstage director log shows the cause chain behind its spoiler guard.
 */
const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

type Thread = { id: string; title: string; status: string; leads: { text: string }[]; epilogue: string; giver: { name: string } | null };
type W = {
  threads: { list: Record<string, Thread> };
  director: { config: { frequency: number; preset: string }; beats: { kind: string; text: string; cause: string[]; told: boolean }[]; log: { kind: string; text: string }[] };
};
type App = { idle(): Promise<void>; world: { value: unknown } };
type Log = { director: number; main: { story?: number; director: string | null }[] };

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

async function openThreads(page: Page) {
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-threads').click();
}

test('a thread taken up, the director pushing it through the world, and a light closing', async ({ page }) => {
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

  // Mira asks: a thread opens.
  await send(page, 'What troubles you, Mira? story 0', 3);
  let w = await world(page);
  const t = Object.values(w.threads.list)[0]!;
  expect(t).toMatchObject({ title: "Mira's missing brother", status: 'active' });
  expect(t.giver?.name).toBe('Mira');

  // The Threads screen: under way, with the deadline in words.
  await openThreads(page);
  const card = page.getByTestId('iee-thread').first();
  await expect(card).toContainText("Mira's missing brother");
  await expect(page.getByTestId('iee-thread-deadline')).toContainText(/in (9|10) days \(the search parties stop\)/);
  await page.screenshot({ path: 'test-results/threads-sheet.png' });

  // Turn the director up: Wild, and things happen all the time.
  await page.getByTestId('iee-threads-tab-director').click();
  await page.getByTestId('iee-director-preset-wild').click();
  await page.getByTestId('iee-director-frequency').fill('100');
  await page.getByTestId('iee-director-never').fill('spiders');
  await page.screenshot({ path: 'test-results/director-settings.png' });
  await page.getByTestId('iee-director-save').click();
  w = await world(page);
  expect(w.director.config).toMatchObject({ preset: 'wild', frequency: 1 });
  await page.getByTestId('iee-sheet-close').click();

  // A night passes; the director weighs the world once and lets the grounded event through.
  await send(page, 'I sleep until morning. story 1', 5);
  await expect.poll(async () => (await stubLog()).director, { timeout: 20_000 }).toBe(1);
  w = await world(page);
  const beat = w.director.beats.find((b) => b.kind === 'event')!;
  expect(beat.text).toMatch(/A carter from the north road/);
  expect(beat.cause.join(' ')).toMatch(/Mira's missing brother/);
  expect(w.director.log.some((l) => l.kind === 'refused' && /meteor/.test(l.text))).toBe(true);

  // The narrator is told it with the next reply, and the thread gains a lead.
  await send(page, 'I go down for breakfast. story 2', 7);
  const told = (await stubLog()).main.filter((m) => m.story === 2).at(-1)?.director ?? '';
  expect(told).toMatch(/\[Director: let this happen in this reply.*A carter from the north road/);
  w = await world(page);
  expect(w.director.beats.find((b) => b.text === beat.text)!.told).toBe(true);
  expect(w.threads.list[t.id]!.leads[0]!.text).toBe('Ask at the caravan yard in Harrowford');
  await openThreads(page);
  await expect(page.getByTestId('iee-thread-leads')).toContainText('Ask at the caravan yard');
  await page.getByTestId('iee-sheet-close').click();

  // It ends lightly, and goes into the chronicle.
  await send(page, 'I bring Tobin home. story 3', 9);
  w = await world(page);
  expect(w.threads.list[t.id]).toMatchObject({ status: 'done', epilogue: 'Tobin came home thin but alive.' });
  await openThreads(page);
  await expect(page.getByTestId('iee-thread')).toHaveCount(0);
  await page.getByTestId('iee-threads-tab-chronicle').click();
  await expect(page.getByTestId('iee-chronicle-epilogue')).toHaveText('Tobin came home thin but alive.');
  await page.screenshot({ path: 'test-results/threads-chronicle.png' });
  await page.getByTestId('iee-sheet-close').click();

  // Backstage: the director's log behind its spoiler guard.
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-backstage').click();
  const dir = page.getByTestId('iee-backstage-director');
  await dir.locator('summary').click();
  await expect(page.getByTestId('iee-director-log')).toHaveCount(0);
  await page.getByTestId('iee-director-spoilers').click();
  await expect(page.getByTestId('iee-director-log')).toContainText('A carter from the north road');
  await expect(page.getByTestId('iee-director-log')).toContainText('because:');
  await dir.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/backstage-director.png' });

  // A reload keeps it all.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { flush(): Promise<void> } } }).ImmersiveEngine.app.flush());
  const before = await world(page);
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(async () => (await world(page))?.threads.list[t.id]?.status ?? null, { timeout: 20_000 }).toBe('done');
  w = await world(page);
  expect(w).toEqual(before);
  expect(w.threads.list[t.id]!.status).toBe('done');
  expect(w.director.config.preset).toBe('wild');

  expect(errors).toEqual([]);
});
