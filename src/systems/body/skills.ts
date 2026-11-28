import { SKILLS, tierIndex } from './packs';
import type { Body } from './schema';

export const DIFFICULTIES = ['trivial', 'easy', 'normal', 'hard', 'extreme'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

const BASE: Record<Difficulty, number> = { trivial: 0.2, easy: 1, normal: 3, hard: 6, extreme: 10 };
/** The tier a task of this difficulty still teaches well. */
const TEACHES_UP_TO: Record<Difficulty, number> = { trivial: 1, easy: 2, normal: 3, hard: 5, extreme: 6 };

/**
 * Learning by doing: harder tasks teach more, easy tasks stop teaching once you are past them, failure still
 * teaches a little, a teacher doubles it, and the skill's attribute speeds it up.
 */
export function xpGain(body: Body, skill: string, difficulty: Difficulty, success: boolean, teacher: boolean): number {
  const xp = body.skills[skill]?.xp ?? 0;
  const tier = tierIndex(xp);
  const attr = SKILLS.skills[skill]?.attr;
  const learn = attr ? Math.sqrt(Math.max(0.2, body.attributes[attr].trained / 10)) : 1;
  const gap = tier > TEACHES_UP_TO[difficulty] ? 0.15 : 1;
  return BASE[difficulty] * gap * (success ? 1 : 0.6) * (teacher ? 2 : 1) * learn;
}

export function skillTier(body: Body, skill: string): number {
  return tierIndex(body.skills[skill]?.xp ?? 0);
}

export function normalizeDifficulty(raw: unknown): Difficulty {
  const s = String(raw ?? '').toLowerCase().trim();
  if ((DIFFICULTIES as readonly string[]).includes(s)) return s as Difficulty;
  if (/very hard|extreme|impossible|master/.test(s)) return 'extreme';
  if (/hard|difficult|tough/.test(s)) return 'hard';
  if (/easy|simple/.test(s)) return 'easy';
  if (/trivial/.test(s)) return 'trivial';
  return 'normal';
}
