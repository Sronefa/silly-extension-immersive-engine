import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import type { DirectorConfig, DirectorLog } from './schema';
import { BEAT_KINDS, DirectorConfigSchema, DirectorLogSchema, PRESET_CONFIG, THEMES } from './schema';

/** Patch types for the director. */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();
const DAY = 86400;

/** Change the director's settings mid-game. Picking a preset sets its numbers unless they are given too. */
export const directorConfig: PatchDefinition<{ changes: Partial<DirectorConfig> }> = {
  type: 'director.config',
  payload: z.object({ changes: DirectorConfigSchema.partial() }),
  apply: (d, p) => {
    const c = d.director.config;
    if (p.changes.preset && p.changes.preset !== c.preset) Object.assign(c, PRESET_CONFIG[p.changes.preset]);
    Object.assign(c, p.changes);
    d.director.budget = Math.min(d.director.budget, c.budgetMax);
  },
};

/** A tension the story set up (or stoked again). */
export const directorPressure: PatchDefinition<{ text: string; who: string; theme: (typeof THEMES)[number]; heat: number }> = {
  type: 'director.pressure',
  payload: z.object({ text: z.string().min(1).max(400), who: z.string().max(80), theme: z.enum(THEMES), heat: z.number().min(1).max(100) }),
  apply: (d, p) => {
    const dir = d.director;
    const same = dir.pressures.find((x) => x.text.toLowerCase() === p.text.toLowerCase() || (p.who && x.who.toLowerCase() === p.who.toLowerCase() && x.theme === p.theme));
    if (same) {
      same.heat = Math.min(100, same.heat + p.heat / 2);
      return;
    }
    dir.seq++;
    dir.pressures.push({ id: `sp${dir.seq}`, text: p.text, who: p.who, theme: p.theme, heat: p.heat, since: d.clock.seconds });
    if (dir.pressures.length > 30) {
      dir.pressures.sort((a, b) => b.heat - a.heat);
      dir.pressures.length = 30;
    }
  },
};

export const directorBeat: PatchDefinition<{ kind: (typeof BEAT_KINDS)[number]; text: string; cause: string[]; at: number; until: number; pressure: string; threadId: string | null; of: string | null; id?: string }> = {
  type: 'director.beat',
  payload: z.object({
    id: Id.optional(),
    kind: z.enum(BEAT_KINDS),
    text: z.string().min(1).max(400),
    cause: z.array(z.string().min(1).max(400)).min(1).max(8),
    at: Time,
    until: Time,
    pressure: z.string().max(80),
    threadId: Id.nullable(),
    of: Id.nullable(),
  }),
  validate: (_w, p) => (p.cause.length === 0 ? 'Nothing happens without a cause' : null),
  apply: (d, p) => {
    const dir = d.director;
    dir.seq++;
    dir.beats.push({ ...p, id: p.id ?? `b${dir.seq}`, told: false });
    if (dir.beats.length > 30) {
      const drop = dir.beats.findIndex((b) => b.told);
      dir.beats.splice(drop >= 0 ? drop : 0, 1);
    }
  },
};

export const directorTold: PatchDefinition<{ ids: string[] }> = {
  type: 'director.told',
  payload: z.object({ ids: z.array(Id).max(30) }),
  apply: (d, p) => {
    for (const b of d.director.beats) if (p.ids.includes(b.id)) b.told = true;
  },
};

export const directorLog: PatchDefinition<Omit<DirectorLog, 'at'>> = {
  type: 'director.log',
  payload: DirectorLogSchema.omit({ at: true }),
  apply: (d, p) => {
    d.director.log.push({ ...p, at: d.clock.seconds });
    if (d.director.log.length > 80) d.director.log.splice(0, d.director.log.length - 80);
  },
};

/** One lucky (or unlucky) break taken out of the coincidence budget. */
export const directorSpend: PatchDefinition<{ why: string }> = {
  type: 'director.spend',
  payload: z.object({ why: z.string().max(200) }),
  validate: (w) => (w.director.budget < 1 ? 'The coincidence budget is spent' : null),
  apply: (d) => {
    d.director.budget = Math.max(0, d.director.budget - 1);
    // The refill clock starts from the spend, so a break is never back sooner than the refill time.
    if (d.director.budget === d.director.config.budgetMax - 1) d.director.lastRefill = d.clock.seconds;
  },
};

/** The director weighed the world: when it looks again, and what it used. */
export const directorRan: PatchDefinition<{ nextRun: number; event?: boolean; used?: string; chance?: boolean }> = {
  type: 'director.ran',
  payload: z.object({ nextRun: Time, event: z.boolean().optional(), used: z.string().max(80).optional(), chance: z.boolean().optional() }),
  apply: (d, p) => {
    const dir = d.director;
    dir.nextRun = p.nextRun;
    if (p.event) dir.lastEvent = d.clock.seconds;
    if (p.used) dir.used[p.used] = d.clock.seconds;
    if (p.chance) dir.lastChance = d.clock.seconds;
    const keys = Object.keys(dir.used);
    if (keys.length > 60) for (const k of keys.sort((a, b) => dir.used[a]! - dir.used[b]!).slice(0, keys.length - 60)) delete dir.used[k];
  },
};

/** The daily housekeeping: the budget refills slowly, story tensions cool, old beats go. */
export const directorDay: PatchDefinition<{ at: number }> = {
  type: 'director.day',
  payload: z.object({ at: Time }),
  apply: (d, p) => {
    const dir = d.director;
    const c = dir.config;
    if (dir.budget >= c.budgetMax) dir.lastRefill = p.at;
    else if (p.at - dir.lastRefill >= c.refillDays * DAY) {
      dir.budget = Math.min(c.budgetMax, dir.budget + 1);
      dir.lastRefill = p.at;
    }
    for (const x of dir.pressures) x.heat = Math.round(x.heat * 0.94 * 10) / 10;
    dir.pressures = dir.pressures.filter((x) => x.heat >= 5);
    dir.beats = dir.beats.filter((b) => (b.told ? p.at - b.at < 10 * DAY : p.at <= b.until));
  },
};

export const DIRECTOR_PATCHES = [directorConfig, directorPressure, directorBeat, directorTold, directorLog, directorSpend, directorRan, directorDay];
