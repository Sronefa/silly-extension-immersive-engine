import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import { amountWords, purseWorth } from '../economy/money';
import { isCarried } from '../inventory/rules';
import { bondOf } from '../people/views';
import { PLAYER } from '../people/schema';
import type { Thread, ThreadStart, ThreadStatus } from './schema';

const DAY = 86400;

/** How a person stands with the player, one number (trust + affection + respect). */
export function bondScore(world: Readonly<World>, npcId: string): number {
  const b = bondOf(world, npcId, PLAYER);
  return b ? b.axes.trust + b.axes.affection + b.axes.respect : 0;
}

function carriedIds(world: Readonly<World>): string[] {
  return Object.values(world.items)
    .filter((i) => !world.economy.coins[i.id] && isCarried(world, i))
    .map((i) => i.id)
    .slice(0, 200);
}

/** What the player has now, kept when a thread opens. */
export function snapshot(world: Readonly<World>, npcIds: readonly string[]): ThreadStart {
  const bonds: Record<string, number> = {};
  for (const id of npcIds) bonds[id] = bondScore(world, id);
  const standing: Record<string, number> = {};
  for (const [id, s] of Object.entries(world.factions.standing)) standing[id] = s.standing;
  return { purseSg: Math.round(purseWorth(world) * 100) / 100, items: carriedIds(world), bonds, standing, marks: world.body.marks.length };
}

const list = (names: string[]) => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** The small "what changed" list at closing: money, things, people, standing and scars since the thread opened. */
export function whatChanged(world: Readonly<World>, t: Thread): string[] {
  const out: string[] = [];
  const s = t.start;
  const diff = purseWorth(world) - s.purseSg;
  if (Math.abs(diff) >= 0.5) out.push(`${diff > 0 ? 'Richer' : 'Poorer'} by ${amountWords(world, Math.abs(diff))}`);
  const now = carriedIds(world);
  const gained = now.filter((id) => !s.items.includes(id)).map((id) => world.items[id]?.name).filter((n): n is string => Boolean(n));
  const lost = s.items.filter((id) => !now.includes(id)).map((id) => world.items[id]?.name ?? null).filter((n): n is string => Boolean(n));
  if (gained.length > 0) out.push(`Gained ${list(gained.slice(0, 3))}${gained.length > 3 ? ' and more' : ''}`);
  if (lost.length > 0) out.push(`No longer have ${list(lost.slice(0, 3))}${lost.length > 3 ? ' and more' : ''}`);
  const people = new Set([...Object.keys(s.bonds), ...t.stakeholders.map((x) => x.npcId).filter((x): x is string => Boolean(x))]);
  if (t.giver?.npcId) people.add(t.giver.npcId);
  for (const id of people) {
    const n = world.npcs[id];
    if (!n) continue;
    const name = n.nameKnown ? n.name : n.knownAs || n.name;
    if (n.status === 'dead') {
      out.push(`${name} is dead`);
      continue;
    }
    const d = bondScore(world, id) - (s.bonds[id] ?? 0);
    if (d >= 12) out.push(`${name} thinks ${d >= 40 ? 'much ' : ''}better of you`);
    else if (d <= -12) out.push(`${name} thinks ${d <= -40 ? 'much ' : ''}worse of you`);
  }
  for (const [id, st] of Object.entries(world.factions.standing)) {
    const f = world.factions.list[id];
    const d = st.standing - (s.standing[id] ?? 0);
    if (!f || Math.abs(d) < 8) continue;
    out.push(`${f.name} ${d > 0 ? 'looks on you more kindly' : 'thinks less of you'}`);
  }
  const marks = world.body.marks.slice(s.marks);
  if (marks.length > 0) out.push(`Marked: ${list(marks.slice(0, 2))}`);
  return out.slice(0, 12);
}

/** When a thread's deadline falls, in words. */
export function deadlineWords(world: Readonly<World>, t: Thread): string {
  if (t.deadline === null) return '';
  const d = (t.deadline - world.clock.seconds) / DAY;
  const what = t.deadlineText ? ` (${t.deadlineText})` : '';
  if (d < 0) return `the time has run out${what}`;
  if (d < 1) return `today${what}`;
  if (d < 2) return `tomorrow${what}`;
  if (d < 14) return `in ${Math.round(d)} days${what}`;
  return `in about ${Math.round(d / 7)} weeks${what}`;
}

export function activeThreads(world: Readonly<World>): Thread[] {
  return Object.values(world.threads.list)
    .filter((t) => t.status === 'active')
    .sort((a, b) => b.lastProgress - a.lastProgress);
}

export function closedThreads(world: Readonly<World>): Thread[] {
  return Object.values(world.threads.list)
    .filter((t) => t.status !== 'active')
    .sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
}

export const STATUS_WORDS: Record<ThreadStatus, string> = { active: 'under way', done: 'done', failed: 'failed', dropped: 'let go' };

/** Days since a thread last moved. */
export function stalledDays(world: Readonly<World>, t: Thread): number {
  return (world.clock.seconds - t.lastProgress) / DAY;
}

/**
 * The world does not wait: a thread whose deadline passed fails on the daily tick (the ship sailed, the client found
 * someone else), and the director hears of it.
 */
export function threadsTick(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  for (const t of activeThreads(world)) {
    if (t.deadline === null || t.deadline > at) continue;
    const epilogue = t.deadlineText ? `Too late: ${t.deadlineText}.` : `The time ran out on ${t.title}.`;
    out.push({ type: 'thread.close', payload: { id: t.id, status: 'failed', epilogue: epilogue.slice(0, 400), changes: whatChanged(world, t) } });
  }
  return out;
}

/** Places of a thread's open leads that the player knows, for map markers. */
export function threadPlaces(world: Readonly<World>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const t of activeThreads(world)) {
    for (const l of t.leads) {
      if (l.done || !l.placeId) continue;
      const p = world.places[l.placeId];
      if (!p || (!p.nameKnown && p.firstVisited === null)) continue;
      out.set(l.placeId, [...(out.get(l.placeId) ?? []), t.title]);
    }
  }
  return out;
}
