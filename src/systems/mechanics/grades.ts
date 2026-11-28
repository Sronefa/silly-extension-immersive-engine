/**
 * The five outcome grades every mechanic ends in (action checks, mini games, social games, combat exchanges).
 * The engine decides the grade; the narrator only writes it.
 */
export const GRADES = ['disaster', 'failure', 'partial', 'success', 'triumph'] as const;
export type Grade = (typeof GRADES)[number];

export function gradeIndex(g: Grade): number {
  return GRADES.indexOf(g);
}

export function isSuccess(g: Grade): boolean {
  return gradeIndex(g) >= gradeIndex('partial');
}

/** What each grade means for the narrator, in one line. */
export const GRADE_MEANING: Record<Grade, string> = {
  disaster: 'it goes badly wrong: it fails AND something worse happens (an injury, a broken tool, being noticed, a real cost)',
  failure: 'it fails, with no lasting harm beyond the lost time or chance',
  partial: 'it only partly works, or works at a cost (slower, louder, a scrape, a worse deal)',
  success: 'it works as intended',
  triumph: 'it works brilliantly, with a small extra benefit',
};

/** How a grade reads for the player. */
export const GRADE_WORD: Record<Grade, string> = {
  disaster: 'a disaster',
  failure: 'a failure',
  partial: 'a partial success',
  success: 'a success',
  triumph: 'a triumph',
};

/**
 * Grade from a margin in "standard deviations" (roll minus need). The bands are fixed so every mechanic grades
 * alike: a clear miss fails, a near miss is partial, a clear success succeeds, an outstanding one triumphs.
 */
export function gradeFromMargin(margin: number): Grade {
  if (margin <= -1.6) return 'disaster';
  if (margin <= -0.35) return 'failure';
  if (margin < 0.15) return 'partial';
  if (margin < 1.5) return 'success';
  return 'triumph';
}

/** Odds in words, from a chance of at least partial success (0..1). Numbers stay behind a toggle. */
export function oddsWord(chance: number): string {
  if (chance < 0.05) return 'next to impossible';
  if (chance < 0.2) return 'a long shot';
  if (chance < 0.4) return 'unlikely';
  if (chance < 0.6) return 'a fair chance';
  if (chance < 0.8) return 'likely';
  if (chance < 0.95) return 'very likely';
  return 'almost certain';
}

/** Standard normal CDF (Abramowitz-Stegun), for turning ratings into chances. */
export function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

/** A roughly normal roll (mean 0, sd 1) from a uniform source: the sum of three uniforms, rescaled. */
export function normalRoll(next: () => number): number {
  return (next() + next() + next() - 1.5) * 2;
}
