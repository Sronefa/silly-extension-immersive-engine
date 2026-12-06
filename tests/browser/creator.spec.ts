import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp } from './helpers';

/**
 * Phase 4 exit check in a real SillyTavern, against the stub model and a stub AUTOMATIC1111 image server: a chat
 * that already has a story starts a new chat from the creator, with a locked portrait, a filled tracker, a
 * lorebook entry and an opening scene; the studio paints an NPC from a saved visual profile and the chat view
 * shows the faces.
 */
const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

type W = {
  character: { created: boolean; draft: { name: string } | null };
  player: { name: string; placeId: string | null };
  places: Record<string, { name: string }>;
  npcs: Record<string, { name: string; secret: string }>;
  body: { race: string };
  scene: { present: string[] };
  items: Record<string, { restraint?: { kind: string } }>;
};
type App = {
  idle(): Promise<void>;
  loreIdle(): Promise<void>;
  world: { value: unknown };
  promptText(): string;
  media: { faceOf(s: string, e?: string): string | null; current(s: string): { apose?: string; portrait?: string } };
};
type Log = { creator: Record<string, number>; images: { prompt: string; negative: string; width: number; height: number }[]; extraction: number };

const world = (page: Page) =>
  page.evaluate(async () => {
    const a = (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app;
    await a.idle();
    return structuredClone(a.world.value) as W;
  });
const stubLog = async () => (await (await fetch(`${STUB}/stub/log`)).json()) as Log;
const ctxEval = <T,>(page: Page, fn: string) => page.evaluate((src) => new Function('ctx', `return (${src})(ctx)`)((window as unknown as { SillyTavern: { getContext(): unknown } }).SillyTavern.getContext()) as T, fn);
const chatLength = (page: Page) => ctxEval<number>(page, '(c) => c.chat.length');
const chatId = (page: Page) => ctxEval<string>(page, '(c) => c.getCurrentChatId()');

async function step(page: Page, id: string) {
  await page.getByTestId('iee-cr-steps').locator(`[data-id="${id}"]`).click();
  await expect(page.getByTestId(`iee-cr-step-${id}`)).toBeVisible();
}

test('a new chat starts from the creator with a locked portrait, a filled tracker, a lorebook entry and an opening scene', async ({ page }) => {
  test.setTimeout(Number(process.env.IEE_TEST_TIMEOUT ?? 5 * 60_000));
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Immersive Engine')) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });
  await openApp(page);
  await ctxEval(page, '(c) => c.selectCharacterById(0)');
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  // An old story in this chat, so the creator offers a new chat.
  await page.locator('#send_textarea').fill('Hello there.');
  await page.locator('#send_but').click();
  await expect.poll(() => chatLength(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
  const oldChat = await chatId(page);

  // Open the creator from the drawer.
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-creator').click();
  await expect(page.getByTestId('iee-cr-steps')).toBeVisible();
  await page.getByTestId('iee-cr-reset').click();
  await page.getByTestId('iee-cr-concept').fill('A wood elf archer sold into slavery who hides a noble birth');
  await page.screenshot({ path: 'test-results/creator-mode.png' });

  // Origin: the AI suggests a preset from the idea.
  await page.getByTestId('iee-cr-next').click();
  await expect(page.getByTestId('iee-cr-step-origin')).toBeVisible();
  await page.getByTestId('iee-cr-suggest').click();
  await expect(page.getByTestId('iee-cr-presets').locator('[data-id="wood-elf"]')).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
  await page.getByTestId('iee-cr-sex').locator('[data-id="female"]').click();

  // Body: words, not numbers.
  await step(page, 'body');
  await expect(page.getByTestId('iee-cr-body-sum')).toContainText('elf');
  await page.screenshot({ path: 'test-results/creator-body.png' });

  // Look: live words and the prompt; the AI adds details.
  await step(page, 'look');
  await expect(page.getByTestId('iee-cr-lookwords')).toContainText('ears');
  await page.getByTestId('iee-cr-haircolor').locator('[data-id="auburn"], [data-id="red"]').first().click();
  await page.getByTestId('iee-cr-details').click();
  await expect(page.getByTestId('iee-cr-lookwords')).toContainText('freckles', { timeout: 20_000 });
  await page.screenshot({ path: 'test-results/creator-look.png' });

  // Start: caged for sale, chained, vigilant guards.
  await step(page, 'start');
  await page.getByTestId('iee-cr-startcats').locator('[data-id="captivity"]').click();
  await page.getByTestId('iee-cr-starts').locator('[data-id="caged-for-sale"]').click();
  await page.getByTestId('iee-cr-knob-restraints').locator('[data-id="chained"]').click();
  await page.getByTestId('iee-cr-knob-guards').locator('[data-id="vigilant"]').click();
  await expect(page.getByTestId('iee-cr-startdetail')).toContainText('Caged');
  await page.screenshot({ path: 'test-results/creator-start.png' });

  // Esoteric: a secret the narrator knows and the character hides.
  await step(page, 'esoteric');
  await page.getByTestId('iee-cr-eso-secret').locator('input').fill('is the runaway heir of House Corvane');

  // Review: name, paint, lock, begin in a new chat.
  await step(page, 'review');
  await page.getByTestId('iee-cr-name').fill('Lysa');
  await page.getByTestId('iee-cr-paint').click();
  await expect(page.getByTestId('iee-cr-portrait-img')).toBeVisible({ timeout: 30_000 });
  let log = await stubLog();
  expect(log.images[0]!.prompt).toMatch(/1girl/);
  expect(log.images[0]!.prompt).toMatch(/pointy ears|elf/);
  expect(log.images[0]!.negative).toMatch(/lowres/);
  await page.getByTestId('iee-cr-lock').check();
  await expect(page.getByTestId('iee-cr-newchat')).toBeChecked();
  await expect(page.getByTestId('iee-cr-problems')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/creator-review.png' });
  await page.getByTestId('iee-cr-begin').click();

  // A new chat, the creator closed, the world written.
  await expect.poll(() => chatId(page), { timeout: 30_000 }).not.toBe(oldChat);
  await expect(page.getByTestId('iee-cr-steps')).toBeHidden({ timeout: 60_000 });
  const newChat = await chatId(page);
  let w = await world(page);
  expect(w.character.created).toBe(true);
  expect(w.player.name).toBe('Lysa');
  expect(w.body.race).toBe('elf');
  expect(w.places[w.player.placeId!]!.name).toBe('the slave pens');
  const dorran = Object.entries(w.npcs).find(([, n]) => n.name === 'Dorran Vex');
  expect(dorran).toBeDefined();
  expect(w.scene.present).toContain(dorran![0]);
  expect(Object.values(w.items).some((i) => i.restraint)).toBe(true);
  // The opening scene is the narrator's first reply in the new chat, drawn by the chat view.
  await expect.poll(() => chatLength(page), { timeout: 30_000 }).toBe(2);
  const opening = page.locator('#chat .mes[mesid="1"]');
  await expect(opening.locator('.iee-cv-narr').first()).toContainText('Cold iron bars');
  await expect(opening.locator('.iee-cv-line[data-speaker="Dorran Vex"]')).toBeVisible();
  await expect(opening.locator('.iee-cv-face__dot')).toBeVisible();
  log = await stubLog();
  expect(log.creator.cast).toBe(1);
  expect(log.creator.opening).toBe(1);
  // The narrator knows who the character is, including the hidden secret.
  const state = await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app.promptText());
  expect(state).toMatch(/Looks: Lysa is/);
  expect(state).toMatch(/runaway heir/);
  // The HUD reads the new world.
  await expect(page.getByTestId('iee-place')).toContainText('slave pens');
  await page.screenshot({ path: 'test-results/creator-opening.png' });

  // The lorebook: Lysa's own entry, in the new chat's book.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app.loreIdle());
  const book = `IE · ${newChat.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)} · NPCs`;
  const entries = await page.evaluate(async (name) => {
    const ctx = (window as unknown as { SillyTavern: { getContext(): { loadWorldInfo(n: string): Promise<{ entries: Record<string, { comment: string; content: string }> } | null> } } }).SillyTavern.getContext();
    const data = await ctx.loadWorldInfo(name);
    return data ? Object.values(data.entries) : null;
  }, book);
  expect(entries, `book ${book}`).not.toBeNull();
  expect(entries!.map((e) => e.comment)).toContain('Lysa');
  expect(entries!.find((e) => e.comment === 'Lysa')!.content).toMatch(/## Appearance\nLysa is a wood elf woman/);

  // The locked portrait is in the new world's album, and the A-pose was painted in the background.
  const faces = () => page.evaluate(() => {
    const a = (window as unknown as { ImmersiveEngine: { app: App } }).ImmersiveEngine.app;
    return { player: a.media.faceOf('player'), apose: a.media.current('player').apose ?? null };
  });
  expect((await faces()).player).toMatch(/^data:image|\/images\//);
  await expect.poll(async () => (await faces()).apose, { timeout: 30_000 }).not.toBeNull();
  log = await stubLog();
  expect(log.images.some((i) => /a-pose/.test(i.prompt))).toBe(true);

  // The studio paints Dorran from a saved visual profile; his face replaces the silhouette in the chat.
  await page.getByTestId('iee-menu').click();
  await page.getByTestId('iee-tile-studio').click();
  await page.getByTestId('iee-studio-subjects').locator(`[data-id="${dorran![0]}"]`).click();
  await page.getByTestId('iee-studio-paint').click();
  await expect(page.getByTestId('iee-studio-current').locator('img')).toBeVisible({ timeout: 30_000 });
  log = await stubLog();
  expect(log.creator.look).toBe(1);
  expect(log.images.at(-1)!.prompt).toMatch(/1boy, lean, rings/);
  await page.screenshot({ path: 'test-results/studio.png' });
  await page.getByTestId('iee-sheet-close').click();
  await expect(opening.locator('.iee-cv-line[data-speaker="Dorran Vex"] .iee-cv-face img')).toBeVisible({ timeout: 10_000 });
  await expect(opening.locator('.iee-cv-face__dot')).toHaveCount(0);

  // Reload: the world and the album come back.
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: App & { flush(): Promise<void> } } }).ImmersiveEngine.app.flush());
  await openApp(page);
  await ctxEval(page, '(c) => c.selectCharacterById(0)');
  await expect.poll(() => chatId(page), { timeout: 20_000 }).toBe(newChat);
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  w = await world(page);
  expect(w.character.draft!.name).toBe('Lysa');
  expect((await faces()).player).toMatch(/^data:image|\/images\//);
  await expect(page.locator('#chat .mes[mesid="1"] .iee-cv-line[data-speaker="Dorran Vex"] .iee-cv-face img')).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});
