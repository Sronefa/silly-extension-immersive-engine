import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { realmOf } from '../economy/money';
import { PLAYER } from '../people/schema';
import { siteOf } from '../travel/geo';
import { DAY, HOUR, within } from './engine';
import type { Letter, LetterVia, WhoRef } from './schema';

/**
 * Letters and messengers at real travel speed: a carrier does about 30 km a day after a day's wait for the bag to
 * go, a hired rider 80, a ship 120 on a good wind. Some letters are lost on the way, and some are opened by someone
 * who has an interest (the watch when the player is wanted, a person with a grudge). Both are decided when it is
 * sent, by a stable roll, so a replay keeps the same fate.
 */

const KM_PER_DAY: Record<LetterVia, number> = { carrier: 30, rider: 80, ship: 120, hand: 25 };
const WAIT_DAYS: Record<LetterVia, number> = { carrier: 1, rider: 0.15, ship: 1.5, hand: 0 };

export function distanceKm(world: Readonly<World>, a: string | null, b: string | null): number | null {
  const sa = siteOf(world, a);
  const sb = siteOf(world, b);
  if (!sa || !sb) return null;
  return Math.hypot(sa.x - sb.x, sa.y - sb.y);
}

/** Days a letter takes; unknown distances count as a few days' carrying. */
export function letterDays(km: number | null, via: LetterVia): number {
  if (km === null) return via === 'rider' ? 1.5 : via === 'hand' ? 2 : 3;
  if (km < 3) return via === 'carrier' ? 0.5 : 0.1;
  return WAIT_DAYS[via] + km / KM_PER_DAY[via];
}

/** Who might open the player's letters on the way, and how likely, from the world as it is. */
function interceptRisk(world: Readonly<World>): { p: number; who: string | null } {
  const realm = realmOf(world);
  const heat = realm ? (world.law.jurisdictions[realm]?.heat ?? 0) : 0;
  if (heat >= 40) return { p: 0.25, who: `the watch of ${world.law.jurisdictions[realm!]!.name}` };
  for (const b of Object.values(world.people.bonds)) {
    if (b.to !== PLAYER) continue;
    const n = world.npcs[b.from];
    if (!n || n.status !== 'alive' || n.importance === 'background') continue;
    if (b.axes.trust + b.axes.affection + b.axes.respect <= -80) return { p: 0.12, who: n.name };
  }
  return { p: 0.02, who: 'a curious courier' };
}

export interface SendInput {
  to: WhoRef;
  text: string;
  via: LetterVia;
  /** Sent to the player (from the story or an NPC's reply). */
  toPlayer?: boolean;
  from?: WhoRef;
  /** Where the letter goes: the recipient's place, or the player's home. */
  toPlaceId?: string | null;
  fromPlaceId?: string | null;
}

/** A letter on its way, with its arrival time and its fate decided now. */
export function planLetter(world: Readonly<World>, p: SendInput): Letter {
  const now = world.clock.seconds;
  const id = `l${world.life.seq + 1}-${Math.floor(stableRoll(world.id, now, p.to.name, p.text) * 1e6).toString(36)}`;
  const toPlayer = p.toPlayer ?? false;
  const fromPlace = p.fromPlaceId ?? (toPlayer ? (p.from?.npcId ? (world.npcs[p.from.npcId]?.placeId ?? null) : null) : world.player.placeId);
  const toPlace = p.toPlaceId !== undefined ? p.toPlaceId : toPlayer ? (world.life.home?.placeId ?? world.player.placeId) : p.to.npcId ? (world.npcs[p.to.npcId]?.placeId ?? null) : null;
  const km = distanceKm(world, fromPlace, toPlace);
  const days = letterDays(km, p.via);
  const roll = stableRoll(world.id, 'letter', id, p.text.length);
  const lost = p.via === 'hand' ? 0.01 : Math.min(0.12, 0.02 + (km ?? 90) / 5000) * (p.via === 'rider' ? 0.5 : 1);
  const risk = toPlayer ? { p: 0.01, who: 'a curious courier' } : interceptRisk(world);
  const fate = roll < lost ? 'lost' : roll < lost + risk.p ? 'intercepted' : 'arrives';
  return {
    id,
    from: p.from ?? { npcId: null, name: world.player.name || 'the player' },
    to: p.to,
    toPlayer,
    text: p.text.slice(0, 1500),
    sentAt: now,
    arriveAt: now + Math.round(days * DAY),
    toPlaceId: toPlace,
    via: p.via,
    state: 'travelling',
    readBy: [],
    fate,
    interceptor: fate === 'intercepted' ? risk.who : null,
    answered: false,
  };
}

/** Letters due by `at`: they arrive, are lost, or arrive opened. */
export function lettersTick(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  for (const l of Object.values(world.life.letters)) {
    if (l.state !== 'travelling' || l.arriveAt > at) continue;
    out.push({ type: 'life.letter.arrive', payload: { id: l.id } });
    if (l.fate === 'lost') continue;
    if (!l.toPlayer && l.to.npcId && world.npcs[l.to.npcId]) {
      out.push({
        type: 'people.remember',
        payload: { npcId: l.to.npcId, placeId: world.npcs[l.to.npcId]!.placeId, who: [PLAYER], about: PLAYER, text: `Got a letter from ${l.from.name}: "${l.text.slice(0, 240)}"`, emotion: '', importance: 6, source: 'told', confidence: 1, core: false },
      });
    }
  }
  return out;
}

/** A letter waiting for the player can be read where it was sent to (or anywhere, if it follows them). */
export function letterHere(world: Readonly<World>, l: Letter): boolean {
  return l.toPlaceId === null || within(world, l.toPlaceId);
}

/** Letters to the player that have come and are not read yet. */
export function inbox(world: Readonly<World>): Letter[] {
  return Object.values(world.life.letters)
    .filter((l) => l.toPlayer && l.state === 'arrived')
    .sort((a, b) => a.arriveAt - b.arriveAt);
}

export function letterDaysWords(l: Letter, now: number): string {
  const d = (l.arriveAt - now) / DAY;
  if (d <= 0) return 'should be there by now';
  if (d < 1) return `about ${Math.max(1, Math.round(d * 24))} hours more`;
  return `about ${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'} more`;
}

/** The people who have a letter from the player they have not answered (for the off-screen tick). */
export function unanswered(world: Readonly<World>, npcId: string): Letter | null {
  return Object.values(world.life.letters).find((l) => !l.toPlayer && l.to.npcId === npcId && l.state === 'arrived' && !l.answered) ?? null;
}

export const LETTER_HOUR = HOUR;
