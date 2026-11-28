import { z } from 'zod';

/**
 * Money and trade (W3). The engine's hidden unit is sg: grams of fine silver. Coins are real metal with a weight
 * and a purity; each realm mints its own; at home a coin passes at its face, abroad it is weighed (or refused).
 * Prices live per town. Merchants are people with real stock (items they hold), limited cash and a spread.
 * Debts accrue interest and can end in court; property earns into its own till and costs upkeep and wages.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();
const Text = z.string().max(300);

export const METALS = ['gold', 'silver', 'billon', 'copper', 'brass', 'lead'] as const;
export type Metal = (typeof METALS)[number];

export const CoinTypeSchema = z.object({
  id: Id,
  currency: Id,
  name: z.string().min(1).max(60),
  plural: z.string().min(1).max(60),
  metal: z.enum(METALS),
  /** Weight of one fresh coin, g. */
  grams: z.number().positive().max(100),
  /** Share of the named metal (a debased mint strikes less). */
  purity: z.number().min(0.05).max(1),
  /** Official value at home, in the currency's units. */
  face: z.number().positive(),
});
export type CoinType = z.infer<typeof CoinTypeSchema>;

export const CurrencySchema = z.object({
  id: Id,
  /** "Velmar mark": what people call the money. */
  name: z.string().min(1).max(80),
  /** The realm (region place) or town that mints it; null for the money the story started with. */
  realm: Id.nullable(),
  template: z.string().max(40),
  /** The unit of account ("bit") and what one is worth, sg. */
  unit: z.string().min(1).max(40),
  unitPlural: z.string().min(1).max(40),
  unitSg: z.number().positive(),
});
export type Currency = z.infer<typeof CurrencySchema>;

/** What makes one coin stack special: its type, how much has been clipped off, or a fake. */
export const CoinMarkSchema = z.object({
  type: Id,
  /** Share of the metal clipped off, 0..0.5. */
  clip: z.number().min(0).max(0.5),
  /** A base-metal fake washed in silver or gold. */
  fake: z.boolean(),
});
export type CoinMark = z.infer<typeof CoinMarkSchema>;

export const MERCHANT_SCALES = ['stall', 'shop', 'house'] as const;
export type MerchantScale = (typeof MERCHANT_SCALES)[number];

export const MerchantSchema = z.object({
  npcId: Id,
  /** Trade id from the pack ("provisioner"), or a free one. */
  trade: z.string().min(1).max(40),
  scale: z.enum(MERCHANT_SCALES),
  /** Cash on hand, sg: they cannot buy beyond it. */
  cash: z.number().min(0),
  /** Over the town price when they sell. */
  markup: z.number().min(0).max(2),
  /** Share of the town price they pay when they buy. */
  buyRate: z.number().min(0).max(1),
  /** Where they trade (their stall or shop). */
  placeId: Id.nullable(),
  stockedAt: Time,
  /** Buys stolen goods without questions. */
  fence: z.boolean(),
  /** Changes foreign coin at its weight. */
  changer: z.boolean(),
  /** Lends money. */
  lender: z.boolean(),
});
export type Merchant = z.infer<typeof MerchantSchema>;

/** A price the player saw or heard, kept as they knew it (it gets stale). */
export const PriceSeenSchema = z.object({
  /** Place where the price was. */
  placeId: Id,
  /** Item template or service id. */
  what: z.string().min(1).max(60),
  sg: z.number().min(0),
  at: Time,
  source: z.string().max(80),
});
export type PriceSeen = z.infer<typeof PriceSeenSchema>;

/** A shock to prices: war, siege, famine, a glut, an embargo. */
export const ShockSchema = z.object({
  id: Id,
  /** Site place id or realm place id; null = everywhere. */
  where: Id.nullable(),
  /** Goods category, or 'all'. */
  category: z.string().min(1).max(40),
  factor: z.number().min(0.2).max(6),
  from: Time,
  until: Time,
  reason: Text,
});
export type Shock = z.infer<typeof ShockSchema>;

export const DEBT_STATES = ['open', 'late', 'collectors', 'court', 'paid', 'forgiven'] as const;
export type DebtState = (typeof DEBT_STATES)[number];

export const DebtSchema = z.object({
  id: Id,
  /** Who is owed: a person, a faction, or just a name ("the Velmar bank"). */
  creditor: z.object({ npcId: Id.nullable(), factionId: Id.nullable(), name: z.string().min(1).max(80) }),
  /** The player owes (true) or is owed (false). */
  owing: z.boolean(),
  principal: z.number().min(0),
  /** What is owed now, sg. */
  owed: z.number().min(0),
  /** Interest per 30 days, 0.05 = 5%. */
  rate: z.number().min(0).max(2),
  takenAt: Time,
  dueAt: Time,
  collateral: Text,
  state: z.enum(DEBT_STATES),
  /** Jurisdiction (realm place id) whose court hears a default. */
  jurisdiction: Id.nullable(),
  lastAccrual: Time,
  /** Reminders and visits so far. */
  pressed: z.number().int().min(0).max(50),
  why: Text,
});
export type Debt = z.infer<typeof DebtSchema>;

export const DueSchema = z.object({
  id: Id,
  what: z.string().min(1).max(80),
  payee: z.object({ npcId: Id.nullable(), name: z.string().min(1).max(80) }),
  sg: z.number().min(0),
  everyDays: z.number().int().min(1).max(400),
  next: Time,
  jurisdiction: Id.nullable(),
});
export type Due = z.infer<typeof DueSchema>;

export const PROPERTY_KINDS = ['house', 'shop', 'workshop', 'tavern', 'farm', 'ship', 'land', 'stall'] as const;
export type PropertyKind = (typeof PROPERTY_KINDS)[number];

export const StaffSchema = z.object({
  name: z.string().min(1).max(80),
  npcId: Id.nullable(),
  role: z.string().max(40),
  /** sg per day. */
  wage: z.number().min(0),
  /** Days unpaid in a row. */
  unpaid: z.number().int().min(0),
});

export const PropertySchema = z.object({
  id: Id,
  name: z.string().min(1).max(80),
  kind: z.enum(PROPERTY_KINDS),
  placeId: Id.nullable(),
  acquiredAt: Time,
  /** What it would sell for in good repair, sg. */
  value: z.number().min(0),
  /** 1 good repair .. 0 a ruin. */
  condition: z.number().min(0).max(1),
  /** Money kept at the property, sg (can go below zero: owed to staff and suppliers). */
  till: z.number(),
  staff: z.array(StaffSchema).max(30),
  lastTick: Time,
  ledger: z.array(z.object({ at: Time, text: Text, sg: z.number() })).max(30),
});
export type Property = z.infer<typeof PropertySchema>;

export const EconomySchema = z.object({
  currencies: z.record(Id, CurrencySchema),
  coinTypes: z.record(Id, CoinTypeSchema),
  /** Realm (or settlement) place id -> its currency id. */
  mints: z.record(Id, Id),
  /** The money of the place the story started in (the player's own). */
  home: Id.nullable(),
  /** Coin item id -> what the coins are. */
  coins: z.record(Id, CoinMarkSchema),
  merchants: z.record(Id, MerchantSchema),
  prices: z.array(PriceSeenSchema).max(200),
  shocks: z.array(ShockSchema).max(60),
  debts: z.record(Id, DebtSchema),
  dues: z.record(Id, DueSchema),
  property: z.record(Id, PropertySchema),
  seq: z.number().int().nonnegative(),
});
export type Economy = z.infer<typeof EconomySchema>;

export function defaultEconomy(): Economy {
  return { currencies: {}, coinTypes: {}, mints: {}, home: null, coins: {}, merchants: {}, prices: [], shocks: [], debts: {}, dues: {}, property: {}, seq: 0 };
}
