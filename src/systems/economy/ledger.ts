import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { slug } from '../tracker/delta';
import { fromSeconds } from '../time/calendar';
import { findCoinType, isCoinItem, realmOf } from './money';
import { ECON } from './packs';
import type { CoinType, Currency, Debt, Property } from './schema';

/**
 * The slow side of money: realms get their mints as the story reaches them, untagged coins become real coins,
 * debts accrue and go to collectors and court, dues fall due, and property earns into its till.
 */

const DAY = 86400;

/** A new currency for a realm, from a pack template (a debased mint now and then). */
export function newCurrency(world: Readonly<World>, realm: string | null, home: boolean): { currency: Currency; coins: CoinType[] } {
  const ids = Object.keys(ECON.currencies);
  const pick = ids[Math.floor(stableRoll(world.id, 'mint', realm ?? 'home') * ids.length)] ?? ids[0]!;
  const tpl = ECON.currencies[pick]!;
  const realmName = realm ? world.places[realm]?.name ?? '' : '';
  const main = tpl.coins.find((c) => c.metal === 'silver') ?? tpl.coins[0]!;
  const id = home && !realm ? 'cur-home' : `cur-${slug(realmName || 'home')}`;
  const debased = stableRoll(world.id, 'debased', realm ?? 'home') < 0.3 ? 0.8 + stableRoll(world.id, 'debase-by', realm ?? 'home') * 0.15 : 1;
  const currency: Currency = {
    id: world.economy.currencies[id] ? `${id}-${Object.keys(world.economy.currencies).length}` : id,
    name: realmName ? `${realmName} ${main.name}` : main.name,
    realm,
    template: pick,
    unit: tpl.coins[0]!.name,
    unitPlural: tpl.coins[0]!.plural,
    unitSg: tpl.unitSg,
  };
  const coins: CoinType[] = tpl.coins.map((c) => ({
    id: `${currency.id}-${c.id}`,
    currency: currency.id,
    name: c.name,
    plural: c.plural,
    metal: c.metal,
    grams: c.grams,
    purity: c.metal === 'silver' || c.metal === 'gold' ? Math.round(c.purity * debased * 1000) / 1000 : c.purity,
    face: c.face,
  }));
  return { currency, coins };
}

/** Mints for the realm the player is in, and real coins for any money the story gave without saying what. */
export function ensureMoney(world: Readonly<World>): Patch[] {
  const out: Patch[] = [];
  const e = world.economy;
  const realm = realmOf(world);
  let view = world as World;
  const addCurrency = (realmId: string | null, home: boolean) => {
    const { currency, coins } = newCurrency(view, realmId, home);
    out.push({ type: 'economy.currency', payload: { currency, coins, home } });
    view = {
      ...view,
      economy: {
        ...view.economy,
        currencies: { ...view.economy.currencies, [currency.id]: currency },
        coinTypes: { ...view.economy.coinTypes, ...Object.fromEntries(coins.map((c) => [c.id, c])) },
        mints: realmId ? { ...view.economy.mints, [realmId]: currency.id } : view.economy.mints,
        home: home ? currency.id : view.economy.home,
      },
    } as World;
  };
  if (!e.home) addCurrency(realm, true);
  else if (realm && !e.mints[realm]) {
    const home = e.currencies[e.home];
    // The money the story started with belongs to the first realm it reaches.
    if (home && !home.realm && !Object.values(e.mints).includes(home.id)) out.push({ type: 'economy.mint', payload: { realm, currency: home.id } });
    else addCurrency(realm, false);
  }
  for (const item of Object.values(view.items)) {
    if (!isCoinItem(item) || view.economy.coins[item.id]) continue;
    const type = findCoinType(view, item.name);
    if (!type) continue;
    out.push({ type: 'economy.coin.mark', payload: { itemId: item.id, mark: { type: type.id, clip: 0, fake: false } } });
    const kg = Math.round(type.grams) / 1000 || 0.001;
    if (Math.abs(item.weightKg - kg) > 1e-6) out.push({ type: 'item.update', payload: { id: item.id, changes: { weightKg: kg } } });
  }
  return out;
}

/** What is owed after interest from `from` to `to` (compounded per 30 days). */
export function accrued(d: Pick<Debt, 'owed' | 'rate'>, from: number, to: number): number {
  const days = Math.max(0, (to - from) / DAY);
  return d.owed * Math.pow(1 + d.rate, days / 30);
}

/** The daily round of debts: interest, reminders, collectors, and court for a long default. */
export function debtTick(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  for (const d of Object.values(world.economy.debts)) {
    if (!d.owing || d.state === 'paid' || d.state === 'forgiven' || d.state === 'court') continue;
    const owed = Math.round(accrued(d, d.lastAccrual, at) * 100) / 100;
    const late = at > d.dueAt;
    const days = (at - d.dueAt) / DAY;
    let state: Debt['state'] = d.state;
    let pressed = d.pressed;
    const here = realmOf(world) === d.jurisdiction;
    if (late && state === 'open') {
      state = 'late';
      pressed++;
      out.push({ type: 'news.add', payload: { kind: 'debt', text: `The debt to ${d.creditor.name} fell due and is unpaid: ${d.creditor.name} will want it, with interest.`, origin: null, play: true } });
    } else if (state === 'late' && days >= 7) {
      state = 'collectors';
      pressed++;
      if (here) out.push({ type: 'news.add', payload: { kind: 'debt', text: `Collectors sent by ${d.creditor.name} are asking after the player in town, about the unpaid debt.`, origin: null, play: true } });
    } else if (state === 'collectors' && days >= 30) {
      state = 'court';
      if (d.jurisdiction) out.push({ type: 'law.crime', payload: { offense: 'default', jurisdiction: d.jurisdiction, placeId: null, culprit: 'player', victim: { npcId: d.creditor.npcId, name: d.creditor.name }, what: `defaulted on a debt of ${Math.round(owed)} sg to ${d.creditor.name}`, witnesses: [], evidence: ['ledger'], state: 'reported', debtId: d.id } });
      out.push({ type: 'news.add', payload: { kind: 'debt', text: `${d.creditor.name} has taken the unpaid debt to court.`, origin: null, play: here } });
    } else if (state === 'collectors' && here && stableRoll(world.id, 'collect', d.id, Math.floor(at / DAY)) < 0.25) {
      pressed++;
      out.push({ type: 'news.add', payload: { kind: 'debt', text: `Collectors for ${d.creditor.name} find the player and press for payment, with threats.`, origin: null, play: true } });
    }
    out.push({ type: 'economy.debt.update', payload: { id: d.id, changes: { owed, lastAccrual: at, state, pressed: Math.min(50, pressed) } } });
  }
  return out;
}

/** Dues that fell due unpaid become debts to the payee. */
export function duesTick(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  for (const due of Object.values(world.economy.dues)) {
    if (due.next > at) continue;
    out.push({ type: 'economy.due.update', payload: { id: due.id, changes: { next: due.next + due.everyDays * DAY } } });
    out.push({
      type: 'economy.debt.add',
      payload: { creditor: { npcId: due.payee.npcId, factionId: null, name: due.payee.name }, owing: true, principal: due.sg, rate: 0.05, dueAt: at + 7 * DAY, collateral: '', jurisdiction: due.jurisdiction, why: `unpaid ${due.what}` },
    });
  }
  return out;
}

/** How a property's season goes (farms and land earn mostly at harvest). */
function seasonal(world: Readonly<World>, at: number): number {
  let m = fromSeconds(at).month;
  if (world.settings.latitude < 0) m = ((m + 5) % 12) + 1;
  return [0.2, 0.2, 0.4, 0.6, 0.8, 1, 1.2, 2.2, 2.6, 1.6, 0.6, 0.3][m - 1] ?? 1;
}

/** One day at a property: takings, upkeep and wages go through its till; neglect wears it down. */
export function propertyDay(world: Readonly<World>, p: Property, at: number): { changes: Partial<Property>; news: string[] } {
  const k = ECON.property[p.kind];
  const news: string[] = [];
  if (!k) return { changes: { lastTick: at }, news };
  const need = k.staff;
  const working = p.staff.filter((s) => s.unpaid < 14).length;
  const staffing = need === 0 ? 1 : Math.min(1.2, working / need);
  const luck = 0.7 + stableRoll(world.id, 'takings', p.id, Math.floor(at / DAY)) * 0.6;
  const income = k.incomeDay * p.condition * staffing * luck * (k.seasonal ? seasonal(world, at) : 1);
  const wages = p.staff.reduce((s, x) => s + x.wage, 0);
  let till = p.till + income - k.upkeepDay;
  const canPay = till >= wages;
  if (canPay) till -= wages;
  const staff = p.staff
    .map((s) => ({ ...s, unpaid: canPay ? 0 : s.unpaid + 1 }))
    .filter((s) => {
      if (s.unpaid >= 21) {
        news.push(`${s.name} walked out of ${p.name}: three weeks without pay.`);
        return false;
      }
      return true;
    });
  if (!canPay && p.staff.some((s) => s.unpaid === 6)) news.push(`The staff of ${p.name} have not been paid for a week.`);
  const condition = Math.max(0, Math.min(1, p.condition - (till < 0 ? 0.006 : 0.0015)));
  const ledger = [...p.ledger];
  const day = Math.floor(at / DAY);
  if (day % 7 === 0) {
    ledger.push({ at, text: `week's takings and costs`, sg: Math.round((income - k.upkeepDay - (canPay ? wages : 0)) * 7 * 100) / 100 });
    if (ledger.length > 30) ledger.splice(0, ledger.length - 30);
  }
  return { changes: { till: Math.round(till * 100) / 100, staff, condition: Math.round(condition * 10000) / 10000, lastTick: at, ledger }, news };
}

export function propertyTick(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  for (const p of Object.values(world.economy.property)) {
    const { changes, news } = propertyDay(world, p, at);
    out.push({ type: 'economy.property.update', payload: { id: p.id, changes } });
    for (const text of news) out.push({ type: 'news.add', payload: { kind: 'property', text, origin: null, play: false } });
  }
  return out;
}

/** Shocks and old price records that no longer matter, dropped weekly. */
export function tidyTick(world: Readonly<World>, at: number): Patch[] {
  const old = world.economy.shocks.filter((s) => s.until < at - 30 * DAY).map((s) => s.id);
  const out: Patch[] = old.length > 0 ? [{ type: 'economy.shocks.drop', payload: { ids: old } }] : [];
  if (Object.keys(world.economy.coins).some((id) => !world.items[id])) out.push({ type: 'economy.coins.prune', payload: {} });
  return out;
}
