// @vitest-environment jsdom
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { FakeHost } from '../../src/host/fake';
import { mountUi } from '../../src/ui/mount';
import { show } from '../../src/ui/state';

describe('sheets render', () => {
  it('renders every sheet without throwing', async () => {
    const host = new FakeHost();
    host.openChat('c');
    const app = new EngineApp(host, { saveDelay: 0 });
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountUi(app, root);
    await app.start();
    await app.idle();
    host.responder = () =>
      JSON.stringify({ location: { name: 'Inn', kind: 'building', within: 'Saltmere', nameKnown: true }, present: [{ name: 'Mara', nameKnown: false, knownAs: 'the hooded woman' }, { name: 'Bram' }], tension: 'tense', mood: 'wary' });
    host.receive('A reply.');
    await app.idle();
    for (const s of ['state', 'self', 'inventory', 'edit', 'fix', 'fields', 'calendar', 'backstage', 'threads', 'society', 'map'] as const) {
      show(s);
      await new Promise((r) => setTimeout(r, 0));
      expect(root.querySelector('[data-testid="iee-sheet"]')).not.toBeNull();
    }
    render(null, root);
  });
});
