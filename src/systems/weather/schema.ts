import { z } from 'zod';

/**
 * Weather state (W2). The weather itself is not stored: it is a pure function of the world id, the place and the
 * clock (fronts born on a fixed grid and blown across the map by the prevailing wind), so a swipe or a replay always
 * gets the same sky. What is stored is what changes it: weather magic, and who in the world reads the sky well.
 */

export const MAGIC_WEATHER = ['clear', 'rain', 'calm', 'wind', 'fog', 'snow', 'storm', 'warm', 'cold'] as const;
export type MagicWeather = (typeof MAGIC_WEATHER)[number];

export const WeatherMagicSchema = z.object({
  id: z.string().min(1).max(40),
  /** Centre on the map, km east and north. */
  x: z.number(),
  y: z.number(),
  radiusKm: z.number().positive().max(500),
  kind: z.enum(MAGIC_WEATHER),
  /** 0..1: a light shower is 0.2, a summoned storm 1. */
  strength: z.number().min(0).max(1),
  from: z.number().int().nonnegative(),
  until: z.number().int().nonnegative(),
  /** Who worked it, for the narrator. */
  by: z.string().max(80),
});
export type WeatherMagic = z.infer<typeof WeatherMagicSchema>;

export const WeatherStateSchema = z.object({
  /** live: fronts, rain and wind act on the body and the roads. mild: the plain seasonal model (no rain). */
  mode: z.enum(['live', 'mild']),
  /** Climate of the world's home region, from the climate pack; places may override it. */
  climate: z.string().min(1).max(40),
  magic: z.array(WeatherMagicSchema).max(20),
  /** NPC ids who read the sky well (shepherds, sailors, old farmers). */
  wise: z.array(z.string().min(1).max(80)).max(20),
});
export type WeatherState = z.infer<typeof WeatherStateSchema>;

export function defaultWeather(climate = 'temperate'): WeatherState {
  return { mode: 'live', climate, magic: [], wise: [] };
}
