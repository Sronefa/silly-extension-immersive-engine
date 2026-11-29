import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import { AreaSchema, CustomsSchema, MARK_KINDS, OutbreakSchema, PlaceMarkSchema } from './schema';
import type { Area, Customs, MarkKind, Outbreak, PlaceMark } from './schema';

/** Patch types for the living world. */

const Id = z.string().min(1).max(80);
const DAY = 86400;

export const livingArea: PatchDefinition<Area> = {
  type: 'living.area',
  payload: AreaSchema,
  validate: (w, p) => (w.places[p.placeId] ? null : `Unknown place ${p.placeId}`),
  apply: (d, p) => {
    d.living.areas[p.placeId] = p;
  },
};

/** Hunters, trappers or fishers took animals here (a share of what the land carries). */
export const livingHunt: PatchDefinition<{ placeId: string; species: string; share: number }> = {
  type: 'living.hunt',
  payload: z.object({ placeId: Id, species: z.string().min(1).max(30), share: z.number().min(0).max(1) }),
  validate: (w, p) => (w.living.areas[p.placeId]?.species[p.species] ? null : `No ${p.species} on record there`),
  apply: (d, p) => {
    const s = d.living.areas[p.placeId]!.species[p.species]!;
    s.n = Math.max(0, Math.round((s.n - p.share) * 10000) / 10000);
    s.hunted = Math.min(2, Math.round((s.hunted + p.share) * 10000) / 10000);
  },
};

/** Vermin cleared (cats, ratcatchers, a clean granary) or let grow. */
export const livingPests: PatchDefinition<{ placeId: string; pests: number }> = {
  type: 'living.pests',
  payload: z.object({ placeId: Id, pests: z.number().min(0).max(1) }),
  validate: (w, p) => (w.living.areas[p.placeId] ? null : `No area on record for ${p.placeId}`),
  apply: (d, p) => {
    d.living.areas[p.placeId]!.pests = p.pests;
  },
};

export const livingMark: PatchDefinition<Omit<PlaceMark, 'id' | 'at'>> = {
  type: 'living.mark',
  payload: PlaceMarkSchema.omit({ id: true, at: true }),
  validate: (w, p) => (w.places[p.placeId] ? null : `Unknown place ${p.placeId}`),
  apply: (d, p) => {
    if (d.living.marks.some((m) => m.placeId === p.placeId && m.text.toLowerCase() === p.text.toLowerCase())) return;
    d.living.seq++;
    d.living.marks.push({ ...p, id: `m${d.living.seq}`, at: d.clock.seconds });
    if (d.living.marks.length > 150) {
      const i = d.living.marks.findIndex((m) => m.until !== null && m.until <= d.clock.seconds);
      d.living.marks.splice(i >= 0 ? i : 0, 1);
    }
  },
};

export const livingMarkUpdate: PatchDefinition<{ id: string; changes: Partial<PlaceMark> }> = {
  type: 'living.mark.update',
  payload: z.object({ id: Id, changes: PlaceMarkSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.living.marks.some((m) => m.id === p.id) ? null : `Unknown mark ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.living.marks.find((m) => m.id === p.id)!, p.changes);
  },
};

/** Damage that has been mended becomes a change ("rebuilt after the fire"); faded stains are gone. */
export const livingMarksSettle: PatchDefinition<{ at: number }> = {
  type: 'living.marks.settle',
  payload: z.object({ at: z.number().int().nonnegative() }),
  apply: (d, p) => {
    const keep: PlaceMark[] = [];
    for (const m of d.living.marks) {
      if (m.until === null || m.until > p.at) keep.push(m);
      else if (m.kind === 'damage') keep.push({ ...m, kind: 'change', text: `Rebuilt after: ${m.text}`.slice(0, 300), until: p.at + 365 * DAY });
    }
    d.living.marks = keep;
  },
};

export const livingOutbreak: PatchDefinition<Outbreak> = {
  type: 'living.outbreak',
  payload: OutbreakSchema,
  apply: (d, p) => {
    d.living.outbreaks = [...d.living.outbreaks.filter((o) => o.id !== p.id), p].slice(-20);
  },
};

export const livingCustoms: PatchDefinition<{ key: string; customs: Customs }> = {
  type: 'living.customs',
  payload: z.object({ key: Id, customs: CustomsSchema }),
  apply: (d, p) => {
    d.living.customs[p.key] = p.customs;
  },
};

export const livingBroken: PatchDefinition<{ placeId: string | null; text: string }> = {
  type: 'living.broken',
  payload: z.object({ placeId: Id.nullable(), text: z.string().min(1).max(300) }),
  apply: (d, p) => {
    d.living.broken = [...d.living.broken, { at: d.clock.seconds, placeId: p.placeId, text: p.text, told: false }].slice(-20);
  },
};

export const livingBrokenTold: PatchDefinition<Record<string, never>> = {
  type: 'living.broken.told',
  payload: z.object({}) as unknown as z.ZodType<Record<string, never>>,
  apply: (d) => {
    for (const b of d.living.broken) b.told = true;
  },
};

export const livingDay: PatchDefinition<{ day: number }> = {
  type: 'living.day',
  payload: z.object({ day: z.number().int().nonnegative() }),
  apply: (d, p) => {
    d.living.lastDay = Math.max(d.living.lastDay, p.day);
    d.living.outbreaks = d.living.outbreaks.filter((o) => o.until > d.clock.seconds - 60 * DAY);
  },
};

export const MARK_KIND_LIST: readonly MarkKind[] = MARK_KINDS;

export const LIVING_PATCHES = [livingArea, livingHunt, livingPests, livingMark, livingMarkUpdate, livingMarksSettle, livingOutbreak, livingCustoms, livingBroken, livingBrokenTold, livingDay];
