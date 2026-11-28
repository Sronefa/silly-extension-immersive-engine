import type { World } from '../../core/world';
import type { Race } from './packs';
import { DISEASES, raceById, RACES, WOUNDS } from './packs';
import type { AttributeId, Body } from './schema';
import { ATTRIBUTES, PHYSICAL } from './schema';

/**
 * The effective body: the base profile rewritten by conditions (a curse that shrinks you to 10 cm), the
 * current attributes after fatigue, hunger, wounds and the rest, and the real units the engine uses.
 */

export interface Profile {
  raceId: string;
  race: Race;
  heightCm: number;
  massKg: number;
  /** Effective height over base height. */
  scale: number;
  /** Metabolic size against a 70 kg adult ((mass / 70) ^ 0.75); food, water and heat scale with it. */
  metabolic: number;
  /** Multipliers on food, water and sleep need (race times conditions). */
  needs: { food: number; water: number; sleep: number };
  lostParts: string[];
}

const BUILD_FAT: Record<Body['build'], number> = { slight: 0.7, lean: 0.85, average: 1, sturdy: 1.1, heavy: 1.5 };

export function activeConditions(body: Body, now: number) {
  return body.conditions.filter((c) => c.until === null || c.until > now);
}

export function profile(body: Body, now = body.lastUpdate): Profile {
  let heightCm = body.heightCm;
  let raceId = body.race;
  const needs = { food: 1, water: 1, sleep: 1 };
  const lostParts: string[] = [];
  for (const c of activeConditions(body, now)) {
    if (c.effects.heightCm) heightCm = c.effects.heightCm;
    if (c.effects.race && RACES[c.effects.race]) raceId = c.effects.race;
    if (c.effects.needs) for (const k of ['food', 'water', 'sleep'] as const) needs[k] *= c.effects.needs[k] ?? 1;
    lostParts.push(...(c.effects.lostParts ?? []));
  }
  const race = raceById(raceId);
  const scale = heightCm / body.heightCm;
  const massKg = body.massKg * scale ** 3;
  for (const k of ['food', 'water', 'sleep'] as const) needs[k] *= race.needs[k];
  return { raceId, race, heightCm, massKg, scale, metabolic: (massKg / 70) ** 0.75, needs, lostParts };
}

/** Energy the body can burn before starving to death, kcal (body fat plus what muscle gives up). */
export function lethalReserve(body: Body, p: Profile): number {
  return 1150 * p.massKg * BUILD_FAT[body.build];
}

/** Water the body can lose before dying of thirst, liters (about 14% of body mass). */
export function lethalWater(p: Profile): number {
  return 0.14 * p.massKg;
}

export function bloodVolumeMl(p: Profile): number {
  return 70 * p.massKg;
}

export function stomachCapacity(p: Profile): number {
  return 1600 * p.metabolic;
}

/** Pain 0..100 from wounds (fresh and severe ones hurt most) and fever. */
export function pain(body: Body): number {
  let total = 0;
  for (const w of body.wounds) {
    const fresh = 1 - w.healed;
    total += w.severity ** 1.6 * 6 * fresh * (1 + w.infection / 100);
  }
  return Math.min(100, total);
}

export function totalBleeding(body: Body): number {
  return body.wounds.reduce((s, w) => s + w.bleeding, 0);
}

export interface CurrentAttribute {
  value: number;
  trained: number;
  /** Why it is lower than trained, in words ("tired", "in pain"). */
  reasons: string[];
}

/** Current = trained, lowered by fatigue, hunger, thirst, sleep, cold, pain, blood loss, stress, sickness and conditions. */
export function currentAttributes(body: Body, now = body.lastUpdate): Record<AttributeId, CurrentAttribute> {
  const p = profile(body, now);
  const n = body.needs;
  const out = {} as Record<AttributeId, CurrentAttribute>;
  const thirst = n.waterDeficitL / lethalWater(p);
  const starving = Math.max(0, -n.reserveKcal) / lethalReserve(body, p);
  const blood = n.bloodLossMl / bloodVolumeMl(p);
  const hurt = pain(body);
  for (const a of ATTRIBUTES) {
    const physical = PHYSICAL.includes(a);
    let m = 1;
    const reasons: string[] = [];
    const cut = (factor: number, why: string) => {
      if (factor < 0.97) reasons.push(why);
      m *= Math.max(0, factor);
    };
    if (physical && n.fatigue > 30) cut(1 - ((n.fatigue - 30) / 70) * 0.35, 'worn out');
    if (starving > 0.08) cut(1 - Math.min(0.6, (starving - 0.08) * 1.1), 'starving');
    if (thirst > 0.1) cut(1 - Math.min(0.8, (thirst - 0.1) * 1.2), thirst > 0.25 ? 'parched' : 'thirsty');
    if (n.sleepNeedH > 10) cut(1 - Math.min(physical ? 0.35 : 0.55, (n.sleepNeedH - 10) / (physical ? 70 : 45)), 'short of sleep');
    if (n.coreC < 36) cut(1 - (36 - n.coreC) * (a === 'dexterity' ? 0.18 : 0.1), 'cold');
    if (n.coreC > 38.2) cut(1 - (n.coreC - 38.2) * 0.12, 'feverish');
    if (hurt > 15) cut(1 - Math.min(0.6, (hurt - 10) / 170), 'in pain');
    if (physical && blood > 0.08) cut(1 - Math.min(0.8, (blood - 0.08) * 2), 'weak from blood loss');
    if (!physical && n.stress > 40) cut(1 - (n.stress - 40) / 240, 'stressed');
    for (const d of body.diseases) {
      if (d.stage !== 'sick') continue;
      const f = DISEASES[d.diseaseId]?.attributes[a];
      if (f !== undefined) cut(1 - (1 - f) * (0.6 + d.severity * 0.6), DISEASES[d.diseaseId]!.name);
    }
    for (const c of activeConditions(body, now)) {
      const f = c.effects.attributes?.[a];
      if (f !== undefined) {
        if (f < 1) reasons.push(c.name);
        m *= f;
      }
    }
    if (a === 'dexterity' && p.lostParts.some((x) => x.endsWith('hand') || x.endsWith('arm'))) cut(0.55, 'missing a hand');
    if (a === 'agility' && p.lostParts.some((x) => x.endsWith('leg') || x.endsWith('foot'))) cut(0.4, 'missing a leg');
    const trained = body.attributes[a].trained;
    out[a] = { value: trained * m, trained, reasons };
  }
  return out;
}

/** Real units the engine uses directly. */
export interface Capabilities {
  /** Heaviest single lift, kg (square-cube: strength follows height squared). */
  liftKg: number;
  /** What can be carried for a day's march without strain, kg. */
  carryKg: number;
  /** Top running speed, m/s (scales with the square root of height). */
  sprintMs: number;
  walkKmh: number;
  /** Hours of marching before exhaustion. */
  marchHours: number;
}

export function capabilities(body: Body, now = body.lastUpdate): Capabilities {
  const p = profile(body, now);
  const cur = currentAttributes(body, now);
  const lift = 1.4 * 70 * (p.massKg / 70) ** (2 / 3) * (cur.strength.value / 10);
  const legs = Math.sqrt(p.heightCm / 170);
  return {
    liftKg: lift,
    carryKg: lift * 0.3,
    sprintMs: 7 * Math.sqrt(Math.max(0.01, cur.agility.value / 10)) * legs,
    walkKmh: 5 * legs,
    marchHours: 8 * (cur.endurance.value / 10),
  };
}

const WORDS: Record<AttributeId, [string, string, string, string, string]> = {
  strength: ['feeble', 'weak', 'of average strength', 'strong', 'mighty'],
  agility: ['clumsy', 'awkward', 'of average agility', 'nimble', 'lithe as a cat'],
  dexterity: ['ham-fisted', 'unhandy', 'of average dexterity', 'deft', 'gifted of hand'],
  endurance: ['frail', 'easily winded', 'of average stamina', 'hardy', 'tireless'],
  perception: ['oblivious', 'inattentive', 'of average senses', 'keen-eyed', 'sharp as a hawk'],
  wits: ['slow', 'a little slow', 'of average wits', 'quick-witted', 'razor-sharp'],
  intellect: ['dull', 'unschooled of mind', 'of average intellect', 'clever', 'brilliant'],
  willpower: ['weak-willed', 'easily swayed', 'of average resolve', 'determined', 'iron-willed'],
  presence: ['easily overlooked', 'unimposing', 'of average presence', 'imposing', 'commanding'],
  charisma: ['off-putting', 'awkward with people', 'of average charm', 'charming', 'captivating'],
};

/** A value in words relative to a race's average ("strong", "of average agility"). */
export function attributeWord(a: AttributeId, value: number, race: Race): string {
  const r = value / (race.attributes[a] ?? 10);
  const band = r < 0.6 ? 0 : r < 0.88 ? 1 : r < 1.12 ? 2 : r < 1.4 ? 3 : 4;
  return WORDS[a][band];
}

/** "strong for a human, weak for an orc": the same value against other races. */
export function compareRaces(a: AttributeId, value: number, ids = Object.keys(RACES)): { race: string; word: string }[] {
  return ids.map((id) => ({ race: RACES[id]!.name, word: attributeWord(a, value, RACES[id]!) }));
}

/** Potential is never shown, only hinted. */
export function potentialHint(a: AttributeId, body: Body): string | null {
  const { trained, potential } = body.attributes[a];
  const r = trained / Math.max(0.1, potential);
  const what: Record<AttributeId, string> = {
    strength: 'stronger', agility: 'quicker on your feet', dexterity: 'defter', endurance: 'hardier', perception: 'more watchful',
    wits: 'quicker of mind', intellect: 'more learned', willpower: 'more resolute', presence: 'more imposing', charisma: 'more winning',
  };
  if (r < 0.7) return `You feel you could be much ${what[a]}.`;
  if (r < 0.9) return `You feel there is more in you yet.`;
  if (r < 0.98) return null;
  return 'You feel close to your limit.';
}

/** Height in words for the race ("small for a dwarf"), plus the scale note when a body is far from normal. */
export function sizeWords(body: Body, p: Profile): string {
  const avg = body.sex === 'other' ? (p.race.heightCm.female + p.race.heightCm.male) / 2 : p.race.heightCm[body.sex];
  const r = p.heightCm / avg;
  if (r < 0.3) return `tiny, ${formatLength(p.heightCm)} tall`;
  if (r > 3) return `gigantic, ${formatLength(p.heightCm)} tall`;
  const w = r < 0.9 ? 'short' : r < 0.96 ? 'a little short' : r <= 1.04 ? 'of average height' : r <= 1.1 ? 'tall' : 'very tall';
  return `${w} for ${article(p.race.name)} ${p.race.name}`;
}

export function article(word: string): string {
  return /^[aeiou]/i.test(word) ? 'an' : 'a';
}

export function formatLength(cm: number): string {
  if (cm < 1) return `${Math.round(cm * 10)} mm`;
  if (cm < 200) return `${Math.round(cm)} cm`;
  return `${(cm / 100).toFixed(cm < 1000 ? 1 : 0)} m`;
}

export function formatMass(kg: number): string {
  if (kg < 0.001) return `${Math.round(kg * 1_000_000)} mg`;
  if (kg < 1) return `${Math.round(kg * 1000)} g`;
  if (kg < 1000) return `${kg < 10 ? kg.toFixed(1) : Math.round(kg)} kg`;
  return `${(kg / 1000).toFixed(1)} t`;
}

/** True for a wound that sits on a limb that can be lost. */
export function isLimb(part: string): boolean {
  return WOUNDS.limbs.includes(part);
}

/** The world's player body, typed for callers that only have a World. */
export function playerBody(world: Readonly<World>): Body {
  return world.body;
}
