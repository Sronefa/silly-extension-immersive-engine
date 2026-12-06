import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openApp, startNewChat } from './helpers';

/** Phase 0 exit check on the app: worlds stay apart across chats and load again after a reload. */

async function hud(page: Page) {
  const strip = page.getByTestId('iee-hud');
  await expect(strip).toBeVisible({ timeout: 20_000 });
  await expect(strip).toHaveAttribute('data-status', 'ready');
  return strip;
}

async function details(page: Page) {
  if (!(await page.getByTestId('iee-hud-panel').isVisible())) await page.getByTestId('iee-hud-strip').click();
  return {
    worldId: (await page.getByTestId('iee-world-id').textContent())?.trim(),
    outcome: (await page.getByTestId('iee-load-outcome').textContent())?.trim(),
    // After the engine is idle, so a reply still being read (a new chat's greeting) is counted.
    clock: await page.evaluate(async () => {
      const app = (window as unknown as { ImmersiveEngine: { app: { idle(): Promise<void>; world: { value: { clock: { seconds: number } } | null } } } }).ImmersiveEngine.app;
      await app.idle();
      return app.world.value?.clock.seconds;
    }),
  };
}

async function chatId(page: Page) {
  return page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { getCurrentChatId(): string } } }).SillyTavern.getContext().getCurrentChatId());
}

test('shows the HUD, keeps worlds apart across chat switches, and survives a reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Immersive Engine')) errors.push(m.text());
  });
  await openApp(page);

  // Open the last chat (or a new one).
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await hud(page);
  const chatA = await chatId(page);
  const a = await details(page);
  expect(a.worldId).toMatch(/^[a-z0-9]{16}$/);

  // Move the engine clock one hour and save.
  await page.evaluate(async () => {
    const app = (window as unknown as { ImmersiveEngine: { app: { dispatch(p: unknown[], m: unknown): void; flush(): Promise<void> } } }).ImmersiveEngine.app;
    app.dispatch([{ type: 'clock.advance', payload: { seconds: 3600 } }], { source: 'engine' });
    await app.flush();
  });
  const startClock = a.clock!;
  await expect.poll(async () => (await details(page)).clock).toBe(startClock + 3600);

  // Start a second chat with the same character: it gets its own fresh world.
  await startNewChat(page);
  await expect.poll(() => chatId(page), { timeout: 15_000 }).not.toBe(chatA);
  await hud(page);
  const b = await details(page);
  expect(b.worldId).not.toBe(a.worldId);
  expect(b.outcome).toBe('new');
  expect(b.clock).toBeLessThan(startClock + 3600);

  // Switch back: chat A still has its world and its clock.
  await page.evaluate((file) => (window as unknown as { SillyTavern: { getContext(): { openCharacterChat(f: string): Promise<void> } } }).SillyTavern.getContext().openCharacterChat(file), chatA);
  await expect.poll(() => chatId(page)).toBe(chatA);
  await hud(page);
  const a2 = await details(page);
  expect(a2).toMatchObject({ worldId: a.worldId, outcome: 'loaded', clock: startClock + 3600 });

  // Reload the page and continue (the last chat is chat A): the world loads from storage.
  await openApp(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect.poll(() => chatId(page), { timeout: 20_000 }).toBe(chatA);
  await hud(page);
  const a3 = await details(page);
  expect(a3).toMatchObject({ worldId: a.worldId, outcome: 'loaded', clock: startClock + 3600 });

  await page.screenshot({ path: 'test-results/hud-phone.png' });
  expect(errors).toEqual([]);
});
