import { z } from 'zod';
import magicJson from '../../../packs/fantasy/magic.json';
import { EFFECTS, ESSENCE_IDS, EXTRAS, FORMS } from './schema';

/** The fantasy magic pack, parsed once at load. */

const Weight = z.object({ name: z.string(), cost: z.number(), difficulty: z.number() });

const SpellTemplate = z.object({
  name: z.string(),
  essence: z.enum(ESSENCE_IDS),
  school: z.string().default(''),
  form: z.enum(FORMS),
  effect: z.enum(EFFECTS),
  power: z.number().int().min(1).max(10),
  rangeM: z.number(),
  areaM: z.number(),
  durationS: z.number().int(),
  extras: z.array(z.enum(EXTRAS)),
  about: z.string(),
});
export type SpellTemplate = z.infer<typeof SpellTemplate>;

const God = z.object({
  name: z.string(),
  title: z.string(),
  domains: z.array(z.string()),
  temperament: z.enum(['kind', 'stern', 'capricious', 'harsh', 'manipulative', 'cruel']),
  keep: z.array(z.string()),
  forbid: z.array(z.string()),
  voice: z.string(),
  /** concord | old-ones | sun-tide | thousand-shrines | none (packs/fantasy/lore/aerth/50-gods.json). */
  pantheon: z.string().optional(),
});
export type God = z.infer<typeof God>;

const PackSchema = z.object({
  essences: z.record(z.enum(ESSENCE_IDS), z.object({ name: z.string(), words: z.string(), backfire: z.string() })),
  forms: z.record(z.enum(FORMS), Weight),
  effects: z.record(z.enum(EFFECTS), Weight.extend({ offensive: z.boolean().default(false) })),
  extras: z.record(z.enum(EXTRAS), Weight.extend({ time: z.number() })),
  incoherent: z.array(z.tuple([z.string(), z.string()])),
  spells: z.record(z.string(), SpellTemplate),
  starters: z.record(z.string(), z.array(z.string())),
  essenceStarters: z.record(z.string(), z.array(z.string())),
  darkExempt: z.array(z.string()),
  sanity: z.array(z.object({ from: z.number(), stage: z.string(), words: z.string() })),
  madness: z.array(z.string()),
  compulsions: z.array(z.string()),
  enchant: z.object({ fadePerDay: z.number(), holdsCharge: z.number() }),
  gods: z.record(z.string(), God),
});

export const MAGIC = PackSchema.parse(magicJson);
export const GODS = MAGIC.gods;

/** A god by id, name or "name the title" as the player or the creator wrote it. */
export function findGod(text: string): string | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  if (GODS[t]) return t;
  for (const [id, g] of Object.entries(GODS)) {
    const name = g.name.toLowerCase().replace(/^the /, '');
    if (t === name || t.includes(name) || `${g.name} ${g.title}`.toLowerCase().includes(t)) return id;
  }
  return null;
}
