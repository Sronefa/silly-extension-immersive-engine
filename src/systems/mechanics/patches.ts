import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import { OutcomeSchema } from './schema';

/** Record an outcome the engine decided, so the narrator hears it and Backstage shows it. */
export const outcomeRecord: PatchDefinition<z.infer<typeof OutcomeSchema>> = {
  type: 'mechanics.outcome',
  payload: OutcomeSchema,
  apply: (d, p) => {
    d.mechanics.outcomes.push(p);
    if (d.mechanics.outcomes.length > 20) d.mechanics.outcomes.splice(0, d.mechanics.outcomes.length - 20);
  },
};

const LockKey = z.string().min(1).max(160);

/** What the player learned about a lock (opened, scratched, remembered after a triumph). */
export const lockMemory: PatchDefinition<{ key: string; name: string; tier: number; pins: number; opened?: boolean; remembered?: boolean; scratched?: boolean }> = {
  type: 'mechanics.lock',
  payload: z.object({
    key: LockKey,
    name: z.string().max(300),
    tier: z.number().int().min(0).max(5),
    pins: z.number().int().min(1).max(6),
    opened: z.boolean().optional(),
    remembered: z.boolean().optional(),
    scratched: z.boolean().optional(),
  }),
  apply: (d, p) => {
    const l = (d.mechanics.locks[p.key] ??= { name: p.name, tier: p.tier, pins: p.pins, remembered: false, opened: 0, scratched: false });
    if (p.opened) l.opened++;
    if (p.remembered) l.remembered = true;
    if (p.scratched) l.scratched = true;
  },
};

export const MECHANICS_PATCHES = [outcomeRecord, lockMemory];
