// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createBackHandler, EXIT_WINDOW_MS } from '../../src/apphost/back';
import { page } from '../../src/apphost/ui/Shell';
import { drawerOpen, openCard, openSheet } from '../../src/ui/state';

function setup(hasChat = true) {
  let t = 1_000_000;
  const said: string[] = [];
  let exits = 0;
  const back = createBackHandler({ hasChat: () => hasChat, notify: (s) => said.push(s), exit: () => exits++, now: () => t });
  return { back, said, exits: () => exits, wait: (ms: number) => (t += ms) };
}

describe("Android's Back button", () => {
  it('closes what is open on top, one layer per press, before it ever leaves', async () => {
    const { back, exits } = setup();
    openSheet.value = 'inventory';
    openCard.value = 'npc1';
    drawerOpen.value = true;
    page.value = 'settings';
    expect(await back()).toBe('card');
    expect(await back()).toBe('sheet');
    expect(await back()).toBe('drawer');
    expect(await back()).toBe('page');
    expect([openCard.value, openSheet.value, drawerOpen.value, page.value]).toEqual([null, null, false, null]);
    expect(exits()).toBe(0);
  });

  it('the worlds page over the title screen goes back to the stories list', async () => {
    const { back } = setup(false);
    page.value = 'worlds';
    expect(await back()).toBe('page');
    expect(page.value).toBe('stories');
    expect(await back()).toBe('page');
    expect(page.value).toBe(null);
  });

  it('with nothing open, asks first and leaves only on a second press soon after', async () => {
    const { back, said, exits, wait } = setup();
    expect(await back()).toBe('ask');
    expect(said).toHaveLength(1);
    wait(EXIT_WINDOW_MS + 1);
    expect(await back()).toBe('ask');
    wait(500);
    expect(await back()).toBe('exit');
    expect(exits()).toBe(1);
  });
});
