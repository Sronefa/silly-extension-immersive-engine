import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openApp } from './helpers';

/**
 * Next steps, phase A: land straight in the game. With the engine's narrator, New game on the title screen opens the
 * creator by itself; once the character exists the isometric game opens with the opening shot (the camera eases in,
 * one line of narration as a caption, a first-time hint). Something said from the game gets the narrator's reply as
 * a caption. Leaving the game keeps it closed in that chat; a reload of a chat with a story lands in the game again,
 * without the opening shot.
 */

type W = {
  SillyTavern: { getContext(): { executeSlashCommandsWithOptions(text: string): Promise<unknown>; getCurrentChatId(): string | undefined } };
  ImmersiveEngine: {
    app: {
      updateSettings(fn: (s: Record<string, unknown>) => Record<string, unknown>): void;
      status: { value: string };
      dispatch(patches: unknown[], meta: unknown): unknown;
    };
    game?: { renderer: { zoom: number } } | null;
  };
};

async function setEngine(page: Page, patch: Record<string, unknown>) {
  await page.evaluate((p) => {
    const app = (window as unknown as W).ImmersiveEngine.app;
    app.updateSettings((s) => {
      const next: Record<string, unknown> = { ...s };
      for (const [k, v] of Object.entries(p)) next[k] = typeof v === 'object' && v ? { ...(s[k] as object), ...(v as object) } : v;
      return next;
    });
  }, patch);
}

test('a new game lands in the creator, then straight in the game with the opening shot', async ({ page }) => {
  test.setTimeout(150_000);
  await page.addInitScript(() => {
    try {
      localStorage.removeItem('iee:hints');
    } catch {
      // ignore
    }
  });
  await openApp(page);
  await setEngine(page, { look: { game: true, backstage: false }, game: { autoOpen: true, captions: true } });

  // Title screen, then New game: the narrator's fresh chat opens the creator by itself.
  await page.evaluate(() => (window as unknown as W).SillyTavern.getContext().executeSlashCommandsWithOptions('/closechat'));
  await expect(page.getByTestId('iee-title')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('iee-title-new').click();
  await expect(page.getByTestId('iee-cr-steps')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('iee-game')).toHaveCount(0);

  // The character is made (the creator's own flow has its own test): the game opens once the creator closes.
  await page.evaluate((draft) => {
    const app = (window as unknown as W).ImmersiveEngine.app;
    app.dispatch([{ type: 'character.set', payload: { draft } }, { type: 'player.set', payload: { name: 'Aren Vale' } }], { source: 'user' });
  }, JSON.parse(readFileSync(new URL('./fixtures/draft.json', import.meta.url), 'utf8')) as unknown);
  await page.getByTestId('iee-sheet-close').click();
  const game = page.getByTestId('iee-game');
  await expect(game).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });

  // The opening shot: the camera starts far and eases in; the narrator's first line is a caption.
  const z0 = await page.evaluate(() => (window as unknown as W).ImmersiveEngine.game?.renderer.zoom ?? 0);
  await expect(page.getByTestId('iee-game-caption')).toContainText('The fire has burned down');
  await page.waitForTimeout(2800);
  const z1 = await page.evaluate(() => (window as unknown as W).ImmersiveEngine.game?.renderer.zoom ?? 0);
  expect(z1).toBeGreaterThan(z0 * 1.3);
  // A first-time hint in the world.
  await expect(page.getByTestId('iee-game-hint-walk')).toBeVisible();
  await page.screenshot({ path: 'test-results/st-landing-opening.png' });

  // Say something from the game: the reply comes back as a caption.
  await page.getByTestId('iee-game-say').click();
  await page.getByTestId('iee-game-describe-text').fill('I look around the room.');
  await page.getByTestId('iee-game-describe-send').click();
  await expect(page.getByTestId('iee-game-caption')).toContainText('The narrator waits', { timeout: 30_000 });
  await expect(page.getByTestId('iee-game-caption')).toHaveAttribute('data-streaming', '0');
  await page.screenshot({ path: 'test-results/st-landing-caption.png' });

  // Leaving keeps the game closed in this chat.
  await page.getByTestId('iee-game-leave').click();
  await expect(game).toHaveCount(0);
  await page.waitForTimeout(1500);
  await expect(game).toHaveCount(0);

  // After a reload, Continue on the title screen lands straight in the game again, without the opening shot.
  await page.waitForTimeout(2500);
  await page.reload();
  await openApp(page);
  await page.getByTestId('iee-title-continue').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 40_000 });
  await page.waitForTimeout(600);
  await expect(page.getByTestId('iee-game-caption')).toHaveCount(0);

  // Leave the test SillyTavern as the other tests expect it.
  await page.getByTestId('iee-game-leave').click();
  await setEngine(page, { game: { autoOpen: false } });
  await page.waitForTimeout(2500);
});
