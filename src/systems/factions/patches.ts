import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import { FactionSchema, NEWS_KINDS, StandingSchema } from './schema';

/** Patch types for factions and news. */

const Id = z.string().min(1).max(80);

export const factionAdd: PatchDefinition<z.infer<typeof FactionSchema>> = {
  type: 'faction.add',
  payload: FactionSchema,
  apply: (d, p) => {
    if (d.factions.list[p.id]) return;
    d.factions.list[p.id] = p;
  },
};

export const factionUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof FactionSchema>> }> = {
  type: 'faction.update',
  payload: z.object({ id: Id, changes: FactionSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.factions.list[p.id] ? null : `Unknown faction ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.factions.list[p.id]!, p.changes);
  },
};

/** Relations move both ways (a war is always mutual). */
export const factionRelation: PatchDefinition<{ a: string; b: string; delta: number; war?: boolean }> = {
  type: 'faction.relation',
  payload: z.object({ a: Id, b: Id, delta: z.number().min(-200).max(200), war: z.boolean().optional() }),
  validate: (w, p) => (!w.factions.list[p.a] || !w.factions.list[p.b] ? 'Unknown faction' : p.a === p.b ? 'A faction has no relation with itself' : null),
  apply: (d, p) => {
    for (const [x, y] of [
      [p.a, p.b],
      [p.b, p.a],
    ] as const) {
      const f = d.factions.list[x]!;
      const r = (f.relations[y] ??= { stance: 0, war: false, since: d.clock.seconds });
      r.stance = Math.max(-100, Math.min(100, Math.round(r.stance + p.delta)));
      if (p.war !== undefined && p.war !== r.war) {
        r.war = p.war;
        r.since = d.clock.seconds;
      }
    }
  },
};

/** A new leader (named), or the old one died and the heir takes over. */
export const factionLeader: PatchDefinition<{ id: string; died?: boolean; name?: string; npcId?: string | null; heir?: string }> = {
  type: 'faction.leader',
  payload: z.object({ id: Id, died: z.boolean().optional(), name: z.string().max(80).optional(), npcId: Id.nullable().optional(), heir: z.string().max(80).optional() }),
  validate: (w, p) => (w.factions.list[p.id] ? null : `Unknown faction ${p.id}`),
  apply: (d, p) => {
    const f = d.factions.list[p.id]!;
    if (p.died) {
      f.leader = { npcId: null, name: f.heir || '' };
      f.heir = '';
    }
    if (p.name !== undefined) f.leader = { npcId: p.npcId ?? null, name: p.name };
    if (p.heir !== undefined) f.heir = p.heir;
  },
};

export const factionStanding: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof StandingSchema>> }> = {
  type: 'faction.standing',
  payload: z.object({ id: Id, changes: StandingSchema.partial() }),
  validate: (w, p) => (w.factions.list[p.id] ? null : `Unknown faction ${p.id}`),
  apply: (d, p) => {
    const s = (d.factions.standing[p.id] ??= { standing: 0, member: false, rank: '', duties: [], since: d.clock.seconds, levied: false });
    Object.assign(s, p.changes);
    s.standing = Math.max(-100, Math.min(100, s.standing));
  },
};

export const newsAdd: PatchDefinition<{ kind: (typeof NEWS_KINDS)[number]; text: string; origin: { x: number; y: number } | null; play: boolean }> = {
  type: 'news.add',
  payload: z.object({ kind: z.enum(NEWS_KINDS), text: z.string().min(1).max(400), origin: z.object({ x: z.number(), y: z.number() }).nullable(), play: z.boolean() }),
  apply: (d, p) => {
    d.news.seq++;
    d.news.items.push({ ...p, id: `n${d.news.seq}`, at: d.clock.seconds, told: false });
    if (d.news.items.length > 80) {
      const drop = d.news.items.findIndex((n) => n.told);
      d.news.items.splice(drop >= 0 ? drop : 0, 1);
    }
  },
};

export const newsTold: PatchDefinition<{ ids: string[] }> = {
  type: 'news.told',
  payload: z.object({ ids: z.array(Id).max(80) }),
  apply: (d, p) => {
    for (const n of d.news.items) if (p.ids.includes(n.id)) n.told = true;
  },
};

export const FACTION_PATCHES = [factionAdd, factionUpdate, factionRelation, factionLeader, factionStanding, newsAdd, newsTold];
