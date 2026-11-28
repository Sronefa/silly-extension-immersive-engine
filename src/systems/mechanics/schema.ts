import { z } from 'zod';
import { CardSchema, CombatSchema, StyleStateSchema } from '../combat/schema';
import { STANCES } from '../combat/packs';
import { defaultSocial, SocialStateSchema } from '../social/schema';
import { GRADES } from './grades';

/**
 * Mechanics state (W1): what the action checks, mini games, social engine and combat rules keep per world.
 */

const Text = z.string().max(300);
const Time = z.number().int().nonnegative();

/** One resolved outcome, kept for the Backstage view and so the narrator hears it once. */
export const OutcomeSchema = z.object({
  at: Time,
  /** check | minigame:<id> | social:<game> | combat */
  kind: z.string().min(1).max(40),
  what: Text,
  grade: z.enum(GRADES),
  /** Chance of at least partial success the engine gave it (0..1), for the numbers toggle. */
  chance: z.number().min(0).max(1).nullable(),
  /** What the narrator is told, in words. */
  text: Text,
  factors: z.array(z.string().max(120)).max(10),
});
export type Outcome = z.infer<typeof OutcomeSchema>;

/** A lock the player has worked on: remembered after a triumph, so reopening it is easier. */
export const LockMemorySchema = z.object({
  name: Text,
  tier: z.number().int().min(0).max(5),
  pins: z.number().int().min(1).max(6),
  remembered: z.boolean(),
  opened: z.number().int().min(0),
  /** Scratches left on it by a clumsy attempt. */
  scratched: z.boolean(),
});

export const MechanicsSchema = z.object({
  /** Counter for stable ids (encounters, lies, cards, fights). */
  seq: z.number().int().nonnegative(),
  social: SocialStateSchema,
  /** Lock memory by key (place + lock name). */
  locks: z.record(z.string(), LockMemorySchema),
  /** The fight in progress, if any (driven by the iso map in G6, or headless tests). */
  combat: CombatSchema.nullable(),
  /** Saved custom action cards ("My techniques"). */
  techniques: z.array(CardSchema).max(30),
  /** Fighting styles the player knows, by id. */
  styles: z.record(z.string(), StyleStateSchema),
  /** The style and stance the player fights in by default. */
  style: z.string().max(40).nullable(),
  stance: z.enum(STANCES),
  /** Recent outcomes, newest last. */
  outcomes: z.array(OutcomeSchema).max(20),
});
export type Mechanics = z.infer<typeof MechanicsSchema>;

export function defaultMechanics(): Mechanics {
  return { seq: 0, social: defaultSocial(), locks: {}, combat: null, techniques: [], styles: {}, style: null, stance: 'guard', outcomes: [] };
}
