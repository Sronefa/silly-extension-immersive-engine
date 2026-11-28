import { describe, expect, it } from 'vitest';
import type { JobSpec } from '../../src/ai/gateway';
import { MapService } from '../../src/agents/map/agent';
import type { Plan } from '../../src/agents/map/plan';
import { createWorld } from '../../src/core/world';
import type { World } from '../../src/core/world';

function world(): World {
  const w = createWorld('w1');
  w.places['inn'] = { id: 'inn', name: 'The Gilded Gull', knownAs: 'an inn', nameKnown: true, kind: 'building', parentId: null, description: 'A harbor inn.', firstVisited: null };
  w.places['tap'] = { id: 'tap', name: 'the taproom', knownAs: '', nameKnown: true, kind: 'room', parentId: 'inn', description: '', firstVisited: null };
  w.places['street'] = { id: 'street', name: 'Harbor Street', knownAs: '', nameKnown: true, kind: 'outdoors', parentId: null, description: '', firstVisited: null };
  w.player.placeId = 'tap';
  return w;
}

const PLAN: Plan = {
  kind: 'inn',
  wealth: 'modest',
  style: 'timber',
  storeys: [{ name: 'Ground floor', rooms: [{ name: 'the taproom', purpose: 'common room', size: 'large', light: 'bright', users: '', storage: '' }, { name: 'the cellar stairs room', purpose: 'storeroom', size: 'small', light: 'dark', users: '', storage: '' }] }],
  cellar: [],
  links: [],
  entrance: 'the taproom',
  secrets: [{ kind: 'stash', room: 'the taproom', note: 'Night takings.', holds: '30 silver', difficulty: 'easy' }],
};

function setup(plan: Plan = PLAN) {
  const store = new Map<string, unknown>();
  const bulk = { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, structuredClone(v)), remove: async (k: string) => void store.delete(k) };
  const jobs: JobSpec<unknown>[] = [];
  const built: { id: string; text: string; secrets: string }[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const run = async <T,>(spec: JobSpec<T>): Promise<T> => {
    jobs.push(spec as JobSpec<unknown>);
    await gate;
    return spec.schema.parse(plan);
  };
  const lore = {
    placeRecord: (id: string) => (id === 'inn' ? { title: 'The Gilded Gull', identity: 'An inn run by Bram.', layout: 'A taproom with a big hearth.', atmosphere: '', people: '', secrets: 'Bram fences stolen goods.', built: '' } : null),
    writeBuilt: async (id: string, text: string, _stamp: string, secrets = '') => {
      built.push({ id, text, secrets });
      return true;
    },
  };
  const map = new MapService(bulk, run, lore);
  return { map, store, jobs, built, release };
}

describe('map agent', () => {
  it('finds the building a place is in', () => {
    const w = world();
    expect(MapService.buildingOf(w, 'tap')?.id).toBe('inn');
    expect(MapService.buildingOf(w, 'inn')?.id).toBe('inn');
    expect(MapService.buildingOf(w, 'street')).toBeNull();
  });

  it('sketches at once, then the model plan replaces the sketch while unseen', async () => {
    const { map, jobs, built, release } = setup();
    const w = world();
    const job = map.ensure(w);
    // The sketch is there before the model answers: no loading screen.
    await new Promise((r) => setTimeout(r, 0));
    const first = await map.place(w);
    expect(first?.source).toBe('sketch');
    expect(first?.storeys.length).toBeGreaterThan(0);
    // The model is asked with the place record and the rooms the story named.
    expect(jobs[0]!.type).toBe('map-plan');
    expect(jobs[0]!.prompt).toMatch(/A taproom with a big hearth/);
    expect(jobs[0]!.prompt).toMatch(/the taproom/);
    release();
    await job;
    const next = await map.place(w);
    expect(next?.source).toBe('agent');
    // The player starts in the taproom (the tracker's room).
    expect(next?.start.at).not.toBeNull();
    // What was built went back to the lorebook, with the secret for the narrator.
    expect(built.at(-1)).toMatchObject({ id: 'inn' });
    expect(built.at(-1)!.text).toMatch(/the taproom/);
    expect(built.at(-1)!.secrets).toMatch(/30 silver/);
  });

  it('never changes a building the player has seen', async () => {
    const { map, release } = setup();
    const w = world();
    const job = map.ensure(w);
    await new Promise((r) => setTimeout(r, 0));
    const seen = await map.place(w);
    await map.lock(w, 'inn');
    release();
    await job;
    const after = await map.place(w);
    expect(after?.source).toBe('sketch');
    expect(JSON.stringify(after?.storeys)).toBe(JSON.stringify(seen?.storeys));
  });

  it('builds nothing outdoors', async () => {
    const { map, jobs } = setup();
    const w = world();
    w.player.placeId = 'street';
    await map.ensure(w);
    expect(await map.place(w)).toBeNull();
    expect(jobs).toEqual([]);
  });
});
