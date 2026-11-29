import { z } from 'zod';

/**
 * Crafting (W6): the recipes the player knows (taught, from a book, found by experiment) and what they have made.
 * Materials are real items; stations and tools are found in the world; results are items with a quality tier and
 * flaws or virtues. Known techniques show in the Self screen's mind section.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();

export const KnownRecipeSchema = z.object({
  at: Time,
  /** How it was learned: start, taught, book, experiment. */
  how: z.string().max(40),
  made: z.number().int().nonnegative(),
  /** Best quality made so far (-2 .. 2), null = never made. */
  best: z.number().int().min(-2).max(2).nullable(),
});
export type KnownRecipe = z.infer<typeof KnownRecipeSchema>;

export const CraftingSchema = z.object({
  known: z.record(Id, KnownRecipeSchema),
  /** Material pairs tried in experiments that gave nothing (so the menu can say "tried"). */
  tried: z.array(z.string().max(160)).max(60),
  made: z.number().int().nonnegative(),
});
export type Crafting = z.infer<typeof CraftingSchema>;

export function defaultCrafting(): Crafting {
  return { known: {}, tried: [], made: 0 };
}
