import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import { GeoSchema, JourneySchema, KnowledgeSchema, MapDataSchema, PACES, RouteSchema, SiteSchema, TravelSchema } from './schema';
import { seenKnowledge } from './geo';

/** Put a site on the map (or replace it). */
export const geoSite: PatchDefinition<z.infer<typeof SiteSchema>> = {
  type: 'geo.site',
  payload: SiteSchema,
  validate: (w, p) => (w.places[p.placeId] ? null : `Unknown place ${p.placeId}`),
  apply: (d, p) => {
    d.geo.sites[p.placeId] = p;
  },
};

export const geoSiteUpdate: PatchDefinition<{ placeId: string; changes: Partial<z.infer<typeof SiteSchema>> }> = {
  type: 'geo.site.update',
  payload: z.object({ placeId: z.string().min(1), changes: SiteSchema.omit({ placeId: true }).partial() }),
  validate: (w, p) => (w.geo.sites[p.placeId] ? null : `No site for ${p.placeId}`),
  apply: (d, p) => {
    Object.assign(d.geo.sites[p.placeId]!, p.changes);
  },
};

/** What the player learns about where a site is (told, from a map, seen). Never makes them know less. */
export const geoKnow: PatchDefinition<{ placeId: string; known: z.infer<typeof KnowledgeSchema> }> = {
  type: 'geo.know',
  payload: z.object({ placeId: z.string().min(1), known: KnowledgeSchema }),
  validate: (w, p) => (w.geo.sites[p.placeId] ? null : `No site for ${p.placeId}`),
  apply: (d, p) => {
    const s = d.geo.sites[p.placeId]!;
    const rank = ['none', 'told', 'mapped', 'seen'];
    if (rank.indexOf(p.known.level) >= rank.indexOf(s.known.level)) s.known = p.known;
  },
};

export const geoRoute: PatchDefinition<z.infer<typeof RouteSchema>> = {
  type: 'geo.route',
  payload: RouteSchema,
  validate: (w, p) => (!w.geo.sites[p.a] || !w.geo.sites[p.b] ? 'A road needs both ends on the map' : p.a === p.b ? 'A road needs two ends' : null),
  apply: (d, p) => {
    d.geo.routes[p.id] = p;
  },
};

export const geoRouteUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof RouteSchema>> }> = {
  type: 'geo.route.update',
  payload: z.object({ id: z.string().min(1), changes: RouteSchema.omit({ id: true, a: true, b: true }).partial() }),
  validate: (w, p) => (w.geo.routes[p.id] ? null : `Unknown road ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.geo.routes[p.id]!, p.changes);
  },
};

export const geoMap: PatchDefinition<z.infer<typeof MapDataSchema>> = {
  type: 'geo.map',
  payload: MapDataSchema,
  validate: (w, p) => (w.items[p.itemId] ? null : `Unknown item ${p.itemId}`),
  apply: (d, p) => {
    d.geo.maps[p.itemId] = p;
  },
};

/** Where the player is (corrections, and arriving somewhere with a site). */
export const geoPos: PatchDefinition<{ x: number; y: number; belief?: { x: number; y: number; r: number } }> = {
  type: 'geo.pos',
  payload: z.object({ x: z.number(), y: z.number(), belief: z.object({ x: z.number(), y: z.number(), r: z.number().min(0) }).optional() }),
  apply: (d, p) => {
    d.geo.pos = { x: p.x, y: p.y };
    d.geo.belief = p.belief ?? { x: p.x, y: p.y, r: 0 };
  },
};

export const geoSeq: PatchDefinition<Record<string, never>> = {
  type: 'geo.seq',
  payload: z.object({}),
  apply: (d) => {
    d.geo.seq++;
  },
};

/* ---------- travel ---------- */

export const travelStart: PatchDefinition<{ journey: z.infer<typeof JourneySchema>; pace?: (typeof PACES)[number] }> = {
  type: 'travel.start',
  payload: z.object({ journey: JourneySchema, pace: z.enum(PACES).optional() }),
  validate: (w, p) => {
    if (!w.geo.sites[p.journey.to]) return 'The destination is not on the map';
    for (const l of p.journey.legs) if (!w.geo.routes[l.route]) return `Unknown road ${l.route}`;
    return null;
  },
  apply: (d, p) => {
    d.travel.journey = p.journey;
    if (p.pace) d.travel.pace = p.pace;
    d.geo.seq++;
  },
};

/** The result of a walked beat (planned by the travel engine). */
export const travelStep: PatchDefinition<{
  journey: z.infer<typeof JourneySchema> | null;
  pos: { x: number; y: number };
  belief: { x: number; y: number; r: number };
  seenSites: string[];
  seenRoutes: string[];
  last: NonNullable<z.infer<typeof TravelSchema>['last']>;
}> = {
  type: 'travel.step',
  payload: z.object({
    journey: JourneySchema.nullable(),
    pos: GeoSchema.shape.pos,
    belief: GeoSchema.shape.belief,
    seenSites: z.array(z.string()).max(40),
    seenRoutes: z.array(z.string()).max(40),
    last: TravelSchema.shape.last.unwrap(),
  }),
  apply: (d, p) => {
    d.travel.journey = p.journey;
    d.travel.beatPending = true;
    d.travel.last = p.last;
    d.geo.pos = p.pos;
    d.geo.belief = p.belief;
    for (const id of p.seenSites) {
      const s = d.geo.sites[id];
      if (s) s.known = seenKnowledge(s, d.clock.seconds);
    }
    for (const id of p.seenRoutes) {
      const r = d.geo.routes[id];
      if (r) r.known = { level: 'seen', source: 'walked it', at: d.clock.seconds };
    }
  },
};

/** The player stops, makes camp, presses on, or ends the journey. */
export const travelState: PatchDefinition<{ state: 'moving' | 'halted' | 'camp' | 'end'; text?: string }> = {
  type: 'travel.state',
  payload: z.object({ state: z.enum(['moving', 'halted', 'camp', 'end']), text: z.string().max(300).optional() }),
  validate: (w) => (w.travel.journey ? null : 'Not on a journey'),
  apply: (d, p) => {
    const j = d.travel.journey!;
    if (p.state === 'end') {
      d.travel.journey = null;
      return;
    }
    j.state = p.state;
    j.halt = p.state === 'moving' ? null : { kind: 'stopped', text: p.text ?? (p.state === 'camp' ? 'They make camp.' : 'They stop.'), at: d.clock.seconds };
  },
};

export const travelSet: PatchDefinition<{ pace?: (typeof PACES)[number]; beat?: number }> = {
  type: 'travel.set',
  payload: z.object({ pace: z.enum(PACES).optional(), beat: z.number().int().min(0).max(240).optional() }),
  apply: (d, p) => {
    if (p.pace) d.travel.pace = p.pace;
    if (p.beat !== undefined) d.travel.beat = p.beat;
  },
};

/** The reply after a walked beat has been read: its own time estimate was dropped, and the flag is cleared. */
export const travelBeatDone: PatchDefinition<Record<string, never>> = {
  type: 'travel.beatDone',
  payload: z.object({}),
  apply: (d) => {
    d.travel.beatPending = false;
  },
};

/** Asked the way, or got a bearing: the lost player finds the way again. */
export const travelFound: PatchDefinition<{ how: string }> = {
  type: 'travel.found',
  payload: z.object({ how: z.string().max(120) }),
  validate: (w) => (w.travel.journey?.lost ? null : 'Not lost'),
  apply: (d) => {
    const j = d.travel.journey!;
    if (j.lost) j.lost.noticed = true;
  },
};

/** A beat to walk (a macro: the travel module expands it into the walk when time is expanded; alone it does nothing). */
export const travelWalk: PatchDefinition<{ minutes: number }> = {
  type: 'travel.walk',
  payload: z.object({ minutes: z.number().min(0).max(720) }),
  apply: () => {},
};

export const TRAVEL_PATCHES = [travelWalk, geoSite, geoSiteUpdate, geoKnow, geoRoute, geoRouteUpdate, geoMap, geoPos, geoSeq, travelStart, travelStep, travelState, travelSet, travelBeatDone, travelFound];
