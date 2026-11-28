import { z } from 'zod';
import economyJson from '../../../packs/fantasy/economy.json';
import { ITEM_TEMPLATES } from '../inventory/packs';
import { METALS, MERCHANT_SCALES, PROPERTY_KINDS } from './schema';

const Range = z.tuple([z.number(), z.number()]);

const CoinTemplate = z.object({ id: z.string(), name: z.string(), plural: z.string(), metal: z.enum(METALS), grams: z.number(), purity: z.number(), face: z.number() });

export const EconomyPackSchema = z.object({
  metals: z.record(z.string(), z.number()),
  dayWage: z.number(),
  currencies: z.record(z.string(), z.object({ unit: z.string(), unitSg: z.number(), coins: z.array(CoinTemplate).min(1) })),
  goods: z.record(z.string(), z.number()),
  categoryOf: z.record(z.string(), z.array(z.string())),
  kindPrice: z.record(z.string(), z.number()),
  services: z.record(z.string(), z.object({ name: z.string(), sg: z.number() })),
  produces: z.record(z.string(), z.array(z.string())),
  trades: z.record(
    z.string(),
    z.object({
      name: z.string(),
      scale: z.enum(MERCHANT_SCALES),
      cash: Range,
      buys: z.array(z.string()),
      stock: z.record(z.string(), Range),
      services: z.array(z.string()).optional(),
      fence: z.boolean().optional(),
      changer: z.boolean().optional(),
      lender: z.boolean().optional(),
    }),
  ),
  scales: z.record(z.enum(MERCHANT_SCALES), z.object({ markup: Range, buyRate: Range, takesGold: z.boolean() })),
  property: z.record(z.enum(PROPERTY_KINDS), z.object({ name: z.string(), value: z.number(), incomeDay: z.number(), upkeepDay: z.number(), staff: z.number().int(), seasonal: z.boolean().optional() })),
});
export type EconomyPack = z.infer<typeof EconomyPackSchema>;

export const ECON: EconomyPack = EconomyPackSchema.parse(economyJson);

/** Goods categories, for prices that move together (food in a famine, arms in a war). */
export const CATEGORIES = Object.keys(ECON.categoryOf);

const CATEGORY_BY_TEMPLATE = new Map<string, string>();
for (const [cat, list] of Object.entries(ECON.categoryOf)) for (const t of list) CATEGORY_BY_TEMPLATE.set(t, cat);

/** The category of an item template or service ('services' for services, 'misc' when unknown). */
export function categoryOf(what: string, kind?: string): string {
  if (ECON.services[what]) return what === 'horse' || what === 'mule' ? 'leather' : 'services';
  const c = CATEGORY_BY_TEMPLATE.get(what);
  if (c) return c;
  if (kind === 'food') return 'food';
  if (kind === 'drink') return 'drink';
  if (kind === 'weapon') return 'arms';
  if (kind === 'garment') return 'cloth';
  if (kind === 'valuable') return 'luxury';
  return 'misc';
}

/** The base price in sg of a template, a service, or an item kind. */
export function basePrice(what: string, kind?: string): number {
  if (ECON.goods[what] !== undefined) return ECON.goods[what]!;
  if (ECON.services[what]) return ECON.services[what]!.sg;
  const t = ITEM_TEMPLATES[what];
  return ECON.kindPrice[t?.kind ?? kind ?? 'misc'] ?? 0.5;
}

/** Match a trade from the story ("baker", "the smithy", "innkeeper") to a pack trade. */
export function resolveTrade(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  if (!t) return null;
  if (ECON.trades[t]) return t;
  for (const [id, tr] of Object.entries(ECON.trades)) if (t.includes(tr.name) || t.includes(id)) return id;
  const alias: [RegExp, string][] = [
    [/inn|tavern|alehouse|publican|barkeep|bartender/, 'tavern'],
    [/grocer|food|stall|market|victual|greengrocer|butcher|fishmonger/, 'provisioner'],
    [/bread|bakery/, 'baker'],
    [/cloth|weaver|seamstress|dressmaker|clothier/, 'tailor'],
    [/leather|cobbler|shoemaker|saddler|tanner/, 'leatherworker'],
    [/blacksmith|ironmonger|smithy|forge/, 'smith'],
    [/armou?r|weaponsmith|swordsmith/, 'armorer'],
    [/bow|fletcher|arrow/, 'bowyer'],
    [/herb|healer|apothec|physician|alchemist/, 'apothecary'],
    [/jewel|goldsmith|gem/, 'jeweler'],
    [/fence|receiver|black market|smuggler/, 'fence'],
    [/chang|coin street|exchange/, 'changer'],
    [/lend|usurer|bank|pawn/, 'moneylender'],
    [/merchant|trader|peddler|pedlar|shop|store|chandler|outfitter/, 'general'],
  ];
  for (const [re, id] of alias) if (re.test(t)) return id;
  return null;
}

/** Match a service in the story ("a room for the night") to a pack service. */
export function resolveService(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  if (ECON.services[t]) return t;
  const alias: [RegExp, string][] = [
    [/private room|room for the night|a room/, 'room'],
    [/bed|common room|lodging|night'?s stay|board/, 'lodging'],
    [/meal|supper|dinner|breakfast|lunch/, 'meal'],
    [/bath/, 'bath'],
    [/stabl/, 'stabling'],
    [/ferry|boat across|crossing/, 'ferry'],
    [/gate/, 'gate'],
    [/toll/, 'toll'],
    [/letter|scribe/, 'letter'],
    [/physician|doctor|surgeon|healer/, 'physician'],
    [/horse|pony/, 'horse'],
    [/mule|donkey/, 'mule'],
  ];
  for (const [re, id] of alias) if (re.test(t)) return id;
  return null;
}
