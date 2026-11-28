import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import { npcLabel } from '../tracker/views';
import { playerRef } from '../time';
import { ECONOMY_INSTRUCTIONS, EconomyDeltaShape, economyAfter } from './delta';
import { debtTick, duesTick, ensureMoney, propertyTick, tidyTick } from './ledger';
import { localCoinNames, merchantsHere, stockPatches, waresOf } from './market';
import { amountWords, localCurrency, purse, purseWorth, stackLabel } from './money';
import { ECON } from './packs';
import { ECONOMY_PATCHES } from './patches';

export * from './schema';
export * from './packs';
export * from './money';
export * from './prices';
export * from './market';
export * from './ledger';
export * from './patches';
export * from './delta';

const DAY = 86400;

export function cashWord(sg: number): string {
  return sg < 3 ? 'nearly empty' : sg < 15 ? 'a modest purse' : sg < 80 ? 'a full purse' : sg < 400 ? 'plenty of money' : 'a strongbox of coin';
}

export function conditionWord(c: number): string {
  return c > 0.9 ? 'in good repair' : c > 0.7 ? 'in fair repair' : c > 0.45 ? 'worn and needing work' : c > 0.2 ? 'run down' : 'falling to ruin';
}

/** When a debt is due, in words. */
export function dueWords(world: Readonly<World>, at: number): string {
  const d = (at - world.clock.seconds) / DAY;
  if (d < -1) return `overdue by ${Math.round(-d)} days`;
  if (d < 0) return 'overdue';
  if (d < 1) return 'due today';
  if (d < 2) return 'due tomorrow';
  return `due in ${Math.round(d)} days`;
}

/** Money and trade (W3): coins by weight, prices, merchants, debts and property. */
export const economyModule: TrackerModule = {
  id: 'economy',
  label: 'Money and trade',
  fields: [
    { id: 'economy.purse', label: 'Purse and prices', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'economy.ledger', label: 'Debts and property', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
  ],
  patches: ECONOMY_PATCHES,
  tickers: [
    { id: 'economy.debts', lod: 'world', run: (w, at) => [...debtTick(w, at), ...duesTick(w, at)] },
    { id: 'economy.property', lod: 'world', run: (w, at) => propertyTick(w, at) },
    {
      id: 'economy.week',
      lod: 'world',
      interval: 7 * DAY,
      run(w, at) {
        const out: Patch[] = [...tidyTick(w, at)];
        for (const m of Object.values(w.economy.merchants)) {
          if (!w.npcs[m.npcId] || w.npcs[m.npcId]!.status !== 'alive') continue;
          out.push(...stockPatches(w, m, Math.floor(at / (7 * DAY))));
          const tr = ECON.trades[m.trade];
          if (tr) {
            const mid = (tr.cash[0] + tr.cash[1]) / 2;
            out.push({ type: 'economy.merchant.update', payload: { npcId: m.npcId, changes: { cash: Math.round((m.cash + (mid - m.cash) * 0.5) * 100) / 100, stockedAt: at } } });
          }
        }
        return out;
      },
    },
  ],
  delta: { shape: EconomyDeltaShape, instructions: ECONOMY_INSTRUCTIONS, after: (w, d, _ctx, notes) => economyAfter(w, d, notes) },
  settle: (w) => ensureMoney(w),
  prompt(world, ctx) {
    const lines: string[] = [];
    const who = playerRef(world);
    if (ctx.visibility('economy.purse') !== 'off') {
      const local = localCurrency(world);
      const reads = purse(world);
      if (reads.length > 0) {
        const worth = purseWorth(world);
        const refused = reads.filter((r) => r.each <= 0);
        lines.push(`${who}'s purse: ${reads.map((r) => stackLabel(world, r)).join(', ')} (worth about ${amountWords(world, worth)} here${refused.length > 0 ? `; ${refused.map((r) => `${r.type.plural}: ${r.why}`).join('; ')}` : ''}).`);
      } else if (local) lines.push(`${who} carries no money.`);
      const traders = merchantsHere(world);
      if (traders.length > 0 && local) lines.push(`Money here: ${localCoinNames(world)}.`);
      for (const m of traders) {
        const npc = world.npcs[m.npcId];
        if (!npc) continue;
        const wares = waresOf(world, m).slice(0, 8);
        const tr = ECON.trades[m.trade];
        lines.push(`${npcLabel(npc)} is a ${tr?.name ?? m.trade} (${cashWord(m.cash)}). ${wares.length > 0 ? `Asks: ${wares.map((x) => `${x.item.name}${x.item.qty > 1 ? ` (${x.item.qty})` : ''} ${x.askWords}`).join('; ')}.` : m.changer ? 'Changes foreign coin by weight, less a fee.' : m.lender ? 'Lends money at interest.' : ''} Use these prices; the engine moves the coins.`);
      }
    }
    if (ctx.visibility('economy.ledger') !== 'off') {
      for (const d of Object.values(world.economy.debts)) {
        if (d.state === 'paid' || d.state === 'forgiven') continue;
        const cur = localCurrency(world);
        if (d.owing) lines.push(`${who} owes ${amountWords(world, d.owed, cur)} to ${d.creditor.name} (${dueWords(world, d.dueAt)}${d.state === 'collectors' ? ', collectors are after them' : d.state === 'court' ? ', taken to court' : ''}).`);
        else lines.push(`${d.creditor.name} owes ${who} ${amountWords(world, d.owed, cur)} (${dueWords(world, d.dueAt)}).`);
      }
      for (const p of Object.values(world.economy.property)) {
        lines.push(`${who} owns ${p.name} (${ECON.property[p.kind]?.name ?? p.kind}), ${conditionWord(p.condition)}; its till ${p.till >= 0 ? `holds ${amountWords(world, p.till)}` : `is ${amountWords(world, -p.till)} in debt`}${p.staff.length > 0 ? `; staff: ${p.staff.map((s) => `${s.name} (${s.role})`).join(', ')}` : ''}.`);
      }
    }
    return lines;
  },
  hudWords(world) {
    const late = Object.values(world.economy.debts).some((d) => d.owing && (d.state === 'late' || d.state === 'collectors' || d.state === 'court'));
    return late ? [{ word: 'Debt overdue', urgency: 45 }] : [];
  },
};
