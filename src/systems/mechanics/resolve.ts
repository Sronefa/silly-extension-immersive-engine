import type { RandomSource } from '../../core/rng';
import type { World } from '../../core/world';
import type { AttributeId } from '../body/schema';
import { ATTRIBUTES } from '../body/schema';
import { currentAttributes } from '../body/profile';
import { SKILLS } from '../body/packs';
import type { Difficulty } from '../body/skills';
import { skillTier } from '../body/skills';
import { access, restraints } from '../inventory/rules';
import type { Grade } from './grades';
import { gradeFromMargin, normalCdf, normalRoll, oddsWord } from './grades';

/**
 * Action resolution: one check for anything uncertain the player character tries (climb the wall, calm the
 * horse, spot the ambush). Skill tier and the CURRENT attribute (tired, cold, hurt...) decide most of it;
 * the body's state, restraints and the scene add modifiers. The engine rolls live and grades the result.
 */

export interface Modifier {
  /** Why, in words ("in the dark", "with a good rope"). */
  why: string;
  /** In rating points: +1 is a big help, -1 a big hindrance. */
  value: number;
}

export interface ActionCheck {
  /** Skill id from the skill pack, or null for a raw attribute test. */
  skill: string | null;
  /** The attribute that drives it; defaults to the skill's own. */
  attribute?: AttributeId;
  difficulty: Difficulty;
  modifiers?: Modifier[];
  /** Needs free, working hands (picking, stitching, sleight). */
  hands?: boolean;
  /** Needs sight (reading, aiming, spotting). */
  sight?: boolean;
  /** Opposed by someone: their rating replaces part of the difficulty. */
  opposed?: { label: string; rating: number };
}

export interface CheckResult {
  /** Why it cannot even be tried, or null. */
  impossible: string | null;
  /** Chance of at least a partial success, 0..1. */
  chance: number;
  /** Chance of a full success or better. */
  successChance: number;
  rating: number;
  need: number;
  roll: number;
  margin: number;
  grade: Grade;
  /** The factors that counted, in words, for the Backstage view and an Insight-gated hint. */
  factors: string[];
  odds: string;
}

const NEED: Record<Difficulty, number> = { trivial: -2, easy: -1, normal: 0, hard: 1.2, extreme: 3 };
/** Everyone starts slightly behind a "normal" task when untrained and average. */
const BASE = -0.5;

/** A tier plus the attribute's current value as one rating (also used by mini games and the social engine). */
export function rating(world: Readonly<World>, skill: string | null, attribute?: AttributeId): { value: number; factors: string[] } {
  const factors: string[] = [];
  const attr: AttributeId = attribute ?? (skill ? (SKILLS.skills[skill]?.attr as AttributeId | undefined) : undefined) ?? 'wits';
  const cur = currentAttributes(world.body, world.clock.seconds)[attr];
  let value = BASE;
  if (skill && SKILLS.skills[skill]) {
    const tier = skillTier(world.body, skill);
    value += tier * 0.55;
    factors.push(`${SKILLS.tiers[tier]?.name ?? 'Untrained'} at ${SKILLS.skills[skill]!.name.toLowerCase()}`);
  }
  value += (cur.value / 10 - 1) * 2.2;
  if (cur.reasons.length > 0) factors.push(`${attr} lowered (${cur.reasons.join(', ')})`);
  return { value, factors };
}

/** What would stand in the way before any roll: unconscious, bound hands, a blindfold. */
export function blockers(world: Readonly<World>, check: Pick<ActionCheck, 'hands' | 'sight'>): { impossible: string | null; modifiers: Modifier[] } {
  const status = world.body.status;
  if (status === 'dead') return { impossible: 'You are dead', modifiers: [] };
  if (status === 'unconscious') return { impossible: 'You are unconscious', modifiers: [] };
  if (status === 'asleep') return { impossible: 'You are asleep', modifiers: [] };
  const mods: Modifier[] = [];
  const r = restraints(world);
  if (check.hands) {
    if (r.wrists === 'behind') return { impossible: access(world).fine ?? 'Your hands are bound behind your back', modifiers: [] };
    if (r.wrists === 'front') mods.push({ why: 'wrists bound together', value: -1.2 });
  }
  if (check.sight && r.blind) mods.push({ why: 'blindfolded', value: -2 });
  return { impossible: null, modifiers: mods };
}

/** Resolve one check with a live roll. Pass a seeded source in tests. */
export function resolveCheck(world: Readonly<World>, check: ActionCheck, rng: RandomSource): CheckResult {
  const pre = blockers(world, check);
  const base = rating(world, check.skill, check.attribute);
  const mods = [...pre.modifiers, ...(check.modifiers ?? [])];
  const factors = [...base.factors, ...mods.map((m) => `${m.why} (${m.value > 0 ? 'helps' : 'hinders'})`)];
  const value = base.value + mods.reduce((s, m) => s + clampMod(m.value), 0);
  let need = NEED[check.difficulty];
  if (check.opposed) {
    need = (need + check.opposed.rating) / 2 + check.opposed.rating / 2;
    factors.push(`against ${check.opposed.label}`);
  }
  const chance = normalCdf(value - need + 0.35);
  const successChance = normalCdf(value - need - 0.15);
  if (pre.impossible) return { impossible: pre.impossible, chance: 0, successChance: 0, rating: value, need, roll: 0, margin: -9, grade: 'failure', factors, odds: 'impossible' };
  const roll = normalRoll(() => rng.next());
  const margin = roll + value - need;
  return { impossible: null, chance, successChance, rating: value, need, roll, margin, grade: gradeFromMargin(margin), factors, odds: oddsWord(chance) };
}

/** One modifier never swings a check by more than two points (the engine tones down wild claims). */
export function clampMod(v: number): number {
  return Math.max(-2, Math.min(2, Number.isFinite(v) ? v : 0));
}

export function isAttribute(s: string): s is AttributeId {
  return (ATTRIBUTES as readonly string[]).includes(s);
}
