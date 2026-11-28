import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSt } from './helpers';
import { PEOPLE_TURNS } from './stub-llm.mjs';

/**
 * Phase 3 exit check in a real SillyTavern, against the stub model: Mira, met on day 1, remembers on day 10 what
 * she saw (a silver ring, a promise) and not what she could not see (a dagger hidden while she was in the kitchen);
 * once promoted she gets a lorebook entry in the chat's own lorebook without anyone touching anything; replies are
 * drawn as narrator prose plus speaker bubbles, and her portrait opens the People card.
 */
const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

type W = {
  clock: { seconds: number };
  body: { status: string };
  npcs: Record<string, { name: string; importance: string; firstSeen: number }>;
  people: { minds: Record<string, { episodes: { text: string }[]; offscreen: { text: string }[] }> };
};
type App = {
  idle(): Promise<void>;
  loreIdle(): Promise<void>;
  world: { value: unknown };
  promptText(): string;
  lorePromptText(): string;
  flush(): Promise<void>;
};

const world = (page: Page) =>
  page.evaluate(async () => {
    const a = (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app;
    await a.idle();
    return structuredClone(a.world.value) as W;
  });
const prompt = (page: Page) => page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app.promptText());
const chatLength = (page: Page) => page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { chat: unknown[] } } }).SillyTavern.getContext().chat.length);

async function send(page: Page, text: string, expectLength: number) {
  await page.locator('#send_textarea').fill(text);
  await page.locator('#send_but').click();
  await expect.poll(() => chatLength(page), { timeout: 30_000 }).toBe(expectLength);
  await expect(page.locator('#chat .last_mes .mes_text')).not.toHaveText('...', { timeout: 30_000 });
}

async function openTile(page: Page, tile: string) {
  await page.getByTestId('iee-menu').click();
  await page.getByTestId(`iee-tile-${tile}`).click();
  await expect(page.getByTestId('iee-sheet')).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test('day 1 to day 10: subjective memory, a lorebook entry on promotion, and the chat view', async ({ page }) => {
  test.setTimeout(Number(process.env.IEE_TEST_TIMEOUT ?? 10 * 60_000));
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
  const chatId = await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { getCurrentChatId(): string } } }).SillyTavern.getContext().getCurrentChatId());

  // Day 1 at the inn: the ring, the dagger (while Mira is away), the promise.
  for (let n = 0; n < 3; n++) await send(page, `people ${n}`, 1 + 2 * (n + 1));
  let w = await world(page);
  const miraId = Object.keys(w.npcs).find((id) => w.npcs[id]!.name === 'Mira')!;
  expect(w.npcs[miraId]!.importance).toBe('important');
  const memories = w.people.minds[miraId]!.episodes.map((e) => e.text).join(' | ');
  expect(memories).toMatch(/silver ring/);
  expect(memories).toMatch(/promised to bring news of her brother/);
  expect(memories).not.toMatch(/dagger/);

  // The chat view: Mira's tagged line is a bubble with her silhouette; the narration has no bubble.
  const first = page.locator('#chat .mes[mesid="2"]');
  await expect(first.locator('.iee-cv-line[data-speaker="Mira"]')).toBeVisible();
  await expect(first.locator('.iee-cv-line .iee-cv-emo').first()).toContainText('friendly');
  await expect(first.locator('.iee-cv-narr').first()).toContainText('takes your silver ring');
  await expect(first.locator('.mes_text')).toBeHidden();
  await first.getByTestId('iee-cv-raw').click();
  await expect(first.locator('.mes_text')).toBeVisible();
  await expect(first.locator('.mes_text')).toContainText('[Mira|friendly]');
  await first.getByTestId('iee-cv-raw').click();
  await expect(first.locator('.mes_text')).toBeHidden();
  // Her portrait opens the People card.
  await first.locator('.iee-cv-face').first().click();
  await expect(page.getByTestId('iee-pcard')).toContainText('Mira');
  await page.screenshot({ path: 'test-results/people-card.png' });
  await page.getByTestId('iee-pcard').locator('button[aria-label="Close"]').click();

  // The lorebook agent made her entry by itself, in this chat's own NPCs book.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app.loreIdle());
  const book = `IE · ${chatId.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)} · NPCs`;
  const entry = await page.evaluate(async (name) => {
    const ctx = (window as unknown as { SillyTavern: { getContext(): { loadWorldInfo(n: string): Promise<{ entries: Record<string, { comment: string; content: string }> } | null> } } }).SillyTavern.getContext();
    const data = await ctx.loadWorldInfo(name);
    return data ? Object.values(data.entries) : null;
  }, book);
  expect(entry, `book ${book}`).not.toBeNull();
  expect(entry!.map((e) => e.comment)).toEqual(['Mira']);
  expect(entry![0]!.content).toMatch(/\[NPC\] Mira/);
  expect(entry![0]!.content).toMatch(/Secrets \(narrator only; never reveal\)\nreports strangers/);
  expect(entry![0]!.content).not.toMatch(/princess/);
  // The book is a real SillyTavern lorebook: it shows up in the World Info list.
  const listed = await page.evaluate(async (name) => {
    const r = await fetch('/api/settings/get', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(window as unknown as { SillyTavern: { getContext(): { getRequestHeaders(): Record<string, string> } } }).SillyTavern.getContext().getRequestHeaders() }, body: '{}' });
    return ((await r.json()) as { world_names: string[] }).world_names.includes(name);
  }, book);
  expect(listed).toBe(true);

  // Nine days on the road.
  for (let n = 3; n < PEOPLE_TURNS - 1; n++) {
    await send(page, `people ${n}`, 1 + 2 * (n + 1));
    if (n % 12 === 0) expect((await world(page)).body.status, `alive after people ${n}`).not.toBe('dead');
  }
  w = await world(page);
  expect(w.people.minds[miraId]!.offscreen.length).toBeGreaterThan(3);

  // Day 10: back at the inn. Mira remembers the ring and the promise, never the dagger.
  const last = PEOPLE_TURNS - 1;
  await send(page, `people ${last}`, 1 + 2 * (last + 1));
  w = await world(page);
  expect((w.clock.seconds - w.npcs[miraId]!.firstSeen) / 86400).toBeGreaterThan(9);
  const state = await prompt(page);
  expect(state).toMatch(/Since .+ last saw Mira \(\d+ days ago\): Asked every traveller about the north road/);
  expect(state).toMatch(/\[Mind of Mira; narrator only:\]/);
  expect(state).toMatch(/silver ring/);
  expect(state).toMatch(/Open promise: .+ to Mira: bring news of her brother/);
  expect(state).not.toMatch(/dagger/);
  expect(await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app.lorePromptText())).toMatch(/\[NPC\] Mira/);
  // The untagged line is still her bubble: the extraction named the speaker.
  const back = page.locator('#chat .last_mes');
  await expect(back.locator('.iee-cv-line[data-speaker="Mira"]')).toContainText('You came back');
  await expect(back.locator('.iee-cv-line--say .iee-cv-emo')).toContainText('stunned');
  await page.screenshot({ path: 'test-results/people-day10.png' });

  // The People sheet lists her; Backstage shows her mind and the lorebook log.
  await openTile(page, 'people');
  await expect(page.getByTestId('iee-people')).toContainText('Mira');
  await page.getByTestId('iee-sheet-close').click();
  await openTile(page, 'backstage');
  await page.getByTestId('iee-minds').locator('summary').first().click();
  await expect(page.getByTestId('iee-minds')).toContainText('Mira · important');
  await page.screenshot({ path: 'test-results/people-backstage.png' });
  await page.getByTestId('iee-sheet-close').click();

  // The page never scrolls sideways on a phone.
  const overflow = await page.evaluate(() => document.querySelector('#chat')!.scrollWidth - document.querySelector('#chat')!.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  // Reload: memories and the lorebook entry come back.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app.flush());
  const before = await world(page);
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect.poll(async () => (await world(page)).clock.seconds, { timeout: 20_000 }).toBe(before.clock.seconds);
  expect(await world(page)).toEqual(before);
  await expect(page.locator('#chat .last_mes .iee-cv-line[data-speaker="Mira"]')).toBeVisible({ timeout: 10_000 });
  expect(errors).toEqual([]);
});
