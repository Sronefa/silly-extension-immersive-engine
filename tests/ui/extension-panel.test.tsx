// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { FakeHost } from '../../src/host/fake';
import { mountExtensionPanel } from '../../src/ui/ExtensionPanel';
import { mountUi } from '../../src/ui/mount';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function click(el: Element | null) {
  (el as HTMLInputElement).click();
}

describe('settings drawer in the Extensions tab', () => {
  it('shows the enable switch and the main toggles, and switching off stops the engine and hides the chat UI', async () => {
    const host = new FakeHost();
    host.names = { user: 'Ari', character: 'Narrator' };
    let extractions = 0;
    host.responder = (req) => {
      if (req.prompt.startsWith(EXTRACTION_MARKER)) extractions++;
      return '{}';
    };
    host.openChat('c1');
    const app = new EngineApp(host, { saveDelay: 0 });
    const panel = document.createElement('div');
    const root = document.createElement('div');
    document.body.append(panel, root);
    mountExtensionPanel(app, panel);
    mountUi(app, root);
    await app.start();
    await app.idle();

    const enabled = panel.querySelector('[data-testid="iee-ext-enabled"]') as HTMLInputElement;
    expect(panel.querySelector('.inline-drawer-toggle')?.textContent).toContain('Immersive Engine');
    expect(enabled.checked).toBe(true);
    expect(panel.querySelector('[data-testid="iee-ext-status"]')?.textContent).toContain('Running in this chat');
    expect(panel.querySelector('[data-testid="iee-ext-extraction"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="iee-hud"]')).not.toBeNull();

    host.receive('The inn is warm.');
    await app.idle();
    const before = extractions;
    expect(before).toBeGreaterThan(0);

    click(enabled);
    await tick();
    expect(app.settings.value.enabled).toBe(false);
    expect(host.readSettings()).toMatchObject({ enabled: false });
    expect(root.querySelector('[data-testid="iee-hud"]')).toBeNull();
    expect(panel.querySelector('[data-testid="iee-ext-extraction"]')).toBeNull();
    expect(panel.querySelector('[data-testid="iee-ext-status"]')?.textContent).toContain('Switched off');
    expect(app.promptText()).toBe('');

    host.send('I sit down.');
    host.receive('The barmaid nods.');
    await app.idle();
    expect(extractions).toBe(before);

    // Back on: the reply written while it was off is caught up.
    click(panel.querySelector('[data-testid="iee-ext-enabled"]'));
    await tick();
    await app.idle();
    expect(extractions).toBeGreaterThan(before);
    expect(root.querySelector('[data-testid="iee-hud"]')).not.toBeNull();
  });

  it('a toggle in the drawer changes the saved settings', async () => {
    const host = new FakeHost();
    const app = new EngineApp(host, { saveDelay: 0 });
    const panel = document.createElement('div');
    document.body.append(panel);
    mountExtensionPanel(app, panel);
    await app.start();
    expect(panel.querySelector('[data-testid="iee-ext-status"]')?.textContent).toContain('Open a chat');
    click(panel.querySelector('[data-testid="iee-ext-lore"]'));
    await tick();
    expect(app.settings.value.lore.enabled).toBe(false);
    expect(host.readSettings()).toMatchObject({ lore: { enabled: false } });
  });
});
