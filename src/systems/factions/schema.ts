import { z } from 'zod';

/**
 * Factions and politics (W3), and the news that carries what happens. A faction is a realm, a city, a guild, a
 * temple, a house, a gang, a cult, an order, a company or a god with an agenda. Each has power sources, values, a
 * public face and a secret agenda, relations with the others and plans that cost and can fail. Near factions run on
 * the daily tick; far ones on a lighter weekly one, except wars and successions, which always run. News of what
 * happens travels at the speed of travellers; the narrator hears only what has reached the player.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();
const Text = z.string().max(400);

export const FACTION_KINDS = ['realm', 'city', 'guild', 'temple', 'house', 'gang', 'cult', 'order', 'company', 'god', 'monster', 'band'] as const;
export type FactionKind = (typeof FACTION_KINDS)[number];

export const POWERS = ['wealth', 'force', 'legitimacy', 'info', 'magic', 'popular', 'food'] as const;
export type Power = (typeof POWERS)[number];

export const PLAN_KINDS = ['grow', 'recruit', 'ally', 'marry', 'tax', 'raid', 'embargo', 'war', 'peace', 'assassinate', 'bless', 'curse', 'build', 'crusade'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];

export const PlanSchema = z.object({
  id: Id,
  kind: z.enum(PLAN_KINDS),
  target: Id.nullable(),
  text: Text,
  /** 0..1 */
  progress: z.number().min(0).max(1),
  startedAt: Time,
  /** Days it should take. */
  days: z.number().min(1).max(2000),
  /** Public knowledge, or schemed in secret. */
  open: z.boolean(),
});
export type Plan = z.infer<typeof PlanSchema>;

export const RelationSchema = z.object({
  /** -100 hatred .. 100 bound by blood. */
  stance: z.number().min(-100).max(100),
  war: z.boolean(),
  since: Time,
});

export const FactionSchema = z.object({
  id: Id,
  name: z.string().min(1).max(120),
  kind: z.enum(FACTION_KINDS),
  /** The realm/town place that is its seat. */
  seat: Id.nullable(),
  leader: z.object({ npcId: Id.nullable(), name: z.string().max(80) }),
  heir: z.string().max(80),
  power: z.record(z.enum(POWERS), z.number().min(0).max(100)),
  values: z.array(z.string().max(40)).max(6),
  face: Text,
  /** The hidden agenda. Never shown. */
  secret: Text,
  /** Realm-level faction: the jurisdiction its law runs in. */
  jurisdiction: Id.nullable(),
  relations: z.record(Id, RelationSchema),
  plans: z.array(PlanSchema).max(6),
  members: z.array(Id).max(60),
  ranks: z.array(z.string().max(40)).max(10),
  /** The player founded it. */
  playerFounded: z.boolean(),
  /** How the player knows of it: rumour, told, seen. Unknown factions still act. */
  known: z.enum(['none', 'rumour', 'known']),
  lastTick: Time,
  /** Gone (conquered, dissolved). */
  fallen: z.boolean(),
});
export type Faction = z.infer<typeof FactionSchema>;

export const StandingSchema = z.object({
  /** -100 enemy .. 100 trusted. */
  standing: z.number().min(-100).max(100),
  member: z.boolean(),
  rank: z.string().max(40),
  duties: z.array(z.string().max(160)).max(6),
  since: Time,
  /** Pressed or levied into service (leaving is desertion). */
  levied: z.boolean(),
});
export type Standing = z.infer<typeof StandingSchema>;

export const FactionsSchema = z.object({
  list: z.record(Id, FactionSchema),
  standing: z.record(Id, StandingSchema),
  seq: z.number().int().nonnegative(),
});
export type Factions = z.infer<typeof FactionsSchema>;

export const NEWS_KINDS = ['politics', 'war', 'law', 'debt', 'property', 'market', 'omen', 'levy', 'street'] as const;

export const NewsItemSchema = z.object({
  id: Id,
  at: Time,
  kind: z.enum(NEWS_KINDS),
  text: Text,
  /** Where it happened, km; null = right where the player is (it reaches them at once). */
  origin: z.object({ x: z.number(), y: z.number() }).nullable(),
  /** The narrator has been told. */
  told: z.boolean(),
  /** Only for the narrator (an event to play, not a rumour). */
  play: z.boolean(),
});
export type NewsItem = z.infer<typeof NewsItemSchema>;

export const NewsSchema = z.object({
  items: z.array(NewsItemSchema).max(80),
  seq: z.number().int().nonnegative(),
});
export type News = z.infer<typeof NewsSchema>;

export function defaultFactions(): Factions {
  return { list: {}, standing: {}, seq: 0 };
}

export function defaultNews(): News {
  return { items: [], seq: 0 };
}
