import { describe, expect, it } from 'vitest';
import { BeatLog, beatPrompt, engineLine } from '../../src/game/beats';
import { BarkService, barkKey, pickBark } from '../../src/ai/barks';
import type { BarkBank } from '../../src/ai/barks';
import { cleanChips } from '../../src/ai/chips';
import { SIDE_JOBS, parseSettings, routesOf } from '../../src/settings';
import { createWorld } from '../../src/core/world';
import type { JobSpec } from '../../src/ai/gateway';

describe('beats', () => {
  it('waits for a run of small things and a pause, or a big moment', () => {
    const log = new BeatLog();
    log.push('opened the door', false, 0);
    log.push('sat down on the chair', false, 1000);
    expect(log.due(30_000)).toBe(false);
    log.push('picked up the mug', false, 2000);
    expect(log.due(10_000)).toBe(false);
    expect(log.due(22_000)).toBe(true);
    const taken = log.take(22_000);
    expect(taken.map((e) => e.text)).toEqual(['opened the door', 'sat down on the chair', 'picked up the mug']);
    expect(log.due(23_000)).toBe(false);
    log.push('found a stash', true, 24_000);
    // Not two beats too close together.
    expect(log.due(25_000)).toBe(false);
    expect(log.due(31_000)).toBe(true);
  });

  it('tells overheard talk in the next beat without letting it start or hold one back', () => {
    const log = new BeatLog();
    log.push('opened the door', false, 0);
    log.push('sat down on the chair', false, 1000);
    log.push('picked up the mug', false, 2000);
    log.hear('overheard Bram tell Mira: "the north road is closed"', 15_000);
    log.hear('overheard Bram tell Mira: "the north road is closed"', 16_000);
    // The pause counts from the last thing done, not from what was heard.
    expect(log.due(22_000)).toBe(true);
    expect(log.take(22_000).map((e) => e.text)).toEqual(['opened the door', 'sat down on the chair', 'picked up the mug', 'overheard Bram tell Mira: "the north road is closed"']);
    log.hear('overheard a rumour', 40_000);
    expect(log.due(90_000)).toBe(false);
  });

  it('reads fidgeting with a door and repeated searches as one thing', () => {
    const log = new BeatLog();
    log.push('opened the door', false, 0);
    log.push('closed the door', false, 1);
    log.push('searched and found nothing', false, 2);
    log.push('searched and found nothing', false, 3);
    expect(log.entries.map((e) => e.text)).toEqual(['closed the door', 'searched and found nothing']);
  });

  it('tells the narrator only what was done, and has a plain line when it cannot', () => {
    const p = beatPrompt([{ text: 'drank from the mug', at: 0, big: false }], 'Aren');
    expect(p).toContain('Aren: drank from the mug');
    expect(p).toContain('Do not add actions');
    expect(engineLine([{ text: 'drank from the mug', at: 0, big: false }])).toBe('You drank from the mug.');
  });

  it('a reply from the player covers what was done', () => {
    const log = new BeatLog();
    log.push('found a stash', true, 0);
    log.clear();
    expect(log.due(60_000)).toBe(false);
  });
});

describe('bark banks', () => {
  const bank: BarkBank = { greet: ['Evening.', 'Welcome.'], idle: [], work: ['Busy night.'], complain: [], react: [], chat: [] };

  it('plays a different line than the last', () => {
    expect(pickBark(bank, 'greet', 'Evening.', () => 0)).toBe('Welcome.');
    expect(pickBark(bank, 'idle', null)).toBeNull();
    expect(pickBark(null, 'greet', null)).toBeNull();
  });

  it('is written once per mood and situation, and kept', async () => {
    const store = new Map<string, unknown>();
    const bulk = { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: unknown) => void store.set(k, v), remove: async (k: string) => void store.delete(k), keys: async () => [...store.keys()] };
    let calls = 0;
    const run = async <T>(spec: JobSpec<T>) => {
      calls++;
      expect(spec.type).toBe('barks');
      return spec.schema.parse(bank) as T;
    };
    const w = createWorld('w1', 0);
    w.npcs.n1 = { id: 'n1', name: 'Wenna', knownAs: '', nameKnown: true, description: 'a barmaid', placeId: null, status: 'alive', importance: 'background', firstSeen: 0, lastSeen: 0, secret: '' };
    const svc = new BarkService(bulk as never, run);
    expect(await svc.get(w, 'n1')).toMatchObject({ greet: ['Evening.', 'Welcome.'] });
    await svc.get(w, 'n1');
    expect(calls).toBe(1);
    // A new service (a reload) reads the kept bank.
    const again = new BarkService(bulk as never, run);
    expect(await again.get(w, 'n1')).not.toBeNull();
    expect(calls).toBe(1);
    // A change of mood writes a fresh bank; the old one plays meanwhile.
    w.people.minds.n1 = { ...(w.people.minds.n1 ?? {}), emotion: 'furious' } as never;
    expect(barkKey(w, 'n1')).toContain('furious');
    expect(await again.get(w, 'n1')).not.toBeNull();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toBe(2);
  });
});

describe('reply chips and the side model', () => {
  it('cleans chips', () => {
    expect(cleanChips(['"Hello there."', 'hello there.', '', 'Who asks?', 'Go away.', 'More'])).toEqual(['Hello there.', 'Who asks?', 'Go away.']);
  });

  it('sends the side calls to the chosen side model, never the narrator', () => {
    const s = parseSettings({ gateway: { side: 'cheap', routes: { lorebook: 'big' } } });
    const r = routesOf(s.gateway);
    for (const j of SIDE_JOBS) expect(r[j]).toBe(j === 'lorebook' ? 'big' : 'cheap');
    expect(r.narrator).toBeUndefined();
    expect(routesOf(parseSettings({}).gateway)).toEqual({});
  });
});

describe('never a broken screen', () => {
  it('retries the narrator once, then leaves a Backstage mark for an engine line', async () => {
    const { signal } = await import('@preact/signals');
    const { safeNarrate } = await import('../../src/ui/game');
    let n = 0;
    const app = { notes: signal<string[]>([]), host: { narrate: async () => (n++ === 0 ? Promise.reject(new Error('timeout')) : 'The fire pops.') } };
    expect(await safeNarrate(app as never, 'x', 'write a beat', 1)).toBe('The fire pops.');
    expect(app.notes.value).toEqual([]);
    const down = { notes: signal<string[]>([]), host: { narrate: async () => Promise.reject(new Error('502')) } };
    expect(await safeNarrate(down as never, 'x', 'write a beat', 1)).toBeNull();
    expect(down.notes.value[0]).toContain('could not write a beat');
  });
});
