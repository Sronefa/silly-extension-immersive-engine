import { z } from 'zod';
import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import { findPlace } from '../tracker/delta';
import { PLAYER } from './schema';
import { planLetter, unanswered } from '../life/letters';

/**
 * The batched world tick for important NPCs: one hidden call moves the off-screen lives of the important
 * people who are away, and (once a night) lets every important person reflect on the day: episodes become
 * opinions and minor details fade to a gist. Background NPCs never cost a call; they follow routines in code.
 */

/** Off-screen lives move on after this much game time away. */
export const TICK_EVERY_SECONDS = 6 * 3600;
/** At most this many NPCs per batched call. */
export const TICK_BATCH = 6;
/** The night's reflection happens once the clock passes this hour of a new day. */
export const NIGHT_HOUR = 3;

export interface TickPlan {
  /** NPC ids in the batch. */
  npcs: { id: string; reflect: boolean; live: boolean }[];
  /** Day number of the night to reflect on, or null when only off-screen lives move. */
  night: number | null;
}

function nightOf(seconds: number): number {
  return Math.floor((seconds - NIGHT_HOUR * 3600) / 86400);
}

/** What (if anything) the world tick should do now. Pure and deterministic, so replays ask the same thing. */
export function planTick(world: Readonly<World>): TickPlan | null {
  const now = world.clock.seconds;
  const night = nightOf(now) > world.people.lastNight ? nightOf(now) : null;
  const picks: { id: string; reflect: boolean; live: boolean; rank: number }[] = [];
  for (const n of Object.values(world.npcs)) {
    if (n.importance === 'background' || n.status === 'dead') continue;
    const mind = world.people.minds[n.id];
    if (!mind) continue;
    const reflect = night !== null && mind.episodes.some((e) => e.at > mind.lastReflected);
    const live = !world.scene.present.includes(n.id) && n.status === 'alive' && now - mind.lastTick >= TICK_EVERY_SECONDS;
    if (!reflect && !live) continue;
    const fam = world.people.bonds[`${n.id}>${PLAYER}`]?.axes.familiarity ?? 0;
    picks.push({ id: n.id, reflect, live, rank: (n.importance === 'core' ? 1000 : 0) + fam });
  }
  if (picks.length === 0) return night !== null ? { npcs: [], night } : null;
  picks.sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
  return { npcs: picks.slice(0, TICK_BATCH).map(({ id, reflect, live }) => ({ id, reflect, live })), night };
}

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

export const TickResultSchema = z.object({
  people: z
    .array(
      z.object({
        name: Str(80),
        did: z.array(z.object({ text: Str(200), visible: z.boolean().default(true) })).max(3).default([]).describe('What they did while away (only for people marked AWAY); visible = the player could notice or be told'),
        nowAt: Str(120).nullable().default(null).describe('Name of a KNOWN place where they are now, or null'),
        mood: Str(40).default(''),
        opinions: z.array(z.object({ about: Str(80), text: Str(200), replaces: Str(200).nullable().default(null) })).max(3).default([]).describe('Opinions formed on reflection (only for people marked REFLECT)'),
        gists: z.array(z.object({ id: Str(40), gist: Str(160) })).max(8).default([]).describe('Shorter gists for old minor memories, by memory id (only for REFLECT)'),
        reply: Str(1200).nullable().optional().describe('Only for people marked LETTER: the letter they write back to the player, in their own voice; null if they would not answer'),
      }),
    )
    .max(TICK_BATCH)
    .default([]),
});
export type TickResult = z.infer<typeof TickResultSchema>;

/** Turn a (cached) tick result into patches. Unknown names and places are ignored, never invented. */
export function tickPatches(world: Readonly<World>, plan: TickPlan, result: TickResult | null): Patch[] {
  const out: Patch[] = [];
  const byName = new Map<string, string>();
  for (const { id } of plan.npcs) {
    const n = world.npcs[id];
    if (n) byName.set(n.name.trim().toLowerCase(), id);
  }
  const gists: { npcId: string; id: string; gist: string }[] = [];
  for (const p of result?.people ?? []) {
    const id = byName.get(p.name.trim().toLowerCase()) ?? [...byName.entries()].find(([k]) => k.split(/\s+/)[0] === p.name.trim().toLowerCase().split(/\s+/)[0])?.[1];
    const entry = plan.npcs.find((x) => x.id === id);
    if (!id || !entry) continue;
    if (entry.live) {
      for (const d of p.did) if (d.text) out.push({ type: 'people.offscreen', payload: { npcId: id, text: d.text, visible: d.visible } });
      if (p.nowAt) {
        const place = findPlace(world, p.nowAt);
        if (place && place.id !== world.npcs[id]!.placeId) out.push({ type: 'npc.goto', payload: { id, placeId: place.id } });
      }
    }
    if (p.mood) out.push({ type: 'people.mind', payload: { npcId: id, emotion: p.mood } });
    if (entry.reflect) {
      for (const o of p.opinions) {
        const about = /^(player|you)$/i.test(o.about) || o.about.trim().toLowerCase() === world.player.name.trim().toLowerCase() ? PLAYER : [...Object.values(world.npcs)].find((n) => n.name.toLowerCase() === o.about.trim().toLowerCase())?.id;
        if (!about || !o.text) continue;
        out.push({ type: 'people.believe', payload: { npcId: id, about, text: o.text, source: 'inferred', confidence: 0.75, opinion: true, replaces: o.replaces, cause: null } });
      }
      const mind = world.people.minds[id];
      for (const g of p.gists) if (mind?.episodes.some((e) => e.id === g.id && !e.core) && g.gist) gists.push({ npcId: id, id: g.id, gist: g.gist });
    }
  }
  // Letters the player sent: the answer travels back at the same speed (W5).
  for (const p of result?.people ?? []) {
    if (!p.reply) continue;
    const id = byName.get(p.name.trim().toLowerCase());
    const letter = id ? unanswered(world, id) : null;
    if (!id || !letter) continue;
    const n = world.npcs[id]!;
    const reply = planLetter(world, { to: { npcId: null, name: world.player.name || 'the player' }, from: { npcId: id, name: n.name }, text: p.reply, via: letter.via === 'hand' ? 'carrier' : letter.via, toPlayer: true, fromPlaceId: n.placeId, toPlaceId: world.life.home?.placeId ?? world.player.placeId });
    out.push({ type: 'life.letter.reply', payload: { letterId: letter.id, reply } });
  }
  out.push({ type: 'people.ticked', payload: { npcIds: plan.npcs.map((x) => x.id), reflected: plan.night !== null, gists, night: plan.night } });
  return out;
}
