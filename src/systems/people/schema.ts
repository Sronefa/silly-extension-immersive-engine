import { z } from 'zod';

/**
 * People and memory (Phase 3): what every NPC remembers, believes and feels, the bonds between people,
 * gossip and reputation, promises and grudges, routines and off-screen lives.
 *
 * Memories are subjective: an NPC only ever holds what they perceived or were told, with a source and a
 * confidence. Beliefs are dated and superseded, never deleted. Core memories never fade.
 */

const Id = z.string().min(1).max(80);
const Text = z.string().max(400);
const Time = z.number().int().nonnegative();

/** Who a memory or bond is about: "player", an NPC id, or how the NPC saw a disguised player ("disguise:a hooded figure"). */
export const Subject = z.string().min(1).max(120);

export const SOURCES = ['saw', 'heard', 'told', 'rumor', 'inferred'] as const;
export type MemorySource = (typeof SOURCES)[number];

export const EpisodeSchema = z.object({
  id: Id,
  at: Time,
  placeId: Id.nullable(),
  /** Who else was there (NPC ids, "player" or a disguise subject). */
  who: z.array(Subject).max(12),
  /** Who the memory is mainly about. */
  about: Subject.nullable(),
  /** In the NPC's own perspective: "A hooded stranger paid with a silver ring." */
  text: Text.min(1),
  /** One or two words: "grateful", "afraid". */
  emotion: z.string().max(40),
  /** 1 (trivial) .. 10 (life-changing). */
  importance: z.number().min(1).max(10),
  source: z.enum(SOURCES),
  /** How sure the NPC is, 0..1. Fades and gossip lower it. */
  confidence: z.number().min(0).max(1),
  /** Oaths, traumas, first meetings: never fade. */
  core: z.boolean(),
  /** Faded to its gist: details are gone, only `text` (now the gist) remains. */
  faded: z.boolean(),
  /** How many times it was recalled into a scene; recalled memories fade more slowly. */
  recalls: z.number().int().nonnegative(),
});
export type Episode = z.infer<typeof EpisodeSchema>;

export const BeliefSchema = z.object({
  id: Id,
  about: Subject,
  /** "Ari is a thief." */
  text: Text.min(1),
  since: Time,
  /** When it stopped being believed (superseded); null while it holds. */
  until: Time.nullable(),
  supersededBy: Id.nullable(),
  source: z.enum(SOURCES),
  confidence: z.number().min(0).max(1),
  /** The episode that caused it, when known. */
  cause: Id.nullable(),
  /** An opinion formed on reflection, rather than a fact taken in. */
  opinion: z.boolean(),
});
export type Belief = z.infer<typeof BeliefSchema>;

export const RoutineSlotSchema = z.object({
  /** Hours of the day, 0..24; a slot may wrap past midnight (from 22 to 6). */
  from: z.number().min(0).max(24),
  to: z.number().min(0).max(24),
  /** Where they are (null = somewhere unknown, e.g. at home). */
  placeId: Id.nullable(),
  activity: z.string().max(80),
});
export type RoutineSlot = z.infer<typeof RoutineSlotSchema>;

export const OffscreenSchema = z.object({
  at: Time,
  text: Text.min(1),
  /** Will the player be told about it on reunion (things the NPC would mention or that show). */
  visible: z.boolean(),
});

export const MindSchema = z.object({
  /** 0 (forgets everything) .. 1 (remembers everything); from Intellect, Wits and traits. */
  memoryQuality: z.number().min(0).max(1),
  /** A few words that shape how they remember and act: "sharp", "airhead", "liar". */
  traits: z.array(z.string().max(40)).max(8),
  episodes: z.array(EpisodeSchema).max(250),
  beliefs: z.array(BeliefSchema).max(150),
  /** How they feel right now, for portraits and the narrator. */
  emotion: z.string().max(40),
  /** When the nightly reflection last ran for them. */
  lastReflected: Time,
  /** Plain-code schedule for background NPCs. Empty = stays where last seen. */
  routine: z.array(RoutineSlotSchema).max(8),
  /** What they did while the player was away (world ticks), newest last. */
  offscreen: z.array(OffscreenSchema).max(40),
  /** When their off-screen life last moved on. */
  lastTick: Time,
  /** When they were promoted to important (null = never). */
  promotedAt: Time.nullable(),
  /** Episodes forgotten entirely (for the Backstage view). */
  forgotten: z.number().int().nonnegative(),
});
export type Mind = z.infer<typeof MindSchema>;

export const BOND_AXES = ['trust', 'affection', 'respect', 'fear', 'familiarity', 'obligation', 'attraction'] as const;
export type BondAxis = (typeof BOND_AXES)[number];

export const BondChangeSchema = z.object({
  at: Time,
  axis: z.enum(BOND_AXES),
  delta: z.number(),
  /** The memory that caused it. */
  cause: Id.nullable(),
  why: z.string().max(160),
});

export const BondSchema = z.object({
  /** "player", an NPC id or a disguise subject. */
  from: Subject,
  to: Subject,
  /** -100..100 (familiarity 0..100). */
  axes: z.object({
    trust: z.number().min(-100).max(100),
    affection: z.number().min(-100).max(100),
    respect: z.number().min(-100).max(100),
    fear: z.number().min(-100).max(100),
    familiarity: z.number().min(0).max(100),
    obligation: z.number().min(-100).max(100),
    attraction: z.number().min(-100).max(100),
  }),
  /** "rival", "owner", "friend", "lover"... */
  labels: z.array(z.string().max(40)).max(6),
  history: z.array(BondChangeSchema).max(40),
});
export type Bond = z.infer<typeof BondSchema>;

export const RumorSchema = z.object({
  id: Id,
  /** What people say: "A hooded stranger stabbed a guard at the Rusty Anchor." */
  text: Text.min(1),
  /** "player", an NPC id or a disguise subject (a disguise breaks the link to the player). */
  about: Subject,
  /** -1 (damning) .. 1 (glowing). */
  sentiment: z.number().min(-1).max(1),
  /** 1..10: how much people want to tell it. */
  juice: z.number().min(1).max(10),
  at: Time,
  /** The settlement (place id) it started in. */
  origin: Id.nullable(),
  /** Settlement or faction scope -> when it arrives(d) there. */
  reach: z.record(z.string(), Time),
  /** Scopes it has reached and changed. */
  landed: z.array(z.string()).max(40),
  /** 0 (true) .. 1 (wildly warped) at the origin; grows per hop. */
  distortion: z.number().min(0).max(1),
});
export type Rumor = z.infer<typeof RumorSchema>;

export const ReputationSchema = z.object({
  /** How widely known the subject is there, 0..100. */
  fame: z.number().min(0).max(100),
  /** -100 (hated) .. 100 (loved). */
  standing: z.number().min(-100).max(100),
  /** What people there say, newest last (already distorted). */
  known: z.array(z.object({ at: Time, text: Text.min(1), rumorId: Id.nullable() })).max(20),
});
export type Reputation = z.infer<typeof ReputationSchema>;

export const PLEDGE_KINDS = ['promise', 'debt', 'grudge', 'oath', 'favor'] as const;
export const PledgeSchema = z.object({
  id: Id,
  kind: z.enum(PLEDGE_KINDS),
  /** Who owes or holds it ("player" or an NPC id) and toward whom. */
  from: Subject,
  to: Subject,
  text: Text.min(1),
  made: Time,
  due: Time.nullable(),
  status: z.enum(['open', 'kept', 'broken', 'forgiven']),
});
export type Pledge = z.infer<typeof PledgeSchema>;

export const PeopleStateSchema = z.object({
  /** Counter for stable, deterministic ids (episodes, beliefs, rumors, pledges). */
  seq: z.number().int().nonnegative(),
  minds: z.record(z.string(), MindSchema),
  /** "from>to" -> bond. */
  bonds: z.record(z.string(), BondSchema),
  rumors: z.array(RumorSchema).max(80),
  /** "<scope>|<subject>" -> what people in that settlement or faction think of the subject. */
  reputation: z.record(z.string(), ReputationSchema),
  pledges: z.array(PledgeSchema).max(80),
  /** How NPCs see the player right now when disguised or hidden ("a hooded figure"); empty = as themselves. */
  disguise: z.string().max(80),
  /** NPCs who came back into the scene this turn after a long time, told to the narrator once. */
  reunions: z.array(z.object({ npcId: Id, lastSeen: Time, at: Time })).max(10),
  /** Day number (clock / 86400) of the last nightly reflection. */
  lastNight: z.number().int().nonnegative(),
});
export type PeopleState = z.infer<typeof PeopleStateSchema>;

export function defaultPeople(clock: number): PeopleState {
  return { seq: 0, minds: {}, bonds: {}, rumors: [], reputation: {}, pledges: [], disguise: '', reunions: [], lastNight: Math.floor(clock / 86400) };
}

export function defaultMind(clock: number, quality = 0.6): Mind {
  return {
    memoryQuality: quality,
    traits: [],
    episodes: [],
    beliefs: [],
    emotion: '',
    lastReflected: 0,
    routine: [],
    offscreen: [],
    lastTick: clock,
    promotedAt: null,
    forgotten: 0,
  };
}

export function bondKey(from: string, to: string): string {
  return `${from}>${to}`;
}

export function neutralBond(from: string, to: string): Bond {
  return { from, to, axes: { trust: 0, affection: 0, respect: 0, fear: 0, familiarity: 0, obligation: 0, attraction: 0 }, labels: [], history: [] };
}

export const PLAYER = 'player';
export const DISGUISE_PREFIX = 'disguise:';
