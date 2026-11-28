import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import { CrimeSchema, CustodySchema, JurisdictionSchema, LegalStatusSchema, NoticeSchema, StolenSchema, VerdictSchema } from './schema';

/** Patch types for crime and law. */

const Id = z.string().min(1).max(80);

export const lawJurisdiction: PatchDefinition<z.infer<typeof JurisdictionSchema>> = {
  type: 'law.jurisdiction',
  payload: JurisdictionSchema,
  apply: (d, p) => {
    if (d.law.jurisdictions[p.id]) return;
    d.law.jurisdictions[p.id] = p;
  },
};

export const lawJurisdictionUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof JurisdictionSchema>> }> = {
  type: 'law.jurisdiction.update',
  payload: z.object({ id: Id, changes: JurisdictionSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.law.jurisdictions[p.id] ? null : `Unknown jurisdiction ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.law.jurisdictions[p.id]!, p.changes);
  },
};

const CrimeIn = CrimeSchema.omit({ id: true, at: true }).extend({ debtId: z.string().optional() });

/** A crime on record (ids are cr1, cr2...). */
export const lawCrime: PatchDefinition<z.infer<typeof CrimeIn>> = {
  type: 'law.crime',
  payload: CrimeIn,
  validate: (w, p) => (w.law.jurisdictions[p.jurisdiction] || w.places[p.jurisdiction] ? null : `Unknown jurisdiction ${p.jurisdiction}`),
  apply: (d, p) => {
    d.law.seq++;
    const { debtId: _debt, ...rest } = p;
    d.law.crimes[`cr${d.law.seq}`] = { ...rest, id: `cr${d.law.seq}`, at: d.clock.seconds };
    // Keep the record lean: drop the oldest closed crimes past 120.
    const ids = Object.keys(d.law.crimes);
    if (ids.length > 120) {
      for (const id of ids.filter((x) => d.law.crimes[x]!.state === 'dropped' || d.law.crimes[x]!.state === 'judged').slice(0, ids.length - 120)) delete d.law.crimes[id];
    }
  },
};

export const lawCrimeUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof CrimeSchema>> }> = {
  type: 'law.crime.update',
  payload: z.object({ id: Id, changes: CrimeSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.law.crimes[p.id] ? null : `Unknown crime ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.law.crimes[p.id]!, p.changes);
  },
};

export const lawHeat: PatchDefinition<{ jurisdiction: string; heat: number }> = {
  type: 'law.heat',
  payload: z.object({ jurisdiction: Id, heat: z.number().min(0).max(100) }),
  validate: (w, p) => (w.law.jurisdictions[p.jurisdiction] ? null : `Unknown jurisdiction ${p.jurisdiction}`),
  apply: (d, p) => {
    d.law.jurisdictions[p.jurisdiction]!.heat = p.heat;
  },
};

const NoticeIn = NoticeSchema.pick({ jurisdiction: true, culprit: true, crimes: true, description: true, bounty: true, origin: true }).extend({ id: Id.nullable() });

/** Put up (or add to) a wanted notice. */
export const lawNotice: PatchDefinition<z.infer<typeof NoticeIn>> = {
  type: 'law.notice',
  payload: NoticeIn,
  apply: (d, p) => {
    const old = p.id ? d.law.notices[p.id] : undefined;
    if (old) {
      Object.assign(old, { crimes: p.crimes, description: p.description, bounty: p.bounty });
      return;
    }
    d.law.seq++;
    const id = `wn${d.law.seq}`;
    d.law.notices[id] = { ...p, id, postedAt: d.clock.seconds, seen: false, imageId: null, active: true };
  },
};

export const lawNoticeUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof NoticeSchema>> }> = {
  type: 'law.notice.update',
  payload: z.object({ id: Id, changes: NoticeSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.law.notices[p.id] ? null : `Unknown notice ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.law.notices[p.id]!, p.changes);
  },
};

export const lawArrest: PatchDefinition<{ at: number; jurisdiction: string; text: string }> = {
  type: 'law.arrest',
  payload: z.object({ at: z.number().int().nonnegative(), jurisdiction: Id, text: z.string().max(400) }),
  apply: (d, p) => {
    d.law.arrest = p;
    // Being stopped by the watch tells the player they are wanted.
    for (const n of Object.values(d.law.notices)) if (n.active && n.culprit === 'player' && n.jurisdiction === p.jurisdiction) n.seen = true;
  },
};

export const lawArrestClear: PatchDefinition<Record<string, never>> = {
  type: 'law.arrest.clear',
  payload: z.object({}),
  apply: (d) => {
    d.law.arrest = null;
  },
};

export const lawCustody: PatchDefinition<{ custody: z.infer<typeof CustodySchema> | null }> = {
  type: 'law.custody',
  payload: z.object({ custody: CustodySchema.nullable() }),
  apply: (d, p) => {
    d.law.custody = p.custody;
  },
};

export const lawStatus: PatchDefinition<{ status: z.infer<typeof LegalStatusSchema>; set: boolean }> = {
  type: 'law.status',
  payload: z.object({ status: LegalStatusSchema, set: z.boolean() }),
  apply: (d, p) => {
    d.law.status = p.status;
    if (p.set) d.law.statusSet = true;
  },
};

export const lawVerdict: PatchDefinition<z.infer<typeof VerdictSchema>> = {
  type: 'law.verdict',
  payload: VerdictSchema,
  apply: (d, p) => {
    d.law.verdicts.push(p);
    if (d.law.verdicts.length > 40) d.law.verdicts.splice(0, d.law.verdicts.length - 40);
  },
};

export const lawExile: PatchDefinition<{ jurisdiction: string; until: number }> = {
  type: 'law.exile',
  payload: z.object({ jurisdiction: Id, until: z.number().int().nonnegative() }),
  validate: (w, p) => (w.law.jurisdictions[p.jurisdiction] ? null : `Unknown jurisdiction ${p.jurisdiction}`),
  apply: (d, p) => {
    d.law.jurisdictions[p.jurisdiction]!.exiledUntil = p.until;
  },
};

export const lawStolen: PatchDefinition<{ itemId: string; record: z.infer<typeof StolenSchema> | null }> = {
  type: 'law.stolen',
  payload: z.object({ itemId: Id, record: StolenSchema.nullable() }),
  apply: (d, p) => {
    if (p.record) d.law.stolen[p.itemId] = p.record;
    else delete d.law.stolen[p.itemId];
  },
};

/** The player learned that something is against the law here (or a local quirk). */
export const lawLearn: PatchDefinition<{ jurisdiction: string; offense?: string; quirk?: string }> = {
  type: 'law.learn',
  payload: z.object({ jurisdiction: Id, offense: z.string().max(40).optional(), quirk: z.string().max(160).optional() }),
  validate: (w, p) => (w.law.jurisdictions[p.jurisdiction] ? null : `Unknown jurisdiction ${p.jurisdiction}`),
  apply: (d, p) => {
    const j = d.law.jurisdictions[p.jurisdiction]!;
    if (p.offense && !j.known.includes(p.offense)) j.known = [...j.known, p.offense].slice(-40);
    if (p.quirk && !j.quirks.includes(p.quirk)) j.quirks = [...j.quirks, p.quirk].slice(-8);
  },
};

export const LAW_PATCHES = [lawJurisdiction, lawJurisdictionUpdate, lawCrime, lawCrimeUpdate, lawHeat, lawNotice, lawNoticeUpdate, lawArrest, lawArrestClear, lawCustody, lawStatus, lawVerdict, lawExile, lawStolen, lawLearn];
