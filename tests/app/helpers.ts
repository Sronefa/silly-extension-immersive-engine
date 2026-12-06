import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export const STUB = process.env.STUB_URL ?? 'http://127.0.0.1:5005';

export type W = {
  id: string;
  clock: { seconds: number };
  player: { placeId: string | null; name: string };
  places: Record<string, { name: string }>;
  scene: { present: string[]; tension: number };
  npcs: Record<string, { name: string; nameKnown: boolean; knownAs: string }>;
};

/** The engine's world once it has caught up. */
export const world = (page: Page) =>
  page.evaluate(async () => {
    const app = (window as unknown as { ImmersiveEngine: { app: { idle(): Promise<void>; world: { value: unknown } } } }).ImmersiveEngine.app;
    await app.idle();
    return structuredClone(app.world.value) as W;
  });

export const chatLength = (page: Page) => page.evaluate(() => (window as unknown as { ImmersiveEngine: { host: { getChat(): unknown[] } } }).ImmersiveEngine.host.getChat().length);

/** First launch: connect the stub as an OpenAI-compatible provider through the setup screen. */
export async function connectStub(page: Page, opts: { key?: string } = {}) {
  await page.goto('/');
  await expect(page.getByTestId('app-first-run')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('app-provider-name').fill('Stub');
  await page.getByTestId('app-provider-url').fill(`${STUB}/v1`);
  if (opts.key) await page.getByTestId('app-provider-key').fill(opts.key);
  await page.getByTestId('app-models-fetch').click();
  await expect(page.getByTestId('app-provider-note')).toContainText('1 models found');
  await page.getByTestId('app-model-input').fill('stub');
  await page.getByTestId('app-model-add').click();
  await page.getByTestId('app-provider-test').click();
  await expect(page.getByTestId('app-provider-note')).toContainText('It works');
  await page.getByTestId('app-provider-save').click();
  await expect(page.getByTestId('iee-title')).toBeVisible({ timeout: 20_000 });
}

/** Send a line as the player and wait for the narrator's reply to be stored. */
export async function send(page: Page, text: string, expectLength: number) {
  await page.getByTestId('app-input').fill(text);
  await page.getByTestId('app-send').click();
  await expect.poll(() => chatLength(page), { timeout: 20_000 }).toBe(expectLength);
  await expect(page.getByTestId('app-writing')).toHaveCount(0, { timeout: 20_000 });
}
