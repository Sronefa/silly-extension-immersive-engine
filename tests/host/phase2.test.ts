// @vitest-environment jsdom
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { FakeHost } from '../../src/host/fake';
import { treatOptions, treatPatches } from '../../src/systems/body';
import { starterKit } from '../../src/systems/inventory';
import { mountUi } from '../../src/ui/mount';
import { show } from '../../src/ui/state';

type D = Record<string, unknown>;

function setup(deltas: Record<string, D>) {
  const host = new FakeHost();
  host.names = { user: 'Ari', character: 'Narrator' };
  const prompts: string[] = [];
  host.responder = (req) => {
    prompts.push(req.prompt);
    if (!req.prompt.startsWith(EXTRACTION_MARKER)) return '{}';
    const keys = [...req.prompt.matchAll(/⟦d:([^⟧]+)⟧/g)].map((m) => m[1]!);
    return JSON.stringify(deltas[keys[keys.length - 1] ?? ''] ?? {});
  };
  return { host, prompts };
}

async function boot(host: FakeHost) {
  host.openChat('c1');
  const app = new EngineApp(host, { saveDelay: 0 });
  await app.start();
  await app.idle();
  return app;
}

const place = (name: string) => ({ name, kind: 'outdoors', within: 'the Greywood', nameKnown: true, knownAs: '', description: '' });

describe('body and belongings in the chat', () => {
  it('reads wounds, items and restraints from replies; swipes restore them exactly; menu actions survive swipes', async () => {
    const { host, prompts } = setup({
      g: { activity: 'travel', minutes: 120, location: place('Forest road'), itemsGained: [{ name: 'hunting bow', where: 'hand' }, { name: 'waterskin', where: 'carried' }] },
      a: { activity: 'fight', minutes: 3, wounds: [{ type: 'cut', part: 'left forearm', severity: 'moderate', cause: 'a bandit knife' }], tension: 'deadly' },
      b: { activity: 'fight', minutes: 2, restraints: [{ kind: 'wrists-behind', on: true, item: 'rope', locked: false }], itemsLost: [{ name: 'hunting bow', how: 'taken', to: null }], tension: 'dangerous' },
    });
    const app = await boot(host);
    host.receive('The road winds into the forest. ⟦d:g⟧');
    await app.idle();
    const w0 = app.world.value!;
    expect(Object.values(w0.items).map((i) => i.name)).toEqual(expect.arrayContaining(['hunting bow', 'waterskin']));
    expect(w0.items['i-hunting-bow']!.loc).toEqual({ at: 'hand', hand: 'both' });
    // Two hours of travel acted on the body hour by hour.
    expect(w0.body.lastUpdate).toBe(w0.clock.seconds);
    expect(w0.body.needs.fatigue).toBeGreaterThan(10);

    // Give the player clothes and a bag through the menu, then a fight.
    app.act(starterKit(app.world.value!));
    host.send('I draw my knife.');
    host.receive('A bandit slashes your arm! ⟦d:a⟧');
    await app.idle();
    const afterA = structuredClone(app.world.value!);
    expect(afterA.body.wounds).toHaveLength(1);
    expect(afterA.body.wounds[0]!.part).toBe('left arm');

    // Bandage it through the menu: tied to this reply.
    const wound = afterA.body.wounds[0]!;
    const opt = treatOptions(afterA, wound).find((o) => o.action === 'bandaged')!;
    expect(app.act(treatPatches(afterA, wound, opt))).toBeNull();
    expect(app.world.value!.body.wounds[0]!.treatments).toContain('bandaged');
    // The narrator hears about it once.
    expect(app.promptText()).toMatch(/bandaged the moderate cut/);

    host.send('I run.');
    host.receive('They catch you and bind your hands. ⟦d:b⟧');
    await app.idle();
    expect(app.world.value!.items['i-hunting-bow']).toBeUndefined();
    expect(app.promptText()).toMatch(/hands bound behind the back/);
    expect(app.promptText()).not.toMatch(/bandaged the moderate cut/);
    const extraction = prompts.filter((p) => p.startsWith(EXTRACTION_MARKER)).at(-1)!;
    expect(extraction).toMatch(/restraints/);

    // Swipe the capture away: hands free again, the bow back, and the bandage (made after reply a) still there.
    host.swipe(4, 'You get away. ⟦d:none⟧');
    await app.idle();
    const w = app.world.value!;
    expect(Object.values(w.items).some((i) => i.restraint)).toBe(false);
    expect(w.items['i-hunting-bow']).toBeDefined();
    expect(w.body.wounds[0]!.treatments).toContain('bandaged');

    // Swiping reply a away drops the wound and the bandage with it.
    host.swipe(2, 'You dodge. ⟦d:none⟧');
    await app.idle();
    expect(app.world.value!.body.wounds).toHaveLength(0);
  });

  it('cuffed behind the back locks the Inventory screen and the treatment buttons', async () => {
    const { host } = setup({ g: { activity: 'action', minutes: 1, restraints: [{ kind: 'wrists-behind', on: true, item: 'iron cuffs', locked: true }], wounds: [{ type: 'cut', part: 'right leg', severity: 'moderate' }] } });
    const app = await boot(host);
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountUi(app, root);
    app.act(starterKit(app.world.value!));
    host.receive('Cold iron closes around your wrists. ⟦d:g⟧');
    await app.idle();
    show('inventory');
    await new Promise((r) => setTimeout(r, 0));
    expect(root.querySelector('[data-testid="iee-inv-blocked"]')?.textContent).toMatch(/bound behind your back/);
    expect(root.querySelector('[data-testid="iee-doll"]')).toBeNull();
    show('self');
    await new Promise((r) => setTimeout(r, 0));
    expect(root.querySelector('[data-testid="iee-self-restraints"]')).not.toBeNull();
    (root.querySelector('[data-testid="iee-wound"] button') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    const buttons = [...root.querySelectorAll('[data-testid="iee-treat-menu"] button')] as HTMLButtonElement[];
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    // The HUD says it.
    expect(root.querySelector('[data-testid="iee-words"]')?.textContent).toMatch(/Hands bound behind/);
    render(null, root);
  });

  it('the inventory screen moves an item to a grid cell', async () => {
    const { host } = setup({});
    const app = await boot(host);
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountUi(app, root);
    app.act(starterKit(app.world.value!));
    show('inventory');
    await new Promise((r) => setTimeout(r, 0));
    const bread = Object.values(app.world.value!.items).find((i) => i.template === 'bread')!;
    (root.querySelector(`[data-testid="iee-item-${bread.id}"]`) as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    (root.querySelector('[data-testid="iee-act-move"]') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    const satchel = Object.values(app.world.value!.items).find((i) => i.template === 'satchel')!;
    (root.querySelector(`[data-testid="iee-cell-${satchel.id}-3-3"]`) as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(app.world.value!.items[bread.id]!.loc).toEqual({ at: 'in', containerId: satchel.id, x: 3, y: 3, rotated: false });
    render(null, root);
  });
});
