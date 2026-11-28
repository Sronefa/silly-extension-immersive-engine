import { z } from 'zod';

/**
 * Geography and travel (W2). The map is a flat plane in km (x east, y north) with the place the story started at
 * near the origin. Sites are the map-level places (towns, villages, crossroads, camps, landmarks); rooms and
 * buildings sit at their settlement's site. What the player KNOWS of the map is kept apart from the truth: a site
 * the player was only told about sits where the teller said, inside a circle of doubt, and a map shows what was
 * true when it was drawn.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();

export const TERRAINS = ['plains', 'farmland', 'forest', 'hills', 'mountains', 'swamp', 'desert', 'tundra', 'jungle', 'coast', 'town'] as const;
export type Terrain = (typeof TERRAINS)[number];

/** How the player knows a site or a road: not at all, from someone's words, from a map, or with their own eyes. */
export const KNOWLEDGE = ['none', 'told', 'mapped', 'seen'] as const;
export type KnowledgeLevel = (typeof KNOWLEDGE)[number];

export const KnowledgeSchema = z.object({
  level: z.enum(KNOWLEDGE),
  /** Where the player believes it is (km). */
  bx: z.number(),
  by: z.number(),
  /** Radius of doubt around the belief, km (0 once seen). */
  r: z.number().min(0),
  /** Who or what told them ("a merchant", "an old map"). */
  source: z.string().max(120),
  at: Time,
});
export type Knowledge = z.infer<typeof KnowledgeSchema>;

export const SiteSchema = z.object({
  /** The place this site stands for. */
  placeId: Id,
  x: z.number(),
  y: z.number(),
  /** Height above the sea, m. */
  altM: z.number().min(-500).max(9000),
  terrain: z.enum(TERRAINS),
  /** Climate id override for this area (a desert oasis inside a temperate world); null = the world's. */
  climate: z.string().max(40).nullable(),
  coast: z.boolean(),
  /** Walled town: gates shut from dusk to dawn. */
  walled: z.boolean(),
  known: KnowledgeSchema,
});
export type Site = z.infer<typeof SiteSchema>;

export const ROUTE_KINDS = ['road', 'track', 'path', 'river', 'sea', 'wild'] as const;
export type RouteKind = (typeof ROUTE_KINDS)[number];

export const CROSSINGS = ['bridge', 'ford', 'ferry'] as const;
export const CrossingSchema = z.object({
  kind: z.enum(CROSSINGS),
  /** intact; gone (washed away, burned); the engine decides floods from the rain. */
  state: z.enum(['intact', 'gone']),
  /** When it changed (a bridge lost after an old map was drawn). */
  since: Time.nullable(),
  /** Where on the leg, 0..1 from a to b. */
  at: z.number().min(0).max(1),
  /** What it crosses ("the Wend", "a stream"). */
  water: z.string().max(80),
});
export type Crossing = z.infer<typeof CrossingSchema>;

export const RouteSchema = z.object({
  id: Id,
  a: Id,
  b: Id,
  /** Length along the way, km (longer than the straight line: roads wind). */
  km: z.number().positive().max(20_000),
  kind: z.enum(ROUTE_KINDS),
  /** The worst ground on the way, for speed. */
  terrain: z.enum(TERRAINS),
  crossing: CrossingSchema.nullable(),
  /** A mountain pass: closed by deep snow. */
  pass: z.boolean(),
  known: z.object({ level: z.enum(KNOWLEDGE), source: z.string().max(120), at: Time }),
});
export type Route = z.infer<typeof RouteSchema>;

/** A map is an item; what it shows is kept here, by item id: what was true when it was drawn. */
export const MapDataSchema = z.object({
  itemId: Id,
  /** When it was drawn. */
  made: Time,
  maker: z.string().max(80),
  /** 0 a scrawl .. 1 a surveyor's chart: how far its sites are off. */
  quality: z.number().min(0).max(1),
  /** Sites it shows, with where it puts them. */
  sites: z.record(Id, z.object({ x: z.number(), y: z.number() })),
  /** Roads it shows, with the crossing it shows (a bridge that may be gone since). */
  routes: z.record(Id, z.object({ crossing: z.enum(CROSSINGS).nullable() })),
});
export type MapData = z.infer<typeof MapDataSchema>;

export const GeoSchema = z.object({
  /** Where the player truly is, km. */
  pos: z.object({ x: z.number(), y: z.number() }),
  /** Where the player believes they are, and how unsure they are (km). */
  belief: z.object({ x: z.number(), y: z.number(), r: z.number().min(0) }),
  sites: z.record(Id, SiteSchema),
  routes: z.record(Id, RouteSchema),
  maps: z.record(Id, MapDataSchema),
  seq: z.number().int().nonnegative(),
});
export type Geo = z.infer<typeof GeoSchema>;

export const PACES = ['careful', 'normal', 'hurried', 'forced', 'sneak'] as const;
export type Pace = (typeof PACES)[number];

/** Beat lengths the player can pick, minutes; 0 = auto (5 in a group that talks, else 15). */
export const BEATS = [0, 5, 15, 30, 60, 120] as const;

export const HALT_KINDS = ['arrived', 'dusk', 'dark', 'rain', 'storm', 'snow', 'fog', 'exhausted', 'hurt', 'crossing', 'flood', 'gates', 'pass', 'lost', 'fork', 'stopped'] as const;
export type HaltKind = (typeof HALT_KINDS)[number];

export const LegSchema = z.object({ route: Id, reverse: z.boolean() });

export const JourneySchema = z.object({
  /** Destination place. */
  to: Id,
  from: Id,
  legs: z.array(LegSchema).min(1).max(40),
  /** Current leg and km along it. */
  leg: z.number().int().min(0),
  km: z.number().min(0),
  /** Km walked in total (lost wandering included). */
  walked: z.number().min(0),
  startedAt: Time,
  state: z.enum(['moving', 'halted', 'camp']),
  halt: z.object({ kind: z.enum(HALT_KINDS), text: z.string().max(300), at: Time }).nullable(),
  /** Strayed off the way: the true position drifts; noticed once the player realises. */
  lost: z.object({ since: Time, dx: z.number(), dy: z.number(), noticed: z.boolean(), bkm: z.number().min(0) }).nullable(),
  /** The "on the road" place the player is in while moving. */
  roadId: Id.nullable(),
  /** Halts already raised on this journey (so dusk stops you once, not every beat). */
  raised: z.array(z.string().max(60)).max(40),
});
export type Journey = z.infer<typeof JourneySchema>;

export const TravelSchema = z.object({
  pace: z.enum(PACES),
  /** Minutes per beat; 0 = auto. */
  beat: z.number().int().min(0).max(240),
  journey: JourneySchema.nullable(),
  /** A beat was walked before this reply (the engine owns its minutes; the reply's own estimate is dropped). */
  beatPending: z.boolean(),
  /** The last beat, for the strip and the narrator. */
  last: z.object({ at: Time, minutes: z.number().min(0), km: z.number().min(0), text: z.string().max(400) }).nullable(),
});
export type Travel = z.infer<typeof TravelSchema>;

export function defaultGeo(): Geo {
  return { pos: { x: 0, y: 0 }, belief: { x: 0, y: 0, r: 0 }, sites: {}, routes: {}, maps: {}, seq: 0 };
}

export function defaultTravel(): Travel {
  return { pace: 'normal', beat: 0, journey: null, beatPending: false, last: null };
}
