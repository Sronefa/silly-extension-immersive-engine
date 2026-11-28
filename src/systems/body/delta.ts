import { z } from 'zod';
import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { resolveTemplate } from '../inventory/packs';
import { isReachable } from '../inventory/rules';
import { normalizeActivity } from '../time/durations';
import { diseasesFor, resolveSkill, WOUNDS } from './packs';
import { profile } from './profile';
import { WOUND_TYPES } from './schema';
import { DIFFICULTIES, normalizeDifficulty } from './skills';

/** What the extraction call reports about the body after each reply. Lenient: weak models drop fields. */

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

const PORTIONS = { bite: 120, snack: 350, meal: 800, feast: 1600 } as const;
const AMOUNTS = { sip: 0.05, cup: 0.25, mug: 0.5, plenty: 1.2 } as const;
const TEMPS = { freezing: -8, cold: 3, cool: 10, mild: 16, warm: 24, hot: 32, scorching: 41 } as const;
const SEVERITY_WORDS = ['minor', 'moderate', 'serious', 'severe', 'critical'] as const;

export const BodyDeltaShape = {
  ate: z
    .object({ what: Str(80).default(''), portion: z.string().default('meal') })
    .nullable()
    .default(null)
    .describe(`What the player ate in this exchange, or null. portion: ${Object.keys(PORTIONS).join(', ')} (relative to their own size)`),
  drank: z
    .object({ what: Str(80).default('water'), amount: z.string().default('cup'), dirty: z.boolean().default(false) })
    .nullable()
    .default(null)
    .describe(`What the player drank, or null. amount: ${Object.keys(AMOUNTS).join(', ')}. dirty: true for foul or untreated water`),
  wounds: z
    .array(z.object({ type: z.string(), part: Str(40), severity: z.string().default('moderate'), cause: Str(120).default('') }))
    .max(8)
    .nullable()
    .default(null)
    .describe(`NEW injuries the player suffered in this exchange, or null. type: ${WOUND_TYPES.join(', ')}; part: ${WOUNDS.parts.join(', ')}; severity: ${SEVERITY_WORDS.join(', ')}`),
  treated: z
    .array(z.object({ part: Str(40), treatment: z.string() }))
    .max(6)
    .nullable()
    .default(null)
    .describe('Wounds someone treated in the story this exchange, or null. treatment: cleaned, bandaged, stitched, splinted, cauterized, salved'),
  wet: z.string().nullable().default(null).describe('dry, damp or soaked, only if the player got wet or dried off; else null'),
  washed: z.boolean().nullable().default(null).describe('true if the player washed or bathed; else null'),
  temperature: z.string().nullable().default(null).describe(`Air temperature where the player is, only if the text shows it: ${Object.keys(TEMPS).join(', ')}; else null`),
  shelter: z.string().nullable().default(null).describe('open, shelter (tent, cave, under a roof), indoors, or hearth (by a fire); null if unchanged'),
  skillsUsed: z
    .array(z.object({ skill: Str(40), difficulty: z.string().default('normal'), success: z.boolean().default(true), teacher: z.boolean().default(false) }))
    .max(5)
    .nullable()
    .default(null)
    .describe(`Skills the player actively used, or null. difficulty: ${DIFFICULTIES.join(', ')}; teacher: someone was teaching them`),
  exposures: z.array(Str(80)).max(4).nullable().default(null).describe('Disease risks the player met (dirty water, a coughing sick man, spoiled food), or null'),
  conditions: z
    .array(z.object({ name: Str(80), gained: z.boolean().default(true), about: Str(200).default(''), heightCm: z.coerce.number().nullable().default(null), permanent: z.boolean().default(false) }))
    .max(4)
    .nullable()
    .default(null)
    .describe('Lasting conditions gained or lost (a curse, a transformation, drunkenness), or null. heightCm: the new body height if it changed size'),
  knockedOut: z.boolean().nullable().default(null).describe('true if the player was knocked unconscious; false if they came round; else null'),
};

const BodyDeltaSchema = z.object(BodyDeltaShape);
export type BodyDelta = z.infer<typeof BodyDeltaSchema>;

export const BODY_INSTRUCTIONS = [
  '- ate / drank: only what the player consumed in THIS exchange; a crumb is a meal for someone tiny.',
  '- wounds: only NEW injuries from this exchange (never repeat old ones); treated: wounds someone dressed in the story.',
  '- wet, washed, temperature, shelter: only when the text shows them.',
  '- skillsUsed: skills the player used with real effort (climbing a wall, haggling, stitching a wound).',
  '- conditions: curses, transformations, drunkenness and the like that start or end now; give heightCm if the body changes size.',
];

function parse(delta: Record<string, unknown>): BodyDelta {
  const r = BodyDeltaSchema.safeParse(delta);
  return r.success ? r.data : BodyDeltaSchema.parse({});
}

function key<T extends Record<string, unknown>>(table: T, raw: string, fallback: keyof T): keyof T {
  const k = raw.trim().toLowerCase();
  return (k in table ? k : fallback) as keyof T;
}

function woundType(raw: string): (typeof WOUND_TYPES)[number] {
  const t = raw.trim().toLowerCase();
  if ((WOUND_TYPES as readonly string[]).includes(t)) return t as (typeof WOUND_TYPES)[number];
  if (/slash|laceration|gash|slice/.test(t)) return 'cut';
  if (/puncture|pierc|arrow|stab|impale/.test(t)) return 'stab';
  if (/scrape|abrasion|scratch/.test(t)) return 'graze';
  if (/broken|fracture|crack/.test(t)) return 'fracture';
  if (/bruis|blunt|punch|hit|kick/.test(t)) return 'bruise';
  if (/scald|burn|sear/.test(t)) return 'burn';
  if (/bite|claw|maul/.test(t)) return 'bite';
  if (/crush|trampl|squash/.test(t)) return 'crush';
  return 'cut';
}

function part(raw: string): string {
  const t = raw.trim().toLowerCase();
  if (WOUNDS.parts.includes(t)) return t;
  const side = /left/.test(t) ? 'left' : /right/.test(t) ? 'right' : 'left';
  if (/forearm|elbow|shoulder|upper arm|arm|wrist/.test(t)) return `${side} arm`;
  if (/finger|palm|hand|knuckle/.test(t)) return `${side} hand`;
  if (/thigh|knee|shin|calf|leg/.test(t)) return `${side} leg`;
  if (/toe|ankle|heel|foot/.test(t)) return `${side} foot`;
  if (/cheek|nose|lip|jaw|eye|face|brow/.test(t)) return 'face';
  if (/skull|scalp|head|temple|ear/.test(t)) return 'head';
  if (/throat|neck/.test(t)) return 'neck';
  if (/rib|chest|breast/.test(t)) return 'chest';
  if (/belly|stomach|gut|abdomen|side|hip/.test(t)) return 'belly';
  if (/back|spine/.test(t)) return 'back';
  return 'chest';
}

function severity(raw: string): number {
  const i = SEVERITY_WORDS.indexOf(raw.trim().toLowerCase() as (typeof SEVERITY_WORDS)[number]);
  if (i >= 0) return i + 1;
  const t = raw.toLowerCase();
  if (/light|small|slight|shallow|scratch/.test(t)) return 1;
  if (/deep|bad|heavy/.test(t)) return 3;
  if (/grave|terrible|mortal/.test(t)) return 4;
  return 2;
}

/** A carried or nearby item matching a name (bread, waterskin) to use up. */
function findConsumable(world: Readonly<World>, what: string, kind: 'food' | 'drink'): string | null {
  const tpl = resolveTemplate(what);
  const n = what.trim().toLowerCase();
  const all = Object.values(world.items).filter((i) => (i.kind === kind || i.food) && isReachable(world, i) && (i.uses === null || i.uses > 0));
  const hit = all.find((i) => i.name.toLowerCase() === n) ?? all.find((i) => tpl && i.template === tpl) ?? all.find((i) => n && i.name.toLowerCase().includes(n));
  return hit?.id ?? null;
}

/** Before time moves: what the body is doing and what it took in during the exchange. */
export function bodyBefore(world: Readonly<World>, raw: Record<string, unknown>): Patch[] {
  const d = parse(raw);
  const out: Patch[] = [];
  const activity = normalizeActivity(raw.activity);
  if (activity !== world.body.activity) out.push({ type: 'body.activity', payload: { activity } });
  const p = profile(world.body, world.clock.seconds);
  if (d.ate) {
    const kcal = PORTIONS[key(PORTIONS, d.ate.portion, 'meal')] * p.metabolic;
    out.push({ type: 'body.intake', payload: { kcal: Math.round(kcal), waterL: 0 } });
    const id = d.ate.what ? findConsumable(world, d.ate.what, 'food') : null;
    if (id) out.push({ type: 'item.use', payload: { id, uses: 1 } });
  }
  if (d.drank) {
    const waterL = AMOUNTS[key(AMOUNTS, d.drank.amount, 'cup')] * p.metabolic;
    const alcohol = /ale|beer|wine|mead|spirit|brandy|whisk|rum|liquor|cider|vodka/i.test(d.drank.what);
    out.push({ type: 'body.intake', payload: { kcal: alcohol ? Math.round(150 * p.metabolic) : 0, waterL: Math.round(waterL * 1000) / 1000, alcohol } });
    const id = findConsumable(world, d.drank.what, 'drink');
    if (id) out.push({ type: 'item.use', payload: { id, uses: 1 } });
  }
  return out;
}

/** After time moved: injuries, wet, washing, the air, skills, sickness and conditions. */
export function bodyAfter(world: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const d = parse(raw);
  const out: Patch[] = [];
  for (const w of d.wounds ?? []) out.push({ type: 'body.wound.add', payload: { type: woundType(w.type), part: part(w.part), severity: severity(w.severity), cause: w.cause } });
  for (const t of d.treated ?? []) {
    const where = part(t.part);
    const wound = [...world.body.wounds].reverse().find((w) => w.part === where);
    const treatment = t.treatment.trim().toLowerCase();
    const map: Record<string, string> = { clean: 'cleaned', cleaned: 'cleaned', washed: 'cleaned', bandage: 'bandaged', bandaged: 'bandaged', dressed: 'bandaged', stitch: 'stitched', stitched: 'stitched', sewn: 'stitched', splint: 'splinted', splinted: 'splinted', cauterize: 'cauterized', cauterized: 'cauterized', salve: 'salved', salved: 'salved' };
    const tr = map[treatment];
    if (wound && tr) out.push({ type: 'body.wound.treat', payload: { id: wound.id, treatment: tr, quality: 0.6 } });
    else notes.push(`Treatment "${t.treatment}" on ${t.part} did not match a wound`);
  }
  if (d.wet) {
    const wet = { dry: 0, damp: 30, soaked: 100 }[d.wet.trim().toLowerCase() as 'dry'];
    if (wet !== undefined) out.push({ type: 'body.wet', payload: { wet } });
  }
  if (d.washed) out.push({ type: 'body.wash', payload: { thorough: true } });
  const exposure: Record<string, unknown> = {};
  if (d.temperature) {
    const c = TEMPS[d.temperature.trim().toLowerCase() as keyof typeof TEMPS];
    if (c !== undefined) exposure.ambientC = c;
  }
  if (d.shelter && ['open', 'shelter', 'indoors', 'hearth'].includes(d.shelter.trim().toLowerCase())) exposure.shelter = d.shelter.trim().toLowerCase();
  if (Object.keys(exposure).length > 0) out.push({ type: 'body.exposure', payload: exposure });
  for (const s of d.skillsUsed ?? []) {
    const skill = resolveSkill(s.skill);
    if (!skill) {
      notes.push(`Unknown skill "${s.skill}" ignored`);
      continue;
    }
    out.push({ type: 'body.skill.use', payload: { skill, difficulty: normalizeDifficulty(s.difficulty), success: s.success, teacher: s.teacher } });
  }
  const exposures = [...(d.exposures ?? []), ...(d.drank?.dirty ? ['dirty water'] : [])];
  exposures.forEach((e, i) => {
    for (const diseaseId of diseasesFor(e)) {
      // Not every exposure makes you sick: a stable roll per exchange decides.
      const chance = diseaseId === 'bloody-flux' ? 0.35 : 0.25;
      if (rollFor(world, e, i, diseaseId) < chance) out.push({ type: 'body.disease.add', payload: { diseaseId, known: false } });
    }
  });
  for (const c of d.conditions ?? []) {
    const id = `c-${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;
    if (!c.gained) {
      if (world.body.conditions.some((x) => x.id === id)) out.push({ type: 'body.condition.remove', payload: { id } });
      continue;
    }
    const effects: Record<string, unknown> = {};
    if (c.heightCm && c.heightCm > 0) effects.heightCm = c.heightCm;
    const drunk = /drunk|tipsy|intoxicated/i.test(c.name);
    if (drunk) effects.attributes = { agility: 0.75, dexterity: 0.7, wits: 0.75, perception: 0.8 };
    out.push({
      type: 'body.condition.add',
      payload: { id, name: c.name, kind: c.heightCm ? 'transformation' : drunk ? 'drug' : 'other', about: c.about, durationS: drunk ? 4 * 3600 : null, permanent: c.permanent, known: true, effects },
    });
  }
  if (d.knockedOut === true && world.body.status !== 'dead') out.push({ type: 'body.status', payload: { status: 'unconscious', reason: 'knocked out' } });
  if (d.knockedOut === false && world.body.status === 'unconscious') out.push({ type: 'body.status', payload: { status: 'awake', reason: '' } });
  return out;
}

function rollFor(world: Readonly<World>, ...key: (string | number)[]): number {
  return stableRoll(world.id, world.clock.seconds, ...key);
}
