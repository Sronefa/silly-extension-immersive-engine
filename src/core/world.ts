import { z } from 'zod';
import { JsonSchema } from './json';

/**
 * Current world schema version. Bump it together with a migration in `migrations.ts`
 * whenever the persisted shape of `World` changes.
 */
export const WORLD_SCHEMA_VERSION = 1;

export const ClockSchema = z.object({
  /** Master clock in game seconds since the world epoch. Only the engine moves it. */
  seconds: z.number().int().nonnegative(),
});

/**
 * One World per chat. Phase 0 only holds the clock and a free-form flag bag;
 * systems add their own fragments from Phase 1 on through the system contract.
 */
export const WorldSchema = z.object({
  schemaVersion: z.literal(WORLD_SCHEMA_VERSION),
  /** Stable id of this world; survives chat renames and is copied on branches (then forked). */
  id: z.string().min(1),
  clock: ClockSchema,
  flags: z.record(z.string(), JsonSchema),
});

export type World = z.infer<typeof WorldSchema>;

export function createWorld(id: string): World {
  return { schemaVersion: WORLD_SCHEMA_VERSION, id, clock: { seconds: 0 }, flags: {} };
}
