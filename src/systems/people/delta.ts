import { z } from 'zod';
import type { Patch } from '../../core/patch';
import type { Npc, World } from '../../core/world';
import { findNpc, findPlace } from '../tracker/delta';
import { npcLabel, placeChain } from '../tracker/views';
import { jaccard, tokens } from './memory';
import { scopeOf } from './patches';
import type { MemorySource } from './schema';
import { BOND_AXES, bondKey, DISGUISE_PREFIX, PLAYER, PLEDGE_KINDS } from './schema';

/**
 * What the extraction call reports about people after each reply, and the rules that turn it into memory,
 * bond, rumor and pledge patches. Perception is enforced here: an NPC who is not present, or not aware,
 * cannot form a memory of what they saw, whatever the model says.
 */

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));
const Steps = z.coerce.number().transform((n) => Math.max(-3, Math.min(3, Math.round(n || 0))));

const MemoryIn = z.object({
  text: Str(300).describe("What they took in, in their own perspective, e.g. \"The stranger paid with a silver ring\""),
  about: Str(80).nullable().default(null).describe('Who it is mainly about: a name, "player", or null'),
  importance: z.coerce.number().default(3).describe('1 (trivial) to 10 (life-changing)'),
  emotion: Str(40).default('').describe('How it made them feel, one or two words'),
  source: z.string().default('saw').describe('saw, heard or told'),
  core: z.boolean().default(false).describe('true only for oaths, traumas, life debts and similar never-forgotten moments'),
});

const PersonIn = z.object({
  name: Str(80).describe('The person, by the same name as in "present"'),
  aware: z.string().default('yes').describe('yes; partly (distracted, half asleep, far away, in the dark); no (asleep, unconscious, out of sight)'),
  emotion: Str(40).default('').describe('How they feel at the end of the reply, one or two words'),
  memories: z.array(MemoryIn).max(4).default([]).describe('What this person newly perceived that they would remember; only what they could see or hear from where they are'),
  beliefs: z
    .array(z.object({ about: Str(80).describe('name or "player"'), text: Str(200), replaces: Str(200).nullable().default(null).describe('the old belief this replaces, or null') }))
    .max(3)
    .default([])
    .describe('Lasting conclusions they drew ("the player is a thief"), only when the reply shows them'),
  feelings: z
    .array(
      z.object({
        toward: Str(80).describe('name or "player"'),
        ...Object.fromEntries(BOND_AXES.filter((a) => a !== 'familiarity').map((a) => [a, Steps.default(0)])),
        why: Str(120).default(''),
      }),
    )
    .max(3)
    .default([])
    .describe(`Changes in how they feel toward someone this exchange, as steps from -3 to 3 on: ${BOND_AXES.filter((a) => a !== 'familiarity').join(', ')}`),
  traits: z.array(Str(40)).max(5).default([]).describe('A few words about their nature (sharp, forgetful, greedy...), only when first met or newly shown'),
  routine: z
    .array(z.object({ from: z.coerce.number(), to: z.coerce.number(), place: Str(120), activity: Str(80).default('') }))
    .max(6)
    .default([])
    .describe('Their daily routine (hours 0-24 and the place name), only if the story states it'),
  matters: z.boolean().default(false).describe('true when they have become important to the story (companion, rival, love interest, someone who will come back)'),
  coreCast: z.boolean().default(false).describe('true only for the central cast (a constant companion or main antagonist)'),
});

export const PeopleDeltaShape = {
  people: z.array(PersonIn).max(12).nullable().default(null).describe('For each person present whose mind changed: memories, beliefs, feelings; null when nothing changed'),
  disguise: Str(80)
    .nullable()
    .default(null)
    .describe('How others now see the player if they hide their identity (e.g. "a hooded figure"); "" when they show their face again; null if unchanged'),
  deed: z
    .object({ text: Str(200).describe('What people would retell, e.g. "A hooded stranger broke a guard\'s nose at the Rusty Anchor"'), sentiment: Steps.default(0).describe('-3 (shameful) to 3 (heroic)'), juice: z.coerce.number().default(5).describe('1 (dull) to 10 (the talk of the town)') })
    .nullable()
    .default(null)
    .describe('Only when the player did something in public that people will gossip about; else null'),
  pledges: z
    .array(z.object({ kind: z.string().describe(PLEDGE_KINDS.join(', ')), from: Str(80).describe('who owes or swore it: name or "player"'), to: Str(80), text: Str(200), dueInDays: z.coerce.number().nullable().default(null) }))
    .max(4)
    .nullable()
    .default(null)
    .describe('New promises, debts, grudges, oaths or favors made in this exchange; null if none'),
  pledgesSettled: z
    .array(z.object({ text: Str(200).describe('which pledge, in words'), status: z.string().describe('kept, broken or forgiven') }))
    .max(4)
    .nullable()
    .default(null)
    .describe('Existing pledges kept, broken or forgiven in this exchange; null if none'),
  speakers: z
    .array(z.object({ name: Str(80), emotion: Str(40).default(''), opening: Str(60).describe('the first few words of the spoken line') }))
    .max(12)
    .nullable()
    .default(null)
    .describe('Only if the reply has spoken lines WITHOUT a [Name|emotion] tag: who says each line; else null'),
};

export const PEOPLE_INSTRUCTIONS = [
  '- people: for each person present whose mind changed. memories are strictly what THAT person could perceive from where they are (not what happened while they were away, asleep, or out of sight; in darkness or at a distance only what they could make out; a disguised player is remembered as the disguise). about is "player" for the player character.',
  '- feelings: only real shifts shown in this exchange, as small steps; most exchanges change nothing.',
  '- disguise, deed, pledges, pledgesSettled, speakers: null unless the exchange shows them.',
];

type PersonDelta = z.infer<typeof PersonIn>;
type PeopleDelta = {
  people: PersonDelta[] | null;
  disguise: string | null;
  deed: { text: string; sentiment: number; juice: number } | null;
  pledges: { kind: string; from: string; to: string; text: string; dueInDays: number | null }[] | null;
  pledgesSettled: { text: string; status: string }[] | null;
};

const PeopleDeltaSchema = z.object(PeopleDeltaShape);

function parse(delta: Record<string, unknown>): PeopleDelta {
  const r = PeopleDeltaSchema.safeParse(delta);
  if (r.success) return r.data as PeopleDelta;
  return { people: null, disguise: null, deed: null, pledges: null, pledgesSettled: null };
}

function norm(s: string): string {
  return s.trim().toLowerCase().replace(/^(the|a|an)\s+/, '');
}

function playerNames(world: Readonly<World>): string[] {
  return [world.player.name, 'player', 'you', 'user', '{{user}}', 'the player'].map(norm).filter(Boolean);
}

/** "player" (or the current disguise subject), an NPC id, or null when the name means nobody known. */
function resolveSubject(world: Readonly<World>, raw: string | null, disguise: string): string | null {
  if (!raw) return null;
  if (playerNames(world).includes(norm(raw)) || (disguise && norm(raw) === norm(disguise))) return disguise ? `${DISGUISE_PREFIX}${disguise}` : PLAYER;
  return findNpc(world, raw, raw)?.id ?? null;
}

function source(raw: string): MemorySource {
  const s = raw.toLowerCase();
  if (s.startsWith('heard')) return 'heard';
  if (s.startsWith('told') || s.includes('told')) return 'told';
  return 'saw';
}

const BASE_CONFIDENCE: Record<MemorySource, number> = { saw: 0.9, heard: 0.8, told: 0.6, rumor: 0.4, inferred: 0.7 };

/** Before time moves: clear last turn's reunions, and spot people coming back after a long absence. */
export function peopleBefore(world: Readonly<World>, delta: Record<string, unknown>): Patch[] {
  const out: Patch[] = [];
  if (world.people.reunions.length > 0) out.push({ type: 'people.reunions.clear', payload: {} });
  const present = delta.present;
  if (!Array.isArray(present)) return out;
  for (const p of present as { name?: string; knownAs?: string }[]) {
    if (!p?.name) continue;
    const n = findNpc(world, p.name, p.knownAs ?? '');
    if (!n || world.scene.present.includes(n.id) || n.status === 'dead') continue;
    if (world.clock.seconds - n.lastSeen >= 12 * 3600) out.push({ type: 'people.reunion', payload: { npcId: n.id, lastSeen: n.lastSeen } });
  }
  return out;
}

/** Heuristic promotion: someone who keeps mattering gets promoted even if the model never says so. */
export function promotionFor(world: Readonly<World>, n: Npc, hint: { matters: boolean; coreCast: boolean }, newMemories: number): 'important' | 'core' | null {
  const mind = world.people.minds[n.id];
  const bond = world.people.bonds[bondKey(n.id, PLAYER)];
  const fam = bond?.axes.familiarity ?? 0;
  const days = Math.floor((world.clock.seconds - n.firstSeen) / 86400);
  const strong = bond ? Math.max(Math.abs(bond.axes.trust), Math.abs(bond.axes.affection), Math.abs(bond.axes.fear), Math.abs(bond.axes.attraction)) : 0;
  const pledged = world.people.pledges.some((p) => p.from === n.id || p.to === n.id);
  const episodes = (mind?.episodes.length ?? 0) + newMemories;
  const named = n.nameKnown;
  if (n.importance !== 'core' && (hint.coreCast || (fam >= 70 && days >= 5))) return 'core';
  if (n.importance === 'background' && (hint.matters || (named && (episodes >= 8 || fam >= 30 || strong >= 30 || pledged)))) return 'important';
  return null;
}

/** After the scene is in place: memories, beliefs, feelings, promotions, disguise, gossip and pledges. */
export function peopleAfter(world: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const d = parse(raw);
  const out: Patch[] = [];
  const now = world.clock.seconds;
  const placeId = world.player.placeId;
  const disguise = d.disguise !== null ? d.disguise : world.people.disguise;
  if (d.disguise !== null && d.disguise !== world.people.disguise) out.push({ type: 'people.disguise', payload: { label: d.disguise } });
  const playerSubject = disguise ? `${DISGUISE_PREFIX}${disguise}` : PLAYER;
  const playerName = world.player.name.trim();
  const present = new Set(world.scene.present);
  const reported = new Map<string, PersonDelta>();
  for (const p of d.people ?? []) {
    const n = findNpc(world, p.name, p.name);
    if (!n) {
      if (p.name && !playerNames(world).includes(norm(p.name))) notes.push(`Mind of unknown person "${p.name}" ignored`);
      continue;
    }
    reported.set(n.id, p);
  }

  // Everyone present who is aware takes in the moment: familiarity grows, a first meeting is never forgotten.
  for (const id of present) {
    const n = world.npcs[id];
    if (!n || n.status !== 'alive') continue;
    const p = reported.get(id);
    const aware = (p?.aware ?? 'yes').toLowerCase();
    if (aware.startsWith('no')) continue;
    const mind = world.people.minds[id];
    const met = mind?.episodes.some((e) => e.core && e.about === playerSubject);
    if (!met) {
      const here = placeChain(world, placeId)[0];
      const who = disguise || (n.nameKnown ? 'a stranger' : 'a stranger') ;
      out.push({
        type: 'people.remember',
        payload: {
          npcId: id, placeId, who: [playerSubject], about: playerSubject,
          text: `First met ${disguise ? `"${disguise}"` : playerName || who}${here ? ` at ${here.name}` : ''}.`,
          emotion: '', importance: 4, source: 'saw', confidence: 1, core: true,
        },
      });
    }
    const fam = world.people.bonds[bondKey(id, PLAYER)]?.axes.familiarity ?? 0;
    const step = Math.max(0.5, Math.round(3 * (1 - fam / 100) * 10) / 10);
    out.push({ type: 'people.bond', payload: { from: id, to: playerSubject, changes: { familiarity: step }, why: 'time together', cause: null } });
    if (!disguise) out.push({ type: 'people.bond', payload: { from: PLAYER, to: id, changes: { familiarity: step }, why: 'time together', cause: null } });
  }

  for (const [id, p] of reported) {
    const n = world.npcs[id]!;
    const here = present.has(id);
    const aware = p.aware.toLowerCase();
    const mindChanges: { npcId: string; emotion?: string; traits?: string[]; routine?: { from: number; to: number; placeId: string | null; activity: string }[] } = { npcId: id };
    if (p.emotion && here) mindChanges.emotion = p.emotion;
    const mind = world.people.minds[id];
    if (p.traits.length > 0 && (!mind || mind.traits.length === 0)) mindChanges.traits = p.traits;
    if (p.routine.length > 0) {
      const slots = p.routine.flatMap((s) => {
        const place = findPlace(world, s.place);
        const from = Math.max(0, Math.min(24, Number(s.from) || 0));
        const to = Math.max(0, Math.min(24, Number(s.to) || 0));
        return place ? [{ from, to, placeId: place.id, activity: s.activity }] : [];
      });
      if (slots.length > 0) mindChanges.routine = slots;
    }
    if (Object.keys(mindChanges).length > 1) out.push({ type: 'people.mind', payload: mindChanges });

    let remembered = 0;
    for (const m of p.memories) {
      if (!m.text) continue;
      if (!here) {
        notes.push(`${n.name} is not here and cannot remember "${m.text.slice(0, 60)}"`);
        continue;
      }
      if (aware.startsWith('no')) {
        notes.push(`${n.name} is not aware (${p.aware}); memory "${m.text.slice(0, 60)}" refused`);
        continue;
      }
      const src = source(m.source);
      const partly = aware.startsWith('part');
      let text = m.text;
      // A disguised player is remembered as the disguise: their true name never enters the memory.
      if (disguise && playerName) text = text.replace(new RegExp(`\\b${playerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), disguise);
      out.push({
        type: 'people.remember',
        payload: {
          npcId: id,
          placeId,
          who: [playerSubject, ...[...present].filter((x) => x !== id)].slice(0, 12),
          about: resolveSubject(world, m.about, disguise),
          text,
          emotion: m.emotion,
          importance: Math.max(1, Math.min(partly ? 5 : 10, Math.round(Number(m.importance) || 3))),
          source: src,
          confidence: partly ? 0.5 : BASE_CONFIDENCE[src],
          core: m.core && !partly,
        },
      });
      remembered++;
    }
    if (here && !aware.startsWith('no')) {
      for (const b of p.beliefs) {
        const about = resolveSubject(world, b.about, disguise);
        if (!about || !b.text) continue;
        out.push({ type: 'people.believe', payload: { npcId: id, about, text: b.text, source: 'inferred', confidence: 0.7, opinion: false, replaces: b.replaces, cause: remembered > 0 ? '@last' : null } });
      }
      for (const f of p.feelings) {
        const to = resolveSubject(world, f.toward, disguise);
        if (!to || to === id) continue;
        const changes: Record<string, number> = {};
        for (const a of BOND_AXES) {
          const v = (f as Record<string, unknown>)[a];
          if (typeof v === 'number' && v !== 0) changes[a] = v * 6;
        }
        if (Object.keys(changes).length > 0) out.push({ type: 'people.bond', payload: { from: id, to, changes, why: f.why || 'this exchange', cause: remembered > 0 ? '@last' : null } });
      }
    }
    const promote = promotionFor(world, n, p, remembered);
    if (promote) out.push({ type: 'npc.promote', payload: { id, importance: promote } });
  }

  if (d.deed && d.deed.text) {
    const witnesses = [...present].filter((id) => !(reported.get(id)?.aware ?? 'yes').toLowerCase().startsWith('no'));
    const juice = Math.max(1, Math.min(10, Math.round(Number(d.deed.juice) || 5)));
    if (witnesses.length > 0 || juice >= 7) {
      out.push({ type: 'people.rumor', payload: { text: d.deed.text, about: playerSubject, sentiment: d.deed.sentiment / 3, juice, origin: scopeOf(world, placeId) } });
    } else notes.push(`Nobody saw "${d.deed.text.slice(0, 60)}", so nobody talks about it`);
  }

  for (const pl of d.pledges ?? []) {
    const kind = (PLEDGE_KINDS as readonly string[]).includes(pl.kind.toLowerCase()) ? (pl.kind.toLowerCase() as (typeof PLEDGE_KINDS)[number]) : 'promise';
    const from = resolveSubject(world, pl.from, '');
    const to = resolveSubject(world, pl.to, '');
    if (!from || !to || from === to || !pl.text) continue;
    const days = pl.dueInDays === null ? null : Math.max(0, Number(pl.dueInDays) || 0);
    out.push({ type: 'people.pledge', payload: { kind, from, to, text: pl.text, due: days === null || days === 0 ? null : now + Math.round(days * 86400) } });
  }
  for (const s of d.pledgesSettled ?? []) {
    const status = /kept|paid|done|fulfil/.test(s.status.toLowerCase()) ? 'kept' : /forgiv/.test(s.status.toLowerCase()) ? 'forgiven' : /broke/.test(s.status.toLowerCase()) ? 'broken' : null;
    if (!status) continue;
    const t = tokens(s.text);
    const match = world.people.pledges.filter((x) => x.status === 'open').map((x) => ({ x, s: jaccard(t, tokens(x.text)) })).sort((a, b) => b.s - a.s)[0];
    if (!match || match.s < 0.25) continue;
    out.push({ type: 'people.pledgeStatus', payload: { id: match.x.id, status } });
    if (status === 'kept' && match.x.to !== PLAYER && world.npcs[match.x.to]) {
      out.push({ type: 'people.bond', payload: { from: match.x.to, to: match.x.from, changes: { trust: 8, obligation: -6 }, why: `kept ${match.x.kind}`, cause: null } });
    }
  }
  return out;
}

/** Who the narrator should know as "the player as seen by others" right now. */
export function playerSeenAs(world: Readonly<World>): string {
  return world.people.disguise || npcLabel({ name: world.player.name || 'the player', knownAs: '', nameKnown: true });
}
