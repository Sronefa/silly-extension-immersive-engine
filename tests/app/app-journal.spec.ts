import { expect, test } from '@playwright/test';
import { chatLength, connectStub, send, STUB } from './helpers';

/**
 * Phase B of the standalone app: the prompt the engine builds (Backstage → Prompt: every section with its tokens,
 * the expert editor changes the next prompt), pictures through A1111/Forge, the Journal (delete from any beat, back
 * into the world with Play), and a story saved to a file, deleted and imported again.
 */
test('prompt viewer and editor, pictures, journal and save files', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });
  await connectStub(page);
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { updateSettings(f: (s: { game: object }) => object): void } } }).ImmersiveEngine.app.updateSettings((s) => ({ ...s, game: { ...s.game, autoOpen: false } })));
  await page.getByTestId('iee-title-new').click();
  await expect(page.getByTestId('app-chat')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await send(page, 'turn 0', 3);

  // Backstage → Prompt: the last prompt, piece by piece.
  await page.getByTestId('app-open-settings').click();
  await page.getByTestId('app-tab-prompt').click();
  await expect(page.getByTestId('app-prompt-summary')).toContainText('story messages');
  const labels = await page.getByTestId('app-prompt-section').locator('summary span').allTextContents();
  expect(labels).toEqual(expect.arrayContaining(['Main instruction', 'Narrator', 'The current state (engine)', 'Closing instruction']));
  await page.screenshot({ path: 'test-results/app-prompt.png' });

  // The expert editor changes the next prompt.
  await page.getByTestId('app-tpl-main').click();
  await page.getByTestId('app-tpl-main-text').fill('Narrate tersely for {{user}}.');
  await page.getByTestId('app-tab-ai').click();

  // Pictures through A1111/Forge (the stub answers its API).
  await page.getByTestId('app-img-kind').selectOption('a1111');
  await page.getByTestId('app-img-url').fill(STUB);
  await page.getByTestId('app-img-test').click();
  await expect(page.getByTestId('app-img-note')).toHaveText('It works.');
  expect(await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { host: { images: { available(): boolean } } } } }).ImmersiveEngine.app.host.images.available())).toBe(true);
  await page.getByTestId('app-settings-close').click();

  await send(page, 'turn 1', 5);
  const main = await page.evaluate(() => (window as unknown as { ImmersiveEngine: { host: { lastPrompt: { value: { turns: { content: string }[] } } } } }).ImmersiveEngine.host.lastPrompt.value.turns[0]!.content);
  expect(main.startsWith('Narrate tersely for Traveler.')).toBe(true);

  // Journal: delete from an earlier beat (asks first).
  await page.locator('#chat .mes[mesid="3"]').getByTestId('app-delete').click();
  await page.locator('#chat .mes[mesid="3"]').getByTestId('app-delete-confirm').click();
  await expect.poll(() => chatLength(page)).toBe(3);

  // Save to a file, delete the story, import the file again.
  await page.getByTestId('app-open-stories').click();
  const download = page.waitForEvent('download');
  await page.getByTestId('app-story-export').first().click();
  const file = await (await download).path();
  expect(file).toBeTruthy();
  await page.getByRole('button', { name: 'Delete' }).first().click();
  await page.getByRole('button', { name: 'Delete?' }).click();
  await expect(page.getByTestId('app-story')).toHaveCount(0);
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('app-story-import').click();
  await (await chooser).setFiles(file!);
  await expect(page.getByTestId('app-story')).toHaveCount(1);
  await page.getByTestId('app-story').click();
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(3);
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect(page.getByTestId('iee-place')).toHaveText('Gate');

  // Back into the world from the Journal.
  await page.getByTestId('app-play').click();
  await expect(page.getByTestId('iee-game')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  await page.screenshot({ path: 'test-results/app-play.png' });

  expect(errors).toEqual([]);
});
