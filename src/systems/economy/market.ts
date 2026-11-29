import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { stowLocation } from '../inventory/actions';
import { itemId, makeItem } from '../inventory/make';
import { ITEM_TEMPLATES } from '../inventory/packs';
import { isCarried, items } from '../inventory/rules';
import type { Item } from '../inventory/schema';
import { npcLabel } from '../tracker/views';
import { amountWords, changeCoins, coinsOf, faceSg, giveCoins, isCoinItem, localCurrency, metalSg, payPatches, readCoin, receiveCoins } from './money';
import { ECON } from './packs';
import { askPrice, marketOf, priceKey, sellQuote, valueWords } from './prices';
import type { Merchant } from './schema';

/**
 * Merchants are people with real stock (items they hold), limited cash and a buy/sell spread. Buying moves one of
 * their items to the player and coins the other way (with change in local money); selling moves the player's item
 * to them and their cash out as coins. A fence buys what others refuse; a changer turns foreign coin into local.
 */

const RESTOCK = 7 * 86400;

const lerp = (r: [number, number], t: number) => r[0] + (r[1] - r[0]) * t;

/** A merchant record for a person, from a trade (stock comes with `stockPatches`). */
export function newMerchant(world: Readonly<World>, npcId: string, trade: string): Merchant {
  const tr = ECON.trades[trade] ?? ECON.trades.general!;
  const sc = ECON.scales[tr.scale]!;
  const greed = world.mechanics.social.profiles[npcId]?.greed ?? stableRoll(world.id, 'greed', npcId);
  return {
    npcId,
    trade,
    scale: tr.scale,
    cash: Math.round(lerp(tr.cash, stableRoll(world.id, 'cash', npcId)) * 100) / 100,
    markup: Math.round(lerp(sc.markup, greed) * 100) / 100,
    buyRate: Math.round(lerp(sc.buyRate, 1 - greed) * 100) / 100,
    placeId: world.player.placeId,
    stockedAt: world.clock.seconds,
    fence: Boolean(tr.fence),
    changer: Boolean(tr.changer),
    lender: Boolean(tr.lender),
  };
}

/** What a merchant has for sale (their items, coins aside). */
export function stockOf(world: Readonly<World>, npcId: string): Item[] {
  return items(world).filter((i) => i.loc.at === 'npc' && i.loc.npcId === npcId && !isCoinItem(i));
}

/** Fill a merchant's shelves up to their trade's usual stock (on first meeting, then weekly). */
export function stockPatches(world: Readonly<World>, m: Merchant, week = Math.floor(world.clock.seconds / RESTOCK)): Patch[] {
  const tr = ECON.trades[m.trade];
  if (!tr) return [];
  const have = stockOf(world, m.npcId);
  const out: Patch[] = [];
  const taken: Record<string, unknown> = {};
  for (const [tpl, range] of Object.entries(tr.stock)) {
    if (!ITEM_TEMPLATES[tpl]) continue;
    const want = Math.round(lerp(range, stableRoll(world.id, 'stock', m.npcId, tpl, week)));
    const cur = have.filter((i) => i.template === tpl).reduce((s, i) => s + i.qty, 0);
    if (want <= cur) continue;
    const stack = have.find((i) => i.template === tpl);
    if (stack) out.push({ type: 'item.update', payload: { id: stack.id, changes: { qty: stack.qty + want - cur } } });
    else {
      const id = itemId(world, `${tpl}-${m.npcId}`, taken);
      taken[id] = true;
      out.push({ type: 'item.add', payload: makeItem(world, id, tpl, { at: 'npc', npcId: m.npcId }, { qty: want - cur }) });
    }
  }
  return out;
}

/** The merchants standing with the player now. */
export function merchantsHere(world: Readonly<World>): Merchant[] {
  return world.scene.present.map((id) => world.economy.merchants[id]).filter((m): m is Merchant => Boolean(m));
}

export interface Ware {
  item: Item;
  /** Asking price for one, sg, and in local words. */
  ask: number;
  askWords: string;
  /** What the player's eye tells of its worth. */
  worth: string;
}

export function waresOf(world: Readonly<World>, m: Merchant): Ware[] {
  return stockOf(world, m.npcId)
    .map((item) => {
      const ask = askPrice(world, m, item);
      return { item, ask, askWords: amountWords(world, ask), worth: valueWords(world, ask / (1 + m.markup), priceKey(item)) };
    })
    .sort((a, b) => a.ask - b.ask);
}

/** The world's items as they stand after some item patches (adds, moves, removes, qty updates), for placing more. */
function itemsView(world: Readonly<World>, patches: readonly Patch[]): World {
  const next = { ...world.items };
  for (const p of patches) {
    const x = p.payload as { id: string; loc?: Item['loc']; changes?: Partial<Item> } & Item;
    if (p.type === 'item.add') next[x.id] = x;
    else if (p.type === 'item.remove') delete next[x.id];
    else if (p.type === 'item.move' && next[x.id]) next[x.id] = { ...next[x.id]!, loc: x.loc! };
    else if (p.type === 'item.update' && next[x.id]) next[x.id] = { ...next[x.id]!, ...x.changes };
  }
  return { ...world, items: next } as World;
}

export type TradeResult = { patches: Patch[]; text: string } | { error: string };

const who = (world: Readonly<World>, npcId: string) => (world.npcs[npcId] ? npcLabel(world.npcs[npcId]!) : 'the merchant');

/** Buy one of a merchant's items (at their asking price, or a price struck by haggling). */
export function buyPatches(world: Readonly<World>, npcId: string, stockId: string, priceSg?: number): TradeResult {
  const m = world.economy.merchants[npcId];
  const stock = world.items[stockId];
  if (!m || !stock || stock.loc.at !== 'npc' || stock.loc.npcId !== npcId) return { error: 'They do not have that for sale.' };
  const price = priceSg ?? askPrice(world, m, stock);
  const paid = payPatches(world, price, { npcId, merchant: m });
  if ('error' in paid) return paid;
  const patches = [...paid.patches];
  // The bought thing goes where there is room once the coins have changed hands (change can fill a hand).
  const after = itemsView(world, patches);
  let bought: Item;
  if (stock.qty > 1) {
    patches.push({ type: 'item.update', payload: { id: stock.id, changes: { qty: stock.qty - 1 } } });
    bought = { ...structuredClone(stock), id: itemId(after, stock.name), qty: 1 };
    patches.push({ type: 'item.add', payload: { ...bought, loc: stowLocation(after, bought) } });
  } else {
    bought = stock;
    patches.push({ type: 'item.move', payload: { id: stock.id, loc: stowLocation(after, stock) } });
  }
  patches.push({ type: 'economy.price.seen', payload: { placeId: marketOf(world) ?? world.player.placeId ?? '-', what: priceKey(stock), sg: price, source: `bought from ${who(world, npcId)}` } });
  const words = amountWords(world, price);
  const change = paid.plan.change > 0.001 ? `, with ${amountWords(world, paid.plan.change)} back` : '';
  const text = `bought ${bought.name} from ${who(world, npcId)} for ${words}${change}`;
  patches.push({ type: 'player.action', payload: { text } });
  return { patches, text };
}

/** Sell one of the player's things to a merchant. */
export function sellPatches(world: Readonly<World>, npcId: string, itemIdToSell: string): TradeResult {
  const m = world.economy.merchants[npcId];
  const item = world.items[itemIdToSell];
  if (!m || !item || !isCarried(world, item)) return { error: 'You do not have that with you.' };
  if (isCoinItem(item)) return { error: 'Change money with a money changer.' };
  const q = sellQuote(world, m, item);
  if (q.refused) return { error: q.refused };
  const local = localCurrency(world);
  if (!local) return { error: 'There is no money here to be paid in.' };
  const coins = changeCoins(world, q.offer, local);
  const paidSg = coins.reduce((s, c) => s + faceSg(world, c.type) * c.qty, 0);
  if (paidSg <= 0) return { error: 'It is worth less than their smallest coin.' };
  const patches: Patch[] = [];
  if (item.qty > 1) patches.push({ type: 'item.update', payload: { id: item.id, changes: { qty: item.qty - 1 } } });
  else patches.push({ type: 'item.move', payload: { id: item.id, loc: { at: 'npc', npcId } } });
  patches.push({ type: 'economy.merchant.cash', payload: { npcId, delta: -paidSg } });
  patches.push(...receiveCoins(world, coins));
  const words = amountWords(world, paidSg);
  const text = `sold ${item.name} to ${who(world, npcId)} for ${words}${q.note ? ` (${q.note})` : ''}`;
  patches.push({ type: 'player.action', payload: { text } });
  return { patches, text };
}

/** A money changer turns a stack of coins into local money, at its weight less the fee. */
export function changePatches(world: Readonly<World>, npcId: string, coinItemId: string): TradeResult {
  const m = world.economy.merchants[npcId];
  const item = world.items[coinItemId];
  const local = localCurrency(world);
  if (!m?.changer) return { error: 'They do not change money.' };
  if (!item || !local) return { error: 'Nothing to change.' };
  const r = readCoin(world, item, m);
  if (!r) return { error: 'They do not know that coin.' };
  if (r.each <= 0) return { error: r.why };
  const coins = changeCoins(world, r.each * item.qty, local);
  const sg = coins.reduce((s, c) => s + faceSg(world, c.type) * c.qty, 0);
  if (sg <= 0) return { error: 'Too little to change.' };
  if (sg > m.cash) return { error: 'They cannot cover that much today.' };
  const patches: Patch[] = [...giveCoins(world, [{ itemId: item.id, qty: item.qty }], null), { type: 'economy.merchant.cash', payload: { npcId, delta: metalSg(r.type, r.mark) * item.qty - sg } }];
  let view = world as World;
  view = { ...view, items: Object.fromEntries(Object.entries(view.items).filter(([k]) => k !== item.id)) } as World;
  patches.push(...receiveCoins(view, coins));
  const text = `changed ${item.qty} ${item.qty === 1 ? r.type.name : r.type.plural} into ${amountWords(world, sg)} with ${who(world, npcId)}`;
  patches.push({ type: 'player.action', payload: { text } });
  return { patches, text };
}

/** The local coins a merchant pays out, for prompts ("bits and marks"). */
export function localCoinNames(world: Readonly<World>): string {
  const local = localCurrency(world);
  if (!local) return 'no money of its own';
  const c = coinsOf(world, local.id);
  return `${local.name}: ${c.map((x) => `${x.plural} (${x.face} ${x.face === 1 ? local.unit : local.unitPlural})`).join(', ')}`;
}
