import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { EXTRACTION_MARKER, FIX_MARKER } from '../../src/ai/extraction';
import type { World } from '../../src/core';
import { FakeHost } from '../../src/host/fake';

/**
 * Chat sync against a fake SillyTavern with a scripted model. Every reply carries a marker ⟦d:key⟧ and
 * the fake extraction model answers with the delta scripted for that key, so the tests know exactly
 * what the state must be after every message.
 */

type D = Record<string, unknown>;

function setup(deltas: Record<string, D>) {
  const host = new FakeHost();
  host.names = { user: 'Ari', character: 'Narrator' };
  let extractions = 0;
  host.responder = (req) => {
    if (req.prompt.startsWith(FIX_MARKER)) return JSON.stringify(deltas.fix ?? {});
    if (!req.prompt.startsWith(EXTRACTION_MARKER)) throw new Error('unexpected job');
    extractions++;
    const keys = [...req.prompt.matchAll(/⟦d:([^⟧]+)⟧/g)].map((m) => m[1]!);
    const key = keys[keys.length - 1];
    return JSON.stringify(key !== undefined ? (deltas[key] ?? {}) : {});
  };
  return { host, count: () => extractions };
}

async function boot(host: FakeHost, chat = 'c1') {
  host.openChat(chat);
  const app = new EngineApp(host, { saveDelay: 0 });
  await app.start();
  await app.idle();
  return app;
}

const place = (name: string, within: string | null = null) => ({ name, kind: 'building', within, nameKnown: true, knownAs: '', description: '' });
const person = (name: string, nameKnown = true, knownAs = '') => ({ name, knownAs, nameKnown, description: '', secret: '' });

describe('chat sync', () => {
  it('reads every reply, rewinds swipes exactly and swiping back costs no model call', async () => {
    const { host, count } = setup({
      g: { activity: 'talk', minutes: 2, location: place('The Rusty Anchor', 'Saltmere'), present: [person('Bram')], mood: 'cosy', tension: 'calm' },
      a: { activity: 'meal', minutes: 30, present: [person('Bram'), person('Mara', false, 'the hooded woman')], tension: 'uneasy' },
      b: { activity: 'fight', minutes: 2, present: [], tension: 'deadly' },
    });
    const app = await boot(host);
    host.receive('Welcome to the inn. ⟦d:g⟧');
    await app.idle();
    const afterGreeting = structuredClone(app.world.value!);
    expect(afterGreeting.tracker.trackingFrom).toBe(0);
    expect(afterGreeting.player.placeId).toBe('p-rusty-anchor');

    host.send('I order stew.');
    host.receive('The stew arrives; a hooded woman sits down. ⟦d:a⟧');
    await app.idle();
    const afterA = structuredClone(app.world.value!);
    expect(afterA.clock.seconds - afterGreeting.clock.seconds).toBe(30 * 60);
    expect(afterA.scene.present).toEqual(['n-bram', 'n-hooded-woman']);
    expect(count()).toBe(2);

    // Swipe: the new swipe starts empty while it generates; the world goes back to before message 2.
    host.swipe(2, '');
    await app.idle();
    expect(app.world.value).toEqual(afterGreeting);
    host.finishSwipe(2, 'A brawl breaks out! ⟦d:b⟧');
    await app.idle();
    expect(app.world.value!.scene.tension).toBe(93);
    expect(count()).toBe(3);

    // Swipe back to the first reply: exact same state, read from the cache.
    host.swipe(2, 'The stew arrives; a hooded woman sits down. ⟦d:a⟧');
    await app.idle();
    expect(app.world.value).toEqual(afterA);
    expect(count()).toBe(3);

    // SillyTavern's own swipe keeps the old text while the new one generates: the narrator still gets the
    // state before the reply, and a stopped swipe puts the old reply's state back.
    await host.regenerate(2);
    expect(app.world.value).toEqual(afterGreeting);
    expect(host.prompts.get('state')!.text).toContain('Bram');
    expect(host.prompts.get('state')!.text).not.toContain('hooded');
    host.emit('generation-ended');
    await app.idle();
    expect(app.world.value).toEqual(afterA);
    await host.regenerate(2);
    host.finishSwipe(2, 'A brawl breaks out! ⟦d:b⟧');
    await app.idle();
    expect(app.world.value!.scene.tension).toBe(93);
    expect(count()).toBe(3);
  });

  it('handles edits and deletes, keeps corrections across swipes, and survives a reload', async () => {
    const { host, count } = setup({
      g: { minutes: 1, location: place('Gate'), present: [person('Guard')] },
      a: { activity: 'walk', minutes: 20, location: place('Market'), present: [] },
      a2: { activity: 'walk', minutes: 25, location: place('Temple'), present: [] },
      b: { activity: 'trade', minutes: 10, present: [person('Merchant')] },
    });
    const app = await boot(host);
    host.receive('At the gate. ⟦d:g⟧');
    host.send('Go to the market');
    host.receive('You walk to the market. ⟦d:a⟧');
    host.send('Buy apples');
    host.receive('The merchant sells you apples. ⟦d:b⟧');
    await app.idle();
    expect(app.world.value!.player.placeId).toBe('p-market');
    expect(count()).toBe(3);

    // Edit message 2: everything from there is rebuilt; message 4 comes from the cache, only 2 is re-read.
    host.edit(2, 'You walk to the temple instead. ⟦d:a2⟧');
    await app.idle();
    expect(app.world.value!.player.placeId).toBe('p-temple');
    expect(app.world.value!.scene.present).toEqual(['n-merchant']);
    expect(count()).toBe(4);

    // A manual correction after the last reply survives a swipe of that reply.
    app.correct([{ type: 'player.set', payload: { name: 'Ari the Bold' } }], 'user');
    host.swipe(4, '');
    await app.idle();
    expect(app.world.value!.player.name).toBe('Ari the Bold');
    host.finishSwipe(4, 'The merchant sells you apples. ⟦d:b⟧');
    await app.idle();
    expect(app.world.value!.player.name).toBe('Ari the Bold');
    const before = structuredClone(app.world.value!);
    await app.flush();

    // Reload: same world, nothing re-read.
    app.stop();
    const host2 = new FakeHost({ storage: host.storage, chats: host.chats });
    host2.messages.set('c1', host.messages.get('c1')!);
    host2.responder = host.responder;
    const app2 = await boot(host2);
    expect(app2.world.value).toEqual(before);
    expect(count()).toBe(4); // the swiped-in text matched a cached read

    // Delete the last two messages: back to the state after message 2, and the correction goes with them.
    host2.deleteFrom(3);
    await app2.idle();
    expect(app2.world.value!.player.placeId).toBe('p-temple');
    expect(app2.world.value!.scene.present).toEqual([]);
    expect(app2.world.value!.player.name).toBe('Ari'); // the persona name, set when tracking started
  });

  it('starts tracking an existing chat at its latest reply, injects the state, and waits for it', async () => {
    const { host, count } = setup({ late: { location: place('Lighthouse'), present: [person('Keeper')] } });
    host.openChat('old');
    host.send('hello');
    host.receive('Long ago...');
    host.send('and then');
    host.receive('Now at the lighthouse. ⟦d:late⟧');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();
    expect(app.world.value!.tracker.trackingFrom).toBe(3);
    expect(count()).toBe(1);
    expect(app.world.value!.player.placeId).toBe('p-lighthouse');

    // The interceptor waits for a pending read, then puts the state in words into the prompt.
    host.send('look around');
    host.messages.get('old')!.push({ id: 5, isUser: false, isSystem: false, name: 'Narrator', text: 'Gulls. ⟦d:late⟧' });
    await host.interceptor!([], 4096, () => {}, 'normal');
    const prompt = host.prompts.get('state')!;
    expect(prompt.options).toMatchObject({ position: 'in-chat', depth: 1, role: 'system' });
    expect(prompt.text).toMatch(/Place: Lighthouse/);
    expect(prompt.text).toMatch(/Present with Ari:\n- Keeper/);
    expect(count()).toBe(2);
  });

  it('proposes an AI fix and applies it as a correction', async () => {
    const { host } = setup({
      g: { minutes: 1, location: place('Cellar'), present: [person('Rat catcher')] },
      fix: { minutes: -30, present: [], explanation: 'The rat catcher left.' },
    });
    const app = await boot(host);
    host.receive('In the cellar. ⟦d:g⟧');
    await app.idle();
    const t = app.world.value!.clock.seconds;
    const proposal = await app.proposeFix('the rat catcher left and it is earlier');
    expect(proposal.explanation).toBe('The rat catcher left.');
    expect(proposal.patches.map((p) => p.type)).toEqual(['clock.set', 'scene.present']);
    app.correct(proposal.patches, 'ai-fix');
    expect(app.world.value!.clock.seconds).toBe(t - 1800);
    expect(app.world.value!.scene.present).toEqual([]);
    expect(app.log().at(-1)).toMatchObject({ source: 'ai-fix', messageId: 0 });
  });

  it('keeps going when the model fails, and skips extraction when switched off', async () => {
    const host = new FakeHost();
    host.responder = () => 'not json at all';
    const app = await boot(host);
    host.receive('Hello there.');
    await app.idle();
    expect(app.warning.value).toMatch(/Could not read message 0/);
    expect(app.status.value).toBe('ready');
    app.updateSettings((s) => ({ ...s, tracker: { ...s.tracker, extraction: false } }));
    const calls = host.model.requests.length;
    host.send('hi');
    host.receive('Another reply.');
    await app.idle();
    expect(host.model.requests.length).toBe(calls);
  });
});

/**
 * Phase 1 exit test, headless: a 100-message chat (50 turns) keeps time, place and who is present
 * consistent, and swiping any reply restores the exact earlier state.
 */
describe('100-message replay', () => {
  const places = ['Gate', 'Market', 'Temple', 'Harbor', 'Inn'];
  const people = ['Bram', 'Mara', 'Iven', 'Sola', 'Tamsin', 'Oro'];

  function scenario() {
    const deltas: Record<string, D> = {};
    const expected: { place: string; present: string[]; minutes: number }[] = [];
    for (let i = 0; i < 50; i++) {
      const p = places[Math.floor(i / 7) % places.length]!;
      const present = people.filter((_, j) => (i + j) % 3 === 0).slice(0, 1 + (i % 3));
      const minutes = 1 + ((i * 7) % 13);
      deltas[`t${i}`] = { activity: 'talk', minutes, location: place(p, 'Saltmere'), present: present.map((n) => person(n)), mood: 'busy', tension: i % 10 === 9 ? 'tense' : 'calm' };
      deltas[`t${i}-alt`] = { activity: 'walk', minutes: 40, location: place('Alley', 'Saltmere'), present: [person('Thief')], tension: 'dangerous' };
      expected.push({ place: p, present, minutes });
    }
    return { deltas, expected };
  }

  it('stays consistent over 100 messages and every swipe restores the exact earlier state', async () => {
    const { deltas, expected } = scenario();
    const { host, count } = setup(deltas);
    const app = await boot(host);
    const after: World[] = [];
    let clock = app.world.value!.clock.seconds;

    for (let i = 0; i < 50; i++) {
      host.send(`turn ${i}`);
      const id = host.receive(`Reply ${i}. ⟦d:t${i}⟧`);
      await app.idle();
      const w = app.world.value!;
      const e = expected[i]!;
      expect(w.clock.seconds - clock).toBe(e.minutes * 60);
      clock = w.clock.seconds;
      expect(w.places[w.player.placeId!]!.name).toBe(e.place);
      expect(w.places[w.player.placeId!]!.parentId).toBe('p-saltmere');
      expect(w.scene.present.map((pid) => w.npcs[pid]!.name)).toEqual(e.present);
      for (const pid of w.scene.present) expect(w.npcs[pid]!.lastSeen).toBe(w.clock.seconds);
      after[id] = structuredClone(w);
    }
    expect(host.getChat()).toHaveLength(100);
    expect(count()).toBe(50);
    expect(Object.keys(app.world.value!.places).sort()).toEqual(['p-gate', 'p-harbor', 'p-inn', 'p-market', 'p-saltmere', 'p-temple']);

    // Swipe the last reply away and back.
    host.swipe(99, '');
    await app.idle();
    expect(app.world.value).toEqual(after[97]);
    host.finishSwipe(99, `Other ${49}. ⟦d:t49-alt⟧`);
    await app.idle();
    expect(app.world.value!.places[app.world.value!.player.placeId!]!.name).toBe('Alley');
    host.swipe(99, 'Reply 49. ⟦d:t49⟧');
    await app.idle();
    expect(app.world.value).toEqual(after[99]);

    // Delete back to the middle, regenerate there, then check deep history.
    host.deleteFrom(61);
    await app.idle();
    expect(app.world.value).toEqual(after[59]);
    host.swipe(59, '');
    await app.idle();
    expect(app.world.value).toEqual(after[57]);
    host.finishSwipe(59, 'Reply 29. ⟦d:t29⟧');
    await app.idle();
    expect(app.world.value).toEqual(after[59]);
    // Only the two alternative replies cost new reads; every restore came from the cache.
    expect(count()).toBe(51);
  });
});
