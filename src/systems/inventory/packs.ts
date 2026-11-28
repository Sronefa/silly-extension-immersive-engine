import { z } from 'zod';
import itemsJson from '../../../packs/fantasy/items.json';
import { ITEM_KINDS, LAYERS, RESTRAINT_KINDS, SLOTS } from './schema';

const Size = z.tuple([z.number().int().min(1), z.number().int().min(1)]);

export const ItemTemplateSchema = z.object({
  name: z.string(),
  aliases: z.array(z.string()).default([]),
  kind: z.enum(ITEM_KINDS),
  weightKg: z.number(),
  size: Size,
  tags: z.array(z.string()).default([]),
  garment: z.object({ slots: z.array(z.enum(SLOTS)), layer: z.enum(LAYERS), warmth: z.number() }).optional(),
  container: z.object({ grid: Size.nullable(), capacityKg: z.number() }).optional(),
  restraint: z.object({ kind: z.enum(RESTRAINT_KINDS), locked: z.boolean(), escape: z.number() }).optional(),
  food: z.object({ kcal: z.number(), waterL: z.number() }).optional(),
  uses: z.number().int().optional(),
  twoHanded: z.boolean().optional(),
  stack: z.boolean().optional(),
});
export type ItemTemplate = z.infer<typeof ItemTemplateSchema>;

export const ITEM_TEMPLATES: Record<string, ItemTemplate> = z.object({ items: z.record(z.string(), ItemTemplateSchema) }).parse(itemsJson).items;

const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^(a|an|the|some|his|her|their|my|your|pair of|a pair of)\s+/g, '')
    .replace(/^(pair of)\s+/, '')
    .replace(/\s+/g, ' ');

/**
 * Match a name from the story ("a battered leather satchel") to a template id. Exact names and aliases win,
 * then the longest alias found as a whole word in the name.
 */
export function resolveTemplate(name: string): string | null {
  const n = norm(name);
  if (!n) return null;
  for (const [id, t] of Object.entries(ITEM_TEMPLATES)) if (n === norm(t.name) || t.aliases.some((a) => norm(a) === n)) return id;
  let best: { id: string; len: number } | null = null;
  for (const [id, t] of Object.entries(ITEM_TEMPLATES)) {
    for (const a of [t.name, ...t.aliases]) {
      const k = norm(a);
      if (k.length > (best?.len ?? 0) && new RegExp(`(^|\\W)${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?(\\W|$)`).test(n)) best = { id, len: k.length };
    }
  }
  return best?.id ?? null;
}

/** A template for a restraint kind when the story only says "her wrists were bound". */
export function restraintTemplate(kind: string): string {
  const byKind: Record<string, string> = {
    'wrists-behind': 'rope-bindings',
    'wrists-front': 'rope-bindings',
    ankles: 'leg-irons',
    gag: 'gag',
    blindfold: 'blindfold',
    collar: 'iron-collar',
  };
  return byKind[kind] ?? 'rope-bindings';
}
