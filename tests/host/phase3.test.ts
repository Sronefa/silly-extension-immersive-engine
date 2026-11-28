// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { NPC_TICK_MARKER } from '../../src/ai/npcTick';
import { LORE_MARKER } from '../../src/agents/lorebook/agent';
import { FakeHost } from '../../src/host/fake';
import { parseMessage } from '../../src/ui/chatview/parse';

type D = Record<string, unknown>;

const inn = { name: 'The Rusty Anchor', kind: 'tavern', within: 'Saltmere', nameKnown: true, knownAs: '', description: 'A smoky harbor tavern.' };
const road = { name: 'Old North Road', kind: 'road', within: 'the Greywood', nameKnown: true, knownAs: '', description: '' };
const mira = { name: 'Mira', knownAs: '', nameKnown: true, description: 'a red-haired barmaid', secret: 'reports strangers to the harbor watch' };

const ROAD_TURNS = 9 * 6;

/** Day 1 at the inn, nine days on the road, back on day 10. */
function script(): Record<string, D> {
  const s: Record<string, D> = {
    greet: {
      activity: 'talk', minutes: 5, location: inn, present: [mira], tension: 'calm',
      people: [{ name: 'Mira', emotion: 'friendly', traits: ['sharp'], memories: [{ text: 'Ari paid for a room with a silver ring', about: 'player', importance: 6, emotion: 'curious' }], feelings: [{ toward: 'player', trust: 1, affection: 1, why: 'paid well' }] }],
    },
    hide: {
      // Mira went to the kitchen; the model wrongly claims she saw the dagger. The engine refuses it.
      activity: 'action', minutes: 3, present: [],
      people: [{ name: 'Mira', memories: [{ text: 'Ari hid a dagger under the mattress', about: 'player', importance: 7 }] }],
    },
    promise: {
      activity: 'talk', minutes: 10, present: [mira],
      people: [{ name: 'Mira', emotion: 'hopeful', matters: true, memories: [{ text: 'Ari promised to bring news of her brother from the north', about: 'player', importance: 8, core: true }] }],
      pledges: [{ kind: 'promise', from: 'player', to: 'Mira', text: 'bring news of her brother from the north', dueInDays: 14 }],
    },
  };
  // One day on the road: 24 hours in six replies, eating, drinking and sleeping like a real traveller.
  const day: D[] = [
    { activity: 'travel', minutes: 360, location: road, present: [], drank: { what: 'water', amount: 'mug' }, temperature: 'cool' },
    { activity: 'meal', minutes: 30, ate: { what: 'bread', portion: 'meal' }, drank: { what: 'water', amount: 'mug' } },
    { activity: 'travel', minutes: 300, drank: { what: 'water', amount: 'mug' } },
    { activity: 'rest', minutes: 210, ate: { what: 'cheese', portion: 'meal' }, drank: { what: 'stream water', amount: 'plenty' }, shelter: 'shelter' },
    { activity: 'sleep', minutes: 480, shelter: 'shelter', temperature: 'cool' },
    { activity: 'wash', minutes: 60, washed: true, drank: { what: 'stream water', amount: 'plenty' }, ate: { what: 'berries', portion: 'snack' } },
  ];
  for (let i = 0; i < ROAD_TURNS; i++) s[`road${i}`] = day[i % day.length]!;
  s.back = { activity: 'travel', minutes: 120, location: inn, present: [mira], people: [{ name: 'Mira', emotion: 'surprised' }] };
  s['back-alt'] = { activity: 'travel', minutes: 120, location: inn, present: [], people: [] };
  return s;
}

function setup() {
  const host = new FakeHost();
  host.names = { user: 'Ari', character: 'Narrator' };
  const deltas = script();
  const calls = { extraction: 0, tick: 0, lore: 0 };
  host.responder = (req) => {
    if (req.prompt.startsWith(EXTRACTION_MARKER)) {
      calls.extraction++;
      const keys = [...req.prompt.matchAll(/⟦d:([^⟧]+)⟧/g)].map((m) => m[1]!);
      return JSON.stringify(deltas[keys[keys.length - 1] ?? ''] ?? {});
    }
    if (req.prompt.startsWith(NPC_TICK_MARKER)) {
      calls.tick++;
      const away = /## Mira \[[^\]]*AWAY/.test(req.prompt);
      return JSON.stringify({ people: [{ name: 'Mira', did: away ? [{ text: `Asked travellers about the north road (tick ${calls.tick})`, visible: true }] : [], nowAt: 'The Rusty Anchor', mood: 'worried', opinions: [], gists: [] }] });
    }
    if (req.prompt.startsWith(LORE_MARKER)) {
      calls.lore++;
      return JSON.stringify({
        actions: [
          { op: 'update', ref: 'npc#0', sections: [{ name: 'Appearance', text: 'Red hair, ink-stained fingers.' }, { name: 'Identity', text: 'Mira is secretly a princess.' }] },
          { op: 'event', title: 'A promise at the Rusty Anchor', keys: ['promise'], sections: [{ name: 'What', text: 'Ari promised Mira news of her brother.' }] },
        ],
        done: true,
      });
    }
    return '{}';
  };
  return { host, calls };
}

describe('Phase 3 exit: people and memory', () => {
  it('an NPC met on day 1 remembers on day 10 what she saw, not what she could not see; a promoted NPC gets a lorebook entry by itself', async () => {
    const { host, calls } = setup();
    host.openChat('c1');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();

    host.receive('Mira takes the ring and hands you a key. ⟦d:greet⟧');
    await app.idle();
    host.send('I wait until she goes to the kitchen and hide my dagger.');
    host.receive('Alone, you slide the dagger under the mattress. ⟦d:hide⟧');
    await app.idle();
    expect(app.notes.value.some((n) => /Mira is not here and cannot remember/.test(n))).toBe(true);
    host.send('I promise to find her brother.');
    host.receive('Mira grips your hand. ⟦d:promise⟧');
    await app.idle();
    await new Promise((r) => setTimeout(r, 0));
    await app.idle();

    let w = app.world.value!;
    expect(w.npcs['n-mira']!.importance).toBe('important');
    const texts = w.people.minds['n-mira']!.episodes.map((e) => e.text);
    expect(texts).toEqual(expect.arrayContaining(['Ari paid for a room with a silver ring', 'Ari promised to bring news of her brother from the north']));
    expect(texts.join(' ')).not.toMatch(/dagger/);
    expect(texts.some((t) => /^First met Ari at The Rusty Anchor/.test(t))).toBe(true);

    // The lorebook agent made her entry without being asked, then enriched it; identity stayed frozen.
    await waitFor(() => calls.lore > 0);
    await app.loreIdle();
    const npcs = host.books.get('IE · c1 · NPCs')!;
    expect(npcs.entries).toHaveLength(1);
    expect(npcs.entries[0]!.comment).toBe('Mira');
    expect(npcs.entries[0]!.content).toMatch(/## Personality\nsharp\.[\s\S]*## Appearance\nRed hair, ink-stained/);
    expect(npcs.entries[0]!.content).not.toMatch(/princess/);
    expect(npcs.entries[0]!.content).toMatch(/Secrets \(narrator only; never reveal\)\nreports strangers/);
    expect(host.books.get('IE · c1 · Places')!.entries.map((e) => e.comment)).toContain('The Rusty Anchor');
    expect(host.books.get('IE · c1 · Events')!.entries[0]!.content).toMatch(/## When\n/);
    expect(app.lore.state.log.some((l) => /Gated: Mira: Identity is frozen/.test(l.text))).toBe(true);

    // Nine days on the road.
    for (let i = 0; i < ROAD_TURNS; i++) {
      host.send(`journey ${i}`);
      host.receive(`The road goes on. ⟦d:road${i}⟧`);
      await app.idle();
    }
    w = app.world.value!;
    expect(w.body.status).not.toBe('dead');
    const mind = w.people.minds['n-mira']!;
    // Her off-screen life moved on in batched ticks, and she reflected at night.
    expect(mind.offscreen.length).toBeGreaterThan(3);
    expect(w.npcs['n-mira']!.placeId).toBe('p-rusty-anchor');
    const ticksBefore = calls.tick;

    // Day 10: back at the inn.
    host.send('I return to the Rusty Anchor.');
    const backId = host.receive('Mira drops a tankard when she sees you. ⟦d:back⟧');
    await app.idle();
    w = app.world.value!;
    expect(Math.floor((w.clock.seconds - w.npcs['n-mira']!.firstSeen) / 86400)).toBeGreaterThanOrEqual(9);
    const state = host.prompts.get('state')!.text;
    expect(state).toMatch(/Since Ari last saw Mira \(\d+ days ago\): Asked travellers about the north road/);
    expect(state).toMatch(/\[Mind of Mira; narrator only:\]/);
    expect(state).toMatch(/silver ring/);
    expect(state).toMatch(/Open promise: Ari to Mira: bring news of her brother/);
    expect(state).not.toMatch(/dagger/);
    expect(host.prompts.get('lore')!.text).toMatch(/\[NPC\] Mira/);
    expect(host.prompts.get('format')!.text).toMatch(/\[Name\|emotion\]/);

    // Swipe the reunion away and back: the cached world tick replays without a new model call.
    const exact = structuredClone(app.world.value!);
    host.swipe(backId, 'Nobody you know is here. ⟦d:back-alt⟧');
    await app.idle();
    expect(app.world.value!.scene.present).toEqual([]);
    host.swipe(backId, 'Mira drops a tankard when she sees you. ⟦d:back⟧');
    await app.idle();
    expect(app.world.value).toEqual(exact);
    expect(calls.tick).toBeLessThanOrEqual(ticksBefore + 1);
  });
});

describe('chat view parsing', () => {
  it('splits narration, tagged speakers, thoughts, shouts, whispers and actions', () => {
    const segs = parseMessage(
      'The tavern is loud.\n[Mira|worried] "Are you hurt?" She looks at your arm.\n[Bram|angry|shout] "Out!" [Mira|scared|whisper] "Please, not now."\n*You step back.*\n[Mira|sad|think] "He will never change."',
    );
    expect(segs.map((s) => (s.kind === 'speech' ? `${s.kind}:${s.speaker}:${s.emotion}:${s.mode}:${s.text}` : `${s.kind}:${s.text}`))).toEqual([
      'narration:The tavern is loud.',
      'speech:Mira:worried:say:Are you hurt?',
      'narration:She looks at your arm.',
      'speech:Bram:angry:shout:Out!',
      'speech:Mira:scared:whisper:Please, not now.',
      'action:You step back.',
      'speech:Mira:sad:think:He will never change.',
    ]);
  });

  it('attributes untagged lines from the extraction, or a careful guess, else keeps prose', () => {
    const hinted = parseMessage('"Welcome back," says the woman behind the bar.', { speakers: [{ name: 'Mira', emotion: 'warm', opening: 'Welcome back' }] });
    expect(hinted[0]).toMatchObject({ kind: 'speech', speaker: 'Mira', emotion: 'warm', text: 'Welcome back,' });
    const guessed = parseMessage('Bram grunted. "Took you long enough," he said.', { present: ['Bram', 'Mira'] });
    expect(guessed.map((s) => s.kind)).toEqual(['narration', 'speech', 'narration']);
    const unsure = parseMessage('"Run," someone said, and Bram and Mira both turned.', { present: ['Bram', 'Mira'] });
    expect(unsure).toEqual([{ kind: 'narration', text: '"Run," someone said, and Bram and Mira both turned.' }]);
    const player = parseMessage('*I sit down.* Hello there.', { player: 'Ari' });
    expect(player.map((s) => s.kind)).toEqual(['speech']);
  });
});

async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}
