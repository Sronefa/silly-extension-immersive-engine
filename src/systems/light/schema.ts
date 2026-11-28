import { z } from 'zod';

/**
 * Lighting state (W2). Sunlight, moonlight and starlight are computed from the clock, the calendar's real moon and
 * the weather; what is stored is what burns (lit lamps, torches and candles, with their fuel) and how each place is
 * lit (windows and fixtures), plus how the player's eyes have adapted.
 */

export const OPENINGS = ['none', 'few', 'many', 'open'] as const;
export type Openings = (typeof OPENINGS)[number];

export const FIXTURES = ['none', 'embers', 'candles', 'lamps', 'hearth', 'bright'] as const;
export type Fixture = (typeof FIXTURES)[number];

export const LIGHT_KINDS = ['torch', 'lantern', 'candle', 'lamp', 'magic'] as const;
export type LightKind = (typeof LIGHT_KINDS)[number];

export const LightSourceSchema = z.object({
  kind: z.enum(LIGHT_KINDS),
  lit: z.boolean(),
  /** Burn time left, minutes (a torch about 40, a candle about 5 hours, a lantern's oil about 8 hours). */
  fuelMin: z.number().min(0),
  /** When the fuel was last counted. */
  last: z.number().int().nonnegative(),
});
export type LightSource = z.infer<typeof LightSourceSchema>;

export const PlaceLightSchema = z.object({
  openings: z.enum(OPENINGS),
  fixtures: z.enum(FIXTURES),
  /** When the story last told it (lights are put out at night, lit at dusk). */
  at: z.number().int().nonnegative(),
});
export type PlaceLight = z.infer<typeof PlaceLightSchema>;

export const LightStateSchema = z.object({
  /** By item id. */
  sources: z.record(z.string(), LightSourceSchema),
  /** By place id. */
  places: z.record(z.string(), PlaceLightSchema),
  /** The light the eyes are used to (log10 lux) and since when. */
  eyes: z.object({ log: z.number(), at: z.number().int().nonnegative() }),
});
export type LightState = z.infer<typeof LightStateSchema>;

export function defaultLight(at: number): LightState {
  return { sources: {}, places: {}, eyes: { log: 3, at } };
}
