import { z } from 'zod';

/**
 * The social engine (W1): haggling, persuasion, deception, intimidation, seduction, begging and plain talk on one
 * core. The player talks freely; a hidden side call tags each line (approach, fit, wording, offers); the engine moves
 * the NPC's hidden meters from the character's stats first and the wording second; the narrator plays the NPC
 * reacting to exactly that. Reads are words only, and a sharp Insight unlocks meters.
 */

const Id = z.string().min(1).max(80);
const Text = z.string().max(300);
const Time = z.number().int().nonnegative();

export const APPROACHES = ['reason', 'emotion', 'flattery', 'threat', 'bribe', 'flirt', 'lie', 'empathy', 'authority', 'pleading', 'smalltalk', 'offer'] as const;
export type Approach = (typeof APPROACHES)[number];

export const SOCIAL_GAMES = ['talk', 'haggle', 'persuade', 'deceive', 'intimidate', 'seduce', 'beg', 'interrogate'] as const;
export type SocialGame = (typeof SOCIAL_GAMES)[number];

export const SpotSchema = z.object({
  text: Text.min(1),
  /** The approach that hits it, if any. */
  approach: z.enum(APPROACHES).nullable(),
  /** Found in play: shown in "what you've learned". */
  found: z.boolean(),
});
export type Spot = z.infer<typeof SpotSchema>;

/** How a person can be reached, decided once (from their card, mind and the story) and refined in play. */
export const SocialProfileSchema = z.object({
  wants: z.array(Text).max(6),
  fears: z.array(Text).max(6),
  values: z.array(Text).max(6),
  /** Hidden soft spots and hard walls, discovered in play. */
  soft: z.array(SpotSchema).max(6),
  walls: z.array(SpotSchema).max(6),
  /** 0..1 traits the rules read. */
  greed: z.number().min(0).max(1),
  courage: z.number().min(0).max(1),
  compassion: z.number().min(0).max(1),
  /** How readily they suspect a lie. */
  wariness: z.number().min(0).max(1),
  /** Beats of talk they sit through before they want it over. */
  patience: z.number().int().min(2).max(12),
  /** What you've learned about them, in your words. */
  learned: z.array(Text).max(20),
});
export type SocialProfile = z.infer<typeof SocialProfileSchema>;

export const MetersSchema = z.object({
  /** -100 hostile .. 100 warm. */
  warmth: z.number().min(-100).max(100),
  /** 0 .. 100: how much they want what is on offer (interest; desire in seduction). */
  interest: z.number().min(0).max(100),
  suspicion: z.number().min(0).max(100),
  /** 100 at the start; at 0 they end it. */
  patience: z.number().min(0).max(100),
  /** Seduction: how at ease they are. */
  comfort: z.number().min(0).max(100),
});
export type Meters = z.infer<typeof MetersSchema>;

export const HaggleSchema = z.object({
  item: Text,
  currency: z.string().max(30),
  /** The NPC's opening price and its fair worth to them. */
  asked: z.number().positive(),
  /** Hidden: the lowest they will go at neutral warmth (raised by greed, lowered by warmth). */
  floor: z.number().positive(),
  /** True when the player is the seller (the NPC buys). */
  playerSells: z.boolean(),
  lastOffer: z.number().positive().nullable(),
  counter: z.number().positive(),
  /** Times the player walked away (a callback can follow). */
  walked: z.number().int().min(0),
  deal: z.number().positive().nullable(),
});
export type Haggle = z.infer<typeof HaggleSchema>;

export const ObjectionSchema = z.object({ text: Text.min(1), cleared: z.boolean(), found: z.boolean() });

export const BeatSchema = z.object({
  at: Time,
  approach: z.enum(APPROACHES),
  /** What the engine made of the line: -3 .. 3. */
  effect: z.number().min(-5).max(5),
  /** In words, for the narrator and the reads. */
  note: Text,
});

export const EncounterSchema = z.object({
  id: Id,
  npcId: Id,
  game: z.enum(SOCIAL_GAMES),
  /** What the player wants out of it ("a lower price for the lantern", "let us pass"). */
  goal: Text,
  started: Time,
  meters: MetersSchema,
  /** How often each approach was used (diminishing returns). */
  used: z.partialRecord(z.enum(APPROACHES), z.number().int().min(0)),
  haggle: HaggleSchema.nullable(),
  objections: z.array(ObjectionSchema).max(4),
  /** People watching (an audience changes pride, threats and begging). */
  audience: z.number().int().min(0).max(50),
  beats: z.array(BeatSchema).max(30),
  /** Set when it ends. */
  outcome: z.object({ grade: z.enum(['disaster', 'failure', 'partial', 'success', 'triumph']), at: Time, text: Text }).nullable(),
});
export type Encounter = z.infer<typeof EncounterSchema>;

/** A lie told to someone, kept so it can be checked later; stacked lies become fragile. */
export const LieSchema = z.object({
  id: Id,
  npcId: Id,
  text: Text.min(1),
  at: Time,
  /** 0 absurd .. 1 airtight, against what they knew then. */
  plausibility: z.number().min(0).max(1),
  status: z.enum(['standing', 'caught', 'believed']),
  /** When it was last checked by the world tick. */
  checked: Time,
});
export type Lie = z.infer<typeof LieSchema>;

export const SocialStateSchema = z.object({
  profiles: z.record(z.string(), SocialProfileSchema),
  encounter: EncounterSchema.nullable(),
  lies: z.array(LieSchema).max(60),
  /** Finished encounters, newest last: a good deal makes the next one start warmer. */
  history: z.array(z.object({ npcId: Id, game: z.enum(SOCIAL_GAMES), grade: z.enum(['disaster', 'failure', 'partial', 'success', 'triumph']), at: Time })).max(40),
});
export type SocialState = z.infer<typeof SocialStateSchema>;

export function defaultSocial(): SocialState {
  return { profiles: {}, encounter: null, lies: [], history: [] };
}

/** A plain profile when nothing better is known yet: middling on every axis. */
export function plainProfile(): SocialProfile {
  return { wants: [], fears: [], values: [], soft: [], walls: [], greed: 0.5, courage: 0.5, compassion: 0.5, wariness: 0.5, patience: 6, learned: [] };
}
