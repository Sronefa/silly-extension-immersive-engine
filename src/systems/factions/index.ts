import { z } from 'zod';
import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import { realmOf } from '../economy/money';
import { newsReached } from '../law/engine';
import type { TrackerModule } from '../tracker/framework';
import { findNpc, findPlace, slug } from '../tracker/delta';
import { playerRef } from '../time';
import { ensureFactions, factionsTick, kindOf, standingWord } from './engine';
import { FACTION_PATCHES } from './patches';
import type { Faction, NewsItem } from './schema';
import { POWERS } from './schema';

export * from './schema';
export * from './engine';
export * from './patches';

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

export const FactionsDeltaShape = {
  factions: z
    .array(
      z.object({
        name: Str(120),
        kind: z.string().default('guild').describe('realm, city, guild, temple, house, gang, cult, order, company, god, monster, band'),
        seat: Str(120).nullable().default(null).describe('The town or realm it sits in, if said'),
        leader: Str(80).nullable().default(null),
        join: z.boolean().default(false).describe('The player joined or was sworn in'),
        leave: z.boolean().default(false).describe('The player left, was cast out, or betrayed them'),
        rank: Str(40).nullable().default(null),
        duty: Str(160).nullable().default(null).describe('A duty or task they gave the player'),
        founded: z.boolean().default(false).describe('The player founded it'),
        standing: z.coerce.number().default(0).describe('How this exchange changed how they see the player: -3 (made enemies) .. 3 (won them over); 0 = no change'),
        enemyOf: Str(120).nullable().default(null).describe('Another faction they are openly hostile to, if shown'),
      }),
    )
    .max(4)
    .nullable()
    .default(null)
    .describe('Factions (realms, guilds, temples, houses, gangs, cults, orders, gods...) that appear, or that the player deals with, in this exchange; else null'),
  conscripted: z.boolean().default(false).describe('Was the player pressed or levied into an army in this exchange?'),
};

export const FACTIONS_INSTRUCTIONS = ['- factions: only organised groups named or shown; join/leave/founded/standing only for what the player did.'];

function factionAfter(world: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const out: Patch[] = [];
  const at = world.clock.seconds;
  const list = { ...world.factions.list };
  const find = (name: string): Faction | undefined => {
    const n = name.trim().toLowerCase().replace(/^the\s+/, '');
    return Object.values(list).find((f) => f.name.toLowerCase().replace(/^the\s+/, '') === n);
  };
  for (const e of (raw.factions as { name: string; kind: string; seat: string | null; leader: string | null; join: boolean; leave: boolean; rank: string | null; duty: string | null; founded: boolean; standing: number; enemyOf: string | null }[] | null) ?? []) {
    if (!e.name) continue;
    let f = find(e.name);
    if (!f) {
      const seat = e.seat ? findPlace(world, e.seat) : undefined;
      const realm = seat ? realmOf(world, seat.id) : null;
      const kind = kindOf(e.kind);
      // A realm named after a place already on record is that realm's own faction.
      if ((kind === 'realm' || kind === 'city') && realm && list[`f-${realm}`]) f = list[`f-${realm}`];
      else {
        f = {
          id: `f-${slug(e.name)}`,
          name: e.name,
          kind,
          seat: seat?.id ?? null,
          leader: { npcId: null, name: '' },
          heir: '',
          power: Object.fromEntries(POWERS.map((p) => [p, e.founded ? 5 : 30])) as Faction['power'],
          values: [],
          face: '',
          secret: '',
          jurisdiction: kind === 'realm' || kind === 'city' ? (realm ?? null) : null,
          relations: {},
          plans: [],
          members: [],
          ranks: [],
          playerFounded: e.founded,
          known: 'known',
          lastTick: at,
          fallen: false,
        };
        if (list[f.id]) f = { ...f, id: `${f.id}-${Object.keys(list).length}` };
        out.push({ type: 'faction.add', payload: f });
        list[f.id] = f;
      }
    }
    if (!f) continue;
    if (e.leader) {
      const npc = findNpc(world, e.leader);
      if (f.leader.name !== (npc?.name ?? e.leader)) out.push({ type: 'faction.leader', payload: { id: f.id, name: npc?.name ?? e.leader, npcId: npc?.id ?? null } });
    } else if (e.founded) out.push({ type: 'faction.leader', payload: { id: f.id, name: playerRef(world), npcId: null } });
    const s = world.factions.standing[f.id];
    const changes: Record<string, unknown> = {};
    if (e.join || e.founded) Object.assign(changes, { member: true, since: at, rank: e.rank ?? (e.founded ? 'founder' : 'member'), standing: Math.max(s?.standing ?? 0, e.founded ? 100 : 20) });
    if (e.leave) Object.assign(changes, { member: false, levied: false, rank: '', standing: Math.min(s?.standing ?? 0, -20) });
    if (e.rank && !e.leave) changes.rank = e.rank;
    if (e.duty) changes.duties = [...(s?.duties ?? []), e.duty].slice(-6);
    if (e.standing && !e.join && !e.leave) changes.standing = Math.max(-100, Math.min(100, (s?.standing ?? 0) + Math.max(-3, Math.min(3, e.standing)) * 8));
    if (Object.keys(changes).length > 0) out.push({ type: 'faction.standing', payload: { id: f.id, changes } });
    if (e.enemyOf) {
      const o = find(e.enemyOf);
      if (o && o.id !== f.id && (f.relations[o.id]?.stance ?? 0) > -40) out.push({ type: 'faction.relation', payload: { a: f.id, b: o.id, delta: -40 } });
    }
  }
  if (raw.conscripted === true) {
    const realm = realmOf(world);
    const f = realm ? list[`f-${realm}`] : undefined;
    if (f) out.push({ type: 'faction.standing', payload: { id: f.id, changes: { member: true, levied: true, rank: 'levy', since: at, duties: ['serve in the levy until released'] } } });
    else notes.push('Conscripted, but no realm is on record here');
  }
  return out;
}

/** The realm's own faction for where the player is. */
export function realmHere(world: Readonly<World>): Faction | undefined {
  const realm = realmOf(world);
  return realm ? world.factions.list[`f-${realm}`] : undefined;
}

/** Factions and politics (W3). */
export const factionsModule: TrackerModule = {
  id: 'factions',
  label: 'Factions',
  fields: [{ id: 'factions.standing', label: 'Your standing with factions', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  patches: FACTION_PATCHES,
  tickers: [{ id: 'factions.day', lod: 'world', run: (w, at) => factionsTick(w, at) }],
  delta: { shape: FactionsDeltaShape, instructions: FACTIONS_INSTRUCTIONS, after: (w, d, _ctx, notes) => factionAfter(w, d, notes) },
  settle: (w) => ensureFactions(w),
  prompt(world, ctx) {
    const lines: string[] = [];
    const who = playerRef(world);
    const here = realmHere(world);
    if (here) {
      const wars = Object.entries(here.relations).filter(([, r]) => r.war).map(([id]) => world.factions.list[id]?.name).filter(Boolean);
      lines.push(`Ruling here: ${here.name}${here.leader.name ? `, led by ${here.leader.name}` : ''}${wars.length ? `; at war with ${wars.join(', ')}` : ''}.`);
      const secret = here.plans.filter((p) => !p.open).map((p) => p.text);
      if (secret.length > 0) lines.push(`[Hidden: ${secret.join('; ')}.]`);
    }
    if (ctx.visibility('factions.standing') !== 'off') {
      const mine = Object.entries(world.factions.standing)
        .map(([id, s]) => ({ f: world.factions.list[id], s }))
        .filter((x): x is { f: Faction; s: (typeof x)['s'] } => Boolean(x.f) && (x.s.member || Math.abs(x.s.standing) >= 15));
      for (const { f, s } of mine.slice(0, 5)) lines.push(`${who} ${s.member ? `is ${s.rank ? `a ${s.rank}` : 'a member'} of ${f.name}${s.levied ? ' (pressed into the levy; leaving is desertion)' : ''}${s.duties.length ? `; duties: ${s.duties.join('; ')}` : ''}` : `is ${standingWord(s.standing)} to ${f.name}`}.`);
    }
    return lines;
  },
};

/** The news that has reached the player and the narrator has not been told yet. */
export function newsDue(world: Readonly<World>): NewsItem[] {
  return world.news.items.filter((n) => !n.told && newsReached(world, n.origin, n.at)).slice(-6);
}

/** The world's news (W3): events to play now, and rumours that reached the player. */
export const newsModule: TrackerModule = {
  id: 'news',
  label: 'News',
  delta: {
    shape: {},
    instructions: [],
    // The narrator was told these with the reply just read.
    before: (w) => {
      const ids = newsDue(w).map((n) => n.id);
      return ids.length > 0 ? [{ type: 'news.told', payload: { ids } }] : [];
    },
  },
  prompt(world) {
    const due = newsDue(world);
    const play = due.filter((n) => n.play).map((n) => n.text);
    const talk = due.filter((n) => !n.play).map((n) => n.text);
    const lines: string[] = [];
    if (play.length > 0) lines.push(`[Engine event, weave it into this reply: ${play.join(' ')}]`);
    if (talk.length > 0) lines.push(`News going around here (people may mention it): ${talk.join(' ')}`);
    return lines;
  },
};
