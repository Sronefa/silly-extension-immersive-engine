// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { FakeHost } from '../../src/host/fake';
import { startGameLook } from '../../src/ui/theme/theme';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('game look', () => {
  it('dresses the whole page while the engine is on and leaves no trace when it is off', async () => {
    document.body.innerHTML = '<div id="top-settings-holder"></div><textarea id="send_textarea" placeholder="Type a message"></textarea>';
    const html = document.documentElement;
    html.setAttribute('style', '--SmartThemeBodyColor: rgb(1, 2, 3)');
    const app = new EngineApp(new FakeHost(), { saveDelay: 0 });
    await app.start();
    const stop = startGameLook(app);
    const area = document.querySelector('#send_textarea')!;

    expect(html.classList.contains('iee-game')).toBe(true);
    expect(html.classList.contains('iee-backstage-hidden')).toBe(true);
    expect(area.getAttribute('placeholder')).toBe('What do you do?');
    const button = document.querySelector<HTMLButtonElement>('[data-testid=iee-backstage]')!;
    button.click();
    expect(html.classList.contains('iee-backstage-open')).toBe(true);
    document.body.click(); // a tap outside closes the backstage again
    expect(html.classList.contains('iee-backstage-open')).toBe(false);

    // Only the look off: the engine keeps running, the page is the player's own again.
    app.updateSettings((s) => ({ ...s, look: { ...s.look, game: false } }));
    await tick();
    expect(html.classList.contains('iee-game')).toBe(false);
    expect(document.querySelector('#iee-gamebar')).toBeNull();
    expect(area.getAttribute('placeholder')).toBe('Type a message');

    app.updateSettings((s) => ({ ...s, look: { ...s.look, game: true } }));
    await tick();
    expect(html.classList.contains('iee-game')).toBe(true);

    // The engine off: same clean page, and the player's inline theme was never touched.
    app.updateSettings((s) => ({ ...s, enabled: false }));
    await tick();
    expect(html.className).toBe('');
    expect(area.getAttribute('placeholder')).toBe('Type a message');
    expect(html.getAttribute('style')).toBe('--SmartThemeBodyColor: rgb(1, 2, 3)');

    app.updateSettings((s) => ({ ...s, enabled: true }));
    await tick();
    stop();
    expect(html.className).toBe('');
    expect(document.querySelector('#iee-gamebar')).toBeNull();
  });
});
