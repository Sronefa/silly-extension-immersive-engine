import { z } from 'zod';

/**
 * Stealth (W6): per-person suspicion that builds and decays, their attention state, and thefts a victim only notices
 * later (graded pickpocket failure). Senses and visibility are computed from light, cover, clothing, armour, speed,
 * load, injuries and size, so they need no state.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();
const Text = z.string().max(300);

export const ATTENTION = ['idle', 'distracted', 'alert', 'searching', 'hunting'] as const;
export type Attention = (typeof ATTENTION)[number];

export const SuspicionSchema = z.object({
  /** 0 nothing .. 100 they know someone is there (or who). */
  level: z.number().min(0).max(100),
  state: z.enum(ATTENTION),
  at: Time,
  /** What they noticed last, in words. */
  why: Text,
});
export type Suspicion = z.infer<typeof SuspicionSchema>;

export const LaterSchema = z.object({
  id: Id,
  npcId: Id,
  /** When the victim notices. */
  at: Time,
  /** When it was done. */
  done: Time,
  what: Text.min(1),
  /** They will remember the player's face. */
  face: z.boolean(),
  placeId: Id.nullable(),
});
export type Later = z.infer<typeof LaterSchema>;

export const StealthSchema = z.object({
  suspicion: z.record(Id, SuspicionSchema),
  later: z.array(LaterSchema).max(20),
  /** A theft found out after the fact, for the narrator once. */
  found: z.array(Text).max(6),
  seq: z.number().int().nonnegative(),
});
export type Stealth = z.infer<typeof StealthSchema>;

export function defaultStealth(): Stealth {
  return { suspicion: {}, later: [], found: [], seq: 0 };
}
