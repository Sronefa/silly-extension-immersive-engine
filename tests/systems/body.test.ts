import { describe, expect, it } from 'vitest';
import type { Patch, World } from '../../src/core';
import { createWorld, Timeline } from '../../src/core';
import { capabilities, currentAttributes, needViews, profile, tierName, treatOptions, treatPatches } from '../../src/systems/body';
import { access, makeItem, starterKit, wearAction } from '../../src/systems/inventory';
import { createTracker, stateInWords, turnPatches } from '../../src/systems/tracker';
import { calendarFor } from '../../src/systems/time';

const H = 3600;
const D = 86400;

function setup(mutate?: (w: World) => void) {
  const tracker = createTracker();
  const world = createWorld('w-test');
  mutate?.(world);
  const tl = Timeline.fresh(tracker.patches, world);
  const run = (patches: Patch[]) => tl.dispatch(tracker.expandTime(tl.world, patches), { source: 'engine' });
  const pass = (seconds: number, activity?: string) => run([...(activity ? [{ type: 'body.activity', payload: { activity } }] : []), { type: 'clock.advance', payload: { seconds } }]);
  const ctx = tracker.context(calendarFor(world), {});
  return { tracker, tl, run, pass, ctx };
}

/** Mild indoor air (18 °C) for the needs anchors. */
const mild = (w: World) => {
  w.body.exposure = { ambientC: 18, shelter: 'indoors', wind: 0, placeId: null };
};

function need(w: World, id: string) {
  return needViews(w).find((n) => n.id === id)!;
}

/** Pass time in steps until the body dies (or the limit); returns days survived. */
function untilDeath(s: ReturnType<typeof setup>, stepS: number, limitS: number, each?: () => void): number {
  const start = s.tl.world.clock.seconds;
  while (s.tl.world.body.status !== 'dead' && s.tl.world.clock.seconds - start < limitS) {
    each?.();
    s.pass(stepS);
  }
  return (s.tl.world.body.lastUpdate - start) / D;
}

describe('needs on realistic timelines', () => {
  it('an adult human at rest in a mild climate dies of thirst in about 4 days', () => {
    const s = setup(mild);
    s.run([{ type: 'body.activity', payload: { activity: 'rest' } }]);
    const days = untilDeath(s, 6 * H, 10 * D, () => s.run([{ type: 'body.intake', payload: { kcal: 800, waterL: 0 } }, { type: 'body.needs', payload: { sleepNeedH: 0 } }]));
    expect(s.tl.world.body.statusReason).toBe('died of thirst');
    expect(days).toBeGreaterThan(3.4);
    expect(days).toBeLessThan(4.6);
  });

  it('starves in about 5 weeks with water but no food', () => {
    const s = setup(mild);
    s.run([{ type: 'body.activity', payload: { activity: 'rest' } }]);
    const days = untilDeath(s, D, 60 * D, () => s.run([{ type: 'body.intake', payload: { kcal: 0, waterL: 3 } }, { type: 'body.needs', payload: { sleepNeedH: 0 } }]));
    expect(s.tl.world.body.statusReason).toBe('starved to death');
    expect(days).toBeGreaterThan(28);
    expect(days).toBeLessThan(45);
  });

  it('collapses after about 3 days without sleep', () => {
    const s = setup(mild);
    s.run([{ type: 'body.needs', payload: { sleepNeedH: 0 } }, { type: 'body.activity', payload: { activity: 'wait' } }]);
    let hours = 0;
    while (s.tl.world.body.status === 'awake' && hours < 120) {
      s.run([{ type: 'body.intake', payload: { kcal: 300, waterL: 0.3 } }]);
      s.pass(H);
      hours++;
    }
    expect(s.tl.world.body.statusReason).toBe('collapsed from lack of sleep');
    expect(hours).toBeGreaterThan(64);
    expect(hours).toBeLessThan(80);
    // It sleeps it off and comes round.
    s.pass(14 * H);
    expect(s.tl.world.body.status).not.toBe('unconscious');
  });

  it('wet and cold brings hypothermia within hours', () => {
    const s = setup((w) => {
      w.body.exposure = { ambientC: 3, shelter: 'open', wind: 1, placeId: null };
      w.items['i-shirt'] = makeItem(w, 'i-shirt', 'linen-shirt', { at: 'worn' });
      w.items['i-breeches'] = makeItem(w, 'i-breeches', 'breeches', { at: 'worn' });
    });
    s.run([{ type: 'body.wet', payload: { wet: 100 } }, { type: 'body.activity', payload: { activity: 'wait' } }]);
    s.pass(3 * H);
    expect(s.tl.world.body.needs.coreC).toBeLessThan(35);
    expect(need(s.tl.world, 'warmth').word).toMatch(/hypothermic|freezing/);
    // Keep them wet: dead before the night is over.
    const days = untilDeath(s, H, 24 * H, () => s.run([{ type: 'body.wet', payload: { wet: 100 } }]));
    expect(s.tl.world.body.statusReason).toBe('froze to death');
    expect(days * 24).toBeLessThan(14);
  });

  it('a dry, well-dressed traveller stays warm on the same cold day', () => {
    const s = setup((w) => {
      w.body.exposure = { ambientC: 3, shelter: 'open', wind: 1, placeId: null };
    });
    s.run(starterKit(s.tl.world));
    s.run([{ type: 'item.add', payload: makeItem(s.tl.world, 'i-tunic', 'wool-tunic', { at: 'worn' }) }]);
    s.pass(6 * H, 'walk');
    expect(s.tl.world.body.needs.coreC).toBeGreaterThan(36.3);
  });
});

describe('a 3-day journey', () => {
  it('drains needs by the hour and restores them with food, water and sleep', () => {
    const s = setup();
    s.run(starterKit(s.tl.world));
    const morning = s.tl.world.clock.seconds;
    for (let day = 0; day < 3; day++) {
      s.run([{ type: 'body.intake', payload: { kcal: 700, waterL: 0.5 } }]);
      s.pass(4 * H, 'travel');
      const thirsty = need(s.tl.world, 'thirst').word;
      if (day === 0) {
        // Half a day on the road without a drink: thirsty, and the fatigue shows.
        expect(thirsty).not.toBe('not thirsty');
        expect(s.tl.world.body.needs.fatigue).toBeGreaterThan(20);
      }
      s.run([{ type: 'body.intake', payload: { kcal: 800, waterL: 1.5 } }]);
      s.pass(H, 'rest');
      s.pass(4 * H, 'travel');
      s.run([{ type: 'body.intake', payload: { kcal: 900, waterL: 2 } }]);
      s.pass(3 * H, 'rest');
      s.pass(8 * H, 'sleep');
      s.run([{ type: 'body.activity', payload: { activity: 'other' } }]);
      s.pass(4 * H);
    }
    const w = s.tl.world;
    expect(w.clock.seconds - morning).toBe(3 * D);
    expect(w.body.status).toBe('awake');
    expect(need(w, 'thirst').urgency).toBeLessThan(60);
    expect(need(w, 'sleep').urgency).toBe(0);
    expect(w.body.needs.dirt).toBeGreaterThan(40);
    // Walking all day trains the legs a little.
    expect(w.body.attributes.endurance.trained).toBeGreaterThan(10);
    // Hourly ticks: the patch log holds one body step per game hour, not one per reply.
    const elapses = s.tl.entries().filter((e) => e.patch.type === 'body.elapse').length;
    expect(elapses).toBeGreaterThanOrEqual(72);
  });

  it('skipping meals for a day makes you hungry', () => {
    const s = setup(mild);
    s.pass(10 * H, 'travel');
    expect(need(s.tl.world, 'hunger').word).toMatch(/hungry|famished/);
  });
});

describe('wounds as objects', () => {
  it('a moderate cut bleeds, clots, and heals over days on the calendar', () => {
    const s = setup(mild);
    s.run([{ type: 'body.wound.add', payload: { type: 'cut', part: 'left arm', severity: 2, cause: 'a knife' } }]);
    const w0 = s.tl.world.body.wounds[0]!;
    expect(w0.bleeding).toBeGreaterThan(20);
    s.run([
      { type: 'body.wound.treat', payload: { id: w0.id, treatment: 'cleaned', quality: 0.6 } },
      { type: 'body.wound.treat', payload: { id: w0.id, treatment: 'bandaged', quality: 0.6 } },
    ]);
    s.pass(2 * H, 'rest');
    expect(s.tl.world.body.wounds[0]!.bleeding).toBe(0);
    let days = 0;
    while (s.tl.world.body.wounds.length > 0 && days < 30) {
      s.run([{ type: 'body.intake', payload: { kcal: 2300, waterL: 2.5 } }, { type: 'body.needs', payload: { sleepNeedH: 0 } }]);
      s.pass(D, 'rest');
      days++;
      if (days === 3) expect(s.tl.world.body.wounds[0]!.healed).toBeGreaterThan(0.2);
    }
    expect(days).toBeGreaterThanOrEqual(6);
    expect(days).toBeLessThanOrEqual(14);
    expect(s.tl.world.body.status).toBe('awake');
  });

  it('a dirty bite festers unless cleaned', () => {
    const dirty = setup(mild);
    dirty.run([{ type: 'body.wound.add', payload: { type: 'bite', part: 'right leg', severity: 2, cause: 'a dog' } }, { type: 'body.needs', payload: { dirt: 80 } }]);
    dirty.run([{ type: 'body.wound.update', payload: { id: dirty.tl.world.body.wounds[0]!.id, changes: { contamination: 1 } } }]);
    dirty.pass(3 * D, 'rest');
    expect(dirty.tl.world.body.wounds[0]!.infection).toBeGreaterThan(40);
    expect(treatOptions(dirty.tl.world, dirty.tl.world.body.wounds[0]!).map((o) => o.action)).toContain('cleaned');

    const clean = setup(mild);
    clean.run([{ type: 'body.wound.add', payload: { type: 'bite', part: 'right leg', severity: 2, cause: 'a dog' } }, { type: 'body.needs', payload: { dirt: 80 } }]);
    const id = clean.tl.world.body.wounds[0]!.id;
    clean.run([{ type: 'body.wound.update', payload: { id, changes: { contamination: 1 } } }, { type: 'body.wound.treat', payload: { id, treatment: 'cleaned', quality: 0.8 } }]);
    clean.pass(3 * D, 'rest');
    expect(clean.tl.world.body.wounds[0]!.infection).toBeLessThan(5);
  });

  it('treatment menus need supplies and free hands, and take time', () => {
    const s = setup(mild);
    s.run(starterKit(s.tl.world));
    s.run([{ type: 'body.wound.add', payload: { type: 'cut', part: 'left arm', severity: 2, cause: '' } }]);
    const wound = s.tl.world.body.wounds[0]!;
    const opts = treatOptions(s.tl.world, wound);
    const bandage = opts.find((o) => o.action === 'bandaged')!;
    expect(bandage.blocked).toBeNull();
    expect(opts.find((o) => o.action === 'stitched')!.blocked).toMatch(/needle/);
    const before = s.tl.world.clock.seconds;
    s.run(treatPatches(s.tl.world, wound, bandage));
    expect(s.tl.world.clock.seconds - before).toBe(5 * 60);
    expect(s.tl.world.body.wounds[0]!.treatments).toContain('bandaged');
    expect(s.tl.world.actions.at(-1)?.text).toMatch(/bandaged the moderate cut/);
    expect(s.tl.world.body.skills.medicine!.xp).toBeGreaterThan(0);
  });
});

describe('restraints', () => {
  it('cuffed behind the back really blocks the Inventory, dressing and treatment', () => {
    const s = setup(mild);
    s.run(starterKit(s.tl.world));
    const result = turnPatches(s.tl.world, { activity: 'action', minutes: 1, restraints: [{ kind: 'wrists-behind', on: true, item: 'iron cuffs', locked: true }] } as never, s.tracker, s.ctx, {
      playerNames: ['Ari'],
      visibility: s.ctx.visibility,
    });
    s.tl.dispatch(result.patches, { source: 'extraction' });
    const w = s.tl.world;
    expect(access(w).inventory).toMatch(/behind your back/);
    const cloak = Object.values(w.items).find((i) => i.template === 'wool-cloak')!;
    const r = wearAction(w, { ...cloak, loc: { at: 'place', placeId: null } });
    expect(r.ok).toBe(false);
    s.run([{ type: 'body.wound.add', payload: { type: 'cut', part: 'left arm', severity: 2, cause: '' } }]);
    expect(treatOptions(s.tl.world, s.tl.world.body.wounds[0]!).every((o) => o.blocked !== null)).toBe(true);
    expect(stateInWords(s.tl.world, s.tracker, s.ctx)).toMatch(/hands bound behind the back/);
  });
});

describe('conditions and transformations', () => {
  it('the 10 cm curse rewrites the body: clothes slip off, the sword falls, needs and strength shrink', () => {
    const s = setup(mild);
    s.run(starterKit(s.tl.world));
    s.run([{ type: 'item.add', payload: makeItem(s.tl.world, 'i-sword', 'sword', { at: 'hand', hand: 'right' }) }]);
    const full = capabilities(s.tl.world.body);
    expect(full.liftKg).toBeGreaterThan(80);
    s.run([{ type: 'body.condition.add', payload: { name: 'shrinking curse', kind: 'curse', about: 'shrunk to 10 cm', permanent: true, known: true, effects: { heightCm: 10 } } }]);
    const w = s.tl.world;
    const p = profile(w.body);
    expect(p.heightCm).toBe(10);
    expect(p.massKg).toBeLessThan(0.02);
    // Nothing they wore fits any more; all of it lies on the floor, and so does the sword.
    expect(Object.values(w.items).filter((i) => i.loc.at === 'worn')).toHaveLength(0);
    expect(w.items['i-sword']!.loc).toEqual({ at: 'place', placeId: null });
    const tiny = capabilities(w.body);
    expect(tiny.liftKg).toBeLessThan(1);
    expect(tiny.liftKg).toBeGreaterThan(0.1);
    // A "meal" for them is crumb-sized.
    const meal = turnPatches(w, { activity: 'meal', minutes: 20, ate: { what: 'a crumb of bread', portion: 'meal' } } as never, s.tracker, s.ctx, { playerNames: [], visibility: s.ctx.visibility });
    const intake = meal.patches.find((x) => x.type === 'body.intake')!.payload as { kcal: number };
    expect(intake.kcal).toBeLessThan(5);
    expect(stateInWords(w, s.tracker, s.ctx)).toMatch(/tiny/);
    // Lifting the cure brings the body back.
    s.run([{ type: 'body.condition.remove', payload: { id: w.body.conditions[0]!.id } }]);
    expect(profile(s.tl.world.body).heightCm).toBe(170);
  });
});

describe('attributes and skills', () => {
  it('current attributes fall with exhaustion and pain; words are race-relative', () => {
    const s = setup(mild);
    s.run([{ type: 'body.needs', payload: { fatigue: 90, sleepNeedH: 20 } }, { type: 'body.wound.add', payload: { type: 'stab', part: 'belly', severity: 3, cause: '' } }]);
    const cur = currentAttributes(s.tl.world.body);
    expect(cur.strength.value).toBeLessThan(cur.strength.trained * 0.75);
    expect(cur.strength.reasons).toContain('worn out');
    expect(cur.wits.reasons).toContain('in pain');
  });

  it('learning by doing moves through competence tiers', () => {
    const s = setup();
    expect(tierName(0)).toBe('Untrained');
    for (let i = 0; i < 8; i++) s.run([{ type: 'body.skill.use', payload: { skill: 'climbing', difficulty: 'hard', success: true, teacher: false } }]);
    expect(tierName(s.tl.world.body.skills.climbing!.xp)).toBe('Apprentice');
  });
});

describe('optional modules and the relevance gate', () => {
  it('bladder is off by default, ticks once on, and reaches the narrator only when it matters', () => {
    const s = setup(mild);
    expect(stateInWords(s.tl.world, s.tracker, s.ctx)).not.toMatch(/relieve/);
    const bladder = s.tracker.list().find((m) => m.id === 'bladder')!;
    s.run([{ type: 'tracker.module', payload: { id: 'bladder', enabled: true } }, { type: 'tracker.moduleState', payload: { id: 'bladder', state: bladder.defaultState!(s.tl.world) } }]);
    expect(s.tracker.relevant(s.tl.world).some((m) => m.id === 'bladder')).toBe(false);
    expect(s.tracker.relevant(s.tl.world, 'I need to find a privy').some((m) => m.id === 'bladder')).toBe(true);
    s.run([{ type: 'body.intake', payload: { kcal: 0, waterL: 0.4 } }]);
    s.pass(3 * H, 'wait');
    const state = s.tl.world.tracker.modules.bladder!.state as { bladder: number };
    expect(state.bladder).toBeGreaterThan(60);
    expect(stateInWords(s.tl.world, s.tracker, s.ctx)).toMatch(/relieve themselves/);
  });
});

describe('replay', () => {
  it('rebuilding the timeline from its log gives the exact same body', () => {
    const s = setup(mild);
    s.run(starterKit(s.tl.world));
    s.run([{ type: 'body.wound.add', payload: { type: 'bite', part: 'left hand', severity: 2, cause: '' } }]);
    s.pass(2 * D + 5 * H, 'travel');
    const again = new Timeline(s.tracker.patches, structuredClone(s.tl.toData()));
    expect(again.world).toEqual(s.tl.world);
  });
});
