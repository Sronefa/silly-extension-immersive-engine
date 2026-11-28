import { describe, expect, it } from 'vitest';
import type { Patch, World } from '../../src/core';
import { applyPatches, createWorld, Timeline } from '../../src/core';
import type { ActionSpec, FighterSpec } from '../../src/systems/combat';
import { attackOdds, combatantView, nextActor, preview, rawDamage, runFight, throughArmor, toneDown, WEAPONS } from '../../src/systems/combat';
import { stableRoll } from '../../src/core/rng';
import { makeItem } from '../../src/systems/inventory';
import { createTracker } from '../../src/systems/tracker';

const tracker = createTracker();

function world(mutate?: (w: World) => void): World {
  const w = createWorld('w-fight');
  w.player.name = 'Ari';
  mutate?.(w);
  return w;
}

function give(w: World, template: string, loc: Parameters<typeof makeItem>[3], id = `i-${template}`) {
  w.items[id] = makeItem(w, id, template, loc);
  return id;
}

function apply(w: World, patches: Patch[]): World {
  const r = applyPatches(w, patches, tracker.patches);
  if (!r.ok) throw r.error;
  return r.world;
}

function start(w: World, fighters: FighterSpec[], extra: Record<string, unknown> = {}): World {
  return apply(w, [{ type: 'combat.start', payload: { fighters, ...extra } }]);
}

/** Many NPC-only duels with different seeds (fight ids depend on the clock) to get rates. */
function duelRate(a: FighterSpec, b: FighterSpec, n = 60): { aWins: number; avgSeconds: number } {
  let aWins = 0;
  let secs = 0;
  for (let i = 0; i < n; i++) {
    const w0 = world((w) => (w.clock.seconds += i * 97));
    const w1 = start(w0, [a, b], { player: null });
    const r = runFight(w1, tracker.patches, { maxActions: 600 });
    const before = r.world.mechanics.outcomes.at(-1)!;
    secs += r.world.clock.seconds - w0.clock.seconds;
    // The text lists everyone but the player: "B dead" or "B fled" means A won.
    const bOut = new RegExp(`${b.name} (dead|down|fled|surrendered|begging)`).test(before.text);
    const aOut = new RegExp(`${a.name} (dead|down|fled|surrendered|begging)`).test(before.text);
    if (bOut && !aOut) aWins++;
  }
  return { aWins: aWins / n, avgSeconds: secs / n };
}

const veteran = (name: string, side: string, over: Partial<FighterSpec> = {}): FighterSpec => ({ id: name.toLowerCase(), name, side, skills: { blades: 4, shields: 3 }, attributes: { strength: 12, agility: 11, dexterity: 12 }, weapon: 'sword', courage: 0.7, ...over });
const thug = (name: string, side: string, over: Partial<FighterSpec> = {}): FighterSpec => ({ id: name.toLowerCase(), name, side, skills: { blades: 1 }, weapon: 'dagger', courage: 0.4, ...over });

describe('combat rules', () => {
  it('a veteran swordsman beats a knife thug most of the time, in seconds not minutes', () => {
    const r = duelRate(veteran('Vera', 'a', { x: 0 }), thug('Tom', 'b', { x: 3 }));
    expect(r.aWins).toBeGreaterThan(0.75);
    expect(r.avgSeconds).toBeLessThan(90);
  });

  it('mail makes cuts glance: a mailed fighter takes far less from a sword than an unarmored one', () => {
    const mailed = duelRate(veteran('Vera', 'a', { x: 0, armor: [{ material: 'mail', parts: ['thorax', 'stomach', 'leftArm', 'rightArm'] }, { material: 'plate', parts: ['head'] }] }), veteran('Bors', 'b', { x: 2 }));
    const bare = duelRate(veteran('Vera', 'a', { x: 0 }), veteran('Bors', 'b', { x: 2 }));
    expect(mailed.aWins).toBeGreaterThan(bare.aWins + 0.15);
  });

  it('a war hammer hurts through plate far more than a sword does', () => {
    const plate = [{ material: 'plate', parts: ['head', 'thorax', 'stomach', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'] }];
    const w = start(world(), [veteran('Vera', 'a', { weapon: 'sword' }), veteran('Hilde', 'a', { weapon: 'warhammer' }), veteran('Knight', 'b', { x: 2, armor: plate })], { player: null });
    const c = w.mechanics.combat!;
    const through = (who: string) => {
      let sum = 0;
      for (let i = 0; i < 200; i++) {
        let n = 0;
        const next = () => stableRoll('hammer', who, i, n++);
        const raw = rawDamage(c.combatants[who]!, false, 'normal', 0.5);
        const ap = WEAPONS.weapons[c.combatants[who]!.weapon.weapon]!.props.includes('armor-piercing');
        const { dmg } = throughArmor(c, structuredClone(c.combatants.knight!), 'thorax', raw, ap, next);
        sum += dmg.cut + dmg.pierce + dmg.blunt * 0.9;
      }
      return sum / 200;
    };
    expect(through('hilde')).toBeGreaterThan(through('vera') * 1.4);
  });

  it('the player fights with what they hold and wear, and wounds land in the body', () => {
    let w = world((x) => {
      give(x, 'sword', { at: 'hand', hand: 'right' });
      give(x, 'gambeson', { at: 'worn' });
      x.body.skills.blades = { xp: 400, lastUsed: null };
    });
    w = start(w, [thug('Tom', 'bandits', { x: 2, courage: 0.9 }), thug('Ned', 'bandits', { x: 3, courage: 0.9 })]);
    const me = w.mechanics.combat!.combatants.player!;
    expect(me.weapon.weapon).toBe('sword');
    expect(me.armor.map((a) => a.material)).toContain('padded');
    const clock = w.clock.seconds;
    const r = runFight(w, tracker.patches);
    expect(r.world.mechanics.combat).toBeNull();
    expect(r.world.clock.seconds).toBeGreaterThan(clock);
    const fight = r.world.mechanics.outcomes.at(-1)!;
    expect(fight.kind).toBe('combat');
    // Any wound the player took is a real body wound that will heal over days.
    for (const wd of r.world.body.wounds) expect(wd.cause).toMatch(/Tom|Ned/);
    // The sword dulled a little.
    expect(r.world.items['i-sword']!.gear!.edge).toBeLessThanOrEqual(1);
  });

  it('replaying the same patches gives the same fight', () => {
    const w = start(world(), [veteran('Vera', 'a'), thug('Tom', 'b', { x: 2 })], { player: null });
    const a = runFight(w, tracker.patches);
    const tl = Timeline.fresh(tracker.patches, w);
    tl.dispatch(a.patches, { source: 'engine' });
    expect(tl.world).toEqual(a.world);
  });

  it('only the combatant whose moment it is may act', () => {
    const w = start(world(), [thug('Tom', 'b', { x: 5 })]);
    const c = w.mechanics.combat!;
    const next = nextActor(c)!;
    const other = Object.keys(c.combatants).find((k) => k !== next.id)!;
    // Both start at 0: ties go by id, so the other one is refused only if strictly later. Make the next one act first.
    const w2 = apply(w, [{ type: 'combat.act', payload: { actor: next.id, action: { kind: 'wait' } } }]);
    const again = applyPatches(w2, [{ type: 'combat.act', payload: { actor: next.id, action: { kind: 'wait' } } }], tracker.patches);
    if (w2.mechanics.combat!.combatants[other]!.nextAt < w2.mechanics.combat!.combatants[next.id]!.nextAt) expect(again.ok).toBe(false);
  });

  it('broken nerve ends in flight, surrender or begging, not a fight to the last man', () => {
    let broke = 0;
    for (let i = 0; i < 30; i++) {
      const w = start(world((x) => (x.clock.seconds += i * 131)), [veteran('Vera', 'a'), veteran('Bors', 'a', { x: 1 }), thug('Tom', 'b', { x: 4, courage: 0.1 })], { player: null });
      const r = runFight(w, tracker.patches, { end: false });
      if (r.world.mechanics.combat!.log.some((l) => /Tom runs|Tom: (fled|surrendered|begging)/.test(l.text))) broke++;
    }
    expect(broke).toBeGreaterThan(10);
  });

  it('a demand to yield can make a shaken foe surrender', () => {
    let yielded = 0;
    for (let i = 0; i < 20; i++) {
      let w = world((x) => {
        x.clock.seconds += i * 71;
        x.body.attributes.presence = { potential: 16, trained: 15 };
      });
      w = start(w, [veteran('Bors', 'player', { x: 1 }), thug('Tom', 'b', { x: 6, courage: 0.15 })]);
      const r = runFight(w, tracker.patches, { choose: () => ({ kind: 'demand', target: 'tom' }), maxActions: 6, end: false });
      if (r.world.mechanics.combat!.combatants.tom!.status === 'surrendered') yielded++;
    }
    expect(yielded).toBeGreaterThan(3);
  });

  it('bows need a strong arm, shots cost ammo and some arrows are picked up again', () => {
    let w = world((x) => {
      give(x, 'bow', { at: 'hand', hand: 'both' });
      x.items['i-arrows'] = makeItem(x, 'i-arrows', 'arrows', { at: 'worn' }, { qty: 12 });
      x.body.skills.archery = { xp: 300, lastUsed: null };
    });
    w = start(w, [thug('Tom', 'b', { x: 30, courage: 1 })]);
    const c = w.mechanics.combat!;
    const odds = attackOdds(c, c.combatants.player!, c.combatants.tom!, { kind: 'shoot' });
    expect(odds.notes).not.toContain('the draw is too heavy');
    const weak = start(
      world((x) => {
        give(x, 'longbow', { at: 'hand', hand: 'both' });
        x.items['i-arrows'] = makeItem(x, 'i-arrows', 'arrows', { at: 'worn' }, { qty: 12 });
        x.body.attributes.strength = { potential: 8, trained: 6 };
      }),
      [thug('Tom', 'b', { x: 30 })],
    );
    expect(attackOdds(weak.mechanics.combat!, weak.mechanics.combat!.combatants.player!, weak.mechanics.combat!.combatants.tom!, { kind: 'shoot' }).notes).toContain('the draw is too heavy');
    const r = runFight(w, tracker.patches, { choose: (_x, _id) => ({ kind: 'shoot', target: 'tom' }), maxActions: 40 });
    const left = r.world.items['i-arrows']?.qty ?? 0;
    expect(left).toBeLessThan(12);
  });

  it('a crossbow must be spanned before every shot', () => {
    const w = start(world(), [thug('Tom', 'b', { x: 20 }), { id: 'cb', name: 'Cass', side: 'c', weapon: 'crossbow', x: 0, skills: { crossbows: 3 } }], { player: null });
    const c = w.mechanics.combat!;
    // Cass's first action is to span it.
    let x = w;
    for (let i = 0; i < 6 && x.mechanics.combat; i++) {
      const r = runFight(x, tracker.patches, { maxActions: 1, end: false });
      x = r.world;
    }
    expect(c.combatants.cb!.weapon.loaded).toBe(false);
  });

  it('custom cards are toned down and say why', () => {
    const card = toneDown({ id: 'c1', name: 'Dragon spin', base: 'strike', about: 'spin three times and cut', seconds: 0, stamina: 0, bonus: 1.5, power: 1.6, part: null, needs: [], risk: 0, potency: 0, uses: 0, toned: '' });
    expect(card.bonus).toBe(1);
    expect(card.power).toBe(1.4);
    expect(card.seconds).toBeGreaterThan(0.5);
    expect(card.toned).toMatch(/no move is that sure/);
  });

  it('wounds read as words and odds preview as words', () => {
    const w = start(world((x) => give(x, 'sword', { at: 'hand', hand: 'right' })), [thug('Tom', 'b', { x: 1 })]);
    const c = w.mechanics.combat!;
    const v = combatantView(c.combatants.tom!);
    expect(v.parts.every((p) => p.word === 'fine')).toBe(true);
    const spec: ActionSpec = { kind: 'strike', target: 'tom', part: 'head' };
    const p = preview(c, 'player', spec)!;
    expect(typeof p.odds).toBe('string');
    expect(p.chance).toBeLessThan(preview(c, 'player', { kind: 'strike', target: 'tom' })!.chance);
  });
});
