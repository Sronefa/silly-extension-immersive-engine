import { z } from 'zod';

/**
 * The body of the player character: profile, the three attribute layers, skills, needs, wounds, diseases
 * and conditions. Pure data; the rules live next to it in this folder.
 */

export const ATTRIBUTES = ['strength', 'agility', 'dexterity', 'endurance', 'perception', 'wits', 'intellect', 'willpower', 'presence', 'charisma'] as const;
export type AttributeId = (typeof ATTRIBUTES)[number];
export const PHYSICAL: readonly AttributeId[] = ['strength', 'agility', 'dexterity', 'endurance'];

export const SEXES = ['female', 'male', 'other'] as const;
export const BUILDS = ['slight', 'lean', 'average', 'sturdy', 'heavy'] as const;

const Text = z.string().max(300);
const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();

export const AttributeSchema = z.object({
  /** Ceiling from race, body and birth. Hidden: only ever hinted. */
  potential: z.number().min(0).max(40),
  /** What the body can do now when rested and well. */
  trained: z.number().min(0).max(40),
});

export const SkillSchema = z.object({
  /** Hidden; shown as a competence tier. */
  xp: z.number().min(0),
  lastUsed: Time.nullable(),
});

export const WOUND_TYPES = ['graze', 'cut', 'stab', 'bite', 'burn', 'bruise', 'crush', 'fracture'] as const;
export type WoundType = (typeof WOUND_TYPES)[number];
export const TREATMENTS = ['cleaned', 'bandaged', 'stitched', 'splinted', 'cauterized', 'salved'] as const;
export type Treatment = (typeof TREATMENTS)[number];

export const WoundSchema = z.object({
  id: Id,
  type: z.enum(WOUND_TYPES),
  part: z.string().min(1).max(40),
  /** 1 minor .. 5 critical. */
  severity: z.number().int().min(1).max(5),
  at: Time,
  /** 0 fresh .. 1 healed. */
  healed: z.number().min(0).max(1),
  /** Current bleeding in mL per hour. */
  bleeding: z.number().min(0),
  /** How dirty it is (0..1, a stable roll at the moment of the wound). Cleaning lowers it. */
  contamination: z.number().min(0).max(1),
  /** 0 none .. 100 the wound kills or the limb dies. */
  infection: z.number().min(0).max(100),
  treatments: z.array(z.enum(TREATMENTS)).max(8),
  /** Best treatment quality so far (0..1). */
  quality: z.number().min(0).max(1),
  /** Times exertion tore it open again. */
  reopened: z.number().int().min(0),
  cause: Text,
});
export type Wound = z.infer<typeof WoundSchema>;

export const DiseaseStateSchema = z.object({
  id: Id,
  diseaseId: z.string().min(1),
  stage: z.enum(['incubating', 'sick', 'recovering']),
  since: Time,
  /** When the current stage ends (recovering ends in health). */
  until: Time,
  /** 0..1, grows when the body is weak, shrinks with rest. Lethal diseases kill at 1. */
  severity: z.number().min(0).max(1),
  /** Once the player knows what it is. */
  known: z.boolean(),
});
export type DiseaseState = z.infer<typeof DiseaseStateSchema>;

export const CONDITION_KINDS = ['curse', 'blessing', 'transformation', 'drug', 'illness', 'injury', 'trait', 'conditioning', 'other'] as const;

export const ConditionEffectsSchema = z.object({
  /** Rewrites the body height (the 10 cm curse). Mass follows the cube of the height ratio. */
  heightCm: z.number().positive().max(100_000).optional(),
  /** Multipliers on current attributes. */
  attributes: z.partialRecord(z.enum(ATTRIBUTES), z.number().min(0).max(10)).optional(),
  /** Multipliers on food, water and sleep needs. */
  needs: z.object({ food: z.number().min(0).max(10), water: z.number().min(0).max(10), sleep: z.number().min(0).max(10) }).partial().optional(),
  /** Replaces the race for needs and words (a vampire's bite). */
  race: z.string().min(1).optional(),
  /** Body parts lost for good ("left hand"). */
  lostParts: z.array(z.string().min(1).max(40)).optional(),
});
export type ConditionEffects = z.infer<typeof ConditionEffectsSchema>;

export const ConditionSchema = z.object({
  id: Id,
  name: z.string().min(1).max(80),
  kind: z.enum(CONDITION_KINDS),
  about: Text,
  since: Time,
  /** Ends by itself at this time; null = until cured or forever. */
  until: Time.nullable(),
  permanent: z.boolean(),
  /** The player knows about it (a hidden curse is not shown until noticed). */
  known: z.boolean(),
  effects: ConditionEffectsSchema,
});
export type Condition = z.infer<typeof ConditionSchema>;

export const SHELTERS = ['open', 'shelter', 'indoors', 'hearth'] as const;
export type Shelter = (typeof SHELTERS)[number];

export const NeedsSchema = z.object({
  /** Food in the stomach, kcal, still digesting. */
  stomachKcal: z.number().min(0),
  /** Energy balance against a well-fed body, kcal (negative = burning reserves; death near -body fat). */
  reserveKcal: z.number(),
  /** Water missing from the body, liters (0 = well watered). */
  waterDeficitL: z.number().min(0),
  /** Total liters ever drunk; optional modules (bladder) follow it. */
  intakeL: z.number().min(0),
  /** Seconds awake since the last real sleep. */
  awake: z.number().min(0),
  /** Hours of sleep the body is owed. */
  sleepNeedH: z.number().min(0),
  /** Short-term exertion, 0 fresh .. 100 spent. */
  fatigue: z.number().min(0).max(100),
  /** Core body temperature, °C. */
  coreC: z.number().min(10).max(46),
  /** How wet the body and clothes are, 0..100. */
  wet: z.number().min(0).max(100),
  /** Dirt and sweat, 0 clean .. 100 filthy. */
  dirt: z.number().min(0).max(100),
  stress: z.number().min(0).max(100),
  /** Blood lost, mL. */
  bloodLossMl: z.number().min(0),
  /** Hours spent below 34 °C core recently (lung fever risk). */
  chillH: z.number().min(0),
  lastMeal: Time.nullable(),
  lastDrink: Time.nullable(),
  lastSleep: Time.nullable(),
  lastWash: Time.nullable(),
});
export type Needs = z.infer<typeof NeedsSchema>;

export const ExposureSchema = z.object({
  /** Air temperature where the player is, from the story; null = the season's usual for the time of day. */
  ambientC: z.number().min(-60).max(70).nullable(),
  shelter: z.enum(SHELTERS),
  /** 0 still .. 3 gale. */
  wind: z.number().int().min(0).max(3),
  /** The ambient reading belongs to this place; moving elsewhere drops it. */
  placeId: z.string().nullable(),
});

export const BodySchema = z.object({
  /** Race id from the preset's race pack. */
  race: z.string().min(1),
  sex: z.enum(SEXES),
  ageYears: z.number().min(0).max(10_000),
  /** Base profile; conditions may rewrite the effective height. */
  heightCm: z.number().positive().max(100_000),
  massKg: z.number().positive().max(10_000_000),
  build: z.enum(BUILDS),
  attributes: z.record(z.enum(ATTRIBUTES), AttributeSchema),
  /** Exercise since the last nightly growth tick, per attribute. */
  exercise: z.partialRecord(z.enum(ATTRIBUTES), z.number().min(0)),
  /** Last time each attribute was used hard (for gentle decay). */
  lastUsed: z.partialRecord(z.enum(ATTRIBUTES), Time),
  skills: z.record(z.string(), SkillSchema),
  needs: NeedsSchema,
  /** What the body is doing now (an activity id from the duration table); drives burn rates. */
  activity: z.string().min(1).max(40),
  exposure: ExposureSchema,
  wounds: z.array(WoundSchema).max(60),
  diseases: z.array(DiseaseStateSchema).max(12),
  conditions: z.array(ConditionSchema).max(40),
  /** Lasting marks for the look builder (scars, lost fingers). */
  marks: z.array(Text).max(60),
  status: z.enum(['awake', 'asleep', 'unconscious', 'dead']),
  /** Why the body is unconscious or dead, in words. */
  statusReason: Text,
  /** Needs and healing were integrated up to this time. */
  lastUpdate: Time,
});
export type Body = z.infer<typeof BodySchema>;

/** An average, rested, fed adult human: the body a new world starts with until the story or the creator says more. */
export function defaultBody(now: number): Body {
  const attributes = Object.fromEntries(ATTRIBUTES.map((a) => [a, { potential: 14, trained: 10 }])) as Body['attributes'];
  return {
    race: 'human',
    sex: 'other',
    ageYears: 25,
    heightCm: 170,
    massKg: 70,
    build: 'average',
    attributes,
    exercise: {},
    lastUsed: {},
    skills: {},
    needs: {
      stomachKcal: 400,
      reserveKcal: 0,
      waterDeficitL: 0,
      intakeL: 0,
      awake: 2 * 3600,
      sleepNeedH: 0,
      fatigue: 0,
      coreC: 37,
      wet: 0,
      dirt: 10,
      stress: 10,
      bloodLossMl: 0,
      chillH: 0,
      lastMeal: null,
      lastDrink: null,
      lastSleep: null,
      lastWash: null,
    },
    activity: 'other',
    exposure: { ambientC: null, shelter: 'indoors', wind: 0, placeId: null },
    wounds: [],
    diseases: [],
    conditions: [],
    marks: [],
    status: 'awake',
    statusReason: '',
    lastUpdate: now,
  };
}
