import { describe, expect, it } from 'vitest';
import type { Patch, World } from '../../src/core';
import { applyPatches, createWorld, migrateWorld, Timeline, WORLD_SCHEMA_VERSION } from '../../src/core';
import { engineCandidates, pressurePoints } from '../../src/systems/director';
import { makeItem } from '../../src/systems/inventory';
import type { Home, Job } from '../../src/systems/life';
import {
  defaultRoutine,
  familyDay,
  inbox,
  learnFactor,
  lifeLines,
  livesDay,
  moodOf,
  moodWord,
  newRecord,
  parseDays,
  parseHours,
  planLetter,
  planWait,
  SPIRITS_ID,
  YEAR,
} from '../../src/systems/life';
import { areaDay, EMPLOYERS, livingLines, newArea, noticeBoard, townRhythm, marketDay } from '../../src/systems/living';
import { seasonWork } from '../../src/systems/life';
import { seenKnowledge } from '../../src/systems/travel/geo';
import { calendarFor } from '../../src/systems/time';
import { weekdayIndex } from '../../src/systems/time/calendar';
import { createTracker, turnPatches } from '../../src/systems/tracker';
import type { Delta } from '../../src/systems/tracker/delta';
import { clearWeatherCache } from '../../src/systems/weather';

const D = 86400;
const H = 3600;

const npc = (id: string, name: string, placeId: string | null, importance: 'background' | 'important' = 'important') => ({ id, name, knownAs: '', nameKnown: true, description: '', placeId, status: 'alive' as const, importance, firstSeen: 0, lastSeen: 0, secret: '' });
const place = (id: string, name: string, kind: 'region' | 'settlement' | 'building' | 'outdoors' | 'room', parentId: string | null) => ({ id, name, knownAs: '', nameKnown: true, kind, parentId, description: '', firstVisited: 0 });
const site = (placeId: string, x: number, y: number) => ({ placeId, x, y, altM: 100, terrain: 'farmland' as const, climate: null, coast: false, walled: true, known: seenKnowledge({ x, y }, 0) });

/** Ari rents a room above the Crooked Mug in Harrowford; Mira's mother lives in Velmar, 90 km away. */
function setup(mutate?: (w: World) => void, id = 'w-life') {
  clearWeatherCache();
  const tracker = createTracker();
  const world = createWorld(id);
  world.places['p-vale'] = place('p-vale', 'the Vale', 'region', null);
  world.places['p-harrow'] = place('p-harrow', 'Harrowford', 'settlement', 'p-vale');
  world.places['p-mug'] = place('p-mug', 'The Crooked Mug', 'building', 'p-harrow');
  world.places['p-room'] = place('p-room', 'the room above the Mug', 'room', 'p-mug');
  world.places['p-velmar'] = place('p-velmar', 'Velmar', 'settlement', 'p-vale');
  world.geo.sites['p-harrow'] = site('p-harrow', 0, 0);
  world.geo.sites['p-velmar'] = site('p-velmar', 90, 0);
  world.player.placeId = 'p-mug';
  world.player.name = 'Ari';
  world.npcs.mira = npc('mira', 'Mira', 'p-mug');
  world.npcs.wenna = npc('wenna', 'Wenna', 'p-velmar');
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
  return { tracker, tl, run, ctx, read };
}

const home = (now: number): Home => ({ placeId: 'p-room', name: 'the room above the Mug', tenure: 'rent', propertyId: null, rentDueId: null, bed: 2, lock: 1, hearth: false, pantryKcal: 40000, tidy: 70, help: false, since: now, lastChores: now, lastDay: Math.floor(now / D) });

describe('Moodlets (W5)', () => {
  it('stack into a mood that colors willpower and learning, and fade', () => {
    const { tl, run } = setup();
    expect(moodOf(tl.world, 'player')).toBe(0);
    run([{ type: 'life.moodlet', payload: { subject: 'player', key: 'grief', label: 'grieving Tobin', weight: -12, hours: 48 } }]);
    run([{ type: 'life.moodlet', payload: { subject: 'player', key: 'soaked', label: 'soaked to the skin', weight: -3, hours: 2, stack: true } }]);
    run([{ type: 'life.moodlet', payload: { subject: 'player', key: 'soaked', label: 'soaked to the skin', weight: -3, hours: 2, stack: true } }]);
    expect(moodOf(tl.world, 'player')).toBe(-18);
    expect(moodWord(-18)).toBe('low');
    expect(tl.world.body.conditions.find((c) => c.id === SPIRITS_ID)).toMatchObject({ name: 'in low spirits', effects: { attributes: { willpower: 0.87 } } });
    expect(learnFactor(tl.world)).toBeLessThan(0.9);
    // The rain moodlet fades in hours; grief lasts; the spirits condition goes once mood is back above low.
    run([{ type: 'clock.advance', payload: { seconds: 3 * H } }]);
    expect(moodOf(tl.world, 'player')).toBe(-12);
    expect(tl.world.body.conditions.some((c) => c.id === SPIRITS_ID)).toBe(false);
    expect(lifeLines(tl.world).join('\n')).toMatch(/Ari's mood: glum \(grieving Tobin\)/);
  });

  it('reads lasting feelings and life goals from the story; the player\'s own goal becomes a quiet thread', () => {
    const { tl, read } = setup();
    read({ moodlets: [{ who: 'Mira', feeling: 'proud of her new sign', strength: 2, hours: 48 }], ambitions: [{ who: 'player', wants: 'to own a boat', kind: 'home' }, { who: 'Mira', wants: 'to marry Tobin' }] });
    expect(moodOf(tl.world, 'mira')).toBe(6);
    const mine = Object.values(tl.world.life.ambitions).find((a) => a.subject === 'player')!;
    expect(mine).toMatchObject({ text: 'to own a boat', status: 'open' });
    expect(tl.world.threads.list[mine.threadId!]).toMatchObject({ origin: 'goal', title: 'To own a boat', status: 'active' });
    expect(Object.values(tl.world.life.ambitions).find((a) => a.subject === 'mira')).toMatchObject({ kind: 'love' });
    const lines = lifeLines(tl.world).join('\n');
    expect(lines).toMatch(/Mira: mood content \(proud of her new sign\)\. \[Hidden: Mira wants to marry Tobin\.\]/);
    expect(lines).toMatch(/Ari's own life goals: to own a boat/);
    read({ ambitions: [{ who: 'player', wants: 'to own a boat', status: 'achieved' }] });
    expect(tl.world.life.ambitions[mine.id]!.status).toBe('achieved');
    expect(tl.world.threads.list[mine.threadId!]!.status).toBe('done');
    expect(moodOf(tl.world, 'player')).toBeGreaterThanOrEqual(12);
  });
});

describe('Home and work (W5)', () => {
  it('parses shift days and hours from words', () => {
    const names = calendarFor(createWorld('x')).weekdays;
    expect(parseDays('every day', names)).toHaveLength(7);
    expect(parseDays('Moonday to Freeday', names)).toEqual([0, 1, 2, 3, 4]);
    expect(parseDays('six days a week', names)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(parseHours('dawn to dusk')).toEqual({ from: 6, to: 18 });
    expect(parseHours('from 6 until 14')).toEqual({ from: 6, to: 14 });
    expect(parseHours('nights')).toEqual({ from: 20, to: 4 });
  });

  it('takes a job from the story, works it through the routine, pays on pay day and fires after three missed days', () => {
    const { tl, read, run, tracker } = setup((w) => {
      w.life.home = home(w.clock.seconds);
    });
    read({ job: { event: 'hired', title: 'barmaid', employer: 'Mira', place: 'The Crooked Mug', days: 'every day', hours: '10 to 18' } });
    const job = Object.values(tl.world.life.jobs)[0]!;
    expect(job).toMatchObject({ title: 'barmaid', from: 10, to: 18, days: [0, 1, 2, 3, 4, 5, 6], skill: 'etiquette', status: 'employed', employer: { npcId: 'mira', name: 'Mira' } });
    expect(job.wageSg).toBeCloseTo(1.1);
    // A routine built around the shift; the wait control follows it for a day and a half.
    const slots = defaultRoutine(tl.world);
    expect(slots.find((s) => s.kind === 'work')).toMatchObject({ from: 10, to: 18, jobId: job.id });
    run([{ type: 'life.routine', payload: { slots, on: true } }]);
    const start = tl.world.clock.seconds;
    const plan = planWait(tracker, tl.world, 36 * H, true);
    expect(plan).toEqual({ seconds: 36 * H, reason: null });
    run([{ type: 'life.wait', payload: { seconds: plan.seconds, routine: true } }]);
    expect(tl.world.clock.seconds).toBe(start + 36 * H);
    let j = tl.world.life.jobs[job.id]!;
    expect(j.owedSg).toBeGreaterThan(0.9);
    expect(j.shifts).toBeGreaterThanOrEqual(1);
    expect(j.standing).toBeGreaterThanOrEqual(10);
    expect(tl.world.body.skills.etiquette?.xp ?? 0).toBeGreaterThan(0);
    expect(tl.world.life.home!.pantryKcal).toBeLessThan(40000);
    // Pay day: a week in, what was earned waits to be collected, and the wait stops there.
    run([{ type: 'life.wait', payload: { seconds: Math.max(60, j.nextPayAt - tl.world.clock.seconds - 3 * H), routine: true } }]);
    const stop = planWait(tracker, tl.world, 12 * H, true);
    expect(stop.reason).toBe('pay day as barmaid');
    run([{ type: 'life.wait', payload: { seconds: stop.seconds, routine: true } }]);
    j = tl.world.life.jobs[job.id]!;
    expect(j.readySg).toBeGreaterThan(5);
    expect(j.owedSg).toBe(0);
    // The player stops going: missed days cost standing, the third gets them let go.
    run([{ type: 'life.routine', payload: { slots, on: false } }]);
    run([{ type: 'clock.advance', payload: { seconds: 4 * D } }]);
    j = tl.world.life.jobs[job.id]!;
    expect(j.status).toBe('fired');
    expect(tl.world.life.events.some((e) => e.kind === 'fired')).toBe(true);
    expect(tl.world.life.news.map((n) => n.text).join(' ')).toMatch(/Mira has had enough/);
  });

  it('keeps a home: chores pile up, food spoils, a night in your own bed feels good; an empty house with a poor lock draws thieves', () => {
    const { tl, run } = setup((w) => {
      w.life.home = home(w.clock.seconds);
      w.player.placeId = 'p-room';
      w.scene.present = [];
    });
    for (let i = 0; i < 5; i++) run([{ type: 'body.intake', payload: { kcal: 2400, waterL: 2.5 } }, { type: 'body.activity', payload: { activity: 'sleep' } }, { type: 'clock.advance', payload: { seconds: 8 * H } }, { type: 'body.activity', payload: { activity: 'other' } }, { type: 'clock.advance', payload: { seconds: 16 * H } }]);
    expect(tl.world.life.home!.tidy).toBeLessThan(40);
    expect(tl.world.life.home!.pantryKcal).toBeLessThan(38000);
    run([{ type: 'life.spend', payload: { kind: 'chores', hours: 2 } }]);
    expect(tl.world.life.home!.tidy).toBeGreaterThan(90);
    run([{ type: 'life.routine', payload: { slots: [{ from: 22, to: 6, kind: 'sleep', jobId: null, label: '' }], on: true } }]);
    const toNight = ((22 * H - (tl.world.clock.seconds % D)) + D) % D;
    run([{ type: 'clock.advance', payload: { seconds: toNight } }, { type: 'life.wait', payload: { seconds: 8 * H, routine: true } }]);
    expect(tl.world.life.moodlets.map((m) => m.key)).toContain('own-bed');
    // Away for a while with valuables at home behind a latch: the director has a cause.
    tl.dispatch([{ type: 'item.add', payload: { ...makeItem(tl.world, 'ring', 'belt-pouch', { at: 'place', placeId: 'p-room' }), name: 'silver ring', kind: 'valuable' } }], { source: 'engine' });
    run([{ type: 'player.move', payload: { placeId: 'p-velmar' } }]);
    const p = pressurePoints(tl.world).find((x) => x.id === 'life:burglary')!;
    expect(p).toMatchObject({ kind: 'life', theme: 'crime' });
    expect(engineCandidates(tl.world, [p])[0]!.text).toMatch(/someone got into the room above the Mug/);
  });
});

describe('Letters (W5)', () => {
  it('travel at real speed, arrive into the recipient\'s memory, and their answer comes back', () => {
    const { tl, run, tracker } = setup();
    const letter = planLetter(tl.world, { to: { npcId: 'wenna', name: 'Wenna' }, text: 'Mira is well and sends her love.', via: 'carrier' });
    expect((letter.arriveAt - letter.sentAt) / D).toBeCloseTo(4, 0);
    run([{ type: 'life.letter.add', payload: { ...letter, fate: 'arrives' } }]);
    for (let i = 0; i < 5; i++) run([{ type: 'body.intake', payload: { kcal: 2400, waterL: 2.5 } }, { type: 'body.activity', payload: { activity: 'sleep' } }, { type: 'clock.advance', payload: { seconds: 8 * H } }, { type: 'body.activity', payload: { activity: 'other' } }, { type: 'clock.advance', payload: { seconds: 16 * H } }]);
    expect(tl.world.life.letters[letter.id]!.state).toBe('arrived');
    expect(tl.world.people.minds.wenna!.episodes.at(-1)!.text).toMatch(/Got a letter from Ari: "Mira is well/);
    // Wenna writes back (from her off-screen tick); it comes to the player's place days later and stops a wait.
    const reply = planLetter(tl.world, { to: { npcId: null, name: 'Ari' }, from: { npcId: 'wenna', name: 'Wenna' }, text: 'Tell her to come home for the harvest.', via: 'rider', toPlayer: true, fromPlaceId: 'p-velmar', toPlaceId: 'p-mug' });
    expect((reply.arriveAt - reply.sentAt) / D).toBeCloseTo(1.3, 1);
    run([{ type: 'life.letter.reply', payload: { letterId: letter.id, reply: { ...reply, fate: 'arrives' } } }]);
    expect(tl.world.life.letters[letter.id]!.answered).toBe(true);
    run([{ type: 'life.routine', payload: { slots: [{ from: 22, to: 7, kind: 'sleep', jobId: null, label: '' }], on: true } }]);
    let plan = { seconds: 0, reason: null as string | null };
    let waited = 0;
    for (let i = 0; i < 10 && !plan.reason; i++) {
      run([{ type: 'body.intake', payload: { kcal: 800, waterL: 1.2 } }]);
      plan = planWait(tracker, tl.world, 6 * H, true);
      waited += plan.seconds;
      run([{ type: 'life.wait', payload: { seconds: plan.seconds, routine: true } }]);
    }
    expect(plan.reason).toBe('a letter from Wenna has come');
    expect(waited / D).toBeGreaterThan(1);
    expect(waited / D).toBeLessThan(1.5);
    expect(inbox(tl.world).map((l) => l.from.name)).toEqual(['Wenna']);
    expect(lifeLines(tl.world).join('\n')).toMatch(/Waiting for Ari here: a letter from Wenna/);
  });

  it('can be lost or read on the way when the player is wanted', () => {
    const { tl } = setup();
    const w = structuredClone(tl.world);
    w.law.jurisdictions['p-vale'] = { ...({} as World['law']['jurisdictions'][string]), id: 'p-vale', name: 'the Vale', heat: 60 };
    const fates = new Set<string>();
    for (let i = 0; i < 40; i++) fates.add(planLetter({ ...w, life: { ...w.life, seq: i } }, { to: { npcId: 'wenna', name: 'Wenna' }, text: `letter ${i}`, via: 'carrier' }).fate);
    expect(fates.has('arrives')).toBe(true);
    expect(fates.has('intercepted')).toBe(true);
  });
});

describe('Lives of others and family (W5)', () => {
  it('moves a courtship to a betrothal and a wedding set for a date, which reaches the notice board as banns', () => {
    const { tl, run } = setup();
    const now = tl.world.clock.seconds;
    // Mira has been courting Tobin and the betrothal is due today; she will say yes on most days.
    let found = false;
    for (let k = 0; k < 20 && !found; k++) {
      const world = structuredClone(tl.world);
      world.clock.seconds = now + k * D;
      world.life.records.mira = { ...newRecord('mira', now - 24 * YEAR), partner: { npcId: null, name: 'Tobin' }, partnerState: 'courting', partnerSince: now - 60 * D, next: { kind: 'betrothal', at: now } };
      const patches = livesDay(world, world.clock.seconds);
      const rec = patches.find((p) => p.type === 'life.record' && (p.payload as { subject: string }).subject === 'mira')?.payload as { partnerState: string; next: { at: number } | null } | undefined;
      if (rec?.partnerState !== 'betrothed') continue;
      found = true;
      const r = applyPatches(world, patches, createTracker().patches);
      expect(r.ok).toBe(true);
      const w = (r as { world: World }).world;
      const wedding = w.life.events.find((e) => e.kind === 'wedding')!;
      expect(wedding).toMatchObject({ attendable: true, known: true, placeId: 'p-mug' });
      expect(wedding.when).toBe(rec.next!.at);
      const board = noticeBoard(w, seasonWork(w), { employer: EMPLOYERS });
      expect(board.some((n) => n.kind === 'banns' && /Mira and Tobin will be wed/.test(n.text))).toBe(true);
    }
    expect(found).toBe(true);
    run([]);
  });

  it('lets people age and die at realistic rates over the years', () => {
    const { tl } = setup((w) => {
      for (let i = 0; i < 40; i++) w.npcs[`n${i}`] = npc(`n${i}`, `Person ${i}`, 'p-velmar');
    });
    let world = tl.world;
    const reg = createTracker().patches;
    const at0 = world.clock.seconds;
    for (const id of Object.keys(world.npcs)) world.life.records[id] = newRecord(id, at0 - 65 * YEAR);
    for (let d = 1; d <= 365; d++) {
      const r = applyPatches({ ...world, clock: { seconds: at0 + d * D } }, livesDay({ ...world, clock: { seconds: at0 + d * D } }, at0 + d * D), reg);
      expect(r.ok).toBe(true);
      world = (r as { world: World }).world;
    }
    const deaths = Object.values(world.npcs).filter((n) => n.status === 'dead').length;
    // About one in seven 65-year-olds die within a year here; allow the spread of a small sample.
    expect(deaths).toBeGreaterThanOrEqual(1);
    expect(deaths).toBeLessThanOrEqual(16);
    expect(world.life.events.filter((e) => e.kind === 'funeral')).toHaveLength(deaths);
  });

  it('a pregnancy from the story goes unnoticed for weeks, then is known, then a child is born into the world', () => {
    let tries = 0;
    for (let seed = 0; seed < 80 && tries === 0; seed++) {
      const { tl, read } = setup((w) => {
        w.body.sex = 'female';
        w.body.ageYears = 24;
      }, `w-fam-${seed}`);
      read({ intimacy: { with: 'Mira', protected: false, pregnancyPossible: true, carrier: 'player' } });
      const r = tl.world.life.records.player;
      if (!r?.pregnancy) continue;
      tries++;
      expect(r.pregnancy).toMatchObject({ known: false, other: 'Mira' });
      expect(lifeLines(tl.world).join('\n')).toMatch(/\[Hidden: Ari is pregnant \(0 weeks\) and does not know it yet\.\]/);
      // A month on (days skipped here; familyDay is what the daily tick runs).
      const reg = createTracker().patches;
      const at = (days: number) => ({ ...tl.world, clock: { seconds: r.pregnancy!.since + days * D } });
      let w = at(31);
      let res = applyPatches(w, familyDay(w, w.clock.seconds), reg);
      expect(res.ok).toBe(true);
      w = (res as { world: World }).world;
      expect(w.life.records.player!.pregnancy!.known).toBe(true);
      expect(w.body.conditions.some((c) => c.id === 'c-with-child')).toBe(true);
      expect(w.life.news.at(-1)!.text).toMatch(/you are with child/);
      w = { ...w, clock: { seconds: r.pregnancy.due } };
      res = applyPatches(w, familyDay(w, w.clock.seconds), reg);
      expect(res.ok).toBe(true);
      w = (res as { world: World }).world;
      const after = w.life.records.player!;
      expect(after.pregnancy).toBeNull();
      expect(after.children).toHaveLength(1);
      expect(w.npcs[after.children[0]!.npcId!]).toMatchObject({ importance: 'important', status: 'alive' });
      expect(w.body.conditions.some((c) => c.id === 'c-with-child')).toBe(false);
      expect(lifeLines(w).join('\n')).toMatch(new RegExp(`Ari's family: child ${after.children[0]!.name}, newborn`));
    }
    expect(tries).toBe(1);
  });
});

describe('The living world (W5)', () => {
  it('grows animals toward what the land carries, lets hunting thin them, and tells the narrator in words', () => {
    const { tl, read, run } = setup((w) => {
      w.places['p-wood'] = place('p-wood', 'Ashwood', 'outdoors', 'p-vale');
      w.geo.sites['p-wood'] = { ...site('p-wood', 5, 5), terrain: 'forest' };
      w.player.placeId = 'p-wood';
      w.scene.present = [];
    });
    run([{ type: 'clock.advance', payload: { seconds: D } }]);
    const a0 = tl.world.living.areas['p-wood']!;
    expect(a0.species.deer!.n).toBeGreaterThan(0.5);
    expect(a0.species.wolf).toBeDefined();
    read({ hunted: [{ animal: 'a stag and two does', count: 60 }] });
    const a1 = tl.world.living.areas['p-wood']!;
    expect(a1.species.deer!.n).toBeLessThan(a0.species.deer!.n - 0.2);
    expect(livingLines(tl.world).join('\n')).toMatch(/Game around here: deer (thinning|scarce) \(hunted hard lately\)/);
    // A year without hunting: they come back.
    let a = a1;
    for (let d = 0; d < 365; d++) a = areaDay(tl.world, a, tl.world.clock.seconds + d * D);
    expect(a.species.deer!.n).toBeGreaterThan(a1.species.deer!.n);
    expect(newArea(tl.world, 'p-harrow', 0).pests).toBeGreaterThan(0.1);
  });

  it('keeps town rhythms (bells, the watch, market day), customs and place marks', () => {
    const { tl, read, run } = setup();
    const town = 'p-harrow';
    const day = marketDay(tl.world, town);
    let t = tl.world.clock.seconds - (tl.world.clock.seconds % D) + D;
    while (weekdayIndex(t) !== day) t += D;
    run([{ type: 'clock.advance', payload: { seconds: t + 12 * H - tl.world.clock.seconds } }]);
    const lines = townRhythm(tl.world).join('\n');
    expect(lines).toMatch(/The noon bell rings/);
    expect(lines).toMatch(/Market day \(/);
    run([{ type: 'clock.advance', payload: { seconds: 11 * H } }]);
    expect(townRhythm(tl.world).join('\n')).toMatch(/night watch walks its rounds/);
    expect(Object.keys(tl.world.living.customs)).toContain('p-vale');
    expect(livingLines(tl.world).join('\n')).toMatch(/Local ways: people greet with/);
    read({ placeMark: { place: 'The Crooked Mug', kind: 'stain', text: 'A dark stain on the floorboards where the brawl ended.' }, customBroken: 'refused the bread Mira offered' });
    const all = livingLines(tl.world).join('\n');
    expect(all).toMatch(/The Crooked Mug: A dark stain on the floorboards/);
    expect(all).toMatch(/broke a local custom \(refused the bread Mira offered\)/);
    expect(tl.world.people.bonds['mira>player']!.axes.respect).toBeLessThan(0);
    // The stain fades after a month.
    run([{ type: 'clock.advance', payload: { seconds: 32 * D } }]);
    expect(livingLines(tl.world).join('\n')).not.toMatch(/dark stain/);
  });
});

describe('the v9 to v10 migration', () => {
  it('adds everyday life and the living world', () => {
    const w = createWorld('m') as unknown as Record<string, unknown>;
    delete w.life;
    delete w.living;
    w.schemaVersion = 9;
    const { world } = migrateWorld(w);
    expect(world.schemaVersion).toBe(WORLD_SCHEMA_VERSION);
    expect(world.life).toMatchObject({ home: null, jobs: {}, routine: { slots: [], on: false } });
    expect(world.living.areas).toEqual({});
  });
});

export type { Job };
