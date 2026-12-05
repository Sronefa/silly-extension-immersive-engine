import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { connectStub, send, STUB } from './helpers';

type Host = {
  memory: { idle(): Promise<void>; db: { doc: { events: { kind: string; text: string }[]; facts: { text: string; until: number | null }[] } } };
  deleteFrom(id: number): Promise<void>;
  lastPrompt: { value: { sections: { id: string; text: string }[] } | null };
};
const mem = (page: Page) =>
  page.evaluate(async () => {
    const h = (window as unknown as { ImmersiveEngine: { host: Host } }).ImmersiveEngine.host;
    await h.memory.idle();
    return structuredClone(h.memory.db.doc);
  });

/**
 * Phase C of the standalone app: the story's own memory. Every reply is written in by the decider slot (a beat and
 * the facts people say), the Journal shows and corrects it, a deleted reply takes its memories back, and the next
 * prompt carries the recalled facts.
 */
test('memory: beats and facts are written, shown in the Journal, corrected, taken back, and recalled', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await fetch(`${STUB}/stub/reset`, { method: 'POST' });
  await connectStub(page);
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { app: { updateSettings(f: (s: { game: object }) => object): void } } }).ImmersiveEngine.app.updateSettings((s) => ({ ...s, game: { ...s.game, autoOpen: false } })));
  await page.getByTestId('iee-title-new').click();
  await expect(page.getByTestId('app-chat')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('iee-hud')).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await send(page, 'turn 0', 3);
  await send(page, 'Tell me a secret about Mara.', 5);

  let doc = await mem(page);
  expect(doc.events.filter((e) => e.kind === 'beat').length).toBe(3);
  expect(doc.facts.map((f) => f.text)).toEqual(['Mara keeps the cellar key behind the bar.']);

  // The next prompt recalls the fact.
  await send(page, 'turn 1', 7);
  const p = await page.evaluate(() => (window as unknown as { ImmersiveEngine: { host: Host } }).ImmersiveEngine.host.lastPrompt.value!.sections);
  expect(p.find((s) => s.id === 'memory:recall')?.text).toContain('cellar key behind the bar');

  // The Journal: beats, facts; edit a beat, close the scene, write its summary again.
  await page.getByTestId('app-open-settings').click();
  await page.getByTestId('app-tab-memory').click();
  await expect(page.getByTestId('app-fact')).toContainText('cellar key');
  await expect(page.getByTestId('app-journal-beat')).toHaveCount(4);
  await page.getByTestId('app-journal-beat').first().getByTestId('app-journal-edit').click();
  await page.getByTestId('app-journal-draft').fill('Ari stepped into the inn out of the rain.');
  await page.getByTestId('app-journal-save').click();
  await expect(page.getByTestId('app-journal-beat').first()).toContainText('out of the rain');
  await page.getByTestId('app-journal-close-scene').click();
  await expect(page.getByTestId('app-journal-scene').first()).toContainText('Summary of several beats.');
  await page.getByTestId('app-journal-scene').first().getByTestId('app-journal-again').first().click();
  await page.screenshot({ path: 'test-results/app-journal-memory.png' });

  // Deleting the secret exchange takes its fact back (the scene before it stays).
  await page.evaluate(() => (window as unknown as { ImmersiveEngine: { host: Host } }).ImmersiveEngine.host.deleteFrom(3));
  doc = await mem(page);
  expect(doc.facts).toEqual([]);
  expect(doc.events.filter((e) => e.kind === 'beat').length).toBe(2);
  await expect(page.getByTestId('app-fact')).toHaveCount(0);

  // Forget a fact by hand.
  await page.getByTestId('app-settings-close').click();
  await send(page, 'Another secret, please.', 5);
  await page.getByTestId('app-open-settings').click();
  await page.getByTestId('app-tab-memory').click();
  await page.getByTestId('app-fact-forget').click();
  await expect(page.getByTestId('app-fact')).toHaveCount(0);
  expect(errors).toEqual([]);
});
