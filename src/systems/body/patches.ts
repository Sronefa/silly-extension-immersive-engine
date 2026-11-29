import { z } from 'zod';
import { learnFactor } from '../life/mood';
import type { PatchDefinition } from '../../core/patch';
import { ActionSchema } from '../../core/world';
import { refit } from '../inventory/patches';
import { worn } from '../inventory/rules';
import { DISEASES, SKILLS, WOUNDS } from './packs';
import { addDisease, integrate, newWound, nightlyGrowth } from './physiology';
import { profile, stomachCapacity } from './profile';
import type { Condition } from './schema';
import { ATTRIBUTES, BodySchema, BUILDS, CONDITION_KINDS, ConditionEffectsSchema, DiseaseStateSchema, NeedsSchema, SEXES, SHELTERS, TREATMENTS, WOUND_TYPES, WoundSchema } from './schema';
import { DIFFICULTIES, xpGain } from './skills';

/** Patch types for the body. Every change to the body goes through one of these. */

/** Let time act on the body up to `until` (clamped to the clock). The scheduler emits these hourly. */
export const bodyElapse: PatchDefinition<{ until: number }> = {
  type: 'body.elapse',
  payload: z.object({ until: z.number().int().nonnegative() }),
  apply: (d, p) => integrate(d, p.until),
};

/** Nightly growth tick (exercise into trained values, gentle decay). */
export const bodyGrow: PatchDefinition<{ day: number }> = {
  type: 'body.grow',
  payload: z.object({ day: z.number().int().nonnegative() }),
  apply: (d, p) => nightlyGrowth(d, p.day),
};

const ProfileChanges = BodySchema.pick({ race: true, sex: true, ageYears: true, heightCm: true, massKg: true, build: true }).partial();

/** The base body profile (the creator and the edit panel set it). Clothes are refitted after. */
export const bodyProfile: PatchDefinition<z.infer<typeof ProfileChanges>> = {
  type: 'body.profile',
  payload: ProfileChanges.extend({ sex: z.enum(SEXES).optional(), build: z.enum(BUILDS).optional() }),
  apply: (d, p) => {
    Object.assign(d.body, p);
    refit(d);
  },
};

export const bodyAttribute: PatchDefinition<{ attribute: (typeof ATTRIBUTES)[number]; trained?: number; potential?: number }> = {
  type: 'body.attribute',
  payload: z.object({ attribute: z.enum(ATTRIBUTES), trained: z.number().min(0).max(40).optional(), potential: z.number().min(0).max(40).optional() }),
  apply: (d, p) => {
    const a = d.body.attributes[p.attribute];
    if (p.potential !== undefined) a.potential = p.potential;
    if (p.trained !== undefined) a.trained = p.trained;
    a.potential = Math.max(a.potential, a.trained);
  },
};

/** What the body is doing; sets the burn rates for the time that follows. Sleep puts it to sleep. */
export const bodyActivity: PatchDefinition<{ activity: string }> = {
  type: 'body.activity',
  payload: z.object({ activity: z.string().min(1).max(40) }),
  apply: (d, p) => {
    d.body.activity = p.activity;
    if (d.body.status === 'awake' && p.activity === 'sleep') d.body.status = 'asleep';
    else if (d.body.status === 'asleep' && p.activity !== 'sleep') d.body.status = 'awake';
  },
};

/** Eating and drinking. Food fills the stomach (it digests over hours); water goes in at once. */
export const bodyIntake: PatchDefinition<{ kcal: number; waterL: number; alcohol?: boolean }> = {
  type: 'body.intake',
  payload: z.object({ kcal: z.number().min(0).max(20000), waterL: z.number().min(0).max(20), alcohol: z.boolean().optional() }),
  validate: (w) => (w.body.status === 'dead' ? 'The dead do not eat' : null),
  apply: (d, p) => {
    const n = d.body.needs;
    const prof = profile(d.body, d.clock.seconds);
    if (p.kcal > 0) {
      n.stomachKcal = Math.min(stomachCapacity(prof) * 1.5, n.stomachKcal + p.kcal);
      n.lastMeal = d.clock.seconds;
    }
    if (p.waterL > 0) {
      n.waterDeficitL = Math.max(0, n.waterDeficitL - p.waterL);
      n.intakeL += p.waterL;
      n.lastDrink = d.clock.seconds;
    }
  },
};

export const bodyExposure: PatchDefinition<{ ambientC?: number | null; shelter?: (typeof SHELTERS)[number]; wind?: number }> = {
  type: 'body.exposure',
  payload: z.object({ ambientC: z.number().min(-60).max(70).nullable().optional(), shelter: z.enum(SHELTERS).optional(), wind: z.number().int().min(0).max(3).optional() }),
  apply: (d, p) => {
    const e = d.body.exposure;
    if (e.placeId !== d.player.placeId) {
      e.ambientC = null;
      e.wind = 0;
    }
    Object.assign(e, p);
    e.placeId = d.player.placeId;
  },
};

/** Getting wet soaks the clothes too. */
export const bodyWet: PatchDefinition<{ wet: number }> = {
  type: 'body.wet',
  payload: z.object({ wet: z.number().min(0).max(100) }),
  apply: (d, p) => {
    d.body.needs.wet = p.wet;
    for (const i of worn(d)) i.state.wet = Math.max(p.wet === 0 ? 0 : i.state.wet, p.wet);
  },
};

export const bodyWash: PatchDefinition<{ thorough: boolean }> = {
  type: 'body.wash',
  payload: z.object({ thorough: z.boolean() }),
  apply: (d, p) => {
    const n = d.body.needs;
    n.dirt = p.thorough ? 0 : Math.max(0, n.dirt - 40);
    n.wet = Math.max(n.wet, p.thorough ? 60 : 20);
    n.lastWash = d.clock.seconds;
  },
};

export const WoundInput = z.object({
  type: z.enum(WOUND_TYPES),
  part: z.string().min(1).max(40),
  severity: z.number().int().min(1).max(5),
  cause: z.string().max(300).default(''),
});

export const bodyWoundAdd: PatchDefinition<z.infer<typeof WoundInput>> = {
  type: 'body.wound.add',
  payload: WoundInput,
  validate: (w) => (w.body.status === 'dead' ? 'The body is dead' : null),
  apply: (d, p) => {
    d.body.wounds.push(newWound(d, p, d.clock.seconds, d.body.wounds.length));
  },
};

export const bodyWoundTreat: PatchDefinition<{ id: string; treatment: (typeof TREATMENTS)[number]; quality: number }> = {
  type: 'body.wound.treat',
  payload: z.object({ id: z.string().min(1), treatment: z.enum(TREATMENTS), quality: z.number().min(0).max(1) }),
  validate: (w, p) => {
    const wound = w.body.wounds.find((x) => x.id === p.id);
    if (!wound) return `Unknown wound ${p.id}`;
    const type = WOUNDS.types[wound.type]!;
    if (p.treatment === 'stitched' && !type.stitch) return `A ${type.label} cannot be stitched`;
    if (p.treatment === 'splinted' && !type.splint) return `Only a broken bone is splinted`;
    return null;
  },
  apply: (d, p) => {
    const w = d.body.wounds.find((x) => x.id === p.id)!;
    const q = p.quality;
    switch (p.treatment) {
      case 'cleaned':
        w.contamination *= 0.3 - q * 0.2;
        w.infection *= w.infection < 40 ? 0.7 : 0.95;
        break;
      case 'bandaged':
        w.bleeding *= 0.3 - q * 0.2;
        break;
      case 'stitched':
        w.bleeding *= 0.1 - q * 0.07;
        break;
      case 'cauterized':
        w.bleeding = 0;
        w.contamination *= 0.1;
        d.body.wounds.push({ ...newWound(d, { type: 'burn', part: w.part, severity: 2, cause: 'cauterized' }, d.clock.seconds, d.body.wounds.length), contamination: 0, treatments: ['cleaned'] });
        break;
      case 'salved':
        w.infection *= 0.8;
        break;
      case 'splinted':
        break;
    }
    if (!w.treatments.includes(p.treatment)) w.treatments.push(p.treatment);
    w.quality = Math.max(w.quality, q);
  },
};

export const bodyWoundUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof WoundSchema>> }> = {
  type: 'body.wound.update',
  payload: z.object({ id: z.string().min(1), changes: WoundSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.body.wounds.some((x) => x.id === p.id) ? null : `Unknown wound ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.body.wounds.find((x) => x.id === p.id)!, p.changes);
  },
};

export const bodyWoundRemove: PatchDefinition<{ id: string }> = {
  type: 'body.wound.remove',
  payload: z.object({ id: z.string().min(1) }),
  validate: (w, p) => (w.body.wounds.some((x) => x.id === p.id) ? null : `Unknown wound ${p.id}`),
  apply: (d, p) => {
    d.body.wounds = d.body.wounds.filter((x) => x.id !== p.id);
  },
};

const BELOW: Record<string, string[]> = {
  'left arm': ['left hand'], 'right arm': ['right hand'], 'left leg': ['left foot'], 'right leg': ['right foot'],
};

/** Cut off a limb (the last cure for a rotting one). Its wounds go; a stump and a permanent condition stay. */
export const bodyAmputate: PatchDefinition<{ part: string }> = {
  type: 'body.amputate',
  payload: z.object({ part: z.enum(WOUNDS.limbs as [string, ...string[]]) }),
  validate: (w) => (w.body.status === 'dead' ? 'The body is dead' : null),
  apply: (d, p) => {
    const lost = [p.part, ...(BELOW[p.part] ?? [])];
    d.body.wounds = d.body.wounds.filter((w) => !lost.includes(w.part));
    const stump = { ...newWound(d, { type: 'cut', part: p.part, severity: 3, cause: 'amputation' }, d.clock.seconds, d.body.wounds.length), contamination: 0.1, treatments: ['cleaned' as const] };
    d.body.wounds.push(stump);
    const c: Condition = {
      id: `c-lost-${p.part.replace(/\s+/g, '-')}`,
      name: `lost ${p.part}`,
      kind: 'injury',
      about: `The ${p.part} was cut off.`,
      since: d.clock.seconds,
      until: null,
      permanent: true,
      known: true,
      effects: { lostParts: lost },
    };
    d.body.conditions = d.body.conditions.filter((x) => x.id !== c.id);
    d.body.conditions.push(c);
    d.body.marks.push(`a stump where the ${p.part} was`);
  },
};

export const bodyDiseaseAdd: PatchDefinition<{ diseaseId: string; known: boolean }> = {
  type: 'body.disease.add',
  payload: z.object({ diseaseId: z.string().min(1), known: z.boolean() }),
  validate: (_w, p) => (DISEASES[p.diseaseId] ? null : `Unknown disease ${p.diseaseId}`),
  apply: (d, p) => addDisease(d, p.diseaseId, d.clock.seconds, p.known),
};

export const bodyDiseaseUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof DiseaseStateSchema>> }> = {
  type: 'body.disease.update',
  payload: z.object({ id: z.string().min(1), changes: DiseaseStateSchema.omit({ id: true, diseaseId: true }).partial() }),
  validate: (w, p) => (w.body.diseases.some((x) => x.id === p.id) ? null : `Unknown illness ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.body.diseases.find((x) => x.id === p.id)!, p.changes);
  },
};

export const bodyDiseaseRemove: PatchDefinition<{ id: string }> = {
  type: 'body.disease.remove',
  payload: z.object({ id: z.string().min(1) }),
  apply: (d, p) => {
    d.body.diseases = d.body.diseases.filter((x) => x.id !== p.id);
  },
};

export const ConditionInput = z.object({
  id: z.string().min(1).max(80).optional(),
  name: z.string().min(1).max(80),
  kind: z.enum(CONDITION_KINDS),
  about: z.string().max(300).default(''),
  /** Lasts this many seconds; omitted or null = until cured. */
  durationS: z.number().int().positive().nullable().optional(),
  permanent: z.boolean().default(false),
  known: z.boolean().default(true),
  effects: ConditionEffectsSchema,
});

/** A condition or transformation. A size change refits everything worn and held at once. */
export const bodyConditionAdd: PatchDefinition<z.infer<typeof ConditionInput>> = {
  type: 'body.condition.add',
  payload: ConditionInput,
  apply: (d, p) => {
    const id = p.id ?? `c-${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;
    d.body.conditions = d.body.conditions.filter((c) => c.id !== id);
    d.body.conditions.push({
      id,
      name: p.name,
      kind: p.kind,
      about: p.about,
      since: d.clock.seconds,
      until: p.durationS ? d.clock.seconds + p.durationS : null,
      permanent: p.permanent,
      known: p.known,
      effects: p.effects,
    });
    if (p.effects.heightCm !== undefined || p.effects.race !== undefined) refit(d);
  },
};

export const bodyConditionRemove: PatchDefinition<{ id: string }> = {
  type: 'body.condition.remove',
  payload: z.object({ id: z.string().min(1) }),
  validate: (w, p) => (w.body.conditions.some((c) => c.id === p.id) ? null : `Unknown condition ${p.id}`),
  apply: (d, p) => {
    const c = d.body.conditions.find((x) => x.id === p.id)!;
    d.body.conditions = d.body.conditions.filter((x) => x.id !== p.id);
    if (c.effects.heightCm !== undefined || c.effects.race !== undefined) refit(d);
  },
};

export const bodySkillUse: PatchDefinition<{ skill: string; difficulty: (typeof DIFFICULTIES)[number]; success: boolean; teacher: boolean }> = {
  type: 'body.skill.use',
  payload: z.object({ skill: z.string().min(1), difficulty: z.enum(DIFFICULTIES), success: z.boolean(), teacher: z.boolean() }),
  validate: (_w, p) => (SKILLS.skills[p.skill] ? null : `Unknown skill ${p.skill}`),
  apply: (d, p) => {
    // Practice teaches more in good spirits and less when miserable (W5 moodlets).
    const gain = xpGain(d.body, p.skill, p.difficulty, p.success, p.teacher) * learnFactor(d);
    const s = (d.body.skills[p.skill] ??= { xp: 0, lastUsed: null });
    s.xp += gain;
    s.lastUsed = d.clock.seconds;
  },
};

export const bodySkillSet: PatchDefinition<{ skill: string; xp: number }> = {
  type: 'body.skill.set',
  payload: z.object({ skill: z.string().min(1), xp: z.number().min(0) }),
  validate: (_w, p) => (SKILLS.skills[p.skill] ? null : `Unknown skill ${p.skill}`),
  apply: (d, p) => {
    d.body.skills[p.skill] = { xp: p.xp, lastUsed: d.body.skills[p.skill]?.lastUsed ?? null };
  },
};

/** Knocked out, woken, or (by correction only) brought back. */
export const bodyStatus: PatchDefinition<{ status: 'awake' | 'asleep' | 'unconscious' | 'dead'; reason: string }> = {
  type: 'body.status',
  payload: z.object({ status: z.enum(['awake', 'asleep', 'unconscious', 'dead']), reason: z.string().max(300) }),
  apply: (d, p) => {
    d.body.status = p.status;
    d.body.statusReason = p.reason;
  },
};

export const bodyNeeds: PatchDefinition<Partial<z.infer<typeof NeedsSchema>>> = {
  type: 'body.needs',
  payload: NeedsSchema.partial(),
  apply: (d, p) => {
    Object.assign(d.body.needs, p);
  },
};

/** A menu action the narrator should hear about once. */
export const playerAction: PatchDefinition<{ text: string }> = {
  type: 'player.action',
  payload: ActionSchema.pick({ text: true }),
  apply: (d, p) => {
    d.actions.push({ at: d.clock.seconds, text: p.text });
    if (d.actions.length > 20) d.actions.splice(0, d.actions.length - 20);
  },
};

/** The narrator has answered; menu actions before this reply are told. */
export const playerActionsClear: PatchDefinition<Record<string, never>> = {
  type: 'player.actions.clear',
  payload: z.object({}).strict() as unknown as z.ZodType<Record<string, never>>,
  apply: (d) => {
    d.actions = [];
  },
};

export const BODY_PATCHES = [
  bodyElapse, bodyGrow, bodyProfile, bodyAttribute, bodyActivity, bodyIntake, bodyExposure, bodyWet, bodyWash,
  bodyWoundAdd, bodyWoundTreat, bodyWoundUpdate, bodyWoundRemove, bodyAmputate,
  bodyDiseaseAdd, bodyDiseaseUpdate, bodyDiseaseRemove, bodyConditionAdd, bodyConditionRemove,
  bodySkillUse, bodySkillSet, bodyStatus, bodyNeeds, playerAction, playerActionsClear,
];
