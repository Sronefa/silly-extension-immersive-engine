import { z } from 'zod';

/**
 * The living world (W5): animal populations per area, places that remember and change, local customs, and rare,
 * grounded sicknesses that go round a town. Town rhythms (bells, lamplighters, the night watch, market days), notice
 * boards and the seasonal work cycle are computed from the clock and the rest of the world, so they need no state.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();
const Text = z.string().max(300);

export const PopulationSchema = z.object({
  /** Animals as a share of what the land can carry (1 = full, 0 = gone, can overshoot to 1.5). */
  n: z.number().min(0).max(1.5),
  /** Taken by hunters and trappers lately (share of the land's carrying). */
  hunted: z.number().min(0).max(2),
});
export type Population = z.infer<typeof PopulationSchema>;

export const AreaSchema = z.object({
  /** The map place (settlement or open country) this area is centred on. */
  placeId: Id,
  species: z.record(z.string().min(1).max(30), PopulationSchema),
  /** Rats, mice, weevils: 0 none .. 1 a plague. */
  pests: z.number().min(0).max(1),
  lastDay: z.number().int().nonnegative(),
});
export type Area = z.infer<typeof AreaSchema>;

export const MARK_KINDS = ['memorial', 'stain', 'damage', 'event', 'change'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];

export const PlaceMarkSchema = z.object({
  id: Id,
  placeId: Id,
  kind: z.enum(MARK_KINDS),
  text: Text.min(1),
  at: Time,
  /** Fades or is mended at this time; null = stays (a memorial, a grave). */
  until: Time.nullable(),
  /** The player has seen or heard of it. */
  known: z.boolean(),
});
export type PlaceMark = z.infer<typeof PlaceMarkSchema>;

export const OutbreakSchema = z.object({
  id: Id,
  /** The settlement it goes round in. */
  placeId: Id,
  diseaseId: z.string().min(1).max(40),
  since: Time,
  until: Time,
  /** 0..1: how many are down with it. */
  spread: z.number().min(0).max(1),
  why: Text,
});
export type Outbreak = z.infer<typeof OutbreakSchema>;

export const CustomsSchema = z.object({
  /** Template id from the pack. */
  culture: z.string().min(1).max(40),
  greeting: Text,
  taboos: z.array(Text.min(1)).max(4),
  /** Local holidays on top of the calendar's festivals: month (1-12) and day. */
  holidays: z.array(z.object({ name: z.string().min(1).max(60), month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31), about: Text })).max(4),
  /** How people here talk, a few words. */
  speech: Text,
});
export type Customs = z.infer<typeof CustomsSchema>;

export const LivingSchema = z.object({
  areas: z.record(Id, AreaSchema),
  marks: z.array(PlaceMarkSchema).max(150),
  outbreaks: z.array(OutbreakSchema).max(20),
  /** Realm (or settlement) place id -> its customs. */
  customs: z.record(Id, CustomsSchema),
  /** Customs the player broke, with when (the narrator hears of the latest once). */
  broken: z.array(z.object({ at: Time, placeId: Id.nullable(), text: Text.min(1), told: z.boolean() })).max(20),
  lastDay: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
});
export type Living = z.infer<typeof LivingSchema>;

export function defaultLiving(clock: number): Living {
  return { areas: {}, marks: [], outbreaks: [], customs: {}, broken: [], lastDay: Math.floor(clock / 86400), seq: 0 };
}
