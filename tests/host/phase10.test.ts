// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { DECIDER_MARKER } from '../../src/ai/decider';
import { DIRECTOR_MARKER } from '../../src/ai/director';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { FakeHost } from '../../src/host/fake';

type D = Record<string, unknown>;

const tower = { name: 'Wenna’s tower', kind: 'building', within: 'Harrowford', nameKnown: true, knownAs: '', description: 'A crooked stone tower full of books.' };
const wenna = { name: 'Wenna', knownAs: '', nameKnown: true, description: 'an old hedge-witch', secret: '' };

const DELTAS: Record<string, D> = {
  open: { activity: 'talk', minutes: 5, location: tower, present: [wenna], tension: 'calm' },
  learn: { activity: 'talk', minutes: 60, present: [wenna], spellLearned: { name: 'Glow', essence: 'light', effect: 'light', form: 'touch', from: 'Wenna' } },
  horror: { activity: 'talk', minutes: 5, present: [wenna], horror: { what: 'saw a dead man sit up in the crypt', severity: 3 } },
  talk: { activity: 'talk', minutes: 2, present: [wenna] },
};

const DECISIONS: Record<string, D> = {
  glow: { kind: 'spell', what: 'cast Glow on my staff', spell: { name: 'Glow', target: 'my staff' } },
  unknown: { kind: 'spell', what: 'cast Meteor', spell: { name: 'Meteor', target: 'the hill' } },
};

function setup() {
  const host = new FakeHost();
  host.names = { user: 'Ari', character: 'Narrator' };
  host.responder = (req) => {
    if (req.prompt.startsWith(EXTRACTION_MARKER)) {
      const keys = [...req.prompt.matchAll(/⟦d:([^⟧]+)⟧/g)].map((m) => m[1]!);
      return JSON.stringify(DELTAS[keys[keys.length - 1] ?? ''] ?? {});
    }
    if (req.prompt.startsWith(DECIDER_MARKER)) {
      const keys = [...req.prompt.matchAll(/⟪k:([^⟫]+)⟫/g)].map((m) => m[1]!);
      return JSON.stringify(DECISIONS[keys[keys.length - 1] ?? ''] ?? { kind: 'none' });
    }
    if (req.prompt.startsWith(DIRECTOR_MARKER)) return JSON.stringify({ events: [] });
    return '{}';
  };
  return host;
}

async function turn(host: FakeHost, app: EngineApp, player: string, reply: string): Promise<string> {
  host.send(player);
  await host.interceptor!([], 8192, () => {}, 'normal');
  const outcome = host.prompts.get('outcome')?.text ?? '';
  host.receive(reply);
  host.emit('generation-ended');
  await app.idle();
  return outcome;
}

describe('Phase 10 exit: fantasy depth', () => {
  it('learns a spell from the story, casts it through the rules, chooses a god for life, and the mind takes horror', async () => {
    const host = setup();
    host.openChat('c-magic');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();
    host.receive('Wenna’s tower smells of dust and candle smoke. ⟦d:open⟧');
    await app.idle();

    // A spell learned in the story lands in the grimoire, with a faint feel for its essence.
    await turn(host, app, 'Teach me a little light?', 'Wenna shows you the shape of a small light. ⟦d:learn⟧');
    let w = app.world.value!;
    const glow = Object.values(w.magic.grimoire).find((s) => s.name === 'Glow');
    expect(glow).toBeTruthy();
    expect(w.magic.affinity.light).toBeGreaterThanOrEqual(1);

    // The decider routes a cast to the spell engine: mana is spent and the narrator hears the result.
    const before = w.magic.mana;
    const o = await turn(host, app, 'I cast Glow on my staff. ⟪k:glow⟫', 'A soft light blooms. ⟦d:talk⟧');
    expect(o).toMatch(/ENGINE/);
    w = app.world.value!;
    expect(w.magic.mana).toBeLessThan(before + 1);
    expect(w.magic.echoes.length).toBeGreaterThan(0);

    // An unknown spell is impossible, not a free miracle.
    const bad = await turn(host, app, 'I cast Meteor. ⟪k:unknown⟫', 'Nothing happens. ⟦d:talk⟧');
    expect(bad).toMatch(/cannot|know no spell|only raw mana/i);

    // From the Magic screen: cast, a god for life, a prayer.
    expect(app.cast(glow!.id, 'the table').error).toBeNull();
    expect(app.worship('aurel', 'Aurel')).toBeNull();
    expect(app.worship('vask', 'Vask')).toBe('You can never change your god.');
    expect(app.pray(15, false).error).toBeNull();
    expect(app.world.value!.faith.god).toBe('aurel');
    expect(app.promptText()).toMatch(/Aurel/);

    // Horror costs sanity and shows on the Mind tab.
    await turn(host, app, 'We go down to the crypt.', 'The dead man sits up. ⟦d:horror⟧');
    expect(app.world.value!.psyche.sanity).toBeLessThan(100);

    // Crafting says what is missing rather than inventing materials.
    expect(app.craft('knife').error).toBeTruthy();
  });
});
