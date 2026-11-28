import table from '../../../packs/core/durations.json';

export interface DurationRule {
  label: string;
  /** Minutes. */
  min: number;
  max: number;
  typical: number;
}

const { _about: _ignored, ...rules } = table as Record<string, DurationRule | string>;

export const DURATION_RULES = rules as Record<string, DurationRule>;
export const ACTIVITIES = Object.keys(DURATION_RULES);

export function normalizeActivity(raw: unknown): string {
  const a = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (a in DURATION_RULES) return a;
  // Common synonyms weak models produce.
  const alias: Record<string, string> = {
    conversation: 'talk', dialogue: 'talk', speaking: 'talk', chat: 'talk',
    combat: 'fight', battle: 'fight', eat: 'meal', eating: 'meal', dinner: 'meal', lunch: 'meal', breakfast: 'meal',
    walking: 'walk', move: 'walk', movement: 'walk', journey: 'travel', ride: 'travel',
    explore: 'search', exploring: 'search', investigate: 'search', shop: 'trade', shopping: 'trade', haggle: 'trade',
    bath: 'wash', bathe: 'wash', dress: 'wash', nap: 'rest', relax: 'rest', study: 'read', pray: 'ritual',
  };
  return alias[a] ?? 'other';
}

export interface ClampResult {
  activity: string;
  /** Seconds the engine will actually advance. */
  seconds: number;
  /** True when the estimate was outside the rule and got moved. */
  clamped: boolean;
}

/**
 * Turn a model's time estimate into the seconds the clock moves. A missing or broken estimate uses the
 * activity's typical value; anything else is clamped to the activity's [min, max] range.
 */
export function clampDuration(activityRaw: unknown, minutes: unknown): ClampResult {
  const activity = normalizeActivity(activityRaw);
  const rule = DURATION_RULES[activity] ?? DURATION_RULES.other!;
  const m = typeof minutes === 'number' ? minutes : Number(minutes);
  if (!Number.isFinite(m) || m <= 0) return { activity, seconds: Math.round(rule.typical * 60), clamped: false };
  const c = Math.min(rule.max, Math.max(rule.min, m));
  return { activity, seconds: Math.round(c * 60), clamped: c !== m };
}
