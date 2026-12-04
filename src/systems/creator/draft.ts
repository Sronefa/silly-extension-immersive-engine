import type { Race } from '../body/packs';
import { raceById, SKILLS } from '../body/packs';
import type { AttributeId } from '../body/schema';
import { ATTRIBUTES, PHYSICAL } from '../body/schema';
import { adultAge, applyPreset, emptyLook, humanAge, massFor, raceAverage } from './look';
import type { Knob, KnobOption, Start } from './packs';
import { knobsOf, LOOKS, OPTIONS, STARTS, startById } from './packs';
import type { Draft } from './schema';
import { DraftSchema } from './schema';

/**
 * Creator rules: a fresh draft, the attribute baseline from the body (physical attributes come from the look
 * builder body times the race), free skill grants, and the Balanced point budget with every cost line.
 */

export const STEPS = ['mode', 'origin', 'body', 'look', 'background', 'start', 'attributes', 'skills', 'magic', 'mind', 'esoteric', 'gear', 'review'] as const;
export type StepId = (typeof STEPS)[number];

export const STEP_LABELS: Record<StepId, string> = {
  mode: 'Mode', origin: 'Origin', body: 'Body', look: 'Look', background: 'Background', start: 'Start', attributes: 'Attributes',
  skills: 'Skills', magic: 'Magic', mind: 'Mind', esoteric: 'Esoteric', gear: 'Gear', review: 'Review',
};

export function newDraft(): Draft {
  const blank: Draft = {
    draftVersion: 1,
    mode: 'balanced',
    concept: '',
    name: '',
    preset: 'human',
    race: 'human',
    sex: 'female',
    ageYears: 26,
    heightCm: 163,
    muscle: 50,
    fat: 40,
    extras: { handedness: 'right-handed', eyesight: 'normal', hearing: 'normal', climate: 'none', diet: 'anything', constitution: 'normal', aging: 'normal for the race' },
    look: emptyLook(),
    background: { upbringing: 'town', class: 'peasant', region: '', legal: 'free citizen', reputation: 'unknown', titles: '', literacy: 'basic', languages: ['Common'], story: '', relations: [], tradeoffs: [] },
    start: { id: 'slice-tallow-candle', knobs: {}, shrink: false },
    attributes: {},
    talent: null,
    skills: {},
    magic: { path: 'none', essences: {}, god: '' },
    mind: { temperament: [], courage: 50, school: 'none', beliefs: [], quirks: [], fears: [], notes: '' },
    esoteric: {},
    gear: { kit: 'traveler', items: [] },
  };
  return applyPreset(blank, 'human');
}

/** Read a stored draft or template, filling anything missing from a fresh draft. */
export function parseDraft(raw: unknown): Draft | null {
  if (!raw || typeof raw !== 'object') return null;
  const base = newDraft();
  const r = raw as Record<string, unknown>;
  const merged = { ...base, ...r, look: { ...base.look, ...(r.look as object) }, background: { ...base.background, ...(r.background as object) }, extras: { ...base.extras, ...(r.extras as object) }, mind: { ...base.mind, ...(r.mind as object) }, magic: { ...base.magic, ...(r.magic as object) }, start: { ...base.start, ...(r.start as object) }, gear: { ...base.gear, ...(r.gear as object) } };
  const parsed = DraftSchema.safeParse(merged);
  return parsed.success ? parsed.data : null;
}

export function raceOf(draft: Draft): Race {
  return raceById(draft.race);
}

// ---------------------------------------------------------------------------------------------------------
// Attributes

/** The trained value the body brings before any points: race average, shaped by muscle, fat, size and age. */
export function baselineAttributes(draft: Draft): Record<AttributeId, number> {
  const race = raceOf(draft);
  const age = humanAge(race, draft.ageYears);
  const out = {} as Record<AttributeId, number>;
  for (const a of ATTRIBUTES) {
    let v = race.attributes[a] ?? 10;
    const m = draft.muscle;
    const f = draft.fat;
    if (a === 'strength') v *= 0.8 + (m / 100) * 0.4 + Math.max(0, f - 40) / 400;
    if (a === 'agility') v *= (1 - Math.max(0, f - 40) / 200) * (1 + (m - 50) / 500);
    if (a === 'endurance') v *= 1 + (m - 50) / 500 - Math.max(0, f - 60) / 250 - Math.max(0, 20 - f) / 250;
    if (a === 'dexterity') v *= 1 - Math.max(0, f - 75) / 300;
    if (PHYSICAL.includes(a)) {
      if (age > 45) v *= Math.max(0.45, 1 - (age - 45) / 90);
      else if (age < 20) v *= 0.97;
    } else if (a === 'intellect' || a === 'willpower' || a === 'wits') {
      if (age > 25) v *= 1 + Math.min(0.08, (age - 25) / 400);
      if (age > 70 && a === 'wits') v *= 0.92;
    }
    out[a] = Math.round(v * 10) / 10;
  }
  return out;
}

/** Trained values after the points the player moved. */
export function trainedAttributes(draft: Draft): Record<AttributeId, number> {
  const base = baselineAttributes(draft);
  const out = {} as Record<AttributeId, number>;
  for (const a of ATTRIBUTES) out[a] = Math.max(1, Math.round((base[a] + (draft.attributes[a] ?? 0) * OPTIONS.budget.attributeStep) * 10) / 10);
  return out;
}

/** Potential (hidden, only hinted): the ceiling from race, body and birth. */
export function potentialAttributes(draft: Draft): Record<AttributeId, number> {
  const base = baselineAttributes(draft);
  const trained = trainedAttributes(draft);
  const out = {} as Record<AttributeId, number>;
  const talents = draft.esoteric.talents === 'yes';
  for (const a of ATTRIBUTES) {
    let p = base[a] * 1.35;
    if (draft.talent === a && draft.background.tradeoffs.includes('talent')) p *= OPTIONS.tradeoffs.find((t) => t.id === 'talent')?.potential ?? 1.3;
    // Unknown talents: a hidden, stable boost to two attributes picked from the name and race.
    if (talents && hiddenTalents(draft).includes(a)) p *= 1.2;
    out[a] = Math.min(40, Math.round(Math.max(p, trained[a] + 1) * 10) / 10);
  }
  return out;
}

/** The two attributes an "unknown talents" pick secretly raises (stable for a draft). */
export function hiddenTalents(draft: Draft): AttributeId[] {
  let h = 7;
  for (const c of `${draft.name}|${draft.race}|${draft.ageYears}`) h = (h * 31 + c.charCodeAt(0)) % 9973;
  const a = ATTRIBUTES[h % ATTRIBUTES.length]!;
  const b = ATTRIBUTES[(h * 7 + 3) % ATTRIBUTES.length]!;
  return a === b ? [a] : [a, b];
}

// ---------------------------------------------------------------------------------------------------------
// Skills

/** Free competence tiers from the upbringing, the fighting school, literacy and the start. */
export function grantedSkills(draft: Draft): Record<string, number> {
  const out: Record<string, number> = {};
  const give = (skills: Record<string, number> | undefined) => {
    for (const [k, t] of Object.entries(skills ?? {})) if (SKILLS.skills[k]) out[k] = Math.max(out[k] ?? 0, t);
  };
  give(OPTIONS.upbringings.find((u) => u.id === draft.background.upbringing)?.skills);
  give(OPTIONS.schools.find((s) => s.id === draft.mind.school)?.skills);
  const lit = OPTIONS.literacy.find((l) => l.id === draft.background.literacy);
  if (lit && lit.skill > 0) give({ reading: lit.skill });
  give(startById(draft.start.id)?.skills);
  return out;
}

/** The final tier of every skill (grants and bought tiers). */
export function finalSkills(draft: Draft): Record<string, number> {
  const out = grantedSkills(draft);
  for (const [k, t] of Object.entries(draft.skills)) if (SKILLS.skills[k]) out[k] = Math.max(out[k] ?? 0, t);
  for (const k of Object.keys(out)) if (out[k] === 0) delete out[k];
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Starts and knobs

export function startOf(draft: Draft): Start {
  return startById(draft.start.id) ?? STARTS.starts[0]!;
}

/** The chosen option of every knob (the first option when not picked). */
export function knobChoices(draft: Draft, start = startOf(draft)): { knob: Knob; option: KnobOption }[] {
  return knobsOf(start).map((knob) => ({ knob, option: knob.options.find((o) => o.id === draft.start.knobs[knob.id]) ?? defaultOption(knob) }));
}

function defaultOption(knob: Knob): KnobOption {
  // The neutral option (refund 0) when there is one, so an untouched knob neither costs nor refunds.
  return knob.options.find((o) => o.refund === 0) ?? knob.options[0]!;
}

/** Height the body will have at the start (a tiny-only start may shrink it). */
export function startHeight(draft: Draft): number {
  const req = startOf(draft).requires?.maxHeightCm;
  if (req && draft.start.shrink && draft.heightCm > req) return Math.min(req, 12);
  return draft.heightCm;
}

export interface Requirement {
  ok: boolean;
  text: string;
  /** What the creator can do about it ("shrink"), if anything. */
  fix?: 'shrink';
}

export function startRequirements(draft: Draft, start = startOf(draft)): Requirement[] {
  const out: Requirement[] = [];
  const max = start.requires?.maxHeightCm;
  if (max) {
    const h = startHeight(draft);
    out.push(h <= max ? { ok: true, text: `Tiny enough (${Math.round(h)} cm).` } : { ok: false, text: `Needs a body of ${max} cm or less.`, fix: 'shrink' });
  }
  if (start.cat === 'captivity' && draft.background.legal.includes('noble') && !draft.background.legal.includes('slave')) out.push({ ok: true, text: 'A noble in captivity: expect a ransom or a scandal.' });
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Budget

export interface CostLine {
  step: StepId;
  label: string;
  /** Points spent (positive) or given back (negative). */
  cost: number;
}

export interface Budget {
  total: number;
  spent: number;
  left: number;
  lines: CostLine[];
  /** Balanced only: false when over budget. Sandbox is always ok. */
  ok: boolean;
}

/** Race cost: stronger kinds cost more; being tiny is mostly a hardship, being huge mostly a gift. */
export function raceCost(race: Race): number {
  const sum = Object.values(race.attributes).reduce((s, v) => s + v, 0);
  const avgH = (race.heightCm.female + race.heightCm.male) / 2;
  const size = avgH < 50 ? -6 : avgH > 250 ? 4 : 0;
  const ageless = race.lifespan <= 0 ? 3 : 0;
  return Math.round((sum - 100) / 3) + size + ageless;
}

export function skillTierCost(tier: number): number {
  return OPTIONS.skillTierCost[Math.max(0, Math.min(6, tier))] ?? 0;
}

export function attributeCost(delta: number): number {
  const c = OPTIONS.attributeCost;
  return delta >= 0 ? delta * c.up : delta * c.downRefund;
}

export function budget(draft: Draft): Budget {
  const lines: CostLine[] = [];
  const add = (step: StepId, label: string, cost: number) => {
    if (cost !== 0) lines.push({ step, label, cost });
  };
  const race = raceOf(draft);
  add('origin', `${LOOKS.presets[draft.preset]?.name ?? race.name}`, raceCost(race));
  const x = OPTIONS.extras;
  for (const [k, list] of [['eyesight', x.eyesight], ['hearing', x.hearing], ['climate', x.climate], ['constitution', x.constitution]] as const) {
    const pick = list.find((o) => o.id === draft.extras[k]);
    if (pick) add('body', pick.name, pick.cost);
  }
  const bg = draft.background;
  const up = OPTIONS.upbringings.find((u) => u.id === bg.upbringing);
  if (up) add('background', up.name, up.cost);
  const cls = OPTIONS.classes.find((c) => c.id === bg.class);
  if (cls) add('background', cls.name, cls.cost);
  const rep = OPTIONS.reputations.find((r) => r.id === bg.reputation);
  if (rep) add('background', rep.name, rep.cost);
  const lit = OPTIONS.literacy.find((l) => l.id === bg.literacy);
  if (lit) add('background', lit.name, lit.cost);
  if (bg.languages.length > 1) add('background', `${bg.languages.length - 1} extra language${bg.languages.length > 2 ? 's' : ''}`, bg.languages.length - 1);
  for (const id of bg.tradeoffs) {
    const t = OPTIONS.tradeoffs.find((o) => o.id === id);
    if (t) add('background', t.name, t.cost);
  }
  const start = startOf(draft);
  add('start', `${start.name} (start)`, -start.refund);
  for (const { knob, option } of knobChoices(draft, start)) add('start', `${knob.label}: ${option.label}`, -option.refund);
  for (const a of ATTRIBUTES) {
    const d = draft.attributes[a] ?? 0;
    if (d !== 0) add('attributes', `${a[0]!.toUpperCase()}${a.slice(1)} ${d > 0 ? '+' : ''}${d}`, attributeCost(d));
  }
  const granted = grantedSkills(draft);
  for (const [k, t] of Object.entries(draft.skills)) {
    const g = granted[k] ?? 0;
    if (t > g) add('skills', `${SKILLS.skills[k]?.name ?? k}: ${SKILLS.tiers[t]?.name ?? t}`, skillTierCost(t) - skillTierCost(g));
  }
  const m = draft.magic;
  const path = OPTIONS.magic.paths.find((p) => p.id === m.path);
  if (path) add('magic', path.name, path.cost);
  const raceAff = OPTIONS.magic.raceAffinity[draft.race] ?? {};
  for (const [e, lvl] of Object.entries(m.essences)) {
    const free = raceAff[e] ?? 0;
    if (lvl > free) add('magic', `${e} affinity`, (OPTIONS.magic.affinities[lvl]?.cost ?? 0) - (OPTIONS.magic.affinities[free]?.cost ?? 0));
  }
  const school = OPTIONS.schools.find((s) => s.id === draft.mind.school);
  if (school) add('mind', school.name, school.cost);
  if (draft.mind.fears.length > 0 && bg.tradeoffs.includes('phobia')) add('mind', 'phobia picked', 0);
  for (const e of OPTIONS.esoteric) {
    const v = (draft.esoteric[e.id] ?? '').trim();
    if (v && esotericAllowed(draft, e.id)) add('esoteric', e.name, e.cost);
  }
  if (start.gear === 'kit') {
    const kit = OPTIONS.gear.kits.find((k) => k.id === draft.gear.kit);
    if (kit) add('gear', kit.name, kit.cost);
    for (const id of draft.gear.items) add('gear', id, OPTIONS.gear.items[id] ?? 1);
  }
  const total = OPTIONS.budget.balanced;
  const spent = lines.reduce((s, l) => s + l.cost, 0);
  const left = total - spent;
  return { total, spent, left, lines, ok: draft.mode === 'sandbox' || left >= 0 };
}

export function esotericAllowed(draft: Draft, id: string): boolean {
  const e = OPTIONS.esoteric.find((x) => x.id === id);
  if (!e) return false;
  return !e.races || e.races.includes(draft.race);
}

/** Things that stop the story from starting (Balanced over budget, an unmet start requirement, no name). */
export function problems(draft: Draft): string[] {
  const out: string[] = [];
  if (!draft.name.trim()) out.push('Give your character a name.');
  const b = budget(draft);
  if (!b.ok) out.push(`Over budget by ${-b.left} point${b.left === -1 ? '' : 's'}.`);
  for (const r of startRequirements(draft)) if (!r.ok) out.push(r.text);
  const race = raceOf(draft);
  if (draft.ageYears < adultAge(race)) out.push(`Characters are adults: at least ${adultAge(race)} years for ${race.plural}.`);
  if (draft.look.apparentAge < 18) out.push('Characters must look like adults.');
  if (draft.magic.path === 'dark' && draft.magic.god.trim()) out.push('Dark arts are godless: they cannot be mixed with a god.');
  return out;
}

/** The body numbers the creator shows next to the sliders. */
export function bodySummary(draft: Draft): { heightCm: number; massKg: number; avgHeightCm: number } {
  return { heightCm: draft.heightCm, massKg: massFor(draft), avgHeightCm: raceAverage(raceOf(draft), draft.sex).heightCm };
}
