import { z } from 'zod';
import type { Patch, PatchDefinition } from '../../core/patch';
import { applyPatches } from '../../core/patch';
import type { World } from '../../core/world';
import { resolveTemplate } from '../inventory/packs';
import { createCoreRegistry } from '../../core/corePatches';
import { findNpc, findPlace } from '../tracker/delta';
import { ensureMoney } from './ledger';
import { amountWords, changeCoins, faceSg, findCoinType, giveCoins, localCurrency, metalSg, payPatches, purse, realmOf, receiveCoins } from './money';
import { newMerchant, stockOf, stockPatches } from './market';
import { CATEGORIES, ECON, resolveService, resolveTrade } from './packs';
import { askPrice, marketOf, townPrice } from './prices';
import { PROPERTY_KINDS } from './schema';
import type { Merchant, PropertyKind } from './schema';
import { ECONOMY_PATCHES } from './patches';

/**
 * What the extraction reads about money: payments in the story (paid, received, for what), people shown as
 * traders, loans, property gained or lost, and price shocks the story shows. The engine moves the coins: a payment
 * the narrator names in coins takes those coins; one without an amount costs the engine's price here.
 */

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

export const PAYMENT_KINDS = ['purchase', 'sale', 'wage', 'bribe', 'fine', 'repay', 'rent', 'toll', 'tax', 'gift', 'theft', 'bounty', 'other'] as const;

const Payment = z.object({
  kind: z.string().default('purchase').describe(PAYMENT_KINDS.join(', ')),
  dir: z.string().default('paid').describe('paid (the player gave money) or received (the player got money)'),
  amount: z.coerce.number().nullable().default(null).describe('How many coins, if the text says; null = the usual price'),
  coin: Str(60).nullable().default(null).describe('Which coins, as named ("silver marks", "pennies", "a gold crown"); null if not said'),
  other: Str(80).nullable().default(null).describe('Who got or gave the money'),
  for: Str(80).nullable().default(null).describe('What it was for (an item, "a room for the night", a service)'),
});

export const EconomyDeltaShape = {
  payments: z.array(Payment).max(6).nullable().default(null).describe('Money that changed hands in THIS exchange (not loans); else null'),
  traders: z
    .array(z.object({ who: Str(80), trade: Str(40).describe('what they sell or do: provisioner, baker, innkeeper, tailor, smith, armorer, bowyer, apothecary, general merchant, jeweler, fence, money changer, moneylender') }))
    .max(4)
    .nullable()
    .default(null)
    .describe('People present shown selling or trading for a living; else null'),
  loan: z
    .object({
      dir: z.string().default('borrowed').describe('borrowed (the player owes) or lent'),
      other: Str(80),
      amount: z.coerce.number(),
      coin: Str(60).nullable().default(null),
      ratePerMonth: z.coerce.number().nullable().default(null).describe('Interest per month, 0.05 = 5%; null if not said'),
      dueDays: z.coerce.number().nullable().default(null),
      collateral: Str(120).default(''),
    })
    .nullable()
    .default(null)
    .describe('A loan agreed in this exchange; else null'),
  property: z
    .array(z.object({ name: Str(80), kind: z.string().describe(PROPERTY_KINDS.join(', ')), change: z.string().describe('bought, inherited, given, sold, lost'), staff: z.array(z.object({ name: Str(80), role: Str(40) })).max(8).default([]) }))
    .max(3)
    .nullable()
    .default(null)
    .describe('Houses, shops, farms, taverns, ships or land the player gained or lost; else null'),
  prices: z
    .object({ goods: z.string().describe(`${CATEGORIES.join(', ')} or all`), dir: z.string().describe('up or down'), why: Str(120), days: z.coerce.number().default(14) })
    .nullable()
    .default(null)
    .describe('Only when the story shows prices here jumping or falling (a siege, a glut, a famine); else null'),
};

export const ECONOMY_INSTRUCTIONS = [
  '- payments: each payment in this exchange; amount and coin only as the text names them (the engine knows the prices). Loans go in loan.',
  '- traders: shopkeepers, stallholders and other people who sell for a living, when they appear selling.',
];

const DAY = 86400;

interface Builder {
  world: World;
  patches: Patch[];
}

const registry = (() => {
  const r = createCoreRegistry();
  for (const p of ECONOMY_PATCHES) r.register(p as PatchDefinition<unknown>);
  return r;
})();

function push(b: Builder, ps: Patch[]): void {
  b.patches.push(...ps);
  // Keep a view of the money side (items and economy) so later entries see earlier ones.
  for (const p of ps) {
    if (p.type.startsWith('economy.')) {
      const r = applyPatches(b.world, [p], registry);
      if (r.ok) b.world = r.world;
    } else if (p.type === 'item.add') b.world = { ...b.world, items: { ...b.world.items, [(p.payload as { id: string }).id]: p.payload } } as World;
    else if (p.type === 'item.remove') {
      const items = { ...b.world.items };
      delete items[(p.payload as { id: string }).id];
      b.world = { ...b.world, items } as World;
    } else if (p.type === 'item.update') {
      const { id, changes } = p.payload as { id: string; changes: Record<string, unknown> };
      if (b.world.items[id]) b.world = { ...b.world, items: { ...b.world.items, [id]: { ...b.world.items[id]!, ...changes } } } as World;
    } else if (p.type === 'item.move') {
      const { id, loc } = p.payload as { id: string; loc: unknown };
      if (b.world.items[id]) b.world = { ...b.world, items: { ...b.world.items, [id]: { ...b.world.items[id]!, loc } } } as World;
    }
  }
}

/** The sg a number of named coins is worth to the player here. */
export function coinsSg(world: Readonly<World>, amount: number, coin: string | null): number {
  const ct = findCoinType(world, coin);
  if (!ct) return 0;
  const local = localCurrency(world);
  return amount * (ct.currency === local?.id ? faceSg(world, ct) : metalSg(ct, { clip: 0, fake: false }));
}

/** The engine's price for what a payment was for. */
function priceFor(world: Readonly<World>, what: string | null, m: Merchant | null): number | null {
  if (!what) return null;
  const svc = resolveService(what);
  const tpl = resolveTemplate(what);
  if (m && tpl) {
    const stock = stockOf(world, m.npcId).find((i) => i.template === tpl);
    if (stock) return askPrice(world, m, stock);
  }
  const key = tpl ?? svc;
  if (!key) return null;
  return townPrice(world, key) * (1 + (m?.markup ?? 0.15));
}

function payment(b: Builder, raw: z.infer<typeof Payment>, notes: string[]): void {
  const w = b.world;
  const npc = raw.other ? findNpc(w, raw.other) : undefined;
  const m = npc ? w.economy.merchants[npc.id] ?? null : null;
  const kind = raw.kind.trim().toLowerCase();
  const received = /receiv|got|earn|paid to the player|income/.test(raw.dir.toLowerCase());
  let sg = raw.amount !== null && raw.amount > 0 ? coinsSg(w, raw.amount, raw.coin) : null;
  if (sg === null) {
    const p = priceFor(w, raw.for, m);
    sg = p === null ? null : received && m ? p / (1 + m.markup) * m.buyRate : p;
  }
  if (sg === null || sg <= 0) {
    notes.push(`Payment "${raw.for ?? kind}" has no amount the engine can price`);
    return;
  }
  if (!received) {
    // Named coins: those very coins go, if the player has them.
    const ct = raw.amount !== null && raw.coin ? findCoinType(w, raw.coin) : null;
    const stack = ct ? purse(w).find((r) => r.type.id === ct.id && r.item.qty >= raw.amount!) : undefined;
    if (stack && !m) push(b, giveCoins(w, [{ itemId: stack.item.id, qty: raw.amount! }], npc?.id ?? null));
    else {
      const r = payPatches(w, sg, { npcId: npc?.id ?? null, merchant: m });
      if ('error' in r) {
        notes.push(`Could not pay ${amountWords(w, sg)} for ${raw.for ?? kind}: ${r.error}`);
        return;
      }
      push(b, r.patches);
    }
    // A purchase from a merchant's shelf: the story's copy replaces theirs.
    if (m && raw.for) {
      const tpl = resolveTemplate(raw.for);
      const stock = tpl ? stockOf(b.world, m.npcId).find((i) => i.template === tpl) : undefined;
      if (stock) push(b, [stock.qty > 1 ? { type: 'item.update', payload: { id: stock.id, changes: { qty: stock.qty - 1 } } } : { type: 'item.remove', payload: { id: stock.id } }]);
      push(b, [{ type: 'economy.price.seen', payload: { placeId: marketOf(w) ?? w.player.placeId ?? '-', what: tpl ?? resolveService(raw.for) ?? raw.for.slice(0, 60), sg, source: `paid ${npc ? npc.name : 'a seller'}` } }]);
    }
    if (kind === 'repay') {
      const debt = Object.values(b.world.economy.debts).find((d) => d.owing && d.state !== 'paid' && d.state !== 'forgiven' && (npc ? d.creditor.npcId === npc.id : d.creditor.name.toLowerCase() === (raw.other ?? '').toLowerCase()));
      if (debt) push(b, [{ type: 'economy.debt.pay', payload: { id: debt.id, sg } }]);
      else notes.push(`Repaid ${raw.other ?? 'someone'} but no debt to them is known`);
    }
    if (kind === 'rent' || kind === 'tax') {
      const due = Object.values(b.world.economy.dues).find((d) => (npc ? d.payee.npcId === npc.id : d.payee.name.toLowerCase() === (raw.other ?? '').toLowerCase()) || d.what.toLowerCase().includes(kind));
      if (due) push(b, [{ type: 'economy.due.update', payload: { id: due.id, changes: { next: due.next + due.everyDays * DAY } } }]);
    }
    return;
  }
  // Received: coins of the named kind, else local money.
  const ct = raw.coin ? findCoinType(w, raw.coin) : null;
  const local = localCurrency(w);
  if (ct && raw.amount !== null && raw.amount > 0) push(b, receiveCoins(w, [{ type: ct, qty: Math.round(raw.amount) }]));
  else if (local) {
    const coins = changeCoins(w, sg, local);
    if (coins.length === 0) {
      notes.push(`Received less than a ${local.unit}`);
      return;
    }
    push(b, receiveCoins(w, coins));
  }
  if (m) push(b, [{ type: 'economy.merchant.cash', payload: { npcId: m.npcId, delta: -sg } }]);
  if (kind === 'repay' && npc) {
    const debt = Object.values(b.world.economy.debts).find((d) => !d.owing && d.state !== 'paid' && d.creditor.npcId === npc.id);
    if (debt) push(b, [{ type: 'economy.debt.pay', payload: { id: debt.id, sg } }]);
  }
}

function propertyKind(raw: string): PropertyKind {
  const k = raw.trim().toLowerCase();
  if ((PROPERTY_KINDS as readonly string[]).includes(k)) return k as PropertyKind;
  if (/inn|tavern|alehouse/.test(k)) return 'tavern';
  if (/boat|ship|barge|cog/.test(k)) return 'ship';
  if (/farm|vineyard|orchard|estate/.test(k)) return 'farm';
  if (/forge|smithy|mill|workshop/.test(k)) return 'workshop';
  if (/stall/.test(k)) return 'stall';
  if (/shop|store/.test(k)) return 'shop';
  if (/field|land|plot|acre/.test(k)) return 'land';
  return 'house';
}

/** Money, traders, loans, property and price shocks from one extraction. */
export function economyAfter(world0: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const b: Builder = { world: world0 as World, patches: [] };
  const hasMoneyTalk = ['payments', 'traders', 'loan', 'property', 'prices'].some((k) => raw[k] !== null && raw[k] !== undefined && !(Array.isArray(raw[k]) && (raw[k] as unknown[]).length === 0));
  if (!hasMoneyTalk) return [];
  push(b, ensureMoney(b.world));
  for (const t of (raw.traders as { who: string; trade: string }[] | null) ?? []) {
    const npc = findNpc(b.world, t.who);
    if (!npc || b.world.economy.merchants[npc.id]) continue;
    const trade = resolveTrade(t.trade) ?? 'general';
    const m = newMerchant(b.world, npc.id, trade);
    push(b, [{ type: 'economy.merchant', payload: m }]);
    push(b, stockPatches(b.world, m));
  }
  for (const p of (raw.payments as z.infer<typeof Payment>[] | null) ?? []) {
    const parsed = Payment.safeParse(p);
    if (parsed.success) payment(b, parsed.data, notes);
  }
  const loan = raw.loan as { dir: string; other: string; amount: number; coin: string | null; ratePerMonth: number | null; dueDays: number | null; collateral: string } | null | undefined;
  if (loan && loan.amount > 0) {
    const w = b.world;
    const npc = findNpc(w, loan.other);
    const lent = /lent|lend|gave/.test(loan.dir.toLowerCase());
    const sg = coinsSg(w, loan.amount, loan.coin);
    const ct = findCoinType(w, loan.coin);
    if (sg > 0 && ct) {
      if (lent) {
        const r = payPatches(w, sg, { npcId: npc?.id ?? null, merchant: null });
        if ('error' in r) notes.push(`Could not lend: ${r.error}`);
        else push(b, r.patches);
      } else push(b, receiveCoins(w, [{ type: ct, qty: Math.round(loan.amount) }]));
      const m = npc ? w.economy.merchants[npc.id] : undefined;
      if (m && !lent) push(b, [{ type: 'economy.merchant.cash', payload: { npcId: m.npcId, delta: -sg } }]);
      const rate = loan.ratePerMonth !== null && loan.ratePerMonth >= 0 ? (loan.ratePerMonth > 1 ? loan.ratePerMonth / 100 : loan.ratePerMonth) : m?.lender ? 0.08 : 0.04;
      push(b, [
        {
          type: 'economy.debt.add',
          payload: {
            creditor: lent ? { npcId: null, factionId: null, name: 'the player' } : { npcId: npc?.id ?? null, factionId: null, name: npc?.name ?? loan.other },
            owing: !lent,
            principal: Math.round(sg * 100) / 100,
            rate: Math.min(2, rate),
            dueAt: w.clock.seconds + Math.max(1, Math.min(3650, loan.dueDays ?? 30)) * DAY,
            collateral: loan.collateral,
            jurisdiction: realmOf(w),
            why: lent ? `lent to ${npc?.name ?? loan.other}` : `borrowed from ${npc?.name ?? loan.other}`,
          },
        },
      ]);
      // A loan the player gave: the debtor is the other person (kept by name in the record's why).
      if (lent && npc) b.patches[b.patches.length - 1] = { ...b.patches[b.patches.length - 1]!, payload: { ...(b.patches[b.patches.length - 1]!.payload as object), creditor: { npcId: npc.id, factionId: null, name: npc.name } } };
    }
  }
  for (const pr of (raw.property as { name: string; kind: string; change: string; staff: { name: string; role: string }[] }[] | null) ?? []) {
    const w = b.world;
    const gained = /bought|inherit|given|won|gain|acquir|built/.test(pr.change.toLowerCase());
    const existing = Object.values(w.economy.property).find((p) => p.name.toLowerCase() === pr.name.toLowerCase());
    if (!gained) {
      if (existing) push(b, [{ type: 'economy.property.remove', payload: { id: existing.id } }]);
      continue;
    }
    if (existing) continue;
    const kind = propertyKind(pr.kind);
    const k = ECON.property[kind]!;
    const place = findPlace(w, pr.name) ?? null;
    push(b, [
      {
        type: 'economy.property.add',
        payload: {
          name: pr.name,
          kind,
          placeId: place?.id ?? w.player.placeId,
          value: k.value,
          condition: 0.8,
          till: 0,
          staff: (pr.staff ?? []).slice(0, 10).map((s) => ({ name: s.name, npcId: findNpc(w, s.name)?.id ?? null, role: s.role, wage: ECON.dayWage * (/(steward|captain|master|cook|brewer|smith|mate)/i.test(s.role) ? 1 : 0.5), unpaid: 0 })),
        },
      },
    ]);
  }
  const shock = raw.prices as { goods: string; dir: string; why: string; days: number } | null | undefined;
  if (shock && shock.why) {
    const cat = CATEGORIES.includes(shock.goods.trim().toLowerCase()) ? shock.goods.trim().toLowerCase() : 'all';
    const up = !/down|fall|cheap|drop/.test(shock.dir.toLowerCase());
    const now = b.world.clock.seconds;
    push(b, [{ type: 'economy.shock', payload: { where: marketOf(b.world), category: cat, factor: up ? 1.6 : 0.7, from: now, until: now + Math.max(1, Math.min(365, shock.days || 14)) * DAY, reason: shock.why } }]);
  }
  return b.patches;
}
