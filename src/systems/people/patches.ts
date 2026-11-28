import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import { placeChain } from '../tracker/views';
import { fadeCheck, mergeBelief, mergeEpisode, memoryQualityFor } from './memory';
import type { Bond, Mind, Rumor } from './schema';
import { BOND_AXES, bondKey, defaultMind, neutralBond, PLAYER, PLEDGE_KINDS, RoutineSlotSchema, SOURCES, Subject } from './schema';

/** Patch types for people and memory. Every change to a mind, bond, rumor or pledge goes through one of these. */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();

/** The mind of an NPC, created on first use. */
export function mindOf(d: World, npcId: string): Mind {
  const m = (d.people.minds[npcId] ??= defaultMind(d.clock.seconds));
  return m;
}

function nextId(d: World, prefix: string): string {
  d.people.seq += 1;
  return `${prefix}${d.people.seq}`;
}

function npcExists(w: Readonly<World>, id: string): string | null {
  return w.npcs[id] ? null : `Unknown person ${id}`;
}

function subjectOk(w: Readonly<World>, s: string): boolean {
  return s === PLAYER || s.startsWith('disguise:') || !!w.npcs[s];
}

const EpisodeIn = z.object({
  npcId: Id,
  placeId: Id.nullable(),
  who: z.array(Subject).max(12),
  about: Subject.nullable(),
  text: z.string().min(1).max(400),
  emotion: z.string().max(40),
  importance: z.number().min(1).max(10),
  source: z.enum(SOURCES),
  confidence: z.number().min(0).max(1),
  core: z.boolean(),
  /** In-world time of the memory; defaults to now. */
  at: Time.optional(),
});

/**
 * Add a memory to an NPC's stream. A near-duplicate of a recent memory only strengthens it; a close match is
 * merged into it. The memory touched ends up last in the stream, so a following bond change can point at it.
 */
export const peopleRemember: PatchDefinition<z.infer<typeof EpisodeIn>> = {
  type: 'people.remember',
  payload: EpisodeIn,
  validate: (w, p) => npcExists(w, p.npcId),
  apply: (d, p) => {
    const mind = mindOf(d, p.npcId);
    const at = p.at ?? d.clock.seconds;
    const decision = mergeEpisode(mind, p.text, at);
    if (decision.kind === 'add') {
      const { npcId: _n, at: _a, ...rest } = p;
      mind.episodes.push({ id: nextId(d, 'e'), at, ...rest, faded: false, recalls: 0 });
      // Over the cap: forget the least important, oldest, non-core memory.
      if (mind.episodes.length > 250) {
        const drop = mind.episodes.filter((e) => !e.core).sort((a, b) => a.importance - b.importance || a.at - b.at)[0];
        if (drop) {
          mind.episodes = mind.episodes.filter((e) => e !== drop);
          mind.forgotten++;
        } else mind.episodes.shift();
      }
      return;
    }
    const i = mind.episodes.findIndex((e) => e.id === decision.id);
    const e = mind.episodes[i]!;
    e.recalls += 1;
    e.importance = Math.max(e.importance, p.importance);
    e.confidence = Math.max(e.confidence, p.confidence);
    e.core ||= p.core;
    if (decision.kind === 'update') {
      if (p.text.length > e.text.length) e.text = p.text;
      for (const w of p.who) if (!e.who.includes(w) && e.who.length < 12) e.who.push(w);
      if (p.emotion) e.emotion = p.emotion;
    }
    mind.episodes.splice(i, 1);
    mind.episodes.push(e);
  },
};

const BeliefIn = z.object({
  npcId: Id,
  about: Subject,
  text: z.string().min(1).max(400),
  source: z.enum(SOURCES),
  confidence: z.number().min(0).max(1),
  opinion: z.boolean(),
  /** The belief this one replaces, in words, if the story says it changed. */
  replaces: z.string().max(400).nullable(),
  /** "@last" = the memory added or touched last. */
  cause: z.string().max(80).nullable(),
});

/** A dated fact or opinion. A changed belief supersedes the old one, which is kept ("I used to trust you"). */
export const peopleBelieve: PatchDefinition<z.infer<typeof BeliefIn>> = {
  type: 'people.believe',
  payload: BeliefIn,
  validate: (w, p) => npcExists(w, p.npcId),
  apply: (d, p) => {
    const mind = mindOf(d, p.npcId);
    const now = d.clock.seconds;
    const cause = p.cause === '@last' ? (mind.episodes[mind.episodes.length - 1]?.id ?? null) : p.cause;
    const decision = mergeBelief(mind, p.about, p.text, p.replaces);
    if (decision.kind === 'reinforce') {
      const b = mind.beliefs.find((x) => x.id === decision.id)!;
      b.confidence = Math.min(1, Math.max(b.confidence, p.confidence) + 0.05);
      return;
    }
    const id = nextId(d, 'b');
    if (decision.kind === 'supersede') {
      const old = mind.beliefs.find((x) => x.id === decision.id)!;
      old.until = now;
      old.supersededBy = id;
    }
    mind.beliefs.push({ id, about: p.about, text: p.text, since: now, until: null, supersededBy: null, source: p.source, confidence: p.confidence, cause, opinion: p.opinion });
    if (mind.beliefs.length > 150) {
      const drop = mind.beliefs.findIndex((b) => b.until !== null);
      mind.beliefs.splice(drop >= 0 ? drop : 0, 1);
    }
  },
};

const AxisChanges = z.partialRecord(z.enum(BOND_AXES), z.number().min(-100).max(100));

const BondIn = z.object({
  from: Subject,
  to: Subject,
  changes: AxisChanges,
  why: z.string().max(160),
  cause: z.string().max(80).nullable(),
  addLabels: z.array(z.string().min(1).max(40)).max(4).optional(),
  removeLabels: z.array(z.string().min(1).max(40)).max(4).optional(),
});

function clampAxis(axis: string, v: number): number {
  return Math.max(axis === 'familiarity' ? 0 : -100, Math.min(100, Math.round(v * 10) / 10));
}

/** Move a bond. Every change is kept with why it happened and the memory that caused it. */
export const peopleBond: PatchDefinition<z.infer<typeof BondIn>> = {
  type: 'people.bond',
  payload: BondIn,
  validate: (w, p) => (subjectOk(w, p.from) && subjectOk(w, p.to) ? (p.from === p.to ? 'A bond needs two people' : null) : `Unknown person in bond ${p.from} > ${p.to}`),
  apply: (d, p) => {
    const key = bondKey(p.from, p.to);
    const bond: Bond = (d.people.bonds[key] ??= neutralBond(p.from, p.to));
    let cause = p.cause;
    if (cause === '@last') {
      const mind = d.people.minds[p.from];
      cause = mind?.episodes[mind.episodes.length - 1]?.id ?? null;
    }
    for (const axis of BOND_AXES) {
      const delta = p.changes[axis];
      if (delta === undefined || delta === 0) continue;
      const before = bond.axes[axis];
      bond.axes[axis] = clampAxis(axis, before + delta);
      const moved = bond.axes[axis] - before;
      if (moved !== 0 && axis !== 'familiarity') bond.history.push({ at: d.clock.seconds, axis, delta: moved, cause, why: p.why });
    }
    if (bond.history.length > 40) bond.history.splice(0, bond.history.length - 40);
    for (const l of p.addLabels ?? []) if (!bond.labels.includes(l.toLowerCase()) && bond.labels.length < 6) bond.labels.push(l.toLowerCase());
    if (p.removeLabels) bond.labels = bond.labels.filter((l) => !p.removeLabels!.map((x) => x.toLowerCase()).includes(l));
  },
};

const MindChanges = z.object({
  npcId: Id,
  traits: z.array(z.string().max(40)).max(8).optional(),
  emotion: z.string().max(40).optional(),
  routine: z.array(RoutineSlotSchema).max(8).optional(),
});

/** Traits (which also set memory quality), current emotion and routine. */
export const peopleMind: PatchDefinition<z.infer<typeof MindChanges>> = {
  type: 'people.mind',
  payload: MindChanges,
  validate: (w, p) => {
    const bad = p.routine?.find((s) => s.placeId !== null && !w.places[s.placeId]);
    return npcExists(w, p.npcId) ?? (bad ? `Unknown place ${bad.placeId}` : null);
  },
  apply: (d, p) => {
    const mind = mindOf(d, p.npcId);
    if (p.traits) {
      mind.traits = p.traits;
      mind.memoryQuality = memoryQualityFor(p.traits);
    }
    if (p.emotion !== undefined) mind.emotion = p.emotion;
    if (p.routine) mind.routine = p.routine;
  },
};

/** The AI or a rule decided this person matters (important) or is part of the core cast. */
export const npcPromote: PatchDefinition<{ id: string; importance: 'background' | 'important' | 'core' }> = {
  type: 'npc.promote',
  payload: z.object({ id: Id, importance: z.enum(['background', 'important', 'core']) }),
  validate: (w, p) => npcExists(w, p.id),
  apply: (d, p) => {
    const n = d.npcs[p.id]!;
    n.importance = p.importance;
    const mind = mindOf(d, p.id);
    if (p.importance !== 'background' && mind.promotedAt === null) mind.promotedAt = d.clock.seconds;
  },
};

/** Something an NPC did while the player was away (from a world tick). */
export const peopleOffscreen: PatchDefinition<{ npcId: string; text: string; visible: boolean; at?: number }> = {
  type: 'people.offscreen',
  payload: z.object({ npcId: Id, text: z.string().min(1).max(400), visible: z.boolean(), at: Time.optional() }),
  validate: (w, p) => npcExists(w, p.npcId),
  apply: (d, p) => {
    const mind = mindOf(d, p.npcId);
    mind.offscreen.push({ at: p.at ?? d.clock.seconds, text: p.text, visible: p.visible });
    if (mind.offscreen.length > 40) mind.offscreen.shift();
  },
};

const TickDone = z.object({
  npcIds: z.array(Id).max(40),
  reflected: z.boolean(),
  /** Memories turned into their gist by the reflection. */
  gists: z.array(z.object({ npcId: Id, id: Id, gist: z.string().min(1).max(400) })).max(80),
  /** Day number of the night that was reflected on, when this tick covered one. */
  night: z.number().int().nonnegative().nullable(),
});

/** A world tick (and maybe the nightly reflection) ran for these NPCs. */
export const peopleTicked: PatchDefinition<z.infer<typeof TickDone>> = {
  type: 'people.ticked',
  payload: TickDone,
  apply: (d, p) => {
    const now = d.clock.seconds;
    for (const id of p.npcIds) {
      if (!d.npcs[id]) continue;
      const mind = mindOf(d, id);
      mind.lastTick = now;
      if (p.reflected) mind.lastReflected = now;
    }
    for (const g of p.gists) {
      const e = d.people.minds[g.npcId]?.episodes.find((x) => x.id === g.id);
      if (e && !e.core) {
        e.text = g.gist;
        e.faded = true;
      }
    }
    if (p.night !== null) d.people.lastNight = Math.max(d.people.lastNight, p.night);
  },
};

/**
 * The nightly code tick: memories fade to a gist after a while (sooner for forgetful people) and minor faded
 * ones are forgotten; promises past their deadline lapse and the other side remembers.
 */
export const peopleNight: PatchDefinition<{ day: number }> = {
  type: 'people.night',
  payload: z.object({ day: z.number().int().nonnegative() }),
  apply: (d) => {
    const now = d.clock.seconds;
    for (const mind of Object.values(d.people.minds)) {
      const { fade, forget } = fadeCheck(mind, now);
      for (const e of mind.episodes) {
        if (fade.includes(e.id)) {
          e.faded = true;
          e.confidence = Math.round(e.confidence * 0.8 * 100) / 100;
        }
      }
      if (forget.length > 0) {
        mind.episodes = mind.episodes.filter((e) => !forget.includes(e.id));
        mind.forgotten += forget.length;
      }
    }
    for (const pl of d.people.pledges) {
      if (pl.status !== 'open' || pl.due === null || pl.due > now) continue;
      pl.status = 'broken';
      // The one it was owed to remembers, and trusts less.
      if (pl.to !== PLAYER && d.npcs[pl.to]) {
        const mind = mindOf(d, pl.to);
        mind.episodes.push({
          id: nextId(d, 'e'), at: now, placeId: d.npcs[pl.to]!.placeId, who: [pl.from], about: pl.from,
          text: `The ${pl.kind} was not kept: ${pl.text}`, emotion: 'let down', importance: 6, source: 'inferred', confidence: 0.9, core: false, faded: false, recalls: 0,
        });
        const bond = (d.people.bonds[bondKey(pl.to, pl.from)] ??= neutralBond(pl.to, pl.from));
        bond.axes.trust = clampAxis('trust', bond.axes.trust - 15);
        bond.history.push({ at: now, axis: 'trust', delta: -15, cause: null, why: `broken ${pl.kind}` });
      }
    }
  },
};

// ---------------------------------------------------------------------------------------------------------
// Gossip and reputation

/** The settlement (or failing that, the outermost place) a place belongs to; gossip and reputation live there. */
export function scopeOf(w: Readonly<World>, placeId: string | null): string | null {
  const chain = placeChain(w, placeId);
  return (chain.find((p) => p.kind === 'settlement') ?? chain[chain.length - 1])?.id ?? null;
}

function regionOf(w: Readonly<World>, placeId: string): string | null {
  return placeChain(w, placeId).find((p) => p.kind === 'region')?.id ?? null;
}

/** When a rumor started in `origin` reaches each known settlement, and how many hops away it is. */
export function rumorReach(w: Readonly<World>, origin: string | null, at: number, juice: number): Record<string, number> {
  const reach: Record<string, number> = {};
  const speed = 1.5 - juice / 10; // juicy tales travel faster
  if (origin) reach[origin] = at + Math.round(3600 * (1 + 3 * speed));
  const settlements = Object.values(w.places).filter((p) => p.kind === 'settlement' && p.id !== origin);
  const homeRegion = origin ? regionOf(w, origin) : null;
  for (const s of settlements) {
    const sameRegion = homeRegion !== null && regionOf(w, s.id) === homeRegion;
    reach[s.id] = at + Math.round(86400 * (sameRegion ? 2 : 5) * speed);
  }
  return reach;
}

/** How a rumor sounds once it has travelled: it grows in the telling. */
export function distortedText(r: Rumor, hop: number): string {
  if (hop <= 0 || r.distortion < 0.05) return r.text;
  const base = r.text.replace(/\.$/, '');
  if (hop === 1) return `They say ${base[0]!.toLowerCase()}${base.slice(1)}.`;
  return `Travellers tell that ${base[0]!.toLowerCase()}${base.slice(1)}, and the tale grows with every telling.`;
}

const RumorIn = z.object({
  text: z.string().min(1).max(400),
  about: Subject,
  sentiment: z.number().min(-1).max(1),
  juice: z.number().min(1).max(10),
  origin: Id.nullable(),
});

/** Something people will talk about. It spreads by gossip, with delay and distortion. */
export const peopleRumor: PatchDefinition<z.infer<typeof RumorIn>> = {
  type: 'people.rumor',
  payload: RumorIn,
  validate: (w, p) => (subjectOk(w, p.about) ? (p.origin !== null && !w.places[p.origin] ? `Unknown place ${p.origin}` : null) : `Unknown subject ${p.about}`),
  apply: (d, p) => {
    const at = d.clock.seconds;
    d.people.rumors.push({ id: nextId(d, 'r'), ...p, at, reach: rumorReach(d, p.origin, at, p.juice), landed: [], distortion: 0.1 });
    if (d.people.rumors.length > 80) d.people.rumors.shift();
  },
};

/** Rumors arrive where their time has come: reputation there moves, and important people there hear it. */
export const peopleGossip: PatchDefinition<{ until: number }> = {
  type: 'people.gossip',
  payload: z.object({ until: Time }),
  apply: (d, p) => {
    for (const r of d.people.rumors) {
      for (const [scope, when] of Object.entries(r.reach)) {
        if (when > p.until || r.landed.includes(scope)) continue;
        r.landed.push(scope);
        const hop = scope === r.origin ? 0 : 1 + (r.landed.length > 3 ? 1 : 0);
        const dist = Math.min(1, r.distortion + 0.2 * hop);
        const text = distortedText(r, hop);
        const key = `${scope}|${r.about}`;
        const rep = (d.people.reputation[key] ??= { fame: 0, standing: 0, known: [] });
        rep.fame = Math.min(100, rep.fame + r.juice * 3 * (1 - dist / 2));
        // Distortion pushes a tale further the way it already leans.
        rep.standing = Math.max(-100, Math.min(100, rep.standing + r.sentiment * r.juice * 4 * (1 + dist / 2)));
        rep.known.push({ at: when, text, rumorId: r.id });
        if (rep.known.length > 20) rep.known.shift();
        for (const n of Object.values(d.npcs)) {
          if (n.importance === 'background' || n.status !== 'alive' || n.id === r.about) continue;
          if (scopeOf(d, n.placeId) !== scope || d.scene.present.includes(n.id)) continue;
          const mind = mindOf(d, n.id);
          if (mind.episodes.some((e) => e.source === 'rumor' && e.text === text)) continue;
          mind.episodes.push({
            id: nextId(d, 'e'), at: when, placeId: n.placeId, who: [], about: r.about, text, emotion: r.sentiment < 0 ? 'disapproving' : 'impressed',
            importance: Math.max(1, Math.min(10, Math.round(r.juice * 0.7))), source: 'rumor', confidence: Math.round((1 - dist) * 0.6 * 100) / 100, core: false, faded: false, recalls: 0,
          });
        }
      }
    }
  },
};

const PledgeIn = z.object({ kind: z.enum(PLEDGE_KINDS), from: Subject, to: Subject, text: z.string().min(1).max(400), due: Time.nullable() });

/** A promise, debt, grudge, oath or favor, with an optional deadline. */
export const peoplePledge: PatchDefinition<z.infer<typeof PledgeIn>> = {
  type: 'people.pledge',
  payload: PledgeIn,
  validate: (w, p) => (subjectOk(w, p.from) && subjectOk(w, p.to) ? null : 'Unknown person in pledge'),
  apply: (d, p) => {
    d.people.pledges.push({ id: nextId(d, 'q'), ...p, made: d.clock.seconds, status: 'open' });
    if (d.people.pledges.length > 80) {
      const i = d.people.pledges.findIndex((x) => x.status !== 'open');
      d.people.pledges.splice(i >= 0 ? i : 0, 1);
    }
  },
};

export const peoplePledgeStatus: PatchDefinition<{ id: string; status: 'open' | 'kept' | 'broken' | 'forgiven' }> = {
  type: 'people.pledgeStatus',
  payload: z.object({ id: Id, status: z.enum(['open', 'kept', 'broken', 'forgiven']) }),
  validate: (w, p) => (w.people.pledges.some((x) => x.id === p.id) ? null : `Unknown pledge ${p.id}`),
  apply: (d, p) => {
    d.people.pledges.find((x) => x.id === p.id)!.status = p.status;
  },
};

/** How NPCs see the player right now ("a hooded figure"); empty when undisguised. */
export const peopleDisguise: PatchDefinition<{ label: string }> = {
  type: 'people.disguise',
  payload: z.object({ label: z.string().max(80) }),
  apply: (d, p) => {
    d.people.disguise = p.label.trim();
  },
};

export const peopleReunion: PatchDefinition<{ npcId: string; lastSeen: number }> = {
  type: 'people.reunion',
  payload: z.object({ npcId: Id, lastSeen: Time }),
  validate: (w, p) => npcExists(w, p.npcId),
  apply: (d, p) => {
    d.people.reunions = [...d.people.reunions.filter((r) => r.npcId !== p.npcId), { ...p, at: d.clock.seconds }].slice(-10);
  },
};

export const peopleReunionsClear: PatchDefinition<Record<string, never>> = {
  type: 'people.reunions.clear',
  payload: z.object({}),
  apply: (d) => {
    d.people.reunions = [];
  },
};

/** Background NPCs follow their routine (from the routine ticker). */
export const npcGoto: PatchDefinition<{ id: string; placeId: string | null }> = {
  type: 'npc.goto',
  payload: z.object({ id: Id, placeId: Id.nullable() }),
  validate: (w, p) => npcExists(w, p.id) ?? (p.placeId !== null && !w.places[p.placeId] ? `Unknown place ${p.placeId}` : null),
  apply: (d, p) => {
    d.npcs[p.id]!.placeId = p.placeId;
  },
};

export const PEOPLE_PATCHES = [
  peopleRemember,
  peopleBelieve,
  peopleBond,
  peopleMind,
  npcPromote,
  peopleOffscreen,
  peopleTicked,
  peopleNight,
  peopleRumor,
  peopleGossip,
  peoplePledge,
  peoplePledgeStatus,
  peopleDisguise,
  peopleReunion,
  peopleReunionsClear,
  npcGoto,
];
