import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { tierIndex } from '../body/packs';
import { PLAYER } from '../people/schema';
import { weekdayIndex } from '../time/calendar';
import { atHome, DAY, LEISURE, LEISURE_KINDS, shiftHours, within } from './engine';
import type { LeisureKind } from './engine';
import { addMoodlet, syncSpirits } from './mood';
import type { MoodletInput } from './mood';
import { AmbitionSchema, HomeSchema, JobSchema, LetterSchema, LifeEventSchema, LifeRecordSchema, ROUTINE_KINDS, RoutineSlotSchema } from './schema';
import type { Ambition, Home, Job, Letter, LifeEvent, LifeRecord, RoutineSlot } from './schema';

/** Patch types for everyday life. */

const Id = z.string().min(1).max(80);
const r2 = (v: number) => Math.round(v * 100) / 100;

function news(d: World, text: string): void {
  d.life.news = [...d.life.news, { at: d.clock.seconds, text: text.slice(0, 300) }].slice(-20);
}

function lifeEvent(d: World, e: Omit<LifeEvent, 'id'>): void {
  d.life.seq++;
  d.life.events = [...d.life.events, { ...e, id: `ev${d.life.seq}` }].slice(-120);
}

const MoodletIn = z.object({
  subject: Id,
  key: z.string().min(1).max(60),
  label: z.string().min(1).max(80),
  weight: z.number().min(-20).max(20),
  hours: z.number().min(0.25).max(24 * 365),
  cause: z.string().max(160).optional(),
  stack: z.boolean().optional(),
});

export const lifeMoodlet: PatchDefinition<MoodletInput> = {
  type: 'life.moodlet',
  payload: MoodletIn,
  validate: (w, p) => (p.subject === PLAYER || w.npcs[p.subject] ? null : `Unknown person ${p.subject}`),
  apply: (d, p) => addMoodlet(d, p),
};

/** Feelings that have run their course fall away. */
export const lifeMoodletsPrune: PatchDefinition<Record<string, never>> = {
  type: 'life.moodlets.prune',
  payload: z.object({}).strict() as unknown as z.ZodType<Record<string, never>>,
  apply: (d) => {
    d.life.moodlets = d.life.moodlets.filter((m) => m.until > d.clock.seconds);
    syncSpirits(d);
  },
};

export const lifeMoodletDrop: PatchDefinition<{ subject: string; key: string }> = {
  type: 'life.moodlet.drop',
  payload: z.object({ subject: Id, key: z.string().min(1).max(60) }),
  apply: (d, p) => {
    d.life.moodlets = d.life.moodlets.filter((m) => !(m.subject === p.subject && m.key === p.key));
    syncSpirits(d);
  },
};

/* ---------- home ---------- */

export const lifeHomeSet: PatchDefinition<{ home: Home | null }> = {
  type: 'life.home.set',
  payload: z.object({ home: HomeSchema.nullable() }),
  validate: (w, p) => (p.home && !w.places[p.home.placeId] ? `Unknown place ${p.home.placeId}` : null),
  apply: (d, p) => {
    d.life.home = p.home;
  },
};

export const lifeHomeUpdate: PatchDefinition<{ changes: Partial<Home> }> = {
  type: 'life.home.update',
  payload: z.object({ changes: HomeSchema.partial() }),
  validate: (w) => (w.life.home ? null : 'There is no home on record'),
  apply: (d, p) => {
    Object.assign(d.life.home!, p.changes);
  },
};

/** Food into (positive) or out of (negative) the pantry. */
export const lifePantry: PatchDefinition<{ kcal: number }> = {
  type: 'life.pantry',
  payload: z.object({ kcal: z.number().min(-200_000).max(200_000) }),
  validate: (w, p) => (!w.life.home ? 'There is no home on record' : p.kcal < 0 && w.life.home.pantryKcal < -p.kcal * 0.5 ? 'The pantry is nearly empty' : null),
  apply: (d, p) => {
    d.life.home!.pantryKcal = Math.max(0, Math.min(2_000_000, d.life.home!.pantryKcal + p.kcal));
  },
};

/** The home over one day: dust, spoiling food, and how it feels to come back to it. */
export const lifeHomeDay: PatchDefinition<{ day: number; tidy: number; pantryKcal: number }> = {
  type: 'life.home.day',
  payload: z.object({ day: z.number().int().nonnegative(), tidy: z.number().min(0).max(100), pantryKcal: z.number().min(0) }),
  validate: (w) => (w.life.home ? null : 'There is no home on record'),
  apply: (d, p) => {
    const h = d.life.home!;
    h.tidy = p.tidy;
    h.pantryKcal = p.pantryKcal;
    h.lastDay = p.day;
    if (atHome(d)) {
      if (h.tidy < 30) addMoodlet(d, { subject: PLAYER, key: 'messy-home', label: 'a messy home', weight: h.tidy < 12 ? -5 : -3, hours: 26, cause: 'the chores have piled up' });
      else if (h.tidy >= 80) addMoodlet(d, { subject: PLAYER, key: 'tidy-home', label: 'a tidy home', weight: 2, hours: 26, cause: 'the house is in order' });
    }
  },
};

/* ---------- jobs ---------- */

export const lifeJobAdd: PatchDefinition<Job> = {
  type: 'life.job.add',
  payload: JobSchema,
  apply: (d, p) => {
    d.life.jobs[p.id] = p;
    lifeEvent(d, { kind: 'hired', who: [PLAYER], text: `Took work as ${p.title} for ${p.employer.name}.`, at: d.clock.seconds, when: d.clock.seconds, placeId: p.placeId, attendable: false, known: true, attended: false });
    addMoodlet(d, { subject: PLAYER, key: `hired-${p.id}`, label: 'found work', weight: 4, hours: 72, cause: `hired as ${p.title}` });
  },
};

const JobChanges = JobSchema.omit({ id: true }).partial();

export const lifeJobUpdate: PatchDefinition<{ id: string; changes: Partial<Job> }> = {
  type: 'life.job.update',
  payload: z.object({ id: Id, changes: JobChanges }),
  validate: (w, p) => (w.life.jobs[p.id] ? null : `Unknown job ${p.id}`),
  apply: (d, p) => {
    const j = d.life.jobs[p.id]!;
    const was = j.status;
    Object.assign(j, p.changes);
    if (was === 'employed' && j.status === 'quit') {
      lifeEvent(d, { kind: 'moved', who: [PLAYER], text: `Left the work as ${j.title}.`, at: d.clock.seconds, when: d.clock.seconds, placeId: j.placeId, attendable: false, known: true, attended: false });
    }
  },
};

/** Hours worked at a job (a routine shift, a played one, or one the story told). Unplayed shifts go by skill, rest and mood. */
export const lifeWork: PatchDefinition<{ jobId: string; hours: number; quality?: number; played: boolean }> = {
  type: 'life.work',
  payload: z.object({ jobId: Id, hours: z.number().min(0).max(24), quality: z.number().min(0).max(1).optional(), played: z.boolean() }),
  validate: (w, p) => (!w.life.jobs[p.jobId] ? `Unknown job ${p.jobId}` : w.life.jobs[p.jobId]!.status !== 'employed' ? 'You no longer work there' : null),
  apply: (d, p) => {
    const j = d.life.jobs[p.jobId]!;
    const len = shiftHours(j);
    const q = p.quality ?? autoQuality(d, j);
    const share = Math.min(1.5, p.hours / len);
    j.owedSg = r2(j.owedSg + j.wageSg * share * (0.75 + 0.25 * q));
    j.hoursToday = Math.min(24, Math.round((j.hoursToday + p.hours) * 100) / 100);
    j.standing = Math.max(-100, Math.min(100, Math.round((j.standing + share * (q * 3 - 0.4)) * 10) / 10));
    j.lastShift = d.clock.seconds;
  },
};

function autoQuality(d: World, j: Job): number {
  const tier = j.skill ? tierIndex(d.body.skills[j.skill]?.xp ?? 0) : 2;
  const n = d.body.needs;
  const tired = Math.min(0.35, n.fatigue / 250 + Math.max(0, n.sleepNeedH - 8) / 40);
  const mood = d.life.moodlets.filter((m) => m.subject === PLAYER && m.until > d.clock.seconds).reduce((s, m) => s + m.weight * m.stacks, 0);
  return Math.max(0.05, Math.min(1, 0.45 + tier * 0.1 - tired * 0.5 + Math.max(-60, Math.min(60, mood)) / 200));
}

/**
 * The end of a working day: a shift counts when at least half of it was worked; a workday missed costs standing,
 * three in a row (or a ruined name) get the player let go; long good service may bring a promotion.
 */
export const lifeJobDay: PatchDefinition<{ id: string; dayStart: number }> = {
  type: 'life.job.day',
  payload: z.object({ id: Id, dayStart: z.number().int().nonnegative() }),
  validate: (w, p) => (w.life.jobs[p.id] ? null : `Unknown job ${p.id}`),
  apply: (d, p) => {
    const j = d.life.jobs[p.id]!;
    const day = Math.floor(p.dayStart / DAY);
    j.lastDay = day;
    const workday = j.days.includes(weekdayIndex(p.dayStart)) && j.since < p.dayStart;
    const worked = j.hoursToday >= shiftHours(j) / 2;
    j.hoursToday = 0;
    if (j.status !== 'employed') return;
    if (worked) {
      j.shifts++;
      j.missed = 0;
    } else if (workday) {
      j.missed++;
      j.standing = Math.max(-100, j.standing - (10 + 5 * j.missed));
      if (j.missed >= 3 || j.standing <= -70) {
        j.status = 'fired';
        lifeEvent(d, { kind: 'fired', who: [PLAYER], text: `Let go from the work as ${j.title} by ${j.employer.name}.`, at: d.clock.seconds, when: d.clock.seconds, placeId: j.placeId, attendable: false, known: true, attended: false });
        news(d, `${j.employer.name} has had enough: you are no longer wanted as ${j.title}${j.owedSg + j.readySg > 0.05 ? ' (they still owe you for the days you worked)' : ''}.`);
        addMoodlet(d, { subject: PLAYER, key: `fired-${j.id}`, label: 'lost my work', weight: -8, hours: 24 * 7, cause: `fired as ${j.title}` });
        j.readySg = r2(j.readySg + j.owedSg);
        j.owedSg = 0;
        return;
      }
      news(d, `You missed your shift as ${j.title}; ${j.employer.name} will have noticed.`);
    }
    const need = 20 + j.rank * 40;
    if (j.shifts >= need && j.standing >= 50 && stableRoll(d.id, 'promote', j.id, day) < 0.12) {
      j.rank++;
      j.wageSg = r2(j.wageSg * 1.2);
      j.standing = 25;
      lifeEvent(d, { kind: 'promotion', who: [PLAYER], text: `${j.employer.name} gave ${d.player.name || 'you'} more responsibility and better pay as ${j.title}.`, at: d.clock.seconds, when: d.clock.seconds, placeId: j.placeId, attendable: false, known: true, attended: false });
      news(d, `${j.employer.name} is pleased with your work as ${j.title}: more responsibility, and a fifth more pay.`);
      addMoodlet(d, { subject: PLAYER, key: `promoted-${j.id}`, label: 'promoted', weight: 8, hours: 24 * 10, cause: `promoted as ${j.title}` });
    }
  },
};

/** Pay day: what was earned is paid out and waits to be collected. */
export const lifeJobPay: PatchDefinition<{ id: string }> = {
  type: 'life.job.pay',
  payload: z.object({ id: Id }),
  validate: (w, p) => (w.life.jobs[p.id] ? null : `Unknown job ${p.id}`),
  apply: (d, p) => {
    const j = d.life.jobs[p.id]!;
    j.nextPayAt += j.payEveryDays * DAY;
    if (j.owedSg <= 0.005) return;
    j.readySg = r2(j.readySg + j.owedSg);
    j.owedSg = 0;
    news(d, `Pay day: your wages as ${j.title} are waiting to be collected from ${j.employer.name}.`);
    addMoodlet(d, { subject: PLAYER, key: 'payday', label: 'pay day', weight: 3, hours: 24, cause: `paid as ${j.title}` });
  },
};

/* ---------- routine, leisure, sleep, books ---------- */

export const lifeRoutine: PatchDefinition<{ slots: RoutineSlot[]; on: boolean }> = {
  type: 'life.routine',
  payload: z.object({ slots: z.array(RoutineSlotSchema).max(12), on: z.boolean() }),
  apply: (d, p) => {
    d.life.routine = { slots: p.slots, on: p.on };
  },
};

export const lifeLeisure: PatchDefinition<{ kind: LeisureKind; hours: number }> = {
  type: 'life.leisure',
  payload: z.object({ kind: z.enum(LEISURE_KINDS as [LeisureKind, ...LeisureKind[]]), hours: z.number().min(0).max(24) }),
  apply: (d, p) => {
    const def = LEISURE[p.kind];
    const n = d.body.needs;
    n.stress = Math.max(0, Math.round((n.stress - def.relief * p.hours) * 10) / 10);
    if (p.kind === 'chores' && d.life.home) {
      d.life.home.tidy = Math.min(100, Math.round(d.life.home.tidy + 35 * p.hours));
      d.life.home.lastChores = d.clock.seconds;
      if (d.life.home.tidy >= 80) addMoodlet(d, { subject: PLAYER, key: 'tidy-home', label: 'a tidy home', weight: 2, hours: 26, cause: 'did the chores' });
      return;
    }
    if (def.mood > 0 && p.hours >= 0.5) addMoodlet(d, { subject: PLAYER, key: `leisure-${p.kind}`, label: def.moodLabel, weight: def.mood, hours: 18, cause: def.label.toLowerCase() });
  },
};

/** A night (or a nap) slept: in your own good bed it feels like it. */
export const lifeSlept: PatchDefinition<{ hours: number }> = {
  type: 'life.slept',
  payload: z.object({ hours: z.number().min(0).max(24) }),
  apply: (d, p) => {
    if (p.hours < 4) return;
    const h = d.life.home;
    if (h && atHome(d)) {
      if (h.bed >= 2) addMoodlet(d, { subject: PLAYER, key: 'own-bed', label: 'slept in my own bed', weight: h.bed === 3 ? 4 : 3, hours: 14, cause: 'a night at home' });
      else if (h.bed === 0) addMoodlet(d, { subject: PLAYER, key: 'slept-badly', label: 'slept on the floor', weight: -3, hours: 12, cause: 'no proper bed' });
    }
  },
};

export const lifeRead: PatchDefinition<{ itemId: string; title: string; hours: number; skill: string | null; add: number }> = {
  type: 'life.read',
  payload: z.object({ itemId: Id, title: z.string().min(1).max(80), hours: z.number().min(0.5).max(200), skill: z.string().max(40).nullable(), add: z.number().min(0).max(24) }),
  apply: (d, p) => {
    const r = (d.life.reading[p.itemId] ??= { itemId: p.itemId, title: p.title, hours: p.hours, done: 0, skill: p.skill, finished: false });
    r.done = Math.min(r.hours, Math.round((r.done + p.add) * 100) / 100);
    d.body.needs.stress = Math.max(0, d.body.needs.stress - 5 * p.add);
    addMoodlet(d, { subject: PLAYER, key: 'reading', label: 'lost in a good book', weight: 3, hours: 12, cause: `reading ${p.title}` });
    if (!r.finished && r.done >= r.hours) {
      r.finished = true;
      addMoodlet(d, { subject: PLAYER, key: `finished-${p.itemId}`, label: `finished ${p.title}`, weight: 5, hours: 48, cause: 'read it through' });
    }
  },
};

/* ---------- ambitions, records, events ---------- */

export const lifeAmbition: PatchDefinition<Ambition> = {
  type: 'life.ambition',
  payload: AmbitionSchema,
  validate: (w, p) => (p.subject === PLAYER || w.npcs[p.subject] ? null : `Unknown person ${p.subject}`),
  apply: (d, p) => {
    const was = d.life.ambitions[p.id];
    d.life.ambitions[p.id] = p;
    if (p.status === 'achieved' && was?.status !== 'achieved') addMoodlet(d, { subject: p.subject, key: `achieved-${p.id}`, label: `achieved: ${p.text}`.slice(0, 80), weight: 12, hours: 24 * 14, cause: 'a life goal reached' });
  },
};

export const lifeRecord: PatchDefinition<LifeRecord> = {
  type: 'life.record',
  payload: LifeRecordSchema,
  validate: (w, p) => (p.subject === PLAYER || w.npcs[p.subject] ? null : `Unknown person ${p.subject}`),
  apply: (d, p) => {
    d.life.records[p.subject] = p;
  },
};

export const lifeEventAdd: PatchDefinition<Omit<LifeEvent, 'id'>> = {
  type: 'life.event',
  payload: LifeEventSchema.omit({ id: true }),
  apply: (d, p) => lifeEvent(d, p),
};

export const lifeEventUpdate: PatchDefinition<{ id: string; changes: Partial<LifeEvent> }> = {
  type: 'life.event.update',
  payload: z.object({ id: Id, changes: LifeEventSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.life.events.some((e) => e.id === p.id) ? null : `Unknown life event ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.life.events.find((e) => e.id === p.id)!, p.changes);
  },
};

/** The player's child, born into the world as a person of their own. */
export const lifeChild: PatchDefinition<{ npcId: string; name: string; traits: string[]; placeId: string | null }> = {
  type: 'life.child',
  payload: z.object({ npcId: Id, name: z.string().min(1).max(80), traits: z.array(z.string().max(30)).max(4), placeId: Id.nullable() }),
  apply: (d, p) => {
    d.life.seq++;
    const now = d.clock.seconds;
    d.npcs[p.npcId] = { id: p.npcId, name: p.name, knownAs: '', nameKnown: true, description: `${d.player.name || 'Your'}${d.player.name ? "'s" : ''} newborn child`, placeId: p.placeId && d.places[p.placeId] ? p.placeId : null, status: 'alive', importance: 'important', firstSeen: now, lastSeen: now, secret: '' };
    d.life.records[p.npcId] = { subject: p.npcId, born: now, partner: null, partnerState: null, partnerSince: null, children: [], pregnancy: null, next: null };
    const mind = d.people.minds[p.npcId];
    if (mind) mind.traits = p.traits;
  },
};

export const lifeHeir: PatchDefinition<{ heir: { npcId: string | null; name: string } | null }> = {
  type: 'life.heir',
  payload: z.object({ heir: z.object({ npcId: Id.nullable(), name: z.string().min(1).max(80) }).nullable() }),
  apply: (d, p) => {
    d.life.heir = p.heir;
  },
};

/* ---------- letters ---------- */

export const lifeLetterAdd: PatchDefinition<Letter> = {
  type: 'life.letter.add',
  payload: LetterSchema,
  apply: (d, p) => {
    if (d.life.letters[p.id]) return;
    d.life.seq++;
    d.life.letters[p.id] = p;
  },
};

export const lifeLetterUpdate: PatchDefinition<{ id: string; changes: Partial<Letter> }> = {
  type: 'life.letter.update',
  payload: z.object({ id: Id, changes: LetterSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.life.letters[p.id] ? null : `Unknown letter ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.life.letters[p.id]!, p.changes);
  },
};

export const lifeLetterArrive: PatchDefinition<{ id: string }> = {
  type: 'life.letter.arrive',
  payload: z.object({ id: Id }),
  validate: (w, p) => (w.life.letters[p.id] ? null : `Unknown letter ${p.id}`),
  apply: (d, p) => {
    const l = d.life.letters[p.id]!;
    if (l.state !== 'travelling') return;
    if (l.fate === 'lost') {
      l.state = 'lost';
      return;
    }
    l.state = 'arrived';
    if (l.fate === 'intercepted' && l.interceptor) l.readBy = [...l.readBy, l.interceptor].slice(-4);
    if (l.toPlayer && (l.toPlaceId === null || within(d, l.toPlaceId))) news(d, `A letter has come for ${d.player.name || 'the player'} from ${l.from.name}${l.readBy.length > 0 ? ' (the seal looks as if it was lifted and pressed back)' : ''}.`);
  },
};

/** An NPC writes back: the answer travels back at the same speed. */
export const lifeLetterReply: PatchDefinition<{ letterId: string; reply: Letter }> = {
  type: 'life.letter.reply',
  payload: z.object({ letterId: Id, reply: LetterSchema }),
  validate: (w, p) => (w.life.letters[p.letterId] ? null : `Unknown letter ${p.letterId}`),
  apply: (d, p) => {
    d.life.letters[p.letterId]!.answered = true;
    if (d.life.letters[p.reply.id]) return;
    d.life.seq++;
    d.life.letters[p.reply.id] = p.reply;
  },
};

/* ---------- news for the narrator, the day marker ---------- */

export const lifeNews: PatchDefinition<{ text: string }> = {
  type: 'life.news',
  payload: z.object({ text: z.string().min(1).max(300) }),
  apply: (d, p) => news(d, p.text),
};

/** The narrator was told the first `n` pieces of daily-life news. */
export const lifeTold: PatchDefinition<{ n: number }> = {
  type: 'life.told',
  payload: z.object({ n: z.number().int().min(0).max(20) }),
  apply: (d, p) => {
    d.life.news = d.life.news.slice(p.n);
  },
};

export const lifeDay: PatchDefinition<{ day: number }> = {
  type: 'life.day',
  payload: z.object({ day: z.number().int().nonnegative() }),
  apply: (d, p) => {
    d.life.lastDay = Math.max(d.life.lastDay, p.day);
    d.life.events = d.life.events.filter((e) => e.when > d.clock.seconds - 400 * DAY || e.kind === 'birth' || e.kind === 'death');
  },
};

/** Macro patches (expanded by the life module into body activity, clock moves and their effects). */
export const lifeWaitDef: PatchDefinition<{ seconds: number; routine: boolean }> = {
  type: 'life.wait',
  payload: z.object({ seconds: z.number().int().min(0).max(30 * DAY), routine: z.boolean() }),
  apply: () => {},
};

export const lifeSpendDef: PatchDefinition<{ kind: LeisureKind; hours: number; itemId?: string | null }> = {
  type: 'life.spend',
  payload: z.object({ kind: z.enum(LEISURE_KINDS as [LeisureKind, ...LeisureKind[]]), hours: z.number().min(0.25).max(12), itemId: Id.nullable().optional() }),
  apply: () => {},
};

export const ROUTINE_KIND_LIST = ROUTINE_KINDS;

export const LIFE_PATCHES = [
  lifeMoodlet,
  lifeMoodletsPrune,
  lifeMoodletDrop,
  lifeHomeSet,
  lifeHomeUpdate,
  lifePantry,
  lifeHomeDay,
  lifeJobAdd,
  lifeJobUpdate,
  lifeWork,
  lifeJobDay,
  lifeJobPay,
  lifeRoutine,
  lifeLeisure,
  lifeSlept,
  lifeRead,
  lifeAmbition,
  lifeRecord,
  lifeEventAdd,
  lifeEventUpdate,
  lifeChild,
  lifeHeir,
  lifeLetterAdd,
  lifeLetterUpdate,
  lifeLetterArrive,
  lifeLetterReply,
  lifeNews,
  lifeTold,
  lifeDay,
  lifeWaitDef,
  lifeSpendDef,
];
