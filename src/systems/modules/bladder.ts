import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import { profile } from '../body/profile';
import { worn } from '../inventory/rules';
import type { TrackerModule } from '../tracker/framework';
import { playerRef } from '../time';

/**
 * Bladder and bowels: the reference optional module (off by default). It shows the whole optional-module
 * contract: its own state in world.tracker.modules, clock hooks, extraction fields, a relevance gate, prompt
 * lines and HUD words. Turn it on in the Fields sheet.
 */

export const BladderStateSchema = z.object({
  /** 0 empty .. 100 cannot hold it. */
  bladder: z.number().min(0).max(100),
  bowels: z.number().min(0).max(100),
  /** body.needs.intakeL already counted. */
  intakeSeen: z.number().min(0),
  /** Water drunk but not yet through the kidneys, liters. */
  pendingL: z.number().min(0),
  lastUpdate: z.number().int().nonnegative(),
});
export type BladderState = z.infer<typeof BladderStateSchema>;

export const BLADDER = 'bladder';

export function bladderState(world: Readonly<World>): BladderState {
  const raw = world.tracker.modules[BLADDER]?.state;
  const r = BladderStateSchema.safeParse(raw);
  return r.success ? r.data : { bladder: 20, bowels: 20, intakeSeen: world.body.needs.intakeL, pendingL: 0, lastUpdate: world.clock.seconds };
}

function write(d: World, s: BladderState): void {
  const m = (d.tracker.modules[BLADDER] ??= { enabled: true, state: null });
  m.state = s;
}

/** Advance the bladder to `until`: baseline urine plus what was drunk, about 0.6 L holds; bowels fill over a day. */
export const bladderElapse: PatchDefinition<{ until: number }> = {
  type: 'bladder.elapse',
  payload: z.object({ until: z.number().int().nonnegative() }),
  apply: (d, p) => {
    const s = bladderState(d);
    const end = Math.min(p.until, d.clock.seconds);
    const h = Math.max(0, end - s.lastUpdate) / 3600;
    const prof = profile(d.body, end);
    const capacity = 0.6 * prof.metabolic;
    const drunk = Math.max(0, d.body.needs.intakeL - s.intakeSeen);
    s.pendingL += drunk;
    s.intakeSeen = d.body.needs.intakeL;
    const through = Math.min(s.pendingL, s.pendingL * (1 - 0.5 ** (h / 1.2)));
    s.pendingL -= through;
    const asleep = d.body.status !== 'awake';
    const base = (asleep ? 0.03 : 0.05) * prof.metabolic * h;
    s.bladder = Math.min(100, s.bladder + ((base + through * 0.7) / capacity) * 100);
    s.bowels = Math.min(100, s.bowels + (100 / 26) * h);
    s.lastUpdate = Math.max(s.lastUpdate, end);
    // An accident at the limit: relief, but wet clothes and a blow to the nerves.
    if (s.bladder >= 100 || s.bowels >= 100) {
      if (s.bladder >= 100) s.bladder = 5;
      if (s.bowels >= 100) s.bowels = 5;
      for (const i of worn(d)) if (i.garment?.slots.some((x) => x === 'hips' || x === 'legs')) i.state.wet = Math.max(i.state.wet, 70);
      d.body.needs.dirt = Math.min(100, d.body.needs.dirt + 25);
      d.body.needs.stress = Math.min(100, d.body.needs.stress + 30);
      d.flags['bladder.accident'] = end;
    }
    write(d, s);
  },
};

export const bladderRelieve: PatchDefinition<{ bladder: boolean; bowels: boolean }> = {
  type: 'bladder.relieve',
  payload: z.object({ bladder: z.boolean(), bowels: z.boolean() }),
  apply: (d, p) => {
    const s = bladderState(d);
    if (p.bladder) s.bladder = 0;
    if (p.bowels) s.bowels = 0;
    write(d, s);
  },
};

function word(v: number): string {
  return v < 50 ? '' : v < 70 ? 'needs to relieve themselves' : v < 88 ? 'urgently needs to relieve themselves' : 'about to wet themselves';
}

export const bladderModule: TrackerModule = {
  id: BLADDER,
  label: 'Bladder and bowels',
  about: 'Tracks the need to relieve yourself, with accidents when you cannot.',
  optional: true,
  keywords: ['piss', 'pee', 'urinat', 'privy', 'latrine', 'chamber pot', 'toilet', 'relieve', 'bladder', 'bowel'],
  ask: {
    instructions: "Does the player character relieve themselves, look for a place to do it, or hold it in?",
    true: 'Using a privy, a bush, a pot; asking where to go; squirming to hold it; an accident.',
    false: 'Nothing about relieving oneself; drinking or eating alone does not count.',
  },
  defaultState: (w) => bladderState(w),
  relevance: (w) => Math.max(bladderState(w).bladder, bladderState(w).bowels) / 100 + 0.05,
  patches: [bladderElapse, bladderRelieve],
  tickers: [{ id: BLADDER, lod: 'region', run: (w, at) => (w.tracker.modules[BLADDER]?.enabled ? [{ type: 'bladder.elapse', payload: { until: at } }] : []) }],
  settle: (w) => (bladderState(w).lastUpdate < w.clock.seconds ? [{ type: 'bladder.elapse', payload: { until: w.clock.seconds } }] : []),
  delta: {
    shape: {
      relieved: z
        .object({ bladder: z.boolean().default(false), bowels: z.boolean().default(false) })
        .nullable()
        .default(null)
        .describe('Did the player relieve themselves in this exchange? null if not'),
    },
    instructions: ['- relieved: only when the player actually relieved themselves.'],
    after: (_w, d) => {
      const r = d.relieved as { bladder?: boolean; bowels?: boolean } | null | undefined;
      return r && (r.bladder || r.bowels) ? [{ type: 'bladder.relieve', payload: { bladder: Boolean(r.bladder), bowels: Boolean(r.bowels) } }] : [];
    },
  },
  prompt(world) {
    const s = bladderState(world);
    const who = playerRef(world);
    const w = word(Math.max(s.bladder, s.bowels));
    return w ? [`${who} ${w}.`] : [];
  },
  hudWords(world) {
    const v = Math.max(bladderState(world).bladder, bladderState(world).bowels);
    return v >= 70 ? [{ word: v >= 88 ? 'Desperate to go' : 'Needs to go', urgency: v >= 88 ? 80 : 45 }] : [];
  },
};
