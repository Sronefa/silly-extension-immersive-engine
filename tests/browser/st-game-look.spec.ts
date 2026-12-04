import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openSt } from './helpers';

/**
 * The game look and the engine's own content in a real SillyTavern on a phone-sized screen: the narrator card, its
 * lorebook and the player persona are installed and connected; switching the engine on opens the narrator; the whole
 * app wears the game look and gives the player's own theme back untouched when switched off; SillyTavern's icons fold
 * behind Backstage; the title screen starts a new game; the persona takes the created character's name.
 */

type Ctx = {
  characters: { avatar: string; name: string }[];
  characterId?: string | number;
  name1: string;
  powerUserSettings: { personas: Record<string, string>; persona_descriptions: Record<string, { connections?: { type: string; id: string }[] }> };
  getWorldInfoNames?: () => string[];
  executeSlashCommandsWithOptions(text: string): Promise<unknown>;
  getCurrentChatId(): string | undefined;
};
type W = {
  SillyTavern: { getContext(): Ctx };
  ImmersiveEngine: {
    app: {
      updateSettings(fn: (s: Record<string, unknown>) => Record<string, unknown>): void;
      settings: { value: Record<string, Record<string, unknown>> };
      world: { value: { player: { name: string }; character: { created: boolean } } | null };
      status: { value: string };
      dispatch(patches: unknown[], meta: unknown): unknown;
    };
  };
};

const NARRATOR = 'immersive-engine-chronicler.png';
const PERSONA = 'immersive-engine-traveler.png';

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

const openAvatar = (page: Page) =>
  page.evaluate(() => {
    const c = (window as unknown as W).SillyTavern.getContext();
    return c.characterId === undefined ? null : (c.characters[Number(c.characterId)]?.avatar ?? null);
  });

test('the engine dresses the whole app and plays its own narrator and persona', async ({ page }) => {
  test.setTimeout(120_000);
  await openSt(page);

  // Installed on start: the card, its lorebook and the persona connected to the card.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const c = (window as unknown as W).SillyTavern.getContext();
        return {
          card: c.characters.some((x) => x.avatar === 'immersive-engine-chronicler.png' && x.name === 'The Chronicler'),
          book: c.getWorldInfoNames?.().includes('Immersive Engine · World') ?? false,
          persona: c.powerUserSettings.persona_descriptions['immersive-engine-traveler.png']?.connections?.[0]?.id ?? null,
        };
      }),
    )
    .toEqual({ card: true, book: true, persona: NARRATOR });

  // The player's own theme as SillyTavern stores it: inline on <html>. The look must never write there.
  const inlineBefore = await page.evaluate(() => document.documentElement.style.getPropertyValue('--SmartThemeBodyColor'));

  // Off: no game look at all.
  await setEngine(page, { enabled: false });
  await expect(page.locator('html')).not.toHaveClass(/iee-game/);
  await expect(page.locator('#send_textarea')).not.toHaveAttribute('placeholder', 'What do you do?');
  const offColor = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--SmartThemeBodyColor').trim());

  // On again (with Backstage folding): the narrator opens by itself and the game look is on.
  await setEngine(page, { enabled: true, look: { game: true, backstage: true } });
  await expect.poll(() => openAvatar(page), { timeout: 20_000 }).toBe(NARRATOR);
  await expect(page.locator('html')).toHaveClass(/iee-game/);
  await expect(page.locator('#send_textarea')).toHaveAttribute('placeholder', 'What do you do?');
  const onColor = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--SmartThemeBodyColor').trim());
  expect(onColor).not.toBe(offColor);
  // The engine persona is picked for the narrator by its connection.
  await expect.poll(() => page.evaluate(() => (window as unknown as W).SillyTavern.getContext().name1), { timeout: 10_000 }).toBe('Traveler');
  await expect(page.locator('#chat .mes').first()).toContainText('Every story in this world begins with someone');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/st-game-look-chat.png' });

  // SillyTavern's icons wait behind Backstage.
  const icon = page.locator('#extensions-settings-button .drawer-toggle');
  await expect(icon).toBeHidden();
  await page.getByTestId('iee-backstage').click();
  await expect(icon).toBeVisible();
  await icon.click();
  await expect(page.getByTestId('iee-ext-panel')).toBeVisible();
  await page.screenshot({ path: 'test-results/st-game-look-backstage.png' });
  await icon.click();
  await page.locator('#chat').click({ position: { x: 150, y: 200 } });
  await expect(icon).toBeHidden();

  // The title screen when no chat is open; New game starts a fresh chat with the narrator.
  const before = await page.evaluate(() => (window as unknown as W).SillyTavern.getContext().getCurrentChatId());
  await page.evaluate(() => (window as unknown as W).SillyTavern.getContext().executeSlashCommandsWithOptions('/closechat'));
  await expect(page.getByTestId('iee-title')).toBeVisible();
  await page.screenshot({ path: 'test-results/st-game-look-title.png' });
  await page.getByTestId('iee-title-new').click();
  await expect(page.getByTestId('iee-title')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => openAvatar(page), { timeout: 20_000 }).toBe(NARRATOR);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).SillyTavern.getContext().getCurrentChatId())).not.toBe(before);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).ImmersiveEngine.app.status.value)).toBe('ready');

  // The world takes the persona's name; after the creator, the persona takes the character's name.
  await expect.poll(() => page.evaluate(() => (window as unknown as W).ImmersiveEngine.app.world.value?.player.name)).toBe('Traveler');
  await page.evaluate((draft) => {
    const app = (window as unknown as W).ImmersiveEngine.app;
    app.dispatch([{ type: 'character.set', payload: { draft } }, { type: 'player.set', payload: { name: 'Aren Vale' } }], { source: 'user' });
  }, JSON.parse(readFileSync(new URL('./fixtures/draft.json', import.meta.url), 'utf8')) as unknown);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).SillyTavern.getContext().name1), { timeout: 10_000 }).toBe('Aren Vale');
  expect(await page.evaluate((p) => (window as unknown as W).SillyTavern.getContext().powerUserSettings.personas[p], PERSONA)).toBe('Aren Vale');
  await expect(page.getByTestId('iee-gamebar')).toContainText('Aren Vale');

  // The game look alone can be switched off; the engine keeps running.
  await setEngine(page, { look: { game: false } });
  await expect(page.locator('html')).not.toHaveClass(/iee-game/);
  await expect(page.getByTestId('iee-gamebar')).toHaveCount(0);
  await expect(icon).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--SmartThemeBodyColor'))).toBe(inlineBefore);

  // Leave the test SillyTavern as the other tests expect it.
  await setEngine(page, { look: { game: true, backstage: false } });
  // SillyTavern saves settings on a debounce: let it write before the page closes.
  await page.waitForTimeout(2500);
});
