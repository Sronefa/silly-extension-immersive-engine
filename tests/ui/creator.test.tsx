// @vitest-environment jsdom
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { FakeHost } from '../../src/host/fake';
import { STEPS } from '../../src/systems/creator';
import { draft, resetCreator } from '../../src/ui/creator/store';
import { mountUi } from '../../src/ui/mount';
import { closeSheet, show } from '../../src/ui/state';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function input(el: Element, value: string) {
  (el as HTMLInputElement).value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('creator screens', () => {
  it('walks every step, paints a portrait and begins the story in this chat', async () => {
    const host = new FakeHost();
    host.names = { user: 'Player', character: 'Narrator' };
    host.responder = (req) => (req.prompt.includes('opening scene') ? 'Dawn comes grey over the guild hall.' : '{}');
    host.openChat('c');
    const app = new EngineApp(host, { saveDelay: 0 });
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountUi(app, root);
    await app.start();
    await app.idle();
    resetCreator();
    // The HUD offers the creator on a chat with no character yet.
    await tick();
    expect(root.querySelector('[data-testid="iee-hud-create"]')).not.toBeNull();
    show('creator');
    await tick();
    for (const id of STEPS) {
      (root.querySelector(`[data-testid="iee-cr-steps"] [data-id="${id}"]`) as HTMLButtonElement).click();
      await tick();
      expect(root.querySelector(`[data-testid="iee-cr-step-${id}"]`)).not.toBeNull();
    }
    // Origin: a preset card changes the race.
    (root.querySelector('[data-testid="iee-cr-steps"] [data-id="origin"]') as HTMLButtonElement).click();
    await tick();
    (root.querySelector('[data-testid="iee-cr-presets"] [data-id="high-elf"], [data-testid="iee-cr-presets"] [data-id="human"]') as HTMLButtonElement).click();
    await tick();
    // Start: a captivity start with knobs.
    (root.querySelector('[data-testid="iee-cr-steps"] [data-id="start"]') as HTMLButtonElement).click();
    await tick();
    (root.querySelector('[data-testid="iee-cr-startcats"] [data-id="captivity"]') as HTMLButtonElement).click();
    await tick();
    (root.querySelector('[data-testid="iee-cr-starts"] [data-id="caged-for-sale"]') as HTMLButtonElement).click();
    await tick();
    expect(draft.value.start.id).toBe('caged-for-sale');
    expect(root.querySelector('[data-testid="iee-cr-knob-restraints"]')).not.toBeNull();
    // Review: name, paint, lock, begin.
    (root.querySelector('[data-testid="iee-cr-steps"] [data-id="review"]') as HTMLButtonElement).click();
    await tick();
    expect(root.querySelector('[data-testid="iee-cr-problems"]')?.textContent).toMatch(/name/);
    input(root.querySelector('[data-testid="iee-cr-name"]')!, 'Wren');
    await tick();
    (root.querySelector('[data-testid="iee-cr-paint"]') as HTMLButtonElement).click();
    await tick(10);
    expect(root.querySelector('[data-testid="iee-cr-portrait-img"]')).not.toBeNull();
    (root.querySelector('[data-testid="iee-cr-lock"]') as HTMLInputElement).click();
    await tick();
    (root.querySelector('[data-testid="iee-cr-begin"]') as HTMLButtonElement).click();
    for (let i = 0; i < 100 && !app.world.value?.character.created; i++) await tick(10);
    await app.idle();
    expect(app.world.value!.character.created).toBe(true);
    expect(app.world.value!.player.name).toBe('Wren');
    expect(app.media.faceOf('player')).toMatch(/^data:image/);
    // The studio renders for the new world.
    show('studio');
    await tick();
    expect(root.querySelector('[data-testid="iee-studio-subjects"]')).not.toBeNull();
    closeSheet();
    render(null, root);
  });
});
