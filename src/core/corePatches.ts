import { z } from 'zod';
import { JsonSchema } from './json';
import type { PatchDefinition } from './patch';
import { PatchRegistry } from './patch';

/** Upper bound for one clock advance (30 days). Duration clamp tables per action come in Phase 1. */
export const MAX_CLOCK_ADVANCE_SECONDS = 30 * 24 * 3600;

export const clockAdvance: PatchDefinition<{ seconds: number }> = {
  type: 'clock.advance',
  payload: z.object({ seconds: z.number().int().nonnegative() }),
  validate: (_world, p) => (p.seconds > MAX_CLOCK_ADVANCE_SECONDS ? `Clock advance of ${p.seconds}s exceeds the clamp` : null),
  apply: (draft, p) => {
    draft.clock.seconds += p.seconds;
  },
};

export const flagSet: PatchDefinition<{ key: string; value: z.infer<typeof JsonSchema> }> = {
  type: 'flag.set',
  payload: z.object({ key: z.string().min(1), value: JsonSchema }),
  apply: (draft, p) => {
    draft.flags[p.key] = p.value;
  },
};

export const flagUnset: PatchDefinition<{ key: string }> = {
  type: 'flag.unset',
  payload: z.object({ key: z.string().min(1) }),
  apply: (draft, p) => {
    delete draft.flags[p.key];
  },
};

export function createCoreRegistry(): PatchRegistry {
  return new PatchRegistry().register(clockAdvance).register(flagSet).register(flagUnset);
}
