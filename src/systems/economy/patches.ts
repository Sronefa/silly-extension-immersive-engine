import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import { CoinMarkSchema, CoinTypeSchema, CurrencySchema, DebtSchema, DueSchema, MerchantSchema, PriceSeenSchema, PropertySchema, ShockSchema, StaffSchema } from './schema';

/** Patch types for money and trade. */

const Id = z.string().min(1).max(80);

export const economyCurrency: PatchDefinition<{ currency: z.infer<typeof CurrencySchema>; coins: z.infer<typeof CoinTypeSchema>[]; home: boolean }> = {
  type: 'economy.currency',
  payload: z.object({ currency: CurrencySchema, coins: z.array(CoinTypeSchema).min(1).max(8), home: z.boolean() }),
  apply: (d, p) => {
    // Idempotent: the settle step and a reply may both mint the same money.
    if (d.economy.currencies[p.currency.id]) return;
    d.economy.currencies[p.currency.id] = p.currency;
    for (const c of p.coins) d.economy.coinTypes[c.id] = c;
    if (p.currency.realm) d.economy.mints[p.currency.realm] = p.currency.id;
    if (p.home) d.economy.home = p.currency.id;
  },
};

/** A realm takes up an existing money as its own. */
export const economyMint: PatchDefinition<{ realm: string; currency: string }> = {
  type: 'economy.mint',
  payload: z.object({ realm: Id, currency: Id }),
  validate: (w, p) => (!w.economy.currencies[p.currency] ? `Unknown currency ${p.currency}` : !w.places[p.realm] ? `Unknown place ${p.realm}` : null),
  apply: (d, p) => {
    d.economy.mints[p.realm] = p.currency;
    const c = d.economy.currencies[p.currency]!;
    if (!c.realm) {
      c.realm = p.realm;
      const name = d.places[p.realm]?.name;
      if (name && !c.name.startsWith(name)) c.name = `${name} ${c.name}`;
    }
  },
};

export const economyCoinMark: PatchDefinition<{ itemId: string; mark: z.infer<typeof CoinMarkSchema> }> = {
  type: 'economy.coin.mark',
  payload: z.object({ itemId: Id, mark: CoinMarkSchema }),
  validate: (w, p) => (!w.items[p.itemId] ? `Unknown item ${p.itemId}` : !w.economy.coinTypes[p.mark.type] ? `Unknown coin ${p.mark.type}` : null),
  apply: (d, p) => {
    d.economy.coins[p.itemId] = p.mark;
  },
};

/** Marks of coins that no longer exist (spent, merged). */
export const economyCoinsPrune: PatchDefinition<Record<string, never>> = {
  type: 'economy.coins.prune',
  payload: z.object({}),
  apply: (d) => {
    for (const id of Object.keys(d.economy.coins)) if (!d.items[id]) delete d.economy.coins[id];
  },
};

export const economyMerchant: PatchDefinition<z.infer<typeof MerchantSchema>> = {
  type: 'economy.merchant',
  payload: MerchantSchema,
  validate: (w, p) => (w.npcs[p.npcId] ? null : `Unknown person ${p.npcId}`),
  apply: (d, p) => {
    d.economy.merchants[p.npcId] = p;
  },
};

export const economyMerchantCash: PatchDefinition<{ npcId: string; delta: number }> = {
  type: 'economy.merchant.cash',
  payload: z.object({ npcId: Id, delta: z.number() }),
  validate: (w, p) => (w.economy.merchants[p.npcId] ? null : `${p.npcId} is not a merchant`),
  apply: (d, p) => {
    const m = d.economy.merchants[p.npcId]!;
    m.cash = Math.max(0, Math.round((m.cash + p.delta) * 1000) / 1000);
  },
};

export const economyMerchantUpdate: PatchDefinition<{ npcId: string; changes: Partial<z.infer<typeof MerchantSchema>> }> = {
  type: 'economy.merchant.update',
  payload: z.object({ npcId: Id, changes: MerchantSchema.omit({ npcId: true }).partial() }),
  validate: (w, p) => (w.economy.merchants[p.npcId] ? null : `${p.npcId} is not a merchant`),
  apply: (d, p) => {
    Object.assign(d.economy.merchants[p.npcId]!, p.changes);
  },
};

export const economyPriceSeen: PatchDefinition<Omit<z.infer<typeof PriceSeenSchema>, 'at'>> = {
  type: 'economy.price.seen',
  payload: PriceSeenSchema.omit({ at: true }),
  apply: (d, p) => {
    const list = d.economy.prices.filter((x) => !(x.placeId === p.placeId && x.what === p.what));
    list.push({ ...p, at: d.clock.seconds });
    d.economy.prices = list.slice(-200);
  },
};

export const economyShock: PatchDefinition<Omit<z.infer<typeof ShockSchema>, 'id'>> = {
  type: 'economy.shock',
  payload: ShockSchema.omit({ id: true }),
  apply: (d, p) => {
    d.economy.seq++;
    d.economy.shocks.push({ ...p, id: `sh${d.economy.seq}` });
    if (d.economy.shocks.length > 60) d.economy.shocks.splice(0, d.economy.shocks.length - 60);
  },
};

export const economyShocksDrop: PatchDefinition<{ ids: string[] }> = {
  type: 'economy.shocks.drop',
  payload: z.object({ ids: z.array(Id).max(60) }),
  apply: (d, p) => {
    d.economy.shocks = d.economy.shocks.filter((s) => !p.ids.includes(s.id));
  },
};

const DebtIn = DebtSchema.pick({ creditor: true, owing: true, principal: true, rate: true, dueAt: true, collateral: true, jurisdiction: true, why: true });

export const economyDebtAdd: PatchDefinition<z.infer<typeof DebtIn>> = {
  type: 'economy.debt.add',
  payload: DebtIn,
  apply: (d, p) => {
    d.economy.seq++;
    const id = `debt${d.economy.seq}`;
    d.economy.debts[id] = { ...p, id, owed: p.principal, takenAt: d.clock.seconds, state: 'open', lastAccrual: d.clock.seconds, pressed: 0 };
  },
};

export const economyDebtUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof DebtSchema>> }> = {
  type: 'economy.debt.update',
  payload: z.object({ id: Id, changes: DebtSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.economy.debts[p.id] ? null : `Unknown debt ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.economy.debts[p.id]!, p.changes);
  },
};

/** Money paid toward a debt (by the player, or to the player). Paid in full closes it. */
export const economyDebtPay: PatchDefinition<{ id: string; sg: number }> = {
  type: 'economy.debt.pay',
  payload: z.object({ id: Id, sg: z.number().positive() }),
  validate: (w, p) => (w.economy.debts[p.id] ? null : `Unknown debt ${p.id}`),
  apply: (d, p) => {
    const debt = d.economy.debts[p.id]!;
    debt.owed = Math.max(0, Math.round((debt.owed - p.sg) * 100) / 100);
    if (debt.owed <= 0.01) {
      debt.owed = 0;
      debt.state = 'paid';
    }
  },
};

export const economyDueAdd: PatchDefinition<Omit<z.infer<typeof DueSchema>, 'id'>> = {
  type: 'economy.due.add',
  payload: DueSchema.omit({ id: true }),
  apply: (d, p) => {
    d.economy.seq++;
    d.economy.dues[`due${d.economy.seq}`] = { ...p, id: `due${d.economy.seq}` };
  },
};

export const economyDueUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof DueSchema>> }> = {
  type: 'economy.due.update',
  payload: z.object({ id: Id, changes: DueSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.economy.dues[p.id] ? null : `Unknown due ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.economy.dues[p.id]!, p.changes);
  },
};

export const economyDueRemove: PatchDefinition<{ id: string }> = {
  type: 'economy.due.remove',
  payload: z.object({ id: Id }),
  apply: (d, p) => {
    delete d.economy.dues[p.id];
  },
};

export const economyPropertyAdd: PatchDefinition<Omit<z.infer<typeof PropertySchema>, 'id' | 'acquiredAt' | 'lastTick' | 'ledger'>> = {
  type: 'economy.property.add',
  payload: PropertySchema.omit({ id: true, acquiredAt: true, lastTick: true, ledger: true }),
  apply: (d, p) => {
    d.economy.seq++;
    const id = `prop${d.economy.seq}`;
    d.economy.property[id] = { ...p, id, acquiredAt: d.clock.seconds, lastTick: d.clock.seconds, ledger: [] };
  },
};

export const economyPropertyUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof PropertySchema>> }> = {
  type: 'economy.property.update',
  payload: z.object({ id: Id, changes: PropertySchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.economy.property[p.id] ? null : `Unknown property ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.economy.property[p.id]!, p.changes);
  },
};

export const economyPropertyRemove: PatchDefinition<{ id: string }> = {
  type: 'economy.property.remove',
  payload: z.object({ id: Id }),
  apply: (d, p) => {
    delete d.economy.property[p.id];
  },
};

export const economyStaff: PatchDefinition<{ propertyId: string; staff: z.infer<typeof StaffSchema>; hire: boolean }> = {
  type: 'economy.staff',
  payload: z.object({ propertyId: Id, staff: StaffSchema, hire: z.boolean() }),
  validate: (w, p) => (w.economy.property[p.propertyId] ? null : `Unknown property ${p.propertyId}`),
  apply: (d, p) => {
    const prop = d.economy.property[p.propertyId]!;
    prop.staff = prop.staff.filter((s) => s.name !== p.staff.name);
    if (p.hire) prop.staff.push(p.staff);
  },
};

export const ECONOMY_PATCHES = [
  economyCurrency,
  economyMint,
  economyCoinMark,
  economyCoinsPrune,
  economyMerchant,
  economyMerchantCash,
  economyMerchantUpdate,
  economyPriceSeen,
  economyShock,
  economyShocksDrop,
  economyDebtAdd,
  economyDebtUpdate,
  economyDebtPay,
  economyDueAdd,
  economyDueUpdate,
  economyDueRemove,
  economyPropertyAdd,
  economyPropertyUpdate,
  economyPropertyRemove,
  economyStaff,
];
