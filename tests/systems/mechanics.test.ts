import { describe, expect, it } from 'vitest';
import type { Patch, World } from '../../src/core';
import { applyPatches, createWorld, migrateWorld } from '../../src/core';
import { seededRandom } from '../../src/core/rng';
import { makeItem, oilAction, repairAction, sharpenAction, upkeepOptions } from '../../src/systems/inventory';
import { gradeFromMargin, resolveCheck } from '../../src/systems/mechanics';
import { DecisionSchema, resolveDecision } from '../../src/systems/mechanics/decision';
import { playAuto } from '../../src/systems/minigames/framework';
import '../../src/systems/minigames';
import { playLine, startEncounter } from '../../src/systems/social/engine';
import { createTracker } from '../../src/systems/tracker';

const tracker = createTracker();
const S = 0;

function apply(w: World, patches: Patch[]): World {
  const r = applyPatches(w, patches, tracker.patches);
  if (!r.ok) throw r.error;
  return r.world;
}

function world(mutate?: (w: World) => void): World {
  let w = createWorld('w-mech');
  w.player.name = 'Ari';
  w = apply(w, [{ type: 'npc.upsert', payload: { id: 'n-tam', name: 'Tam', knownAs: '', nameKnown: true, description: '', placeId: null, status: 'alive', importance: 'important', firstSeen: S, lastSeen: S, secret: '' } }]);
  w.scene.present = ['n-tam'];
  mutate?.(w);
  return w;
}

function skill(w: World, id: string, xp: number) {
  w.body.skills[id] = { xp, lastUsed: null };
}

function rate(n: number, f: (i: number) => boolean): number {
  let k = 0;
  for (let i = 0; i < n; i++) if (f(i)) k++;
  return k / n;
}

describe('action checks', () => {
  it('grades by margin and a master climbs far more often than an untrained hand', () => {
    expect(gradeFromMargin(-2)).toBe('disaster');
    expect(gradeFromMargin(0)).toBe('partial');
    expect(gradeFromMargin(2)).toBe('triumph');
    const novice = world();
    const master = world((w) => skill(w, 'climbing', 1500));
    const ok = (w: World, i: number) => ['success', 'triumph'].includes(resolveCheck(w, { skill: 'climbing', difficulty: 'hard' }, seededRandom(i)).grade);
    expect(rate(300, (i) => ok(master, i))).toBeGreaterThan(rate(300, (i) => ok(novice, i)) + 0.4);
  });

  it('bound hands make a hands task impossible, and the reason says why', () => {
    const w = world((d) => {
      d.items['i-cuffs'] = makeItem(d, 'i-cuffs', 'iron-cuffs', { at: 'worn' });
    });
    expect(w.items['i-cuffs']!.restraint).toBeTruthy();
    const r = resolveCheck(w, { skill: 'climbing', difficulty: 'normal', hands: true }, seededRandom(1));
    expect(r.impossible ?? r.factors.join(' ')).toMatch(/bound|hands|wrist/i);
  });

  it('the decider tags turn into an outcome with factors and skill use', () => {
    const w = world();
    const d = DecisionSchema.parse({ kind: 'check', what: 'jump the gap', skill: 'athletics', difficulty: 'easy', modifiers: [{ why: 'running start', value: 1 }] });
    const res = resolveDecision(w, d, seededRandom(3))!;
    expect(res.text).toMatch(/ENGINE RESULT/);
    const out = res.patches.find((p) => p.type === 'mechanics.outcome')!;
    expect((out.payload as { factors: string[] }).factors.join(' ')).toContain('running start');
    const after = apply(w, res.patches);
    expect(after.mechanics.outcomes.at(-1)?.what).toBe('jump the gap');
  });

  it('unknown kinds fall back to none', () => {
    expect(DecisionSchema.parse({ kind: 'dance' }).kind).toBe('none');
    expect(resolveDecision(world(), DecisionSchema.parse({ kind: 'none' }), seededRandom(1))).toBeNull();
  });
});

describe('lockpicking', () => {
  it('needs something to pick with; a skilled hand with real picks beats a novice with a hairpin', () => {
    const none = playAuto(world(), 'lockpicking', { target: 'the cellar door', difficulty: 'normal' }, seededRandom(1));
    expect(none.ok).toBe(false);
    const opened = (w: World, i: number) => {
      const r = playAuto(w, 'lockpicking', { target: 'the cellar door', difficulty: 'normal' }, seededRandom(i));
      return r.ok && ['partial', 'success', 'triumph'].includes(r.grade);
    };
    const pro = world((w) => {
      skill(w, 'lockpicking', 700);
      w.items['i-picks'] = makeItem(w, 'i-picks', 'lockpicks', { at: 'hand', hand: 'right' } as never);
    });
    const amateur = world((w) => {
      w.items['i-pin'] = makeItem(w, 'i-pin', 'hairpin', { at: 'hand', hand: 'right' } as never);
    });
    expect(rate(120, (i) => opened(pro, i))).toBeGreaterThan(rate(120, (i) => opened(amateur, i)) + 0.3);
  });

  it('a triumph remembers the lock, so the next try is easier', () => {
    const w0 = world((w) => {
      skill(w, 'lockpicking', 1500);
      w.items['i-picks'] = makeItem(w, 'i-picks', 'lockpicks', { at: 'hand', hand: 'right' } as never);
    });
    for (let i = 0; i < 40; i++) {
      const r = playAuto(w0, 'lockpicking', { target: 'the chest', difficulty: 'easy' }, seededRandom(i));
      if (r.ok && r.grade === 'triumph') {
        const w1 = apply(w0, r.patches);
        expect(Object.values(w1.mechanics.locks).some((l) => l.remembered)).toBe(true);
        return;
      }
    }
    throw new Error('no triumph in 40 tries for a master on an easy lock');
  });
});

describe('social engine', () => {
  it('haggling: a fair offer moves the counter down, an insult costs warmth', () => {
    const w = world();
    const enc = startEncounter(w, 'n-tam', 'haggle', { goal: 'lantern', haggle: { item: 'lantern', asked: 20, currency: 'silver', playerSells: false } });
    expect(enc.haggle!.floor).toBeLessThan(20);
    const good = playLine(w, enc, { approach: 'reason', fit: 0.6, wording: 0.6, offer: 15 }, seededRandom(2));
    expect(good.encounter.haggle!.counter <= 20).toBe(true);
    const rude = playLine(w, enc, { approach: 'threat', fit: -1, wording: -1, offer: 2, insult: true }, seededRandom(2));
    expect(rude.encounter.meters.warmth).toBeLessThan(good.encounter.meters.warmth);
  });

  it('a well-fitted line works better than a clumsy one, over many tries', () => {
    const w = world();
    const enc = startEncounter(w, 'n-tam', 'persuade', { goal: 'let me pass' });
    const warmth = (fit: number, i: number) => playLine(w, enc, { approach: 'reason', fit, wording: fit }, seededRandom(i)).encounter.meters.warmth;
    let good = 0;
    let bad = 0;
    for (let i = 0; i < 100; i++) {
      good += warmth(1, i);
      bad += warmth(-1, i);
    }
    expect(good).toBeGreaterThan(bad);
  });

  it('a weak lie to a wary person is found out within weeks, costing trust', () => {
    let w = world();
    w = apply(w, [{ type: 'social.lie', payload: { npcId: 'n-tam', text: 'I am the mayor', plausibility: 0.05 } }]);
    for (let day = 1; day <= 30 && w.mechanics.social.lies[0]!.status === 'standing'; day++) {
      w = apply(w, [{ type: 'social.lies.check', payload: { day } }]);
    }
    expect(w.mechanics.social.lies[0]!.status).toBe('caught');
  });
});

describe('weapon upkeep', () => {
  it('a sword left wet rusts; oil slows it; a whetstone brings the edge back', () => {
    let w = world((d) => {
      d.items['i-sword'] = makeItem(d, 'i-sword', 'sword', { at: 'hand', hand: 'right' } as never);
      d.items['i-sword']!.state.wet = 80;
    });
    for (let day = 1; day <= 10; day++) w = apply(w, [{ type: 'gear.weather', payload: { day } }]);
    const rust = w.items['i-sword']!.gear!.rust;
    expect(rust).toBeGreaterThan(0.2);
    expect(sharpenAction(w, w.items['i-sword']!).ok).toBe(false);
    w.items['i-stone'] = makeItem(w, 'i-stone', 'whetstone', { at: 'hand', hand: 'left' } as never);
    w.items['i-oil'] = makeItem(w, 'i-oil', 'weapon-oil', { at: 'hand', hand: 'left' } as never);
    w.items['i-sword']!.gear!.edge = 0.3;
    const sharp = sharpenAction(w, w.items['i-sword']!);
    expect(sharp.ok).toBe(true);
    if (sharp.ok) w = apply(w, sharp.patches);
    expect(w.items['i-sword']!.gear!.edge).toBeGreaterThanOrEqual(0.75);
    const oiled = oilAction(w, w.items['i-sword']!);
    if (oiled.ok) w = apply(w, oiled.patches);
    const r0 = w.items['i-sword']!.gear!.rust;
    for (let day = 11; day <= 15; day++) w = apply(w, [{ type: 'gear.weather', payload: { day } }]);
    expect(w.items['i-sword']!.gear!.rust - r0).toBeLessThan(0.05);
    expect(upkeepOptions(w, w.items['i-sword']!).map((o) => o.id)).toContain('sharpen');
    expect(repairAction(w, w.items['i-sword']!).ok).toBe(false);
  });
});

describe('schema v6 migration', () => {
  it('gives old items gear and the world a mechanics state', () => {
    const w = createWorld('w-old');
    w.items['i-sword'] = makeItem(w, 'i-sword', 'sword', { at: 'hand', hand: 'right' } as never);
    const old = JSON.parse(JSON.stringify(w)) as Record<string, unknown>;
    old.schemaVersion = 5;
    delete old.mechanics;
    delete (old.items as Record<string, Record<string, unknown>>)['i-sword']!.gear;
    const { world: m, migrated } = migrateWorld(old);
    expect(migrated).toBe(true);
    expect(m.mechanics.outcomes).toEqual([]);
    expect(m.items['i-sword']!.gear?.family).toBeTruthy();
  });
});
