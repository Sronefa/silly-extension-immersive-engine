import { z } from 'zod';

/**
 * Everyday life (W5): the home and its household, jobs worked as real shifts, a daily routine the wait control plays
 * out, moodlets that stack into mood, life goals, the full lives of the people around (courting, weddings, births,
 * deaths), the player's own family, leisure that matters (books above all) and letters that travel at real speed.
 * Everything here is grounded in the clock: rent falls due, chores pile up, pay comes on pay day, letters take days.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();
const Text = z.string().max(300);
const Name = z.string().min(1).max(80);
const Who = z.object({ npcId: Id.nullable(), name: Name });
export type WhoRef = z.infer<typeof Who>;

export const TENURES = ['own', 'rent', 'lodging', 'staying'] as const;
export type Tenure = (typeof TENURES)[number];

export const HomeSchema = z.object({
  placeId: Id,
  name: Name,
  tenure: z.enum(TENURES),
  /** The property record when owned (W3). */
  propertyId: Id.nullable(),
  /** The rent due record when rented (W3 dues). */
  rentDueId: Id.nullable(),
  /** 0 the floor .. 3 a fine bed: how well you sleep here. */
  bed: z.number().int().min(0).max(3),
  /** 0 none .. 3 strong: what keeps thieves out while you are away. */
  lock: z.number().int().min(0).max(3),
  hearth: z.boolean(),
  /** Food laid up in the pantry, kcal. */
  pantryKcal: z.number().min(0).max(2_000_000),
  /** 100 swept and tidy .. 0 a mess; chores bring it back, days let it slide. */
  tidy: z.number().min(0).max(100),
  /** Hired help keeps it tidy (paid through a due). */
  help: z.boolean(),
  since: Time,
  lastChores: Time,
  /** The last day (clock / 86400) the home was looked at by the daily tick. */
  lastDay: z.number().int().nonnegative(),
});
export type Home = z.infer<typeof HomeSchema>;

export const JOB_STATUSES = ['employed', 'quit', 'fired'] as const;

export const JobSchema = z.object({
  id: Id,
  title: z.string().min(1).max(80),
  employer: Who,
  placeId: Id.nullable(),
  /** The skill the work uses and teaches. */
  skill: z.string().max(40).nullable(),
  /** Weekdays worked, 0..6 (the calendar's week). */
  days: z.array(z.number().int().min(0).max(6)).max(7),
  from: z.number().min(0).max(24),
  to: z.number().min(0).max(24),
  /** Pay for one full shift, grams of silver. */
  wageSg: z.number().min(0).max(100_000),
  payEveryDays: z.number().int().min(1).max(60),
  /** Earned and not yet paid, sg. */
  owedSg: z.number().min(0),
  /** Paid out and waiting to be collected, sg. */
  readySg: z.number().min(0),
  nextPayAt: Time,
  /** How the employer rates the player, -100..100. */
  standing: z.number().min(-100).max(100),
  shifts: z.number().int().nonnegative(),
  /** Workdays missed in a row. */
  missed: z.number().int().nonnegative(),
  /** Hours worked since the day began (a shift counts once at least half of it is worked). */
  hoursToday: z.number().min(0).max(24),
  lastShift: Time.nullable(),
  /** Promotions so far. */
  rank: z.number().int().min(0).max(10),
  coworkers: z.array(Name).max(8),
  status: z.enum(JOB_STATUSES),
  since: Time,
  /** The last day (clock / 86400) checked for a missed shift. */
  lastDay: z.number().int().nonnegative(),
});
export type Job = z.infer<typeof JobSchema>;

export const ROUTINE_KINDS = ['sleep', 'work', 'chores', 'meal', 'leisure', 'study', 'prayer', 'errands', 'rest'] as const;
export type RoutineKind = (typeof ROUTINE_KINDS)[number];

export const RoutineSlotSchema = z.object({
  from: z.number().min(0).max(24),
  to: z.number().min(0).max(24),
  kind: z.enum(ROUTINE_KINDS),
  jobId: Id.nullable(),
  label: z.string().max(80),
});
export type RoutineSlot = z.infer<typeof RoutineSlotSchema>;

export const MoodletSchema = z.object({
  /** Stable key: the same feeling again refreshes or stacks instead of adding a new one. */
  key: z.string().min(1).max(60),
  /** 'player' or an NPC id. */
  subject: Id,
  label: z.string().min(1).max(80),
  /** -20 crushing .. 20 elated, per stack. */
  weight: z.number().min(-20).max(20),
  stacks: z.number().int().min(1).max(3),
  at: Time,
  until: Time,
  cause: z.string().max(160),
});
export type Moodlet = z.infer<typeof MoodletSchema>;

export const AMBITION_KINDS = ['wealth', 'love', 'family', 'craft', 'power', 'faith', 'knowledge', 'revenge', 'home', 'freedom', 'fame', 'other'] as const;
export type AmbitionKind = (typeof AMBITION_KINDS)[number];

export const AmbitionSchema = z.object({
  id: Id,
  subject: Id,
  text: z.string().min(1).max(200),
  kind: z.enum(AMBITION_KINDS),
  /** 0..1, moved by the story and the engine. */
  progress: z.number().min(0).max(1),
  status: z.enum(['open', 'achieved', 'abandoned']),
  since: Time,
  /** The player's own goals become quiet personal threads. */
  threadId: Id.nullable(),
});
export type Ambition = z.infer<typeof AmbitionSchema>;

export const PARTNER_STATES = ['courting', 'betrothed', 'married', 'parted', 'widowed'] as const;
export type PartnerState = (typeof PARTNER_STATES)[number];

export const ChildSchema = z.object({
  name: Name,
  npcId: Id.nullable(),
  born: Time,
  /** Personality traits it grows into. */
  traits: z.array(z.string().max(30)).max(4),
});
export type Child = z.infer<typeof ChildSchema>;

/** One person's life on record: age, partner, children, a pregnancy. The player has one too. */
export const LifeRecordSchema = z.object({
  subject: Id,
  /** Approximate birth time (age follows the clock). */
  born: Time.nullable(),
  partner: Who.nullable(),
  partnerState: z.enum(PARTNER_STATES).nullable(),
  partnerSince: Time.nullable(),
  children: z.array(ChildSchema).max(16),
  pregnancy: z.object({ since: Time, due: Time, other: Name.nullable(), known: z.boolean() }).nullable(),
  /** Planned next step of the partnership (betrothal, wedding) and when. */
  next: z.object({ kind: z.enum(['betrothal', 'wedding']), at: Time }).nullable(),
});
export type LifeRecord = z.infer<typeof LifeRecordSchema>;

export const LIFE_EVENT_KINDS = ['courtship', 'betrothal', 'wedding', 'birth', 'death', 'funeral', 'quarrel', 'parting', 'promotion', 'fired', 'hired', 'moved'] as const;
export type LifeEventKind = (typeof LIFE_EVENT_KINDS)[number];

export const LifeEventSchema = z.object({
  id: Id,
  kind: z.enum(LIFE_EVENT_KINDS),
  /** People it is about (NPC ids or 'player'). */
  who: z.array(Id).max(6),
  text: z.string().min(1).max(300),
  /** When it was decided. */
  at: Time,
  /** When it takes place (a wedding set for a date); = at for things that just happened. */
  when: Time,
  placeId: Id.nullable(),
  /** Others can come (weddings, funerals). */
  attendable: z.boolean(),
  /** The player knows of it. */
  known: z.boolean(),
  attended: z.boolean(),
});
export type LifeEvent = z.infer<typeof LifeEventSchema>;

export const LETTER_STATES = ['travelling', 'arrived', 'read', 'lost', 'intercepted'] as const;
export type LetterState = (typeof LETTER_STATES)[number];
export const LETTER_VIAS = ['carrier', 'rider', 'ship', 'hand'] as const;
export type LetterVia = (typeof LETTER_VIAS)[number];

export const LetterSchema = z.object({
  id: Id,
  from: Who,
  to: Who,
  /** Sent to the player (else from the player, or between others). */
  toPlayer: z.boolean(),
  text: z.string().min(1).max(1500),
  sentAt: Time,
  arriveAt: Time,
  /** Where it is addressed: the player's home or lodging, or the recipient's place. */
  toPlaceId: Id.nullable(),
  via: z.enum(LETTER_VIAS),
  state: z.enum(LETTER_STATES),
  /** Who has read it besides the addressee (an interceptor, a nosy landlord). */
  readBy: z.array(Name).max(4),
  /** Decided at sending (stable): it will be lost, or someone will open it on the way. */
  fate: z.enum(['arrives', 'lost', 'intercepted']),
  interceptor: Name.nullable(),
  /** The recipient (an NPC) has answered. */
  answered: z.boolean(),
});
export type Letter = z.infer<typeof LetterSchema>;

export const ReadingSchema = z.object({
  itemId: Id,
  title: z.string().min(1).max(80),
  /** Hours it takes to read through. */
  hours: z.number().min(0.5).max(200),
  done: z.number().min(0),
  /** The skill it teaches, if any. */
  skill: z.string().max(40).nullable(),
  finished: z.boolean(),
});
export type Reading = z.infer<typeof ReadingSchema>;

export const LifeSchema = z.object({
  home: HomeSchema.nullable(),
  jobs: z.record(Id, JobSchema),
  routine: z.object({ slots: z.array(RoutineSlotSchema).max(12), on: z.boolean() }),
  moodlets: z.array(MoodletSchema).max(200),
  ambitions: z.record(Id, AmbitionSchema),
  records: z.record(Id, LifeRecordSchema),
  events: z.array(LifeEventSchema).max(120),
  letters: z.record(Id, LetterSchema),
  reading: z.record(Id, ReadingSchema),
  /** The heir the player named, to go on as after death. */
  heir: Who.nullable(),
  /** Things that happened in daily life the narrator has not been told yet. */
  news: z.array(z.object({ at: Time, text: Text.min(1) })).max(20),
  /** Last day (clock / 86400) the lives of others moved on. */
  lastDay: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
});
export type Life = z.infer<typeof LifeSchema>;

export function defaultLife(clock: number): Life {
  return {
    home: null,
    jobs: {},
    routine: { slots: [], on: false },
    moodlets: [],
    ambitions: {},
    records: {},
    events: [],
    letters: {},
    reading: {},
    heir: null,
    news: [],
    lastDay: Math.floor(clock / 86400),
    seq: 0,
  };
}
