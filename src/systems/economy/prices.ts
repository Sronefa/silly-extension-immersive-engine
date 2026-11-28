import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { skillTier } from '../body/skills';
import type { Item } from '../inventory/schema';
import { fromSeconds } from '../time/calendar';
import { mapPlaceFor, siteOf } from '../travel/geo';
import { amountWords, realmOf } from './money';
import { basePrice, categoryOf, CATEGORIES, ECON } from './packs';
import type { Merchant, PriceSeen } from './schema';

/**
 * Live prices per town: a base price moved by what the land around makes (cheaper) or lacks (dearer), the season
 * (food is dear before the harvest), a weekly drift, and shocks (war, siege, famine, a glut). Everything is computed
 * from the world and the date, so the same town on the same day always asks the same.
 */

const WEEK = 7 * 86400;

/** The map place whose market sets prices for a place (its town or site). */
export function marketOf(world: Readonly<World>, placeId: string | null = world.player.placeId): string | null {
  return siteOf(world, placeId)?.placeId ?? mapPlaceFor(world, placeId)?.id ?? placeId;
}

/** Categories the land around a market makes (cheap there) and lacks (dear there). */
export function marketGoods(world: Readonly<World>, market: string | null): { makes: string[]; lacks: string[] } {
  const site = market ? world.geo.sites[market] : undefined;
  const terrain = site?.terrain ?? 'town';
  const makes = [...(ECON.produces[terrain] ?? [])];
  if (site?.coast && !makes.includes('food')) makes.push('food');
  const lacks = CATEGORIES.filter((c) => !makes.includes(c) && stableRoll(world.id, 'lacks', market ?? '-', c) < 0.22);
  return { makes, lacks };
}

/** Food and drink are dearest before the harvest and cheapest after it. */
function seasonFactor(world: Readonly<World>, cat: string, t: number): number {
  if (cat !== 'food' && cat !== 'drink') return 1;
  let month = fromSeconds(t).month;
  if (world.settings.latitude < 0) month = ((month + 5) % 12) + 1;
  const curve = [1.05, 1.1, 1.15, 1.2, 1.25, 1.2, 1.05, 0.9, 0.85, 0.88, 0.95, 1.0];
  return curve[month - 1] ?? 1;
}

/** Shocks that hit this market for this category now. */
export function shockFactor(world: Readonly<World>, market: string | null, cat: string, t: number): { factor: number; reasons: string[] } {
  const realm = realmOf(world, market);
  let factor = 1;
  const reasons: string[] = [];
  for (const s of world.economy.shocks) {
    if (t < s.from || t >= s.until) continue;
    if (s.where !== null && s.where !== market && s.where !== realm) continue;
    if (s.category !== 'all' && s.category !== cat) continue;
    factor *= s.factor;
    reasons.push(s.reason);
  }
  return { factor, reasons };
}

/** What a template or service costs in a town today, sg (before a seller's markup). */
export function townPrice(world: Readonly<World>, what: string, placeId: string | null = world.player.placeId, t = world.clock.seconds, kind?: string): number {
  const market = marketOf(world, placeId);
  const cat = categoryOf(what, kind);
  const { makes, lacks } = marketGoods(world, market);
  let f = makes.includes(cat) ? 0.8 : lacks.includes(cat) ? 1.3 : 1;
  f *= seasonFactor(world, cat, t);
  f *= 0.92 + stableRoll(world.id, 'drift', market ?? '-', cat, Math.floor(t / WEEK)) * 0.16;
  f *= shockFactor(world, market, cat, t).factor;
  return basePrice(what, kind) * f;
}

/** Wear lowers what a thing fetches. */
export function conditionFactor(item: Item): number {
  let f = 1;
  if (item.state.broken) f *= 0.15;
  if (item.state.torn) f *= 0.6;
  if (item.state.bloody) f *= 0.8;
  if (item.gear) f *= Math.max(0.2, 1 - item.gear.damage * 0.7 - item.gear.rust * 0.4) * (1 + item.gear.quality * 0.25);
  if (item.uses !== null && item.food === null && item.uses === 0) f *= 0.1;
  return Math.max(0.05, f);
}

/** The key a template is priced by (one-off items by kind). */
export function priceKey(item: Item): string {
  return item.template || `kind:${item.kind}`;
}

/** What one of this item costs in a town, sg. */
export function itemTownPrice(world: Readonly<World>, item: Item, placeId: string | null = world.player.placeId): number {
  return townPrice(world, item.template || item.kind, placeId, world.clock.seconds, item.kind) * conditionFactor(item);
}

/** What a merchant asks for one, sg. */
export function askPrice(world: Readonly<World>, m: Merchant, item: Item): number {
  return itemTownPrice(world, item, m.placeId ?? world.player.placeId) * (1 + m.markup);
}

export interface SellQuote {
  /** What they pay for one, sg (0 = they will not buy). */
  offer: number;
  refused: string | null;
  /** They can only pay this much now (cash), sg. */
  cashLimited: boolean;
  /** A word on the offer ("a lowball: hides are not their trade"). */
  note: string;
}

/** What a merchant pays for one of the player's things. Stolen and marked goods go only to a fence. */
export function sellQuote(world: Readonly<World>, m: Merchant, item: Item): SellQuote {
  const stolen = world.law.stolen[item.id];
  const trade = ECON.trades[m.trade];
  if (m.changer || m.lender) return { offer: 0, refused: 'They deal in money, not goods.', cashLimited: false, note: '' };
  const base = itemTownPrice(world, item, m.placeId ?? world.player.placeId);
  if (stolen && !m.fence) {
    const recent = world.clock.seconds - stolen.at < 30 * 86400;
    if (stolen.marked || (recent && stableRoll(world.id, 'knows-stolen', item.id, m.npcId) < 0.5))
      return { offer: 0, refused: stolen.marked ? `It bears ${stolen.owner.name || 'its owner'}'s mark; they want nothing to do with it. Someone who asks no questions might.` : 'They look at it, then at you, and shake their head. Someone who asks no questions might.', cashLimited: false, note: '' };
  }
  const cat = categoryOf(item.template || item.kind, item.kind);
  const ours = trade ? trade.buys.includes(cat) : true;
  let offer = base * (m.fence ? 0.3 : m.buyRate * (ours ? 1 : 0.55));
  const note = m.fence ? 'a fence pays little and asks nothing' : ours ? '' : 'a lowball: not their trade';
  const cashLimited = offer * item.qty > m.cash;
  if (offer > m.cash) offer = m.cash;
  return { offer, refused: offer <= 0 ? 'They have no money to buy with.' : null, cashLimited, note };
}

/** Appraisal: what the player can tell of a thing's worth, in words. Untrained eyes only guess in wages. */
export function valueWords(world: Readonly<World>, sg: number, key: string): string {
  const tier = skillTier(world.body, 'appraisal');
  const days = sg / ECON.dayWage;
  if (tier <= 0) {
    if (days < 0.1) return 'a trifle';
    if (days < 0.5) return 'cheap';
    if (days < 2) return "about a day's wage";
    if (days < 7) return "a few days' wages";
    if (days < 30) return "weeks of wages";
    if (days < 150) return "months of wages";
    return 'a fortune';
  }
  const err = [0.35, 0.35, 0.25, 0.15, 0.1, 0.06, 0.03][tier] ?? 0.03;
  const guess = sg * (1 + (stableRoll(world.id, 'appraise', key, tier) * 2 - 1) * err);
  return `worth about ${amountWords(world, guess)}`;
}

/** The latest price the player knows for a thing in each other market, newest first. */
export function priceMemory(world: Readonly<World>, what: string, except: string | null = marketOf(world)): (PriceSeen & { stale: boolean })[] {
  const best = new Map<string, PriceSeen>();
  for (const p of world.economy.prices) {
    if (p.what !== what || p.placeId === except) continue;
    const cur = best.get(p.placeId);
    if (!cur || cur.at < p.at) best.set(p.placeId, p);
  }
  return [...best.values()].sort((a, b) => b.at - a.at).map((p) => ({ ...p, stale: world.clock.seconds - p.at > 30 * 86400 }));
}
