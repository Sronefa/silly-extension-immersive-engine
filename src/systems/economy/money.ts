import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { Place, World } from '../../core/world';
import { stowLocation } from '../inventory/actions';
import { itemId, makeItem } from '../inventory/make';
import { contents, freeSpot, isCarried, items } from '../inventory/rules';
import type { Item, ItemLocation } from '../inventory/schema';
import { placeChain } from '../tracker/views';
import { ECON } from './packs';
import type { CoinMark, CoinType, Currency, Merchant } from './schema';

/**
 * Coins as real metal. At home a coin passes at its face; abroad it is weighed for its silver or gold (less a cut)
 * or refused outright; clipped coins are weighed everywhere; fakes pass until someone bites them.
 */

/** The realm a place belongs to: its outermost region, else its outermost town, else null (the open road). */
export function realmOf(world: Readonly<World>, placeId: string | null = world.player.placeId): string | null {
  let chain: Place[] = placeChain(world, placeId);
  if (chain.length === 0 || chain.every((p) => p.id.startsWith('p-road-') || p.id.startsWith('p-spot-'))) {
    const j = world.travel.journey;
    if (j) chain = placeChain(world, j.from);
  }
  const region = [...chain].reverse().find((p) => p.kind === 'region');
  if (region) return region.id;
  const town = [...chain].reverse().find((p) => p.kind === 'settlement');
  return town?.id ?? null;
}

export function isCoinItem(item: Item): boolean {
  return item.template === 'coins' || item.tags.includes('money');
}

export function currencyOf(world: Readonly<World>, realm: string | null): Currency | null {
  const id = realm ? world.economy.mints[realm] : null;
  return (id && world.economy.currencies[id]) || (world.economy.home ? world.economy.currencies[world.economy.home] ?? null : null);
}

/** The money of the place the player is in. */
export function localCurrency(world: Readonly<World>, placeId: string | null = world.player.placeId): Currency | null {
  return currencyOf(world, realmOf(world, placeId));
}

export function coinsOf(world: Readonly<World>, currencyId: string): CoinType[] {
  return Object.values(world.economy.coinTypes)
    .filter((c) => c.currency === currencyId)
    .sort((a, b) => a.face - b.face);
}

/** Metal in one coin, sg. */
export function metalSg(ct: CoinType, mark: Pick<CoinMark, 'clip' | 'fake'>): number {
  const perGram = ECON.metals[ct.metal] ?? 1;
  if (mark.fake) return ct.grams * (ECON.metals.copper ?? 0.012) * 1.5;
  return ct.grams * (1 - mark.clip) * ct.purity * perGram;
}

/** Face value of one coin at home, sg. */
export function faceSg(world: Readonly<World>, ct: CoinType): number {
  const cur = world.economy.currencies[ct.currency];
  return ct.face * (cur?.unitSg ?? 0.1);
}

export interface CoinRead {
  item: Item;
  type: CoinType;
  mark: CoinMark;
  /** Worth of one coin to this buyer, sg (0 = refused). */
  each: number;
  /** Home money here, weighed, or refused. */
  how: 'face' | 'weighed' | 'refused';
  why: string;
}

/** What one coin is worth to a seller here (a merchant, or anyone when null). */
export function readCoin(world: Readonly<World>, item: Item, merchant: Merchant | null = null): CoinRead | null {
  const mark = world.economy.coins[item.id];
  const type = mark ? world.economy.coinTypes[mark.type] : undefined;
  if (!mark || !type) return null;
  const local = localCurrency(world);
  const home = local?.id === type.currency;
  const metal = metalSg(type, mark);
  const face = faceSg(world, type);
  const scale = merchant?.scale ?? 'shop';
  const takesGold = ECON.scales[scale]?.takesGold ?? true;
  const cur = world.economy.currencies[type.currency];
  // Someone bites the coin: a fake is caught by a careful seller (changers always catch it).
  if (mark.fake) {
    const catches = merchant ? (merchant.changer ? 1 : scale === 'house' ? 0.85 : scale === 'shop' ? 0.65 : 0.45) : 0.5;
    if (stableRoll(world.id, 'bite', item.id, merchant?.npcId ?? '') < catches) return { item, type, mark, each: 0, how: 'refused', why: 'false coin: it bends and shows base metal' };
    return { item, type, mark, each: home ? face : metal * 30, how: home ? 'face' : 'weighed', why: 'passes, for now' };
  }
  if (merchant?.changer) return { item, type, mark, each: metal * (home ? 1 : 0.96), how: 'weighed', why: home ? 'at its weight' : 'weighed, less a 4% fee' };
  if (type.metal === 'gold' && !takesGold) return { item, type, mark, each: 0, how: 'refused', why: 'gold is too much for a stall; try a money changer' };
  if (home && mark.clip <= 0.04) return { item, type, mark, each: face, how: 'face', why: 'good money here' };
  if (type.metal === 'copper' || type.metal === 'brass') {
    if (home) return { item, type, mark, each: face * 0.5, how: 'weighed', why: 'clipped copper, taken at half' };
    return { item, type, mark, each: 0, how: 'refused', why: `foreign copper (${cur?.name ?? 'strange coin'}) is no good here` };
  }
  const cut = merchant ? (scale === 'stall' ? 0.2 : scale === 'shop' ? 0.12 : 0.08) : 0.12;
  return { item, type, mark, each: metal * (1 - cut), how: 'weighed', why: mark.clip > 0.04 ? 'clipped: weighed, not counted' : `foreign (${cur?.name ?? 'strange coin'}): weighed, less a cut` };
}

/** Every coin stack the player carries, read for this seller. */
export function purse(world: Readonly<World>, merchant: Merchant | null = null): CoinRead[] {
  return items(world)
    .filter((i) => isCoinItem(i) && isCarried(world, i))
    .map((i) => readCoin(world, i, merchant))
    .filter((r): r is CoinRead => r !== null);
}

/** What the player's carried money is worth here, sg. */
export function purseWorth(world: Readonly<World>, merchant: Merchant | null = null): number {
  return purse(world, merchant).reduce((s, r) => s + r.each * r.item.qty, 0);
}

/** "3 marks and 4 bits" for an amount in sg, in a currency (the local one by default). */
export function amountWords(world: Readonly<World>, sg: number, currency: Currency | null = localCurrency(world)): string {
  if (!currency) return `${Math.round(sg * 100) / 100} silver weight`;
  const coins = coinsOf(world, currency.id).filter((c) => c.metal !== 'gold');
  let units = Math.round(sg / currency.unitSg);
  if (units <= 0) return sg > 0 ? `less than a ${currency.unit}` : `nothing`;
  const parts: string[] = [];
  for (const c of [...coins].reverse()) {
    if (parts.length >= 2) break;
    const n = Math.floor(units / c.face);
    if (n > 0) {
      parts.push(`${n} ${n === 1 ? c.name : c.plural}`);
      units -= n * c.face;
    }
  }
  if (units > 0 && parts.length < 2) parts.push(`${units} ${units === 1 ? currency.unit : currency.unitPlural}`);
  return parts.join(' and ') || `less than a ${currency.unit}`;
}

/** A coin stack's label for the purse ("14 Velmar marks"). */
export function stackLabel(world: Readonly<World>, r: Pick<CoinRead, 'item' | 'type' | 'mark'>): string {
  const local = localCurrency(world);
  const cur = world.economy.currencies[r.type.currency];
  const n = r.item.qty;
  const name = n === 1 ? r.type.name : r.type.plural;
  const where = local?.id === r.type.currency || !cur?.realm ? '' : `${world.places[cur.realm]?.name ?? ''} `;
  return `${n} ${where}${name}${r.mark.clip > 0.04 ? ' (clipped)' : ''}`.replace(/\s+/g, ' ');
}

export interface PayPlan {
  /** Coins handed over: item id and how many. */
  give: { itemId: string; qty: number }[];
  /** What they are worth to the seller, sg. */
  paid: number;
  /** Change owed back, sg. */
  change: number;
  /** Coins refused on the way (shown to the player). */
  refused: CoinRead[];
}

/**
 * How the player pays `sg` here: the coins worth most to the seller first, then one more coin to cover the rest
 * (the smallest that does), and change back from the seller. Null when the purse is not enough.
 */
export function payPlan(world: Readonly<World>, sg: number, merchant: Merchant | null = null): PayPlan | null {
  const reads = purse(world, merchant);
  const ok = reads.filter((r) => r.each > 0).sort((a, b) => b.each - a.each);
  const refused = reads.filter((r) => r.each <= 0);
  const eps = 1e-6;
  let left = sg;
  const give = new Map<string, number>();
  const avail = new Map(ok.map((r) => [r.item.id, r.item.qty]));
  for (const r of ok) {
    if (left <= eps) break;
    const n = Math.min(avail.get(r.item.id)!, Math.floor((left + eps) / r.each));
    if (n > 0) {
      give.set(r.item.id, n);
      avail.set(r.item.id, avail.get(r.item.id)! - n);
      left -= n * r.each;
    }
  }
  if (left > eps) {
    const cover = [...ok].filter((r) => avail.get(r.item.id)! > 0 && r.each >= left - eps).sort((a, b) => a.each - b.each)[0];
    if (!cover) return null;
    give.set(cover.item.id, (give.get(cover.item.id) ?? 0) + 1);
    left -= cover.each;
  }
  const paid = sg - left;
  return { give: [...give].map(([itemId, qty]) => ({ itemId, qty })), paid, change: Math.max(0, paid - sg), refused };
}

/** Coins of a currency that make up an amount (largest first, gold only for big sums), as counts by coin type. */
export function changeCoins(world: Readonly<World>, sg: number, currency: Currency): { type: CoinType; qty: number }[] {
  let units = Math.floor(sg / currency.unitSg + 1e-6);
  const out: { type: CoinType; qty: number }[] = [];
  for (const c of [...coinsOf(world, currency.id)].reverse()) {
    if (c.metal === 'gold' && units < c.face * 3) continue;
    const n = Math.floor(units / c.face);
    if (n > 0) {
      out.push({ type: c, qty: n });
      units -= n * c.face;
    }
  }
  return out;
}

/** Where coins the player receives go: a carried purse with room, else any carried container, else a hand. */
function purseLocation(world: Readonly<World>, coin: Item): ItemLocation {
  const draft = { ...world, items: { ...world.items, [coin.id]: { ...coin, loc: { at: 'place', placeId: null } as ItemLocation } } } as World;
  for (const pouch of items(world).filter((i) => i.template === 'belt-pouch' && isCarried(world, i))) {
    const spot = freeSpot(draft, pouch, coin);
    if (spot) return { at: 'in', containerId: pouch.id, ...spot };
  }
  const stowed = stowLocation(world, coin, false);
  return stowed.at === 'place' ? stowLocation(world, coin, true) : stowed;
}

/** Patches that hand coins over (whole stacks go, part stacks shrink). `to` is an NPC id or null (gone). */
export function giveCoins(world: Readonly<World>, give: { itemId: string; qty: number }[], to: string | null): Patch[] {
  const out: Patch[] = [];
  for (const g of give) {
    const item = world.items[g.itemId];
    if (!item || g.qty <= 0) continue;
    if (g.qty >= item.qty) {
      if (to && world.npcs[to]) out.push({ type: 'item.move', payload: { id: item.id, loc: { at: 'npc', npcId: to } } });
      else out.push({ type: 'item.remove', payload: { id: item.id } });
    } else out.push({ type: 'item.update', payload: { id: item.id, changes: { qty: item.qty - g.qty } } });
  }
  return out;
}

/**
 * Patches that put coins in the player's purse: onto a carried stack of the same good coin, else a new stack.
 * `taken` keeps ids unique within one batch.
 */
export function receiveCoins(world: Readonly<World>, coins: { type: CoinType; qty: number; clip?: number; fake?: boolean }[], taken: Record<string, unknown> = {}): Patch[] {
  const out: Patch[] = [];
  // Stacks added in this batch take their room in the purse before the next one looks.
  let view = world as World;
  for (const c of coins) {
    if (c.qty <= 0) continue;
    const clip = c.clip ?? 0;
    const fake = c.fake ?? false;
    const same = items(view).find((i) => {
      const m = view.economy.coins[i.id];
      return isCoinItem(i) && isCarried(view, i) && m && m.type === c.type.id && Math.abs(m.clip - clip) < 0.01 && m.fake === fake;
    });
    if (same) {
      out.push({ type: 'item.update', payload: { id: same.id, changes: { qty: same.qty + c.qty } } });
      view = { ...view, items: { ...view.items, [same.id]: { ...same, qty: same.qty + c.qty } } } as World;
      continue;
    }
    const id = itemId(view, c.type.plural, taken);
    taken[id] = true;
    const base = makeItem(view, id, 'coins', { at: 'place', placeId: view.player.placeId }, { name: c.type.plural, qty: c.qty });
    const item: Item = { ...base, weightKg: Math.round(c.type.grams) / 1000 || 0.001, tags: [...new Set([...base.tags, 'money', c.type.metal])] };
    const placed: Item = { ...item, loc: purseLocation(view, item) };
    out.push({ type: 'item.add', payload: placed });
    out.push({ type: 'economy.coin.mark', payload: { itemId: id, mark: { type: c.type.id, clip, fake } } });
    view = { ...view, items: { ...view.items, [id]: placed }, economy: { ...view.economy, coins: { ...view.economy.coins, [id]: { type: c.type.id, clip, fake } } } } as World;
  }
  return out;
}

/** Pay `sg` to someone (a merchant gets the money as cash; anyone else gets the coins). */
export function payPatches(world: Readonly<World>, sg: number, to: { npcId: string | null; merchant: Merchant | null }): { patches: Patch[]; plan: PayPlan } | { error: string } {
  const plan = payPlan(world, sg, to.merchant);
  if (!plan) {
    const r = purse(world, to.merchant).filter((x) => x.each <= 0);
    return { error: r.length > 0 ? `Not enough money they will take (${r[0]!.why}).` : 'Not enough money.' };
  }
  const patches: Patch[] = giveCoins(world, plan.give, to.merchant ? null : to.npcId);
  if (to.merchant) {
    const local = localCurrency(world);
    const changeBack = local ? changeCoins(world, Math.min(plan.change, to.merchant.cash + plan.paid), local) : [];
    const changeSg = changeBack.reduce((s, c) => s + faceSg(world, c.type) * c.qty, 0);
    patches.push({ type: 'economy.merchant.cash', payload: { npcId: to.merchant.npcId, delta: plan.paid - changeSg } });
    if (local && changeBack.length > 0) {
      // The coins already handed over are gone from the world view the change is merged into.
      let view = world as World;
      for (const p of patches) if (p.type === 'item.remove') view = { ...view, items: Object.fromEntries(Object.entries(view.items).filter(([k]) => k !== (p.payload as { id: string }).id)) } as World;
      patches.push(...receiveCoins(view, changeBack));
    }
  }
  return { patches, plan };
}

/** The coin type the story means ("silver marks", "a gold crown", "pennies"), local money first. */
export function findCoinType(world: Readonly<World>, name: string | null): CoinType | null {
  const all = Object.values(world.economy.coinTypes);
  if (all.length === 0) return null;
  const local = localCurrency(world);
  const order = (list: CoinType[]) => [...list.filter((c) => c.currency === local?.id), ...list.filter((c) => c.currency === world.economy.home && c.currency !== local?.id), ...list.filter((c) => c.currency !== local?.id && c.currency !== world.economy.home)];
  const n = (name ?? '').trim().toLowerCase();
  if (!n) return order(all).find((c) => c.metal === 'silver') ?? order(all)[0] ?? null;
  const ranked = order(all);
  const hit = ranked.find((c) => n.includes(c.plural.toLowerCase()) || n.includes(c.name.toLowerCase()) || n.includes(c.id));
  if (hit) return hit;
  // A currency named by its realm ("Harrowgate money").
  for (const cur of Object.values(world.economy.currencies)) {
    const realmName = cur.realm ? world.places[cur.realm]?.name.toLowerCase() : '';
    if (realmName && n.includes(realmName)) return coinsOf(world, cur.id).find((c) => c.metal === 'silver') ?? coinsOf(world, cur.id)[0] ?? null;
  }
  const unit = Object.values(world.economy.currencies).find((c) => n.includes(c.unit) || n.includes(c.unitPlural));
  if (unit) return coinsOf(world, unit.id)[0] ?? null;
  for (const metal of ['gold', 'silver', 'copper'] as const) if (n.includes(metal)) return ranked.find((c) => c.metal === metal) ?? null;
  return ranked.find((c) => c.metal === 'silver') ?? ranked[0] ?? null;
}

/** Everything in a container counted (for a stash or a till). */
export function moneyIn(world: Readonly<World>, containerId: string): number {
  return contents(world, containerId)
    .map((i) => readCoin(world, i))
    .filter((r): r is CoinRead => r !== null)
    .reduce((s, r) => s + r.each * r.item.qty, 0);
}
