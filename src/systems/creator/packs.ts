import { z } from 'zod';
import looksJson from '../../../packs/fantasy/creator/looks.json';
import optionsJson from '../../../packs/fantasy/creator/options.json';
import startsJson from '../../../packs/fantasy/creator/starts.json';
import { ATTRIBUTES, CONDITION_KINDS, ConditionEffectsSchema, SHELTERS, WOUND_TYPES } from '../body/schema';
import { BOND_AXES } from '../people/schema';

/** Data packs of the character creator: look presets, starts and every creator option. Parsed once at load. */

const Text = z.string();
const Skills = z.record(z.string(), z.number().int().min(0).max(6)).default({});

// ---------------------------------------------------------------------------------------------------------
// Look presets

export const LowerBody = z.enum(['humanoid', 'lamia', 'centaur', 'arachne', 'merfolk', 'slime', 'tentacles']);
export type LowerBody = z.infer<typeof LowerBody>;

export const LookPresetSchema = z.object({
  name: Text,
  group: z.string(),
  race: z.string(),
  blurb: Text.default(''),
  tags: z.array(Text).default([]),
  ears: Text.optional(),
  horns: Text.nullable().optional(),
  tail: Text.nullable().optional(),
  wings: Text.nullable().optional(),
  cover: Text.optional(),
  skinColor: Text.optional(),
  tone: z.number().min(0).max(100).optional(),
  hair: Text.optional(),
  texture: Text.optional(),
  eyes: Text.optional(),
  eyeShape: Text.optional(),
  lower: LowerBody.optional(),
  muscle: z.number().min(0).max(100).optional(),
  fat: z.number().min(0).max(100).optional(),
  shoulders: z.number().min(0).max(100).optional(),
  features: z.object({ any: z.array(Text).optional(), female: z.array(Text).optional(), male: z.array(Text).optional() }).optional(),
});
export type LookPreset = z.infer<typeof LookPresetSchema>;

const LookPackSchema = z.object({
  groups: z.array(z.object({ id: z.string(), label: Text })),
  presets: z.record(z.string(), LookPresetSchema),
  options: z.object({
    ears: z.array(Text),
    horns: z.array(Text),
    tails: z.array(Text),
    wings: z.array(Text),
    lower: z.array(LowerBody),
    covers: z.array(Text),
    tones: z.array(Text),
    hairColors: z.array(Text),
    hairStyles: z.array(Text),
    textures: z.array(Text),
    eyeColors: z.array(Text),
    eyeShapes: z.array(Text),
    faceShapes: z.array(Text),
    features: z.array(Text),
    changeParts: z.array(Text),
    prosthetics: z.array(Text),
    scents: z.array(Text),
    voices: z.array(Text),
    clothing: z.array(Text),
    styles: z.array(Text),
  }),
});
export const LOOKS = LookPackSchema.parse(looksJson);

// ---------------------------------------------------------------------------------------------------------
// Starts

const PersonSeed = z.object({ role: z.string(), name: Text.default(''), about: Text.default(''), secret: Text.default('') });
export type PersonSeed = z.infer<typeof PersonSeed>;

const ConditionSeed = z.object({
  name: Text,
  kind: z.enum(CONDITION_KINDS),
  about: Text.default(''),
  known: z.boolean().default(true),
  permanent: z.boolean().default(false),
  effects: ConditionEffectsSchema.default({}),
});
export type ConditionSeed = z.infer<typeof ConditionSeed>;

const WoundSeed = z.object({ type: z.enum(WOUND_TYPES), part: Text, severity: z.number().int().min(1).max(5), cause: Text });

const KnobOption = z.object({
  id: z.string(),
  label: Text,
  refund: z.number().default(0),
  text: Text.default(''),
  coins: z.number().int().min(0).optional(),
  items: z.array(z.string()).optional(),
  people: z.array(PersonSeed).optional(),
  condition: ConditionSeed.optional(),
  wound: WoundSeed.optional(),
  /** Hunger to start with, as a share of a lethal fast (0..1). */
  hungry: z.number().min(0).max(1).optional(),
  mark: Text.optional(),
});
export type KnobOption = z.infer<typeof KnobOption>;
const Knob = z.object({ id: z.string(), label: Text, options: z.array(KnobOption).min(1) });
export type Knob = z.infer<typeof Knob>;

const PlaceSeed = z.object({ name: Text, kind: z.string(), within: Text.nullable().default(null), description: Text.default('') });
export type PlaceSeed = z.infer<typeof PlaceSeed>;

export const StartSchema = z.object({
  id: z.string(),
  cat: z.enum(['normal', 'captivity', 'danger', 'cursed']),
  name: Text,
  danger: z.number().int().min(0).max(3),
  refund: z.number(),
  blurb: Text,
  knobs: z.array(z.string()).optional(),
  place: PlaceSeed,
  spot: PlaceSeed.omit({ within: true }).optional(),
  activity: Text.default(''),
  gear: z.enum(['kit', 'clothes', 'rags', 'none']),
  items: z.array(z.string()).default([]),
  skills: Skills,
  literacy: z.string().optional(),
  legal: Text.optional(),
  people: z.array(PersonSeed).default([]),
  condition: ConditionSeed.optional(),
  mark: Text.optional(),
  needs: z.object({ wet: z.number(), coreC: z.number(), waterDeficitL: z.number(), fatigue: z.number() }).partial().optional(),
  exposure: z.object({ ambientC: z.number(), wind: z.number().int().min(0).max(3), shelter: z.enum(SHELTERS) }).partial().optional(),
  requires: z.object({ maxHeightCm: z.number().positive() }).optional(),
  waysOut: z.array(Text).default([]),
  opening: Text,
});
export type Start = z.infer<typeof StartSchema>;

const StartPackSchema = z.object({
  categories: z.array(z.object({ id: z.string(), label: Text, about: Text })),
  knobSets: z.record(z.string(), z.array(Knob)),
  starts: z.array(StartSchema),
});
export const STARTS = StartPackSchema.parse(startsJson);

export function startById(id: string): Start | undefined {
  return STARTS.starts.find((s) => s.id === id);
}

/** Every tuning knob of a start: the shared set of its category (or the ones it names) plus nothing else. */
export function knobsOf(start: Start): Knob[] {
  const sets = start.knobs ?? (start.cat === 'normal' ? ['normal'] : [start.cat]);
  return sets.flatMap((s) => STARTS.knobSets[s] ?? []);
}

// ---------------------------------------------------------------------------------------------------------
// Options

const Card = z.object({ id: z.string(), name: Text, cost: z.number().default(0), blurb: Text.default(''), about: Text.default('') });
const AttrMult = z.partialRecord(z.enum(ATTRIBUTES), z.number().min(0).max(3));
const Cost = z.object({ id: z.string(), name: Text, cost: z.number().default(0), attributes: AttrMult.optional() });

const OptionsSchema = z.object({
  budget: z.object({ balanced: z.number().int().positive(), skillTierMax: z.number().int().min(1).max(6), attributeStep: z.number() }),
  attributeCost: z.object({ up: z.number(), downRefund: z.number(), maxUp: z.number(), maxDown: z.number() }),
  skillTierCost: z.array(z.number()).length(7),
  upbringings: z.array(Card.extend({ skills: Skills, tradeoff: Text.optional() })),
  classes: z.array(Card.extend({ coins: z.number().int().min(0), tradeoff: Text.optional(), people: z.array(PersonSeed).optional() })),
  legal: z.array(Text),
  reputations: z.array(Card),
  literacy: z.array(Card.extend({ skill: z.number().int().min(0).max(6) })),
  languages: z.array(Text),
  roles: z.array(z.object({ id: z.string(), name: Text, bond: z.partialRecord(z.enum(BOND_AXES), z.number()) })),
  tradeoffs: z.array(
    Card.extend({
      people: z.array(PersonSeed).optional(),
      legal: Text.optional(),
      condition: ConditionSeed.optional(),
      mark: Text.optional(),
      coins: z.number().int().optional(),
      potential: z.number().optional(),
    }),
  ),
  temperaments: z.array(z.object({ id: z.string(), name: Text })),
  courage: z.array(Text).length(5),
  schools: z.array(Card.extend({ skills: Skills })),
  beliefs: z.array(Text),
  quirks: z.array(Text),
  fears: z.array(Text),
  magic: z.object({
    paths: z.array(Card),
    essences: z.array(z.string()),
    affinities: z.array(z.object({ id: z.number().int(), name: Text, cost: z.number() })),
    raceAffinity: z.record(z.string(), z.record(z.string(), z.number().int().min(0).max(4))),
  }),
  esoteric: z.array(
    z.object({
      id: z.string(),
      name: Text,
      about: Text,
      kind: z.enum(['text', 'pick', 'flag']),
      options: z.array(Text).optional(),
      races: z.array(z.string()).optional(),
      cost: z.number().default(0),
    }),
  ),
  extras: z.object({
    handedness: z.array(Text),
    eyesight: z.array(Cost),
    hearing: z.array(Cost),
    climate: z.array(Cost),
    diet: z.array(Text),
    constitution: z.array(Cost),
    aging: z.array(Text),
  }),
  gear: z.object({
    kits: z.array(z.object({ id: z.string(), name: Text, cost: z.number(), items: z.array(z.string()) })),
    items: z.record(z.string(), z.number()),
  }),
});
export const OPTIONS = OptionsSchema.parse(optionsJson);
export type CreatorOptions = typeof OPTIONS;

export function roleOf(id: string) {
  return OPTIONS.roles.find((r) => r.id === id) ?? { id, name: id, bond: { familiarity: 30 } };
}
