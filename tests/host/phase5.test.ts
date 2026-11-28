// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { DECIDER_MARKER } from '../../src/ai/decider';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { FakeHost } from '../../src/host/fake';

type D = Record<string, unknown>;

const stall = { name: 'Harbor Market', kind: 'market', within: 'Saltmere', nameKnown: true, knownAs: '', description: 'Stalls along the quay.' };
const tam = { name: 'Tam', knownAs: '', nameKnown: true, description: 'a stout lantern seller', secret: '' };

const DELTAS: Record<string, D> = {
  meet: { activity: 'talk', minutes: 5, location: stall, present: [tam], tension: 'calm' },
  talk: { activity: 'talk', minutes: 2, present: [tam] },
};

/** What the decider answers for each player message, by a ⟪k:key⟫ mark in it. */
const DECISIONS: Record<string, D> = {
  ask: {
    kind: 'social', what: 'haggle for the lantern',
    social: { npc: 'Tam', game: 'haggle', goal: 'a cheaper lantern', approach: 'reason', fit: 0.3, wording: 0.2, offer: null, asked: 20, item: 'brass lantern', currency: 'silver' },
    profile: { wants: ['steady customers'], fears: ['the guild fee'], values: ['honest dealing'], soft: [{ text: 'his daughter', approach: 'flattery' }], walls: [], greed: 0.5, courage: 0.5, compassion: 0.6, wariness: 0.4, patience: 6 },
  },
  offer: { kind: 'social', what: 'offer 12', social: { npc: 'Tam', game: 'haggle', approach: 'reason', fit: 0.5, wording: 0.5, offer: 12 } },
  climb: { kind: 'check', what: 'climb the warehouse wall', skill: 'climbing', attribute: 'strength', difficulty: 'hard', modifiers: [{ why: 'wet stones', value: -0.5 }], hands: true },
  look: { kind: 'none' },
};

function setup() {
  const host = new FakeHost();
  host.names = { user: 'Ari', character: 'Narrator' };
  const calls = { decider: 0 };
  host.responder = (req) => {
    if (req.prompt.startsWith(EXTRACTION_MARKER)) {
      const keys = [...req.prompt.matchAll(/⟦d:([^⟧]+)⟧/g)].map((m) => m[1]!);
      return JSON.stringify(DELTAS[keys[keys.length - 1] ?? ''] ?? {});
    }
    if (req.prompt.startsWith(DECIDER_MARKER)) {
      calls.decider++;
      const keys = [...req.prompt.matchAll(/⟪k:([^⟫]+)⟫/g)].map((m) => m[1]!);
      return JSON.stringify(DECISIONS[keys[keys.length - 1] ?? ''] ?? { kind: 'none' });
    }
    return '{}';
  };
  return { host, calls };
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

describe('Phase 5 exit: the engine resolves before the narrator writes', () => {
  it('a haggle runs on the rules, lands with the reply and a swipe keeps the same outcome', async () => {
    const { host, calls } = setup();
    host.openChat('c1');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();

    host.receive('Tam polishes a brass lantern at his stall. ⟦d:meet⟧');
    await app.idle();
    expect(app.world.value!.scene.present.length).toBe(1);

    const o1 = await turn(host, app, 'How much for that lantern? ⟪k:ask⟫', '"Twenty silver," Tam says. ⟦d:talk⟧');
    expect(o1).toContain('haggling with Tam begins');
    const w1 = app.world.value!;
    const tamId = w1.scene.present[0]!;
    expect(w1.mechanics.social.profiles[tamId]?.wants).toContain('steady customers');
    expect(w1.mechanics.social.encounter?.haggle?.counter).toBe(20);
    // The outcome is told once: after the reply it is gone from the prompt.
    expect(host.prompts.get('outcome')?.text).toBe('');

    const o2 = await turn(host, app, 'I can give you twelve. ⟪k:offer⟫', 'Tam scratches his beard. ⟦d:talk⟧');
    expect(o2).toMatch(/ENGINE \(social, haggle with Tam\)/);
    const enc = app.world.value!.mechanics.social.encounter;
    const counter = enc?.haggle?.counter ?? app.world.value!.mechanics.outcomes.at(-1)?.text;
    expect(calls.decider).toBe(2);

    // Swipe the reply: same outcome, no new decider call, same state.
    const replyId = host.getChat().length - 1;
    await host.regenerate(replyId);
    expect(calls.decider).toBe(2);
    expect(host.prompts.get('outcome')?.text).toBe(o2);
    host.finishSwipe(replyId, 'Tam laughs. ⟦d:talk⟧');
    host.emit('generation-ended');
    await app.idle();
    const after = app.world.value!.mechanics.social.encounter?.haggle?.counter ?? app.world.value!.mechanics.outcomes.at(-1)?.text;
    expect(after).toEqual(counter);
  });

  it('a check is graded by the engine, recorded with its factors, and plain moves cost nothing', async () => {
    const { host, calls } = setup();
    host.openChat('c2');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();
    host.receive('Rain on the quay. ⟦d:meet⟧');
    await app.idle();

    const o = await turn(host, app, 'I climb the warehouse wall. ⟪k:climb⟫', 'You haul yourself up. ⟦d:talk⟧');
    expect(o).toMatch(/ENGINE RESULT for the player's attempt \(climb the warehouse wall\): (DISASTER|FAILURE|PARTIAL|SUCCESS|TRIUMPH)/);
    const last = app.world.value!.mechanics.outcomes.at(-1)!;
    expect(last.kind).toBe('check');
    expect(last.factors.join(' ')).toContain('wet stones');
    expect(app.world.value!.body.skills.climbing).toBeDefined();

    const none = await turn(host, app, 'I look around. ⟪k:look⟫', 'Gulls. ⟦d:talk⟧');
    expect(none).toBe('');
    expect(calls.decider).toBe(2);

    // Off in settings: no decider call at all.
    app.updateSettings((s) => ({ ...s, mechanics: { decider: false } }));
    await turn(host, app, 'I climb again. ⟪k:climb⟫', 'You rest. ⟦d:talk⟧');
    expect(calls.decider).toBe(2);
  });
});
