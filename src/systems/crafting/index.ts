import { z } from 'zod';
import type { Patch, PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import { RECIPES } from './engine';
import { recipeFor } from './games';

export * from './schema';
export * from './engine';
export * from './games';

const Id = z.string().min(1).max(80);

export const craftingLearn: PatchDefinition<{ recipeId: string; how: string }> = {
  type: 'crafting.learn',
  payload: z.object({ recipeId: Id, how: z.string().max(40) }),
  validate: (_w, p) => (RECIPES[p.recipeId] ? null : `Unknown recipe ${p.recipeId}`),
  apply: (d, p) => {
    if (!d.crafting.known[p.recipeId]) d.crafting.known[p.recipeId] = { at: d.clock.seconds, how: p.how, made: 0, best: null };
  },
};

export const craftingMade: PatchDefinition<{ recipeId: string; quality: number | null }> = {
  type: 'crafting.made',
  payload: z.object({ recipeId: Id, quality: z.number().int().min(-2).max(2).nullable() }),
  apply: (d, p) => {
    const k = (d.crafting.known[p.recipeId] ??= { at: d.clock.seconds, how: 'by doing', made: 0, best: null });
    if (p.quality !== null) {
      k.made++;
      d.crafting.made++;
      k.best = k.best === null ? p.quality : Math.max(k.best, p.quality);
    }
  },
};

export const craftingTried: PatchDefinition<{ key: string }> = {
  type: 'crafting.tried',
  payload: z.object({ key: z.string().min(1).max(160) }),
  apply: (d, p) => {
    if (!d.crafting.tried.includes(p.key)) d.crafting.tried.push(p.key);
    if (d.crafting.tried.length > 60) d.crafting.tried.shift();
  },
};

export const CRAFTING_PATCHES = [craftingLearn, craftingMade, craftingTried];

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

export const CraftingDeltaShape = {
  recipeLearned: z.object({ what: Str(80).describe('What they learned to make'), from: Str(80).default('') }).nullable().default(null).describe('A recipe or craft technique the player character was taught or read in this exchange; else null'),
};

export function craftingAfter(world: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const r = raw.recipeLearned as { what: string; from: string } | null;
  if (!r?.what) return [];
  const id = recipeFor('any', { target: r.what });
  if (!id || !RECIPES[id] || !r.what.toLowerCase().includes(RECIPES[id]!.name.replace(/^an? /, '').split(' ').pop()!)) {
    notes.push(`No recipe for "${r.what}"`);
    return [];
  }
  return world.crafting.known[id] ? [] : [{ type: 'crafting.learn', payload: { recipeId: id, how: r.from ? 'taught' : 'learned' } }];
}

/** Crafting (W6): recipes known and found, what has been made. */
export const craftingModule: TrackerModule = {
  id: 'crafting',
  label: 'Crafting',
  fields: [{ id: 'crafting.known', label: 'Recipes and techniques', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  patches: CRAFTING_PATCHES,
  delta: { shape: CraftingDeltaShape, instructions: ['- recipeLearned: only when they are taught or read how to make something.'], after: (w, d, _c, notes) => craftingAfter(w, d, notes) },
};
