import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Phase 0 exit check against a real SillyTavern (default http://127.0.0.1:8000).
 * The extension must already be installed, or set IEE_GIT_URL (and IEE_GIT_BRANCH) to install it
 * through SillyTavern's own Git installer first, exactly like a user would.
 */
const ST_URL = process.env.ST_URL ?? 'http://127.0.0.1:8000';
const GIT_URL = process.env.IEE_GIT_URL;
const GIT_BRANCH = process.env.IEE_GIT_BRANCH;

test.describe.configure({ mode: 'serial' });

async function openSt(page: Page, { waitForEngine = true } = {}) {
  // Sandboxed test machines have no internet; SillyTavern's AI Horde status check would then fail its startup.
  await page.route('**/api/horde/**', (r) => r.fulfill({ json: r.request().url().includes('models') ? [] : {} }));
  await page.goto(ST_URL);
  await page.waitForFunction(() => typeof (window as { SillyTavern?: unknown }).SillyTavern !== 'undefined');
  // A fresh SillyTavern asks for a persona name once and holds its startup until it is saved.
  // The extension boots on APP_READY, after which ImmersiveEngine.app exists.
  const onboarding = page.locator('dialog:has-text("Your Persona")').getByText('Save', { exact: true });
  const booted = () =>
    page.evaluate((engine) => {
      const w = window as { ImmersiveEngine?: { app?: unknown }; SillyTavern?: { getContext(): { eventSource: { autoFireLastArgs: Map<string, unknown> } } } };
      return engine ? !!w.ImmersiveEngine?.app : !!w.SillyTavern?.getContext().eventSource.autoFireLastArgs.has('app_ready');
    }, waitForEngine);
  await expect
    .poll(
      async () => {
        if (await onboarding.isVisible().catch(() => false)) await onboarding.click();
        return booted();
      },
      { timeout: 30_000 },
    )
    .toBe(true);
}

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
    clock: (await page.getByTestId('iee-clock').textContent())?.trim(),
  };
}

async function chatId(page: Page) {
  return page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { getCurrentChatId(): string } } }).SillyTavern.getContext().getCurrentChatId());
}

test('installs from Git through SillyTavern', async ({ page }) => {
  test.skip(!GIT_URL, 'IEE_GIT_URL not set; assuming the extension is already installed');
  await openSt(page, { waitForEngine: false });
  const status = await page.evaluate(
    async ({ url, branch }) => {
      const ctx = (window as unknown as { SillyTavern: { getContext(): { getRequestHeaders(): Record<string, string> } } }).SillyTavern.getContext();
      const res = await fetch('/api/extensions/install', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ url, branch }) });
      return { code: res.status, text: await res.text() };
    },
    { url: GIT_URL!, branch: GIT_BRANCH },
  );
  expect(status.code, status.text).toBe(200);
});

test('shows the HUD, keeps worlds apart across chat switches, and survives a reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Immersive Engine')) errors.push(m.text());
  });
  await openSt(page);

  // Open the bundled default character's chat.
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
  await expect(page.getByTestId('iee-clock')).toHaveText('Day 1 · 01:00');

  // Start a second chat with the same character: it gets its own fresh world.
  await page.locator('#options_button').click();
  await page.locator('#option_start_new_chat').click();
  await page.locator('dialog[open] .popup-button-ok').click();
  await expect.poll(() => chatId(page), { timeout: 15_000 }).not.toBe(chatA);
  await hud(page);
  const b = await details(page);
  expect(b.worldId).not.toBe(a.worldId);
  expect(b.outcome).toBe('new');
  expect(b.clock).toBe('Day 1 · 00:00');

  // Switch back: chat A still has its world and its clock.
  await page.evaluate((file) => (window as unknown as { SillyTavern: { getContext(): { openCharacterChat(f: string): Promise<void> } } }).SillyTavern.getContext().openCharacterChat(file), chatA);
  await expect.poll(() => chatId(page)).toBe(chatA);
  await hud(page);
  const a2 = await details(page);
  expect(a2).toMatchObject({ worldId: a.worldId, outcome: 'loaded', clock: 'Day 1 · 01:00' });

  // Reload the page and reopen the character (its last chat is chat A): the world loads from storage.
  await openSt(page);
  await page.evaluate(() => (window as unknown as { SillyTavern: { getContext(): { selectCharacterById(id: number): Promise<void> } } }).SillyTavern.getContext().selectCharacterById(0));
  await expect.poll(() => chatId(page), { timeout: 20_000 }).toBe(chatA);
  await hud(page);
  const a3 = await details(page);
  expect(a3).toMatchObject({ worldId: a.worldId, outcome: 'loaded', clock: 'Day 1 · 01:00' });

  await page.screenshot({ path: 'test-results/hud-phone.png' });
  expect(errors).toEqual([]);
});
