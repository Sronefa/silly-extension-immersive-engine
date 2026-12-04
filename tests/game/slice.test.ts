import { describe, expect, it } from 'vitest';
import { PlatesJob, candleLevel, closingTime, diceRound, fireLevel, lookWords, nightOf, overheard, patronsAt, LOG_BURN_S } from '../../src/game/tavern';
import { SLICE, isSliceInn, slicePatches } from '../../src/content/slice';
import { createWorld } from '../../src/core/world';
import { applyPatches } from '../../src/core/patch';
import { createTracker } from '../../src/systems/tracker';

describe('tavern time you can feel', () => {
  it('fills at evening and empties at night', () => {
    expect(patronsAt(3)).toBe(0);
    expect(patronsAt(9)).toBeLessThan(patronsAt(19));
    expect(patronsAt(19)).toBe(5);
    expect(patronsAt(23)).toBe(1);
    expect(patronsAt(-5)).toBe(patronsAt(19));
  });

  it('burns candles down from dusk, and lets the fire die without logs', () => {
    expect(candleLevel(17)).toBe(1);
    expect(candleLevel(21)).toBeLessThan(candleLevel(18));
    expect(candleLevel(3)).toBeGreaterThanOrEqual(0.12);
    expect(candleLevel(12)).toBe(0.35);
    expect(fireLevel(0)).toBe(1);
    expect(fireLevel(LOG_BURN_S / 2)).toBeCloseTo(0.5);
    expect(fireLevel(LOG_BURN_S * 2)).toBe(0);
  });

  it('calls closing time once a night', () => {
    expect(closingTime(22)).toBe(false);
    expect(closingTime(23)).toBe(true);
    expect(closingTime(2)).toBe(true);
    expect(closingTime(6)).toBe(false);
    // 23:00 and 02:00 the next morning belong to the same night.
    const day = 10 * 86400;
    expect(nightOf(day + 23 * 3600)).toBe(nightOf(day + 86400 + 2 * 3600));
    expect(nightOf(day + 23 * 3600)).not.toBe(nightOf(day + 86400 + 23 * 3600));
  });
});

describe('things to do with your hands', () => {
  it('carries three plates for a meal and a bed', () => {
    const job = new PlatesJob();
    expect(job.serve()).toMatch(/first/);
    job.take();
    expect(job.take()).toMatch(/full/);
    job.serve();
    job.take();
    job.serve();
    job.take();
    expect(job.serve()).toMatch(/job done/);
    expect(job.done).toBe(true);
    expect(job.take()).toMatch(/keeper/);
  });

  it('throws two dice each, the higher total wins', () => {
    const seq = [0.99, 0.99, 0, 0];
    let i = 0;
    const r = diceRound(() => seq[i++]!);
    expect(r).toEqual({ mine: [6, 6], theirs: [1, 1], result: 'win' });
    expect(diceRound(() => 0.5).result).toBe('draw');
  });
});

describe('people notice you', () => {
  it('reads how you look in plain words', () => {
    expect(lookWords({ wet: 0, bloody: false, armed: null, undressed: false, heightM: 1.7 })).toEqual([]);
    expect(lookWords({ wet: 60, bloody: true, armed: 'a sword', undressed: false, heightM: 0.3 })).toEqual(['soaked to the skin', 'bloody', 'armed with a sword', 'tiny (30 cm)']);
    expect(lookWords({ wet: 25, bloody: false, armed: null, undressed: true, heightM: 3 })).toEqual(['wet from the rain', 'barely dressed', 'a giant (3.0 m)']);
  });

  it('hears the whole line near, some words further, a murmur far', () => {
    const line = 'the miller owes money to the wrong people';
    expect(overheard(line, 2)).toEqual({ text: line, whole: true });
    const mid = overheard(line, 6);
    expect(mid.whole).toBe(false);
    expect(mid.text.startsWith('…')).toBe(true);
    expect(mid.text.endsWith('wrong people')).toBe(true);
    expect(overheard(line, 12).text).toBe('(murmuring)');
  });
});

describe('the slice on the map', () => {
  it('puts Hollowmere on its atlas spot with the east road to Ashford and its bridge', () => {
    const registry = createTracker().patches;
    let w = createWorld('slice-test');
    const r0 = applyPatches(
      w,
      [
        { type: 'place.upsert', payload: { id: 'hm', name: SLICE.village, knownAs: 'a village', nameKnown: true, kind: 'settlement', parentId: null, description: '', firstVisited: null } },
        { type: 'place.upsert', payload: { id: 'inn', name: SLICE.inn, knownAs: 'an inn', nameKnown: true, kind: 'building', parentId: 'hm', description: '', firstVisited: null } },
        { type: 'place.upsert', payload: { id: 'tap', name: 'the common room', knownAs: 'a common room', nameKnown: true, kind: 'room', parentId: 'inn', description: '', firstVisited: null } },
      ],
      registry,
    );
    expect(r0.ok).toBe(true);
    w = r0.world;
    expect(isSliceInn(w, 'tap')).toBe(true);
    expect(isSliceInn(w, 'hm')).toBe(false);
    const patches = slicePatches(w);
    const r = applyPatches(w, patches, registry);
    if (!r.ok) throw r.error;
    w = r.world;
    expect(w.geo.sites.hm).toMatchObject({ x: SLICE.atlas.x, y: SLICE.atlas.y });
    const town = Object.values(w.places).find((p) => p.name === SLICE.town)!;
    expect(w.geo.sites[town.id]?.walled).toBe(true);
    expect(Object.values(w.geo.routes).some((rt) => rt.km === SLICE.road.km && rt.crossing?.kind === 'bridge')).toBe(true);
    // Once on the map, it is not put there again.
    expect(slicePatches(w)).toEqual([]);
  });
});
