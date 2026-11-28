import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import { DraftSchema } from './schema';

/** Patch types of the character creator. */

/** The created character, locked into the world. Only the creator writes it, once per world. */
export const characterSet: PatchDefinition<{ draft: z.infer<typeof DraftSchema> }> = {
  type: 'character.set',
  payload: z.object({ draft: DraftSchema }),
  apply: (d, p) => {
    d.character = { created: true, createdAt: d.clock.seconds, draft: p.draft };
  },
};

/** Lasting marks on the body (brands, tattoos, old scars): the creator sets them; scars from wounds add to them. */
export const bodyMarksSet: PatchDefinition<{ marks: string[] }> = {
  type: 'body.marks.set',
  payload: z.object({ marks: z.array(z.string().min(1).max(300)).max(60) }),
  apply: (d, p) => {
    d.body.marks = [...p.marks];
  },
};

export const CREATOR_PATCHES = [characterSet, bodyMarksSet];
