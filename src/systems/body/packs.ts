import { z } from 'zod';
import diseasesJson from '../../../packs/core/diseases.json';
import skillsJson from '../../../packs/core/skills.json';
import woundsJson from '../../../packs/core/wounds.json';
import racesJson from '../../../packs/fantasy/races.json';
import type { AttributeId } from './schema';
import { ATTRIBUTES } from './schema';

/** Data packs for the body: races, skills, wound rules and diseases. Parsed once at load. */

const BySex = z.object({ female: z.number().positive(), male: z.number().positive() });

export const RaceSchema = z.object({
  name: z.string(),
  plural: z.string(),
  aliases: z.array(z.string()).default([]),
  heightCm: BySex,
  massKg: BySex,
  attributes: z.record(z.enum(ATTRIBUTES), z.number()),
  needs: z.object({ food: z.number(), water: z.number(), sleep: z.number() }),
  coldTolerance: z.number(),
  heatTolerance: z.number(),
  lifespan: z.number(),
  nightVision: z.number(),
  note: z.string().optional(),
});
export type Race = z.infer<typeof RaceSchema>;

export const RACES: Record<string, Race> = z.object({ races: z.record(z.string(), RaceSchema) }).parse(racesJson).races;

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export function raceById(id: string): Race {
  return RACES[id] ?? RACES.human!;
}

/** Match free text ("a wood elf", "Half-orc") to a race id, or null. */
export function resolveRace(text: string): string | null {
  const t = norm(text).replace(/^(a|an|the)\s+/, '');
  if (!t) return null;
  for (const [id, r] of Object.entries(RACES)) if (t === id || t === norm(r.name) || r.aliases.some((a) => norm(a) === t)) return id;
  for (const [id, r] of Object.entries(RACES)) if ([id, r.name, ...r.aliases].some((a) => new RegExp(`\\b${norm(a)}\\b`).test(t))) return id;
  return null;
}

export const SkillPackSchema = z.object({
  tiers: z.array(z.object({ name: z.string(), xp: z.number() })),
  skills: z.record(z.string(), z.object({ name: z.string(), attr: z.enum(ATTRIBUTES), aliases: z.array(z.string()).default([]) })),
});
export const SKILLS = SkillPackSchema.parse(skillsJson);

export function resolveSkill(text: string): string | null {
  const t = norm(text);
  if (!t) return null;
  for (const [id, s] of Object.entries(SKILLS.skills)) if (t === id || t === norm(s.name) || s.aliases.some((a) => norm(a) === t)) return id;
  for (const [id, s] of Object.entries(SKILLS.skills)) if ([s.name, ...s.aliases].some((a) => t.includes(norm(a)))) return id;
  return null;
}

/** Competence tier index (0 Untrained .. 6 Master) for an xp value. */
export function tierIndex(xp: number): number {
  let idx = 0;
  SKILLS.tiers.forEach((t, i) => {
    if (xp >= t.xp) idx = i;
  });
  return idx;
}

export function tierName(xp: number): string {
  return SKILLS.tiers[tierIndex(xp)]!.name;
}

const Five = z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]);
export const WoundPackSchema = z.object({
  severities: z.array(z.string()).length(5),
  severityHeal: Five,
  types: z.record(
    z.string(),
    z.object({ label: z.string(), healDays: z.number(), bleed: Five, infect: z.number(), open: z.boolean(), stitch: z.boolean(), splint: z.boolean().optional() }),
  ),
  parts: z.array(z.string()),
  limbs: z.array(z.string()),
});
export const WOUNDS = WoundPackSchema.parse(woundsJson);

export const DiseaseSchema = z.object({
  name: z.string(),
  contagious: z.boolean(),
  incubationDays: z.tuple([z.number(), z.number()]),
  sickDays: z.tuple([z.number(), z.number()]),
  symptoms: z.string(),
  attributes: z.partialRecord(z.enum(ATTRIBUTES), z.number()),
  fever: z.number(),
  waterLossLph: z.number(),
  lethal: z.boolean(),
  sources: z.array(z.string()),
});
export type Disease = z.infer<typeof DiseaseSchema>;
export const DISEASES: Record<string, Disease> = z.object({ diseases: z.record(z.string(), DiseaseSchema) }).parse(diseasesJson).diseases;

/** Diseases a story exposure ("drank from a dirty well") can pass on. */
export function diseasesFor(exposure: string): string[] {
  const t = norm(exposure);
  return Object.entries(DISEASES)
    .filter(([, d]) => d.sources.some((s) => t.includes(norm(s))))
    .map(([id]) => id);
}

export function attrLabel(a: AttributeId): string {
  return a[0]!.toUpperCase() + a.slice(1);
}
