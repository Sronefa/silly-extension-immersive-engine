import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { connectStub, STUB } from './helpers';

/**
 * Phase D of the standalone app: the world picker. A world pack folder is bundled, added from a file, picked, and a
 * new story starts in it (its narrator, its opening); a character card is brought in to be met there.
 */
test('worlds: add a world pack, start a story in it, bring a character in', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  execFileSync('node', ['scripts/pack-world.mjs', 'tests/app/fixtures/worlds/brasswork', 'test-results/brasswork.ieworld.json']);
  writeFileSync('test-results/seren.json', JSON.stringify({ spec: 'chara_card_v2', data: { name: 'Seren Vale', description: 'A tall courier with a scarred hand.', personality: 'dry' } }));
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });
  await connectStub(page);
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { updateSettings(f: (s: { game: object }) => object): void } } }).ImmersiveEngine.app.updateSettings((s) => ({ ...s, game: { ...s.game, autoOpen: false } })));

  // The title screen shows the world a new game starts in; it opens the picker.
  await expect(page.getByTestId('app-open-worlds')).toContainText('World: Aerth');
  await page.getByTestId('app-open-worlds').click();
  await expect(page.getByTestId('app-world')).toHaveCount(1);
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('app-world-import').click();
  await (await chooser).setFiles('test-results/brasswork.ieworld.json');
  await expect(page.getByTestId('app-world')).toHaveCount(2);
  await expect(page.locator('.iee-app-worlds li.is-on')).toContainText('Brasswork Isles');

  // Bring a character in, to be met in this world.
  const cardChooser = page.waitForEvent('filechooser');
  await page.getByTestId('app-guest-import').click();
  await (await cardChooser).setFiles('test-results/seren.json');
  await expect(page.getByTestId('app-guest-choice')).toContainText('Seren Vale');
  await page.getByTestId('app-guest-meet').click();
  await expect(page.getByTestId('app-guest')).toHaveText(/Seren Vale/);
  await page.screenshot({ path: 'test-results/app-worlds.png' });

  await page.getByTestId('app-world-start').click();
  await expect(page.getByTestId('app-chat')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#chat .mes[mesid="0"] .mes_text')).toContainText('Cogsend');
  await expect(page.locator('#chat .mes[mesid="0"] .name_text')).toHaveText('The Ferryman');
  const card = await page.evaluate(() => (window as unknown as { ImmersiveEngine: { host: { card: { lore: { content: string }[] } } } }).ImmersiveEngine.host.card.lore.map((e) => e.content).join('\n'));
  expect(card).toContain('Clockwork Guild');
  expect(card).toContain('Seren Vale lives in this world');
  expect(errors).toEqual([]);
});
