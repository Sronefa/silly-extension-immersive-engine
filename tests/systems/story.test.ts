import { describe, expect, it } from 'vitest';
import type { Patch, World } from '../../src/core';
import { applyPatches, createWorld, migrateWorld, Timeline, WORLD_SCHEMA_VERSION } from '../../src/core';
import { newWound } from '../../src/systems/body/physiology';
import type { Candidate } from '../../src/systems/director';
import { aiCandidates, beatsDue, directorRun, engineCandidates, lastChance, mortalDanger, pressurePoints, scoreCandidates } from '../../src/systems/director';
import { makeItem } from '../../src/systems/inventory';
import type { Bond } from '../../src/systems/people';
import { activeThreads, closedThreads, snapshot, threadLines, whatChanged } from '../../src/systems/threads';
import { calendarFor } from '../../src/systems/time';
import { createTracker, stateInWords, turnPatches } from '../../src/systems/tracker';
import type { Delta } from '../../src/systems/tracker/delta';
import { clearWeatherCache } from '../../src/systems/weather';

const D = 86400;

const npc = (id: string, name: string, placeId: string | null, importance: 'background' | 'important' = 'important') => ({ id, name, knownAs: '', nameKnown: true, description: '', placeId, status: 'alive' as const, importance, firstSeen: 0, lastSeen: 0, secret: '' });
const place = (id: string, name: string, kind: 'region' | 'settlement' | 'building' | 'outdoors', parentId: string | null) => ({ id, name, knownAs: '', nameKnown: true, kind, parentId, description: '', firstVisited: 0 });
const bond = (from: string, axes: Partial<Bond['axes']>, labels: string[] = []): Bond => ({ from, to: 'player', axes: { trust: 0, affection: 0, respect: 0, fear: 0, familiarity: 30, obligation: 0, attraction: 0, ...axes }, labels, history: [] });

/** Ari at the Crooked Mug in Harrowford, with Mira the barmaid. */
function setup(mutate?: (w: World) => void, id = 'w-story') {
  clearWeatherCache();
  const tracker = createTracker();
  const world = createWorld(id);
  world.places['p-vale'] = place('p-vale', 'the Vale', 'region', null);
  world.places['p-harrow'] = place('p-harrow', 'Harrowford', 'settlement', 'p-vale');
  world.places['p-mug'] = place('p-mug', 'The Crooked Mug', 'building', 'p-harrow');
  world.places['p-mill'] = place('p-mill', 'the old mill', 'building', 'p-harrow');
  world.player.placeId = 'p-mug';
  world.player.name = 'Ari';
  world.npcs.mira = npc('mira', 'Mira', 'p-mug');
  world.scene.present = ['mira'];
  world.items.pouch = { ...makeItem(world, 'pouch', 'belt-pouch', { at: 'worn' }), loc: { at: 'worn' } };
  mutate?.(world);
  const tl = Timeline.fresh(tracker.patches, world);
  const run = (patches: Patch[]) => tl.dispatch(tracker.expandTime(tl.world, patches), { source: 'engine' });
  const ctx = tracker.context(calendarFor(world), {});
  const read = (delta: Record<string, unknown>) => {
    const r = turnPatches(tl.world, { activity: 'talk', minutes: 2, ...delta } as Delta, tracker, ctx, { playerNames: ['Ari'], visibility: ctx.visibility });
    tl.dispatch(r.patches, { source: 'extraction' });
    return r.notes;
  };
  run([{ type: 'clock.advance', payload: { seconds: 60 } }]);
  return { tracker, tl, run, ctx, read };
}

const brother = { title: "Mira's missing brother", goal: 'Find out what happened to Mira\'s brother Tobin on the north road', origin: 'request', giver: 'Mira', deadlineDays: 10, deadlineText: 'the search parties stop', reward: 'a free room all winter' };

describe('Threads (W4)', () => {
  it('opens a thread from a request, moves it with facts and leads, and closes it lightly with what changed', () => {
    const { tl, read } = setup();
    read({ threads: [brother] });
    let t = activeThreads(tl.world)[0]!;
    expect(t).toMatchObject({ title: "Mira's missing brother", origin: 'request', status: 'active', reward: 'a free room all winter' });
    expect(t.giver).toEqual({ npcId: 'mira', name: 'Mira' });
    expect(t.deadline).toBeGreaterThan(tl.world.clock.seconds + 9 * D);
    expect(t.start.items).toContain('pouch');

    // Same thread by title: a fact, a lead to a known place, a hidden truth.
    read({ threads: [{ title: "Mira's Missing Brother", fact: 'Tobin left with a caravan to Velmar', lead: 'The miller saw the caravan leave', leadPlace: 'the old mill', hidden: 'Tobin owes money to the smugglers' }] });
    t = activeThreads(tl.world)[0]!;
    expect(Object.keys(tl.world.threads.list)).toHaveLength(1);
    expect(t.facts.map((f) => f.text)).toEqual(['Tobin left with a caravan to Velmar']);
    expect(t.leads[0]).toMatchObject({ text: 'The miller saw the caravan leave', placeId: 'p-mill', done: false });
    const lines = threadLines(tl.world, true).join('\n');
    expect(lines).toMatch(/deadline in (9|10) days \(the search parties stop\)/);
    expect(lines).toMatch(/\[Hidden: Tobin owes money/);

    // Done: the epilogue and what changed (a knife found, Mira thinks better of Ari).
    tl.dispatch([{ type: 'item.add', payload: makeItem(tl.world, 'knife', 'knife', { at: 'hand', hand: 'right' }, { name: "Tobin's knife" }) } as Patch], { source: 'engine' });
    const b = bond('mira', { trust: 30, affection: 20 });
    const w2 = structuredClone(tl.world);
    w2.people.bonds['mira>player'] = b;
    const changes = whatChanged(w2, t);
    expect(changes.join('; ')).toMatch(/Gained Tobin's knife/);
    expect(changes.join('; ')).toMatch(/Mira thinks much better of you/);

    read({ threads: [{ title: "Mira's missing brother", leadDone: 'miller', status: 'done', epilogue: 'Tobin came home thin but alive.' }] });
    const closed = closedThreads(tl.world)[0]!;
    expect(closed).toMatchObject({ status: 'done', epilogue: 'Tobin came home thin but alive.' });
    expect(closed.leads[0]!.done).toBe(true);
    expect(closed.changes.join('; ')).toMatch(/Gained Tobin's knife/);
    // The narrator hears of the closing once, then it is off the list.
    expect(tl.world.threads.closing).toEqual([closed.id]);
    expect(stateInWords(tl.world, createTracker(), createTracker().context(calendarFor(tl.world), {}))).toMatch(/Thread closed \(done\)/);
    read({});
    expect(tl.world.threads.closing).toEqual([]);
  });

  it('does not wait: a deadline that passes fails the thread on the daily tick', () => {
    const { tl, read, run } = setup();
    read({ threads: [{ ...brother, deadlineDays: 2 }] });
    run([{ type: 'clock.advance', payload: { seconds: 3 * D } }]);
    const t = Object.values(tl.world.threads.list)[0]!;
    expect(t.status).toBe('failed');
    expect(t.epilogue).toBe('Too late: the search parties stop.');
  });

  it('snapshots carried items and bonds, and ignores scenery', () => {
    const { tl } = setup((w) => {
      w.people.bonds['mira>player'] = bond('mira', { trust: 10 });
    });
    const s = snapshot(tl.world, ['mira']);
    expect(s.bonds.mira).toBe(10);
    expect(s.items).toEqual(['pouch']);
  });
});

/** A debt gone to collectors with Oskar, a long-quiet story, and the director set to always speak when ripe. */
function debtWorld(foreshadow: number) {
  return setup((w) => {
    w.npcs.oskar = npc('oskar', 'Oskar', 'p-harrow');
    w.economy.debts.d1 = {
      id: 'd1',
      creditor: { npcId: 'oskar', factionId: null, name: 'Oskar' },
      owing: true,
      principal: 20,
      owed: 26,
      rate: 0.1,
      takenAt: 0,
      dueAt: w.clock.seconds - 5 * D,
      collateral: '',
      state: 'collectors',
      jurisdiction: null,
      lastAccrual: w.clock.seconds,
      pressed: 2,
      why: 'a loan',
    };
    w.director.lastEvent = w.clock.seconds - 30 * D;
    w.director.nextRun = 0;
    w.director.config.frequency = 1;
    w.director.config.foreshadow = foreshadow;
  });
}

describe('the director (W4)', () => {
  it('finds pressure points with causes, and lets a collectors visit through with its cause chain', () => {
    const { tl, run } = debtWorld(0);
    const p = pressurePoints(tl.world);
    expect(p.find((x) => x.id === 'debt:d1')).toMatchObject({ kind: 'debt', heat: 80, who: 'Oskar' });
    const cands = engineCandidates(tl.world, p);
    expect(cands.find((c) => c.pressure === 'debt:d1')!.cause).toEqual(['Ari owes Oskar money (collectors)', 'Oskar has sent collectors']);
    const patches = directorRun(tl.world);
    // Deterministic: the same world gives the same choice.
    expect(directorRun(tl.world)).toEqual(patches);
    run(patches);
    const d = tl.world.director;
    const beat = d.beats.find((b) => b.kind === 'event')!;
    expect(beat.text).toMatch(/work for Oskar come looking for Ari/);
    expect(beat.cause[0]).toMatch(/owes Oskar/);
    expect(d.log.at(-1)).toMatchObject({ kind: 'event' });
    expect(d.nextRun).toBeGreaterThan(tl.world.clock.seconds);
    expect(d.used['debt:d1']).toBe(tl.world.clock.seconds);
    // Without foreshadowing it hits without signs (the visit is due within the day).
    expect(d.beats.some((b) => b.kind === 'sign')).toBe(false);
  });

  it('sends signs ahead of a big event when the foreshadow roll says so, then the event comes later', () => {
    const { tl, run, read } = debtWorld(0.95);
    run(directorRun(tl.world));
    const sign = tl.world.director.beats.find((b) => b.kind === 'sign')!;
    const event = tl.world.director.beats.find((b) => b.kind === 'event')!;
    expect(sign.text).toMatch(/asking after Ari by name/);
    expect(sign.of).toBe(event.id);
    expect(event.at - tl.world.clock.seconds).toBeGreaterThanOrEqual(0.75 * D);
    // The sign is told now; the event only once its time comes.
    const tracker = createTracker();
    const words = () => stateInWords(tl.world, tracker, tracker.context(calendarFor(tl.world), {}));
    expect(words()).toMatch(/A small sign, in passing, nothing more: Someone has been asking after Ari/);
    expect(words()).not.toMatch(/hard-faced men/);
    read({});
    expect(tl.world.director.beats.find((b) => b.id === sign.id)!.told).toBe(true);
    run([{ type: 'clock.advance', payload: { seconds: 2 * D } }]);
    expect(beatsDue(tl.world).map((b) => b.id)).toEqual([event.id]);
    expect(words()).toMatch(/Director: let this happen in this reply.*hard-faced men/);
  });

  it('keeps quiet days when nothing is ripe, and when nothing simmers at all', () => {
    const { tl, run } = setup((w) => {
      w.director.nextRun = 0;
      w.scene.present = [];
    });
    run(directorRun(tl.world));
    expect(tl.world.director.log.at(-1)).toMatchObject({ kind: 'quiet', text: 'Nothing is simmering.' });
    expect(tl.world.director.beats).toEqual([]);
  });

  it('refuses AI events with no cause in the world, on the never-touch list, or needing a coincidence with the budget spent', () => {
    const { tl, run } = debtWorld(0);
    const p = pressurePoints(tl.world);
    const raw = {
      events: [
        { text: 'A dragon lands in the square.', causes: ['dragons'], chain: ['it was hungry'], darkness: 0.9, plausibility: 0.9 },
        { text: 'Oskar sends spiders into the room.', causes: ['debt:d1'], plausibility: 0.9 },
        { text: 'Oskar trips in the street and forgets the debt.', causes: ['debt:d1'], coincidence: true, plausibility: 0.9 },
      ],
    };
    run([{ type: 'director.config', payload: { changes: { neverTouch: ['spiders'] } } }, { type: 'director.spend', payload: { why: 'test' } }]);
    expect(tl.world.director.budget).toBe(0);
    const scored = scoreCandidates(tl.world, aiCandidates(raw, p), p);
    expect(scored.map((s) => s.refused)).toEqual(['no cause in the world', 'on the never-touch list (spiders)', 'needs a coincidence and the budget is spent']);
    run(directorRun(tl.world, aiCandidates(raw, p)));
    expect(tl.world.director.log.filter((l) => l.kind === 'refused')).toHaveLength(3);
    // The never-touch list also reaches the narrator.
    const tracker = createTracker();
    expect(stateInWords(tl.world, tracker, tracker.context(calendarFor(tl.world), {}))).toMatch(/never bring in: spiders/);
  });

  it('refills the coincidence budget slowly, never above its maximum', () => {
    const { tl, run } = setup();
    expect(tl.world.director.budget).toBe(1);
    run([{ type: 'director.spend', payload: { why: 'a lucky find' } }]);
    expect(tl.world.director.budget).toBe(0);
    run([{ type: 'clock.advance', payload: { seconds: 20 * D } }]);
    expect(tl.world.director.budget).toBe(0);
    run([{ type: 'clock.advance', payload: { seconds: 2 * D } }]);
    expect(tl.world.director.budget).toBe(1);
    run([{ type: 'clock.advance', payload: { seconds: 60 * D } }]);
    expect(tl.world.director.budget).toBe(1);
    // A preset change sets its numbers.
    run([{ type: 'director.config', payload: { changes: { preset: 'wild' } } }]);
    expect(tl.world.director.config).toMatchObject({ preset: 'wild', budgetMax: 3, refillDays: 7, frequency: 0.8 });
  });

  it('nudges a stalled thread through the person who asked', () => {
    const { tl, read, run } = setup();
    read({ threads: [{ ...brother, deadlineDays: null }] });
    run([{ type: 'director.config', payload: { changes: { frequency: 1 } } }, { type: 'clock.advance', payload: { seconds: 5 * D } }]);
    const p = pressurePoints(tl.world).find((x) => x.kind === 'stalled')!;
    expect(p.text).toMatch(/has not moved for 5 days/);
    const c = engineCandidates(tl.world, [p]).find((x) => x.kind === 'nudge')!;
    expect(c.text).toMatch(/Mira sends a message: they are growing impatient/);
  });

  it('gives a rare plausible last chance when bleeding out with a friend present, paid from the budget', () => {
    const bleed = (w: World) => {
      w.people.bonds['mira>player'] = bond('mira', { trust: 40, affection: 30 });
      w.body.wounds = [{ ...newWound(w, { type: 'stab', part: 'belly', severity: 4, cause: 'a knife' }, w.clock.seconds, 0), bleeding: 400 }];
      w.body.needs.bloodLossMl = 1500;
    };
    const { tl, run } = setup(bleed);
    expect(mortalDanger(tl.world)).toBe('Ari is bleeding to death');
    const patches = lastChance(tl.world);
    run(patches);
    const beat = tl.world.director.beats.find((b) => b.kind === 'chance')!;
    expect(beat.text).toMatch(/Mira does not give up on Ari/);
    expect(beat.cause).toEqual(['Ari is bleeding to death', 'Mira is right here and cares']);
    expect(tl.world.director.budget).toBe(0);
    expect(tl.world.director.log.at(-1)!.kind).toBe('chance');
    // Not again soon.
    expect(lastChance(tl.world)).toEqual([]);
  });

  it('gives no last chance out of nothing: alone in the wild, the director only logs why', () => {
    const { tl, run } = setup((w) => {
      w.places['p-wild'] = place('p-wild', 'the Greywood', 'outdoors', 'p-vale');
      w.player.placeId = 'p-wild';
      w.scene.present = [];
      w.npcs.mira!.placeId = 'p-mug';
      w.body.wounds = [{ ...newWound(w, { type: 'stab', part: 'belly', severity: 4, cause: 'a boar' }, w.clock.seconds, 0), bleeding: 400 }];
      w.body.needs.bloodLossMl = 1500;
    });
    const patches = lastChance(tl.world);
    run(patches);
    expect(tl.world.director.beats).toEqual([]);
    expect(tl.world.director.log.at(-1)).toMatchObject({ kind: 'refused' });
    expect(tl.world.director.log.at(-1)!.text).toMatch(/no one could plausibly be near/);
    // Logged once a day, not after every message.
    expect(lastChance(tl.world)).toEqual([]);
  });

  it('reads tensions the story sets up, which cool over the weeks', () => {
    const { tl, read, run } = setup();
    read({ tensions: [{ text: 'a slaver crew is asking about strangers at the docks', who: 'the slaver crew', theme: 'slavers', strength: 3 }] });
    const sp = tl.world.director.pressures[0]!;
    expect(sp).toMatchObject({ theme: 'crime', heat: 60 });
    expect(pressurePoints(tl.world).some((p) => p.kind === 'story')).toBe(true);
    run([{ type: 'clock.advance', payload: { seconds: 50 * D } }]);
    expect(tl.world.director.pressures).toEqual([]);
  });

  it('scores a candidate beyond the darkness knob lower', () => {
    const { tl } = debtWorld(0);
    const p = pressurePoints(tl.world);
    const base: Candidate = { id: 'x', kind: 'event', text: 'Something happens.', cause: ['c'], pressure: 'debt:d1', theme: 'crime', darkness: 0.3, plausibility: 0.8, coincidence: false, signs: [], inDays: 0, threadId: null, source: 'engine' };
    const [mild, grim] = [scoreCandidates(tl.world, [base], p)[0]!, scoreCandidates(tl.world, [{ ...base, darkness: 1 }], p)[0]!];
    expect(grim.score).toBeLessThan(mild.score - 0.5);
  });
});

describe('the v8 to v9 migration', () => {
  it('adds threads and the director as the Chronicler', () => {
    const v8 = structuredClone(createWorld('mig')) as unknown as Record<string, unknown>;
    v8.schemaVersion = 8;
    delete v8.threads;
    delete v8.director;
    const { world, migrated } = migrateWorld(v8);
    expect(migrated).toBe(true);
    expect(world.schemaVersion).toBe(WORLD_SCHEMA_VERSION);
    expect(world.threads.list).toEqual({});
    expect(world.director.config.preset).toBe('chronicler');
    expect(world.director.budget).toBe(1);
    expect(applyPatches(world, [{ type: 'director.day', payload: { at: world.clock.seconds } }], createTracker().patches).ok).toBe(true);
  });
});
