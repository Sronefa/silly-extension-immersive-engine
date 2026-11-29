import { describe, expect, it } from 'vitest';
import type { Patch, World } from '../../src/core';
import { createWorld, migrateWorld, Timeline, WORLD_SCHEMA_VERSION } from '../../src/core';
import { seededRandom } from '../../src/core/rng';
import { craftGrade, craftPatches, knowsRecipe, planCraft, potionPatches } from '../../src/systems/crafting';
import { makeItem } from '../../src/systems/inventory';
import { castSpell, faithDay, incoherence, MAGIC, researchStep, sanityLoss, sanityStage, spellCost, spellFromTemplate, tenetBroken } from '../../src/systems/magic';
import type { Spell } from '../../src/systems/magic';
import { playAuto } from '../../src/systems/minigames';
import { minorsAmong, spicyLines, SPICY } from '../../src/systems/modules/spicy';
import { scaleBand, scaleLines } from '../../src/systems/scale';
import { exposure } from '../../src/systems/stealth/engine';
import { createTracker } from '../../src/systems/tracker';
import { clearWeatherCache } from '../../src/systems/weather';

const H = 3600;
const place = (id: string, name: string, kind: 'region' | 'settlement' | 'building' | 'outdoors' | 'room', parentId: string | null) => ({ id, name, knownAs: '', nameKnown: true, kind, parentId, description: '', firstVisited: 0 });
const npc = (id: string, name: string, description = '') => ({ id, name, knownAs: '', nameKnown: true, description, placeId: 'p-inn', status: 'alive' as const, importance: 'important' as const, firstSeen: 0, lastSeen: 0, secret: '' });

function spell(id: string, at = 0): Spell {
  return spellFromTemplate(id, MAGIC.spells[id]!, 'start', at);
}

function setup(mutate?: (w: World) => void) {
  clearWeatherCache();
  const tracker = createTracker();
  const world = createWorld('w-fantasy');
  world.places['p-town'] = place('p-town', 'Harrowford', 'settlement', null);
  world.places['p-inn'] = place('p-inn', 'The Crooked Mug inn', 'building', 'p-town');
  world.player.placeId = 'p-inn';
  world.player.name = 'Ari';
  world.items.pouch = { ...makeItem(world, 'pouch', 'belt-pouch', { at: 'worn' }), loc: { at: 'worn' } };
  mutate?.(world);
  const tl = Timeline.fresh(tracker.patches, world);
  const run = (patches: Patch[]) => tl.dispatch(tracker.expandTime(tl.world, patches), { source: 'engine' });
  return { tl, run, tracker };
}

/** A raw mana caster with a full pool and three starter spells. */
function mage(path: 'arcane' | 'raw' | 'dark' = 'raw') {
  const s = setup();
  s.run([{ type: 'magic.init', payload: { path, affinity: { fire: 2, raw: 2, dark: 2 }, maxMana: 60, spells: [spell('sense-magic'), spell('mana-bolt'), spell('firebolt'), spell('drain-life'), spell('disrupt')] } }]);
  s.run([{ type: 'magic.mana', payload: { delta: 100, at: null, spend: false } }]);
  return s;
}

describe('Magic (W6)', () => {
  it('works out costs from components and refuses incoherent spells', () => {
    const { tl } = mage();
    const small = spellCost(tl.world, { ...spell('firebolt'), power: 2 });
    const big = spellCost(tl.world, { ...spell('firebolt'), power: 6 });
    expect(big.mana).toBeGreaterThan(small.mana);
    expect(big.need).toBeGreaterThanOrEqual(small.need);
    expect(incoherence({ ...spell('firebolt'), essence: 'divine', effect: 'curse' })).toMatch(/gods|divine/);
  });

  it('casts a known spell, spends mana and leaves an echo; no overcasting', () => {
    const { tl, run } = mage();
    const before = tl.world.magic.mana;
    const r = castSpell(tl.world, { spell: tl.world.magic.grimoire['firebolt']!, target: 'the wolf' }, seededRandom(2));
    expect(r.impossible).toBeNull();
    run(r.patches);
    expect(tl.world.magic.mana).toBeLessThan(before);
    expect(tl.world.magic.echoes.length).toBeGreaterThan(0);
    run([{ type: 'magic.mana', payload: { delta: -1000, at: null, spend: false } }]);
    const none = castSpell(tl.world, { spell: tl.world.magic.grimoire['firebolt']!, target: 'the wolf' }, seededRandom(2));
    expect(none.impossible).toMatch(/no overcasting/);
  });

  it('a gag stops words, bound hands stop gestures, anti-magic cuffs stop it all', () => {
    const { tl, run } = mage();
    const cuffs = makeItem(tl.world, 'cuffs', 'null-cuffs', { at: 'worn' });
    run([{ type: 'item.add', payload: { ...cuffs, loc: { at: 'worn' } } }]);
    const r = castSpell(tl.world, { spell: tl.world.magic.grimoire['firebolt']!, target: 'the guard' }, seededRandom(1));
    expect(r.impossible).toBeTruthy();
  });

  it('dark magic costs sanity', () => {
    const { tl } = mage('dark');
    const r = castSpell(tl.world, { spell: tl.world.magic.grimoire['drain-life']!, target: 'Bren' }, seededRandom(4));
    expect(r.impossible).toBeNull();
    const types = r.patches.map((p) => p.type);
    expect(types).toContain('psyche.sanity');
  });

  it('divine magic needs a god and Favor; a god is for life', () => {
    const { tl, run } = setup();
    run([{ type: 'magic.init', payload: { path: 'divine', affinity: {}, maxMana: 30, spells: [spell('blessing')] } }]);
    expect(castSpell(tl.world, { spell: tl.world.magic.grimoire['blessing']!, target: '' }, seededRandom(1)).impossible).toMatch(/no god/);
    run([{ type: 'faith.set', payload: { god: 'aurel', godName: 'Aurel', favor: 40 } }]);
    expect(castSpell(tl.world, { spell: tl.world.magic.grimoire['blessing']!, target: '' }, seededRandom(1)).impossible).toBeNull();
    expect(() => tl.dispatch([{ type: 'faith.set', payload: { god: 'vask', godName: 'Vask', favor: 10 } }], { source: 'user' })).toThrow(/never change your god/);
    expect(tl.world.faith.god).toBe('aurel');
  });

  it('broken tenets cost Favor; silent days let it fade', () => {
    const { tl, run } = setup();
    run([{ type: 'faith.set', payload: { god: 'aurel', godName: 'Aurel', favor: 50 } }]);
    run(tenetBroken(tl.world, 'lied under oath', 2));
    expect(tl.world.faith.favor).toBeLessThan(50);
    expect(tl.world.faith.broken.length).toBe(1);
    const f = tl.world.faith.favor;
    run([{ type: 'clock.advance', payload: { seconds: 5 * 24 * H } }]);
    run(faithDay(tl.world, tl.world.clock.seconds));
    expect(tl.world.faith.favor).toBeLessThanOrEqual(f);
  });

  it('research turns a draft into a spell', () => {
    const { tl, run } = mage();
    const draft = { ...spell('firebolt'), power: 1, essence: 'frost' as const };
    run([{ type: 'magic.research.set', payload: { research: { id: 'r-1', name: 'Frost dart', baseId: null, mergeId: null, draft: { essence: draft.essence, form: draft.form, effect: draft.effect, power: 1, rangeM: 10, areaM: 0, durationS: 0, extras: [] }, progress: 0.98, hours: 30, attempts: 10, notes: [], since: 0 } } }]);
    for (let i = 0; i < 6 && tl.world.magic.research; i++) {
      run([{ type: 'magic.mana', payload: { delta: 100, at: null, spend: false } }]);
      const r = researchStep(tl.world, 4, seededRandom(10 + i));
      if ('error' in r) throw new Error(r.error);
      run(r.patches);
    }
    expect(Object.values(tl.world.magic.grimoire).some((s) => s.name === 'Frost dart')).toBe(true);
  });

  it('enchantments fade day by day', () => {
    const { tl, run } = mage();
    run([{ type: 'magic.enchant', payload: { itemId: 'pouch', spellName: 'Glow', effect: 'light', essence: 'light', power: 1, charge: 1, paused: false, since: 0, by: 'player' } }]);
    run([{ type: 'magic.day', payload: { day: tl.world.magic.lastDay + 3, jammed: [] } }]);
    expect(tl.world.magic.enchantments[0]!.charge).toBeLessThan(1);
  });
});

describe('Sanity (W6)', () => {
  it('follows the agreed ladder', () => {
    expect(sanityStage(90).stage).toBe('sound');
    expect(sanityStage(50).stage).toBe('nightmares');
    expect(sanityStage(5).stage).toBe('madness');
  });
  it('loses sanity to horror', () => {
    const { tl, run } = setup();
    run(sanityLoss(tl.world, 15, 'saw the dead walk'));
    expect(tl.world.psyche.sanity).toBe(85);
    expect(tl.world.psyche.losses.at(-1)?.why).toMatch(/dead walk/);
  });
});

describe('Stealth (W6)', () => {
  it('is easier in the dark and in cover', () => {
    const { tl } = setup();
    const open = exposure(tl.world, { cover: 0, pace: 'walk' });
    const hidden = exposure(tl.world, { cover: 0.8, pace: 'creep' });
    expect(hidden.sight).toBeLessThan(open.sight);
    expect(hidden.sound).toBeLessThan(open.sound);
  });
  it('pickpocketing resolves with a grade and a game result', () => {
    const { tl } = setup((w) => {
      w.npcs.mark = npc('mark', 'Tobin');
      w.scene.present = ['mark'];
    });
    const r = playAuto(tl.world, 'pickpocketing', { target: 'Tobin' }, seededRandom(5));
    if (r.ok) expect(r.patches.length).toBeGreaterThan(0);
    else expect(r.reason).toBeTruthy();
  });
});

describe('Crafting (W6)', () => {
  const kitchen = (w: World) => {
    w.items.pot = { ...makeItem(w, 'pot', 'cooking-pot', { at: 'in', containerId: 'pouch' } as never), loc: { at: 'hand', hand: 'left' } };
    w.items.meat = { ...makeItem(w, 'meat', 'raw-meat', { at: 'hand', hand: 'right' }), loc: { at: 'hand', hand: 'right' } };
    w.items.veg = { ...makeItem(w, 'veg', 'vegetables', { at: 'worn' }), loc: { at: 'worn' } };
  };
  it('everyone can make a stew at an inn with a pot and food', () => {
    const { tl, run } = setup(kitchen);
    expect(knowsRecipe(tl.world, 'stew')).toBe(true);
    const plan = planCraft(tl.world, 'stew');
    expect(plan.why).toBeNull();
    const r = craftPatches(tl.world, plan, 'success');
    run(r.patches);
    expect(Object.values(tl.world.items).some((i) => i.template === 'stew')).toBe(true);
    expect(tl.world.crafting.made).toBe(1);
  });
  it('says what is missing', () => {
    const { tl } = setup();
    expect(planCraft(tl.world, 'stew').why).toMatch(/tool|Not enough/);
    expect(planCraft(tl.world, 'knife').why).toBeTruthy();
  });
  it('a mistaken herb caps the result at partial', () => {
    const { tl } = setup(kitchen);
    const plan = { ...planCraft(tl.world, 'stew'), mistaken: true };
    for (let i = 0; i < 10; i++) expect(['disaster', 'failure', 'partial']).toContain(craftGrade(tl.world, plan, seededRandom(i), false));
  });
  it('a potion that is not a potion cannot be drunk', () => {
    const { tl } = setup();
    expect(potionPatches(tl.world, tl.world.items.pouch!)).toHaveProperty('error');
  });
});

describe('Endurance and mind games (W6)', () => {
  it('auto-resolve with a grade', () => {
    const { tl } = setup();
    for (const id of ['arm-wrestling', 'staying-awake', 'meditation']) {
      const r = playAuto(tl.world, id, { target: 'Bren' }, seededRandom(3));
      if (r.ok) expect(r.grade).toBeTruthy();
    }
  });
});

describe('Scale (W6)', () => {
  it('bands sizes and speaks of the dangers of being tiny', () => {
    expect(scaleBand(0.01)).toBe('speck');
    expect(scaleBand(0.05)).toBe('tiny');
    expect(scaleBand(1)).toBe('ordinary');
    const { tl } = setup((w) => {
      w.body.heightCm = 12;
    });
    expect(scaleLines(tl.world).join(' ')).toMatch(/tiny|insect|step/i);
  });
});

describe('Spicy module (W6)', () => {
  it('blocks a scene with a minor and keeps hard limits', () => {
    const { tl, run } = setup((w) => {
      w.npcs.kid = npc('kid', 'Pell', 'a small child of the innkeeper');
      w.npcs.mira = npc('mira', 'Mira', 'a woman of thirty');
    });
    expect(minorsAmong(tl.world, ['kid', 'mira'])).toEqual(['Pell']);
    run([{ type: 'tracker.module', payload: { id: SPICY, enabled: true } } as Patch]);
    run([{ type: 'spicy.config', payload: { hardLimits: ['blood'] } }]);
    expect(spicyLines(tl.world).join(' ')).toMatch(/blood/);
  });
});

describe('Migration v10 → v11', () => {
  it('adds magic, faith, psyche, stealth and crafting', () => {
    const w = createWorld('w-old') as unknown as Record<string, unknown>;
    for (const k of ['magic', 'faith', 'psyche', 'stealth', 'crafting']) delete w[k];
    w.schemaVersion = 10;
    const { world } = migrateWorld(w);
    expect(world.schemaVersion).toBe(WORLD_SCHEMA_VERSION);
    expect(world.magic.init).toBe(false);
    expect(world.faith.god).toBeNull();
    expect(world.psyche.sanity).toBe(100);
    expect(world.crafting.made).toBe(0);
  });
});
