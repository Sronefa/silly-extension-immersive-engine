import { z } from 'zod';

/**
 * The director (W4). It never spawns anything from nothing: every event it lets happen has a cause chain in the
 * world (a debt, a grudge, a war, a shortage, a stalled thread, a tension the story set up). It keeps those pressure
 * points, scores what could plausibly come of them (plausibility, relevance, pacing, theme weights, novelty) and only
 * nudges which happens and when. Quiet days are allowed. Lucky breaks come out of a strict coincidence budget, and a
 * rare plausible last chance (before a death) is paid from the same budget. No difficulty scaling, ever.
 * Everything it does goes in a log with the cause chain, shown in Backstage behind a spoiler guard.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();
const Text = z.string().max(400);

export const PRESETS = ['chronicler', 'saga', 'cruel', 'wild'] as const;
export type Preset = (typeof PRESETS)[number];

export const THEMES = ['danger', 'intrigue', 'hardship', 'romance', 'mystery', 'faith', 'war', 'crime', 'fortune', 'kin'] as const;
export type Theme = (typeof THEMES)[number];

export const DirectorConfigSchema = z.object({
  preset: z.enum(PRESETS),
  /** 0 a quiet chronicle .. 1 something every day. */
  frequency: z.number().min(0).max(1),
  /** 0 gentle .. 1 grim: how dark the director lets things get. */
  darkness: z.number().min(0).max(1),
  /** Chance a big event sends signs ahead (never always: some things hit without warning). */
  foreshadow: z.number().min(0).max(0.95),
  /** Theme -> weight 0 (never) .. 2 (more of it); 1 = as the world gives it. */
  themes: z.partialRecord(z.enum(THEMES), z.number().min(0).max(2)),
  /** Lean on the player's own goals and threads over the rest of the world. */
  followGoals: z.boolean(),
  /** Things the director must never bring in (words or topics). */
  neverTouch: z.array(z.string().min(1).max(60)).max(20),
  /** Free-text direction from the player ("a slow-burn intrigue at court"). */
  direction: z.string().max(600),
  /** Coincidence budget: how many lucky (or unlucky) breaks it may hold, and how fast one comes back. */
  budgetMax: z.number().int().min(0).max(5),
  refillDays: z.number().min(1).max(365),
});
export type DirectorConfig = z.infer<typeof DirectorConfigSchema>;

export const PRESSURE_KINDS = ['debt', 'wanted', 'war', 'shortage', 'grudge', 'promise', 'thread', 'stalled', 'deadline', 'faction', 'secret', 'danger', 'story', 'life'] as const;
export type PressureKind = (typeof PRESSURE_KINDS)[number];

/** A tension the story set up that the world itself does not track (a slaver crew asking about strangers). */
export const StoryPressureSchema = z.object({
  id: Id,
  text: Text.min(1),
  /** Who is behind it, if anyone (a name). */
  who: z.string().max(80),
  theme: z.enum(THEMES),
  /** 0..100: cools by itself over the weeks unless the story stokes it again. */
  heat: z.number().min(0).max(100),
  since: Time,
});
export type StoryPressure = z.infer<typeof StoryPressureSchema>;

export const BEAT_KINDS = ['sign', 'event', 'nudge', 'chance'] as const;
export type BeatKind = (typeof BEAT_KINDS)[number];

/** Something the director lets happen, waiting to be told to the narrator. */
export const BeatSchema = z.object({
  id: Id,
  kind: z.enum(BEAT_KINDS),
  text: Text.min(1),
  /** Why it can happen, step by step, from the world. */
  cause: z.array(Text.min(1)).min(1).max(8),
  /** Not before this time. */
  at: Time,
  /** Too late after this (a sign that missed its moment is dropped). */
  until: Time,
  told: z.boolean(),
  /** The pressure point it came from. */
  pressure: z.string().max(80),
  threadId: Id.nullable(),
  /** The event a sign foreshadows. */
  of: Id.nullable(),
});
export type Beat = z.infer<typeof BeatSchema>;

export const LOG_KINDS = ['event', 'sign', 'nudge', 'chance', 'quiet', 'refused', 'budget'] as const;

export const DirectorLogSchema = z.object({
  at: Time,
  kind: z.enum(LOG_KINDS),
  text: Text,
  cause: z.array(Text).max(8),
  /** Score of the pick and how many candidates it was chosen from. */
  score: z.number().nullable(),
  from: z.number().int().min(0).max(99),
});
export type DirectorLog = z.infer<typeof DirectorLogSchema>;

export const DirectorSchema = z.object({
  config: DirectorConfigSchema,
  budget: z.number().min(0).max(5),
  lastRefill: Time,
  pressures: z.array(StoryPressureSchema).max(30),
  beats: z.array(BeatSchema).max(30),
  log: z.array(DirectorLogSchema).max(80),
  /** Last time an event (not a sign) was let through; drives pacing. */
  lastEvent: Time,
  /** When it next weighs what could happen. */
  nextRun: Time,
  /** Pressure id -> last time something came of it (novelty). */
  used: z.record(z.string(), Time),
  /** Last time a last chance was given. */
  lastChance: Time.nullable(),
  seq: z.number().int().nonnegative(),
});
export type Director = z.infer<typeof DirectorSchema>;

/** The four presets: a realistic chronicle by default. */
export const PRESET_CONFIG: Record<Preset, Omit<DirectorConfig, 'preset' | 'themes' | 'followGoals' | 'neverTouch' | 'direction'>> = {
  chronicler: { frequency: 0.35, darkness: 0.45, foreshadow: 0.6, budgetMax: 1, refillDays: 21 },
  saga: { frequency: 0.55, darkness: 0.5, foreshadow: 0.7, budgetMax: 2, refillDays: 14 },
  cruel: { frequency: 0.5, darkness: 0.9, foreshadow: 0.35, budgetMax: 1, refillDays: 30 },
  wild: { frequency: 0.8, darkness: 0.6, foreshadow: 0.5, budgetMax: 3, refillDays: 7 },
};

export function presetConfig(preset: Preset, keep?: Partial<DirectorConfig>): DirectorConfig {
  return { preset, ...PRESET_CONFIG[preset], themes: keep?.themes ?? {}, followGoals: keep?.followGoals ?? true, neverTouch: keep?.neverTouch ?? [], direction: keep?.direction ?? '' };
}

export function defaultDirector(now: number): Director {
  const config = presetConfig('chronicler');
  return { config, budget: config.budgetMax, lastRefill: now, pressures: [], beats: [], log: [], lastEvent: now, nextRun: now + 6 * 3600, used: {}, lastChance: null, seq: 0 };
}
