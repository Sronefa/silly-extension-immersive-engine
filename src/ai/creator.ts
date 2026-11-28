import { z } from 'zod';
import type { Npc, World } from '../core/world';
import { SKILLS } from '../systems/body/packs';
import { ATTRIBUTES } from '../systems/body/schema';
import type { CastFill, CastSeat, Draft, StepId } from '../systems/creator';
import { applyPreset, appearanceText, knobChoices, knobsOf, LOOKS, lookWords, OPTIONS, roleOf, startById, startOf, STARTS } from '../systems/creator';
import type { JobSpec } from './gateway';

/**
 * AI helpers of the character creator: "AI suggests" per step (a short concept pre-fills the picks), the look
 * helper that adds free details, the cast (names and faces for the people a start brings in), an NPC's visual
 * profile for the image studio, and the opening scene instruction. Every answer is checked against the packs:
 * an unknown id is dropped, never invented into the world.
 */

export const SUGGEST_MARKER = '[Immersive Engine · creator suggests]';
export const DETAILS_MARKER = '[Immersive Engine · look details]';
export const CAST_MARKER = '[Immersive Engine · creator cast]';
export const NPC_LOOK_MARKER = '[Immersive Engine · npc look]';
export const OPENING_MARKER = '[Immersive Engine · opening scene]';

const S = (max: number) => z.string().transform((s) => s.trim().slice(0, max));
const N = z.number().nullable().default(null);
const Str = (max: number) => S(max).nullable().default(null);
const Arr = (max: number, len = 8) => z.array(S(max)).max(len).default([]);
const Pairs = z.array(z.object({ key: S(40), value: z.number() })).max(30).default([]);

export const SuggestionSchema = z.object({
  name: Str(80),
  preset: Str(40).describe('look preset id'),
  sex: Str(10).describe('female | male | other'),
  ageYears: N,
  heightCm: N,
  muscle: N.describe('0..100, 50 average'),
  fat: N.describe('0..100, 40 average'),
  voice: Str(60),
  skinColor: Str(60),
  tone: N.describe('0 pale .. 100 ebony'),
  hairColor: Str(40),
  hairLength: N.describe('0 bald .. 100 very long'),
  hairStyle: Str(40),
  hairTexture: Str(20),
  eyeColor: Str(40),
  eyeShape: Str(30),
  faceShape: Str(30),
  features: Arr(60),
  marks: Arr(120, 6),
  scent: Str(60),
  clothing: Str(60),
  details: Arr(120, 6),
  upbringing: Str(40),
  class: Str(40),
  region: Str(80),
  legal: Str(120),
  reputation: Str(40),
  literacy: Str(20),
  languages: Arr(40, 6),
  story: Str(1200),
  relations: z.array(z.object({ role: S(30), name: S(80), about: S(300) })).max(6).default([]),
  tradeoffs: Arr(40, 6),
  start: Str(40).describe('start id'),
  knobs: z.array(z.object({ key: S(40), value: S(40) })).max(14).default([]),
  attributes: Pairs.describe('attribute -> points moved (-4..+5)'),
  skills: Pairs.describe('skill id -> tier 0..6'),
  magicPath: Str(20),
  essences: Pairs.describe('essence -> affinity 0..4'),
  god: Str(80),
  temperament: Arr(30, 2),
  courage: N,
  school: Str(30),
  beliefs: Arr(80, 4),
  quirks: Arr(80, 4),
  fears: Arr(60, 3),
  esoteric: z.array(z.object({ key: S(40), value: S(300) })).max(12).default([]),
  kit: Str(30),
  items: Arr(40, 10),
});
export type Suggestion = z.infer<typeof SuggestionSchema>;

const SUGGEST_SYSTEM = [
  'You help a player create a character for a grounded, realistic fantasy roleplay with real consequences.',
  'Fill ONLY the fields asked for, from the player\'s concept; use ONLY ids from the lists given; leave every other field null or empty.',
  'Characters are always adults. Answer with one JSON object and nothing else.',
].join(' ');

const STEP_FIELDS: Partial<Record<StepId, string>> = {
  mode: 'name',
  origin: 'preset, sex',
  body: 'sex, ageYears, heightCm, muscle, fat, voice',
  look: 'skinColor, tone, hairColor, hairLength, hairStyle, hairTexture, eyeColor, eyeShape, faceShape, features, marks, scent, clothing, details',
  background: 'upbringing, class, region, legal, reputation, literacy, languages, story, relations, tradeoffs',
  start: 'start, knobs',
  attributes: 'attributes',
  skills: 'skills',
  magic: 'magicPath, essences, god',
  mind: 'temperament, courage, school, beliefs, quirks, fears',
  esoteric: 'esoteric',
  gear: 'kit, items',
  review: 'name',
};

function choices(step: StepId, draft: Draft): string[] {
  const ids = (xs: { id: string | number }[]) => xs.map((x) => x.id).join(', ');
  switch (step) {
    case 'origin':
      return [`Look presets: ${Object.keys(LOOKS.presets).join(', ')}.`];
    case 'look':
      return [`Hair styles: ${LOOKS.options.hairStyles.join(', ')}. Eye shapes: ${LOOKS.options.eyeShapes.join(', ')}. Face shapes: ${LOOKS.options.faceShapes.join(', ')}. Features: ${LOOKS.options.features.join(', ')}.`, `Current look: ${appearanceText(draft)}`];
    case 'background':
      return [`Upbringings: ${ids(OPTIONS.upbringings)}. Classes: ${ids(OPTIONS.classes)}. Reputations: ${ids(OPTIONS.reputations)}. Literacy: ${ids(OPTIONS.literacy)}.`, `Languages: ${OPTIONS.languages.join(', ')}. Relation roles: ${ids(OPTIONS.roles)}. Trade-offs: ${ids(OPTIONS.tradeoffs)}.`, `Legal status must be precise (e.g. ${OPTIONS.legal.slice(0, 8).join('; ')}).`];
    case 'start':
      return [`Starts: ${STARTS.starts.map((s) => `${s.id} (${s.cat}: ${s.name})`).join('; ')}.`, `Knob ids for the current start: ${knobsOf(startOf(draft)).map((k) => `${k.id} = ${k.options.map((o) => o.id).join('/')}`).join('; ')}.`];
    case 'attributes':
      return [`Attributes: ${ATTRIBUTES.join(', ')}.`];
    case 'skills':
      return [`Skills: ${Object.keys(SKILLS.skills).join(', ')}. Tiers 0 Untrained .. 6 Master; a new character rarely has more than one skill above 3.`];
    case 'magic':
      return [`Paths: ${ids(OPTIONS.magic.paths)}. Essences: ${OPTIONS.magic.essences.join(', ')}. Dark and divine never mix.`];
    case 'mind':
      return [`Temperaments: ${ids(OPTIONS.temperaments)}. Fighting schools: ${ids(OPTIONS.schools)}. Courage 0 cowardly .. 100 fearless.`];
    case 'esoteric':
      return [`Esoteric picks (key = id, value = the pick or a short text): ${OPTIONS.esoteric.map((e) => `${e.id}${e.options ? ` (${e.options.join(' / ')})` : ''}`).join('; ')}. Pick only a few that fit.`];
    case 'gear':
      return [`Kits: ${ids(OPTIONS.gear.kits)}. Single items: ${Object.keys(OPTIONS.gear.items).join(', ')}.`];
    default:
      return [];
  }
}

export function suggestJob(step: StepId, concept: string, draft: Draft): JobSpec<Suggestion> {
  const prompt = [
    SUGGEST_MARKER,
    `Step: ${step}. Fill: ${STEP_FIELDS[step] ?? 'name'}.`,
    `The character so far: ${appearanceText(draft)} Mode: ${draft.mode}.`,
    ...choices(step, draft),
    '',
    `The player's concept: ${concept.trim() || '(none; suggest something fitting and interesting)'}`,
  ].join('\n');
  return { type: 'creator-suggest', schema: SuggestionSchema, system: SUGGEST_SYSTEM, prompt, maxTokens: 900, attempts: 2 };
}

const has = <T>(list: readonly T[], v: unknown): v is T => list.includes(v as T);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Apply a suggestion to the fields of one step, checking every id against the packs. */
export function applySuggestion(draft: Draft, step: StepId, s: Suggestion): Draft {
  let d: Draft = structuredClone(draft);
  const pick = (v: string | null, list: readonly string[]) => (v && list.includes(v) ? v : null);
  switch (step) {
    case 'mode':
    case 'review':
      if (s.name) d.name = s.name;
      break;
    case 'origin': {
      if (s.sex && has(['female', 'male', 'other'] as const, s.sex)) d.sex = s.sex;
      const preset = pick(s.preset, Object.keys(LOOKS.presets));
      if (preset) d = applyPreset(d, preset);
      break;
    }
    case 'body':
      if (s.sex && has(['female', 'male', 'other'] as const, s.sex)) d.sex = s.sex;
      if (s.ageYears !== null) d.ageYears = Math.max(1, s.ageYears);
      if (s.heightCm !== null && s.heightCm > 0) d.heightCm = s.heightCm;
      if (s.muscle !== null) d.muscle = clamp(s.muscle, 0, 100);
      if (s.fat !== null) d.fat = clamp(s.fat, 0, 100);
      if (s.voice) d.look.voice = s.voice;
      break;
    case 'look': {
      const l = d.look;
      if (s.skinColor) l.skin.color = s.skinColor;
      if (s.tone !== null) l.skin.tone = clamp(s.tone, 0, 100);
      if (s.hairColor) l.hair.color = s.hairColor;
      if (s.hairLength !== null) l.hair.length = clamp(s.hairLength, 0, 100);
      if (s.hairStyle) l.hair.style = s.hairStyle;
      if (s.hairTexture && has(LOOKS.options.textures, s.hairTexture)) l.hair.texture = s.hairTexture;
      if (s.eyeColor) l.eyes.color = s.eyeColor;
      if (s.eyeShape) l.eyes.shape = s.eyeShape;
      if (s.faceShape) l.face.shape = s.faceShape;
      if (s.features.length) l.face.features = [...new Set([...l.face.features, ...s.features])].slice(0, 12);
      if (s.marks.length) l.marks = [...new Set([...l.marks, ...s.marks])].slice(0, 12);
      if (s.scent) l.scent = s.scent;
      if (s.clothing) l.clothing = s.clothing;
      if (s.details.length) l.details = [...new Set([...l.details, ...s.details])].slice(0, 12);
      break;
    }
    case 'background': {
      const b = d.background;
      b.upbringing = pick(s.upbringing, OPTIONS.upbringings.map((x) => x.id)) ?? b.upbringing;
      b.class = pick(s.class, OPTIONS.classes.map((x) => x.id)) ?? b.class;
      b.reputation = pick(s.reputation, OPTIONS.reputations.map((x) => x.id)) ?? b.reputation;
      b.literacy = pick(s.literacy, OPTIONS.literacy.map((x) => x.id)) ?? b.literacy;
      if (s.region) b.region = s.region;
      if (s.legal) b.legal = s.legal;
      if (s.story) b.story = s.story;
      const langs = s.languages.filter((l) => OPTIONS.languages.includes(l));
      if (langs.length) b.languages = [...new Set(['Common', ...langs])].slice(0, 8);
      const roles = OPTIONS.roles.map((r) => r.id);
      if (s.relations.length) b.relations = s.relations.filter((r) => roles.includes(r.role)).slice(0, 8);
      const offs = s.tradeoffs.filter((t) => OPTIONS.tradeoffs.some((o) => o.id === t));
      if (offs.length) b.tradeoffs = [...new Set(offs)];
      break;
    }
    case 'start': {
      const start = s.start ? startById(s.start) : undefined;
      if (start) d.start = { id: start.id, knobs: {}, shrink: d.start.shrink };
      const knobs = knobsOf(startOf(d));
      for (const { key, value } of s.knobs) {
        const k = knobs.find((x) => x.id === key);
        if (k?.options.some((o) => o.id === value)) d.start.knobs[key] = value;
      }
      break;
    }
    case 'attributes':
      for (const { key, value } of s.attributes) if (has(ATTRIBUTES, key)) d.attributes[key] = clamp(Math.round(value), -OPTIONS.attributeCost.maxDown, OPTIONS.attributeCost.maxUp);
      break;
    case 'skills':
      for (const { key, value } of s.skills) if (SKILLS.skills[key]) d.skills[key] = clamp(Math.round(value), 0, 6);
      break;
    case 'magic': {
      const path = pick(s.magicPath, OPTIONS.magic.paths.map((p) => p.id));
      if (path) d.magic.path = path;
      for (const { key, value } of s.essences) if (OPTIONS.magic.essences.includes(key)) d.magic.essences[key] = clamp(Math.round(value), 0, 4);
      if (s.god && d.magic.path !== 'dark') d.magic.god = s.god;
      break;
    }
    case 'mind': {
      const m = d.mind;
      const temps = s.temperament.filter((t) => OPTIONS.temperaments.some((x) => x.id === t));
      if (temps.length) m.temperament = temps.slice(0, 2);
      if (s.courage !== null) m.courage = clamp(s.courage, 0, 100);
      m.school = pick(s.school, OPTIONS.schools.map((x) => x.id)) ?? m.school;
      if (s.beliefs.length) m.beliefs = s.beliefs.slice(0, 6);
      if (s.quirks.length) m.quirks = s.quirks.slice(0, 6);
      if (s.fears.length) m.fears = s.fears.slice(0, 4);
      break;
    }
    case 'esoteric':
      for (const { key, value } of s.esoteric) {
        const e = OPTIONS.esoteric.find((x) => x.id === key);
        if (!e || (e.races && !e.races.includes(d.race))) continue;
        if (e.kind === 'pick' && e.options && !e.options.includes(value)) continue;
        d.esoteric[key] = e.kind === 'flag' ? 'yes' : value;
      }
      break;
    case 'gear':
      d.gear.kit = pick(s.kit, OPTIONS.gear.kits.map((k) => k.id)) ?? d.gear.kit;
      if (s.items.length) d.gear.items = s.items.filter((i) => i in OPTIONS.gear.items).slice(0, 20);
      break;
  }
  return d;
}

// ---------------------------------------------------------------------------------------------------------

export const DetailsSchema = z.object({ details: z.array(S(120)).max(6).default([]) });

/** The look helper: a few free, distinctive details that complete the look (never clothes or pose). */
export function lookDetailsJob(draft: Draft): JobSpec<z.infer<typeof DetailsSchema>> {
  const prompt = [
    DETAILS_MARKER,
    `Character: ${appearanceText(draft)}`,
    `Concept: ${draft.concept || '(none)'}. Background: ${draft.background.story || draft.background.upbringing}.`,
    'Add 2 to 4 short, PERMANENT, distinctive physical details that complete this look (a scar shape, a birthmark, a way of standing, an unusual feature). Never clothing, pose or expression. Do not repeat what is already there.',
  ].join('\n');
  return { type: 'creator-details', schema: DetailsSchema, system: SUGGEST_SYSTEM, prompt, maxTokens: 300 };
}

export const CastSchema = z.object({
  people: z.array(z.object({ index: z.number().int(), name: S(80), description: S(400), secret: S(300).default(''), traits: Arr(30, 4) })).max(12).default([]),
});

/** Names, looks and secrets for the people a start brings in (owners, rivals, family). */
export function castJob(draft: Draft, seats: readonly CastSeat[]): JobSpec<z.infer<typeof CastSchema>> {
  const start = startOf(draft);
  const prompt = [
    CAST_MARKER,
    `The player character: ${appearanceText(draft)} ${draft.background.story}`,
    `Start: ${start.name} (${start.blurb}) at ${start.spot?.name ?? start.place.name}. ${knobChoices(draft, start).map((k) => k.option.text).filter(Boolean).join('; ')}.`,
    'People to create (index: role, what is known):',
    ...seats.map((s, i) => `${i}: ${roleOf(s.role).name}${s.name ? `, named ${s.name}` : ''}; ${s.about}`),
    '',
    'For each index give a fitting fantasy name (keep a given name), a one-sentence look and manner, an optional secret the player does not know, and 1 to 3 personality traits. Adults only.',
  ].join('\n');
  return { type: 'creator-cast', schema: CastSchema, system: SUGGEST_SYSTEM, prompt, maxTokens: 900 };
}

export function castFills(seats: readonly CastSeat[], answer: z.infer<typeof CastSchema> | null): (CastFill | null)[] {
  return seats.map((_, i) => {
    const p = answer?.people.find((x) => x.index === i);
    return p ? { name: p.name, description: p.description, secret: p.secret, traits: p.traits } : null;
  });
}

export const NpcLookAnswer = z.object({ tags: z.array(S(40)).max(14).default([]), natural: S(300).default('') });

/** An NPC's visual profile (8-12 tags and one natural sentence), saved before their first image. */
export function npcLookJob(npc: Npc, loreAppearance: string): JobSpec<z.infer<typeof NpcLookAnswer>> {
  const prompt = [
    NPC_LOOK_MARKER,
    `Person: ${npc.name}. ${npc.description}`,
    loreAppearance ? `Lorebook appearance: ${loreAppearance}` : '',
    'Give their PERMANENT look only (sex, apparent adult age, build, skin, hair, eyes, permanent features), never clothing, pose or expression: "tags" as 8 to 12 image tags starting with 1girl or 1boy, and "natural" as one 15 to 35 word sentence.',
  ].filter(Boolean).join('\n');
  return { type: 'npc-look', schema: NpcLookAnswer, system: SUGGEST_SYSTEM, prompt, maxTokens: 300 };
}

/** What the narrator is asked for when the story begins. */
export function openingInstruction(world: Readonly<World>, draft: Draft): string {
  const start = startOf(draft);
  const name = draft.name.trim() || world.player.name || 'the player character';
  const scene = start.opening.replace(/\{\{name\}\}/g, name);
  const situation = knobChoices(draft, start).map((k) => k.option.text).filter(Boolean);
  const words = lookWords(draft).slice(0, 6).map((w) => w.word).join(', ');
  return [
    OPENING_MARKER,
    `[Write the opening scene of the story. ${scene}`,
    `${name} is ${words}. Start: ${start.name}: ${start.blurb}${situation.length ? ` ${name} ${situation.join('; ')}.` : ''}`,
    `Ground it in the senses: where ${name} is, what they feel in their body, who is there. Keep it short (2 to 4 paragraphs), end on a moment where ${name} can act, and never act or speak for ${name}.]`,
  ].join('\n');
}
