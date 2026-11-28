import { z } from 'zod';
import { ATTRIBUTES, SEXES } from '../body/schema';

/**
 * The character creator's draft: everything the player picks in the 13 steps (body first). The same object is a
 * saved template, and once the story begins it is kept, locked, in `world.character` so the look, the background
 * and the mind stay the source of truth for the narrator, the lorebook and the image studio.
 *
 * Sliders are 0..100 (50 = the race's average unless noted); they turn into words in `look.ts`.
 */

const Text = (max = 200) => z.string().max(max);
const Slider = z.number().min(0).max(100);

export const CHANGE_KINDS = ['missing', 'prosthetic'] as const;

export const LookSchema = z.object({
  skin: z.object({
    /** skin, fur, scales, feathers, gel, bark, chitin */
    cover: Text(40),
    /** Index into the tone scale (pale .. ebony), 0..100. Used when `color` is empty. */
    tone: Slider,
    /** Free color for non-human skin ("grey-green", "translucent blue"); overrides the tone. */
    color: Text(80),
  }),
  hair: z.object({ color: Text(60), length: Slider, style: Text(40), texture: Text(20) }),
  eyes: z.object({ color: Text(60), shape: Text(30) }),
  face: z.object({ shape: Text(30), features: z.array(Text(60)).max(12) }),
  ears: Text(40),
  horns: Text(60),
  tail: Text(60),
  wings: Text(60),
  /** humanoid, lamia, centaur, arachne, merfolk, slime, tentacles */
  lower: Text(20),
  shape: z.object({ bust: Slider, hips: Slider, shoulders: Slider }),
  /** How old they look, in human years (adults only: 18 and up). */
  apparentAge: z.number().min(18).max(100),
  /** Missing or prosthetic parts (the Changes tab). */
  changes: z.array(z.object({ part: Text(40), kind: z.enum(CHANGE_KINDS), material: Text(40) })).max(12),
  /** Brands, tattoos, scars, piercings. */
  marks: z.array(Text(120)).max(12),
  scent: Text(60),
  voice: Text(60),
  clothing: Text(60),
  /** Free details (the AI helper adds some): short phrases, distinctive only. */
  details: z.array(Text(120)).max(12),
  /** Image prompt format: booru-style tags or a natural sentence. */
  format: z.enum(['tags', 'natural']),
  /** Style chips for the image prompt ("anime", "painterly"). */
  styles: z.array(Text(40)).max(6),
});
export type Look = z.infer<typeof LookSchema>;

export const RelationSchema = z.object({
  role: Text(30),
  /** Empty = the AI names them at the start. */
  name: Text(80),
  about: Text(300),
});
export type Relation = z.infer<typeof RelationSchema>;

export const DraftSchema = z.object({
  draftVersion: z.literal(1),
  mode: z.enum(['balanced', 'sandbox']),
  /** One or two lines the player wrote about the character; the "AI suggests" button reads it. */
  concept: Text(600),
  name: Text(80),
  // Origin and body
  preset: Text(40),
  race: Text(40),
  sex: z.enum(SEXES),
  ageYears: z.number().min(1).max(10_000),
  heightCm: z.number().positive().max(100_000),
  muscle: Slider,
  fat: Slider,
  extras: z.object({
    handedness: Text(30),
    eyesight: Text(20),
    hearing: Text(20),
    climate: Text(20),
    diet: Text(40),
    constitution: Text(20),
    aging: Text(40),
  }),
  look: LookSchema,
  // Background
  background: z.object({
    upbringing: Text(40),
    class: Text(40),
    region: Text(80),
    legal: Text(120),
    reputation: Text(40),
    titles: Text(160),
    literacy: Text(20),
    languages: z.array(Text(40)).max(8),
    story: Text(1500),
    relations: z.array(RelationSchema).max(8),
    tradeoffs: z.array(Text(40)).max(10),
  }),
  start: z.object({
    id: Text(40),
    knobs: z.record(z.string(), z.string()),
    /** Accepted the offer to be shrunk to fit a tiny-only start. */
    shrink: z.boolean(),
  }),
  /** Points spent (+) or given back (-) on each attribute, against the body's baseline. */
  attributes: z.partialRecord(z.enum(ATTRIBUTES), z.number().int().min(-10).max(20)),
  /** The attribute a "natural talent" trade-off raises (potential only). */
  talent: z.enum(ATTRIBUTES).nullable(),
  /** Skill id -> competence tier bought (0..6). Grants from the background are free. */
  skills: z.record(z.string(), z.number().int().min(0).max(6)),
  magic: z.object({
    path: Text(20),
    /** Essence -> affinity level 0..4 (race grants are free). */
    essences: z.record(z.string(), z.number().int().min(0).max(4)),
    god: Text(80),
  }),
  mind: z.object({
    temperament: z.array(Text(30)).max(2),
    courage: Slider,
    school: Text(30),
    beliefs: z.array(Text(80)).max(6),
    quirks: z.array(Text(80)).max(6),
    fears: z.array(Text(60)).max(4),
    notes: Text(600),
  }),
  /** Esoteric pick id -> its value ('' = not picked; 'yes' for flags). */
  esoteric: z.record(z.string(), Text(300)),
  gear: z.object({ kit: Text(30), items: z.array(Text(40)).max(20) }),
});
export type Draft = z.infer<typeof DraftSchema>;

/** The created character, kept in the world (schema v5). */
export const CharacterSchema = z.object({
  created: z.boolean(),
  /** Game time the character was made (the start of the story). */
  createdAt: z.number().int().nonnegative().nullable(),
  /** The creator draft, locked: the look changes only through engine events (curses, scars, lost limbs). */
  draft: DraftSchema.nullable(),
});
export type Character = z.infer<typeof CharacterSchema>;

export function defaultCharacter(): Character {
  return { created: false, createdAt: null, draft: null };
}
