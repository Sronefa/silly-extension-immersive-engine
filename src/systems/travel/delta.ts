import { z } from 'zod';
import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { Place, PlaceKind, World } from '../../core/world';
import { findItem } from '../inventory/delta';
import { findPlace, slug } from '../tracker/delta';
import { CLIMATES } from '../weather/model';
import { isMapLevel, mapPlaceFor, parseBearing, routeBetween, nextRouteId, siteOf, toldTruth } from './geo';
import { startJourney } from './engine';
import type { MapData, Route, RouteKind, Site, Terrain } from './schema';
import { CROSSINGS, PACES, ROUTE_KINDS, TERRAINS } from './schema';

/**
 * What the extraction reads for geography and travel: places named with where they lie ("Velmar, two days east
 * along the river road"), maps the player got, setting off, stopping, asking the way. The engine turns it into the
 * map: told places land where the teller put them (inside a circle of doubt), and the truth is a little off.
 */

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

const GeoEntry = z.object({
  place: Str(120).describe('Name of the place (town, village, landmark, ruin, river crossing...)'),
  kind: z.string().default('settlement').describe('settlement, outdoors (a landmark, a camp, a ruin) or region'),
  from: Str(120).nullable().default(null).describe('The place the direction and distance are measured from; null = where the player is'),
  direction: z.string().nullable().default(null).describe('Compass direction from there: n, ne, e, se, s, sw, w, nw; or null'),
  km: z.coerce.number().nullable().default(null).describe('Distance in km if given (a league is about 5 km, a mile 1.6 km); or null'),
  days: z.coerce.number().nullable().default(null).describe("Distance in days of walking if given that way; or null"),
  by: z.string().nullable().default(null).describe(`How one gets there: ${ROUTE_KINDS.join(', ')}; or null`),
  terrain: z.string().nullable().default(null).describe(`Land there or on the way: ${TERRAINS.join(', ')}; or null`),
  walled: z.boolean().nullable().default(null).describe('A walled town with gates?'),
  coast: z.boolean().nullable().default(null).describe('On the sea coast?'),
  altitudeM: z.coerce.number().nullable().default(null).describe('Height above the sea in metres if the text makes it clear (a mountain village); or null'),
  climate: z.string().nullable().default(null).describe(`Only if the land there clearly differs: ${Object.keys(CLIMATES).join(', ')}; or null`),
  crossing: z.object({ kind: z.string(), water: Str(80).default('') }).nullable().default(null).describe(`A ${CROSSINGS.join(', ')} on the way and the water it crosses; or null`),
  howKnown: z.string().default('told').describe('seen (the player is there or sees it), told (someone said), map (read on a map)'),
  teller: Str(80).default('').describe('Who told them, if told'),
});

export const TravelDeltaShape = {
  geography: z.array(GeoEntry).max(8).nullable().default(null).describe('Places the exchange shows or names together with where they lie, or places the player arrives at or sees; else null'),
  maps: z
    .array(z.object({ item: Str(80).describe('The map item, by name'), ageYears: z.coerce.number().default(1), maker: Str(80).default(''), quality: z.string().default('fair').describe('rough, fair or fine') }))
    .max(3)
    .nullable()
    .default(null)
    .describe('Maps the player got or first looks at in this exchange; else null'),
  travel: z
    .object({
      setOff: Str(120).nullable().default(null).describe('The place they set off toward in this exchange, by name; else null'),
      stop: z.string().nullable().default(null).describe('halt (stop for a while), camp (make camp for the night) or end (give up the journey); else null'),
      pace: z.string().nullable().default(null).describe(`If they change pace: ${PACES.join(', ')}; else null`),
      askedWay: z.boolean().default(false).describe('Did they ask someone the way or get directions?'),
    })
    .nullable()
    .default(null)
    .describe('Journeys: only when the exchange shows them setting off, stopping, changing pace or asking the way; else null'),
};

export const TRAVEL_INSTRUCTIONS = [
  '- geography: places named with where they lie (direction, distance, road), seen, or read on a map; maps: maps the player gets. Never invent distances.',
  '- travel: setting off toward a place, stopping or making camp, a new pace, asking the way. While they walk on, the engine moves them; leave location null unless they reach or stop at a named place.',
];

function kindOf(raw: string): PlaceKind {
  const k = raw.trim().toLowerCase();
  if (k === 'region' || k === 'country' || k === 'kingdom') return 'region';
  if (['outdoors', 'landmark', 'ruin', 'ruins', 'camp', 'crossing', 'forest', 'hill', 'mountain', 'lake', 'river', 'bridge', 'ford', 'shrine', 'tower', 'cave'].includes(k)) return 'outdoors';
  return 'settlement';
}

function terrainOf(raw: string | null, fallback: Terrain): Terrain {
  const t = String(raw ?? '').trim().toLowerCase();
  if ((TERRAINS as readonly string[]).includes(t)) return t as Terrain;
  const alias: Record<string, Terrain> = { woods: 'forest', woodland: 'forest', mountain: 'mountains', moor: 'hills', heath: 'plains', fields: 'farmland', marsh: 'swamp', bog: 'swamp', sand: 'desert', dunes: 'desert', snow: 'tundra', rainforest: 'jungle', grassland: 'plains', steppe: 'plains', city: 'town', village: 'town' };
  return alias[t] ?? fallback;
}

function routeKindOf(raw: string | null): RouteKind | null {
  const t = String(raw ?? '').trim().toLowerCase();
  if ((ROUTE_KINDS as readonly string[]).includes(t)) return t as RouteKind;
  const alias: Record<string, RouteKind> = { highway: 'road', 'king\'s road': 'road', trail: 'path', footpath: 'path', boat: 'river', barge: 'river', ship: 'sea', 'cross-country': 'wild', 'across country': 'wild', overland: 'wild', cart: 'track', lane: 'track' };
  return alias[t] ?? null;
}

interface Builder {
  world: World;
  patches: Patch[];
  places: Record<string, Place>;
  sites: Record<string, Site>;
}

function push(b: Builder, p: Patch): void {
  b.patches.push(p);
  if (p.type === 'place.upsert') b.places[(p.payload as Place).id] = p.payload as Place;
  if (p.type === 'geo.site') b.sites[(p.payload as Site).placeId] = p.payload as Site;
}

function view(b: Builder): World {
  return { ...b.world, places: b.places, geo: { ...b.world.geo, sites: b.sites } } as World;
}

/** The site for where the player stands now, created at their position if the place is new to the map. */
export function ensureHereSite(world: Readonly<World>): Patch[] {
  const here = world.player.placeId;
  const j = world.travel.journey;
  if (!here || (j && here === j.roadId) || here.startsWith('p-road-')) return [];
  if (siteOf(world, here)) return [];
  const mp = mapPlaceFor(world, here);
  if (!mp) return [];
  const site: Site = {
    placeId: mp.id,
    x: world.geo.pos.x,
    y: world.geo.pos.y,
    altM: 0,
    terrain: mp.kind === 'settlement' ? 'town' : 'plains',
    climate: null,
    coast: false,
    walled: false,
    known: { level: 'seen', bx: world.geo.pos.x, by: world.geo.pos.y, r: 0, source: 'here', at: world.clock.seconds },
  };
  return [{ type: 'geo.site', payload: site }];
}

function geoEntry(b: Builder, e: z.infer<typeof GeoEntry>, notes: string[]): void {
  const w = view(b);
  const now = w.clock.seconds;
  if (!e.place) return;
  let place = findPlace(w, e.place);
  if (!place) {
    let id = `p-${slug(e.place)}`;
    for (let i = 2; b.places[id]; i++) id = `p-${slug(e.place)}-${i}`;
    place = { id, name: e.place, knownAs: '', nameKnown: true, kind: kindOf(e.kind), parentId: null, description: '', firstVisited: null };
    push(b, { type: 'place.upsert', payload: place });
  } else if (!isMapLevel(place)) {
    // A building or room named with a distance: the map holds its settlement.
    place = mapPlaceFor(w, place.id) ?? place;
  }
  const fromPlace = e.from ? findPlace(w, e.from) : undefined;
  const from = fromPlace ? siteOf(view(b), fromPlace.id) : siteOf(view(b), w.player.placeId);
  const origin = from ?? { x: w.geo.pos.x, y: w.geo.pos.y, placeId: '' };
  const how = /seen|see|here/.test(e.howKnown.toLowerCase()) ? 'seen' : /map/.test(e.howKnown.toLowerCase()) ? 'mapped' : 'told';
  const kmGiven = e.km !== null && e.km > 0 ? e.km : e.days !== null && e.days > 0 ? e.days * 28 : null;
  const kind = routeKindOf(e.by);
  const straight = kmGiven === null ? null : kind === 'road' || kind === 'track' || kind === 'path' || kind === 'river' ? kmGiven / 1.15 : kmGiven;
  const existing = b.sites[place.id];
  let site: Site;
  if (existing) {
    site = existing;
    const rank = ['none', 'told', 'mapped', 'seen'];
    if (rank.indexOf(how) > rank.indexOf(site.known.level)) {
      const bx = how === 'seen' ? site.x : site.known.level === 'none' && straight !== null && parseBearing(e.direction) !== null ? origin.x + Math.sin((parseBearing(e.direction)! * Math.PI) / 180) * straight : site.known.bx;
      const by = how === 'seen' ? site.y : site.known.level === 'none' && straight !== null && parseBearing(e.direction) !== null ? origin.y + Math.cos((parseBearing(e.direction)! * Math.PI) / 180) * straight : site.known.by;
      push(b, { type: 'geo.know', payload: { placeId: place.id, known: { level: how, bx, by, r: how === 'seen' ? 0 : Math.min(site.known.r || 99, (straight ?? 10) * (how === 'mapped' ? 0.1 : 0.25)), source: e.teller || how, at: now } } });
    }
  } else {
    const bearing = parseBearing(e.direction) ?? stableRoll(w.id, 'bearing', place.id) * 360;
    const dist = straight ?? (how === 'seen' ? 1.5 : 12);
    const told = { x: origin.x + Math.sin((bearing * Math.PI) / 180) * dist, y: origin.y + Math.cos((bearing * Math.PI) / 180) * dist };
    const truth = how === 'seen' ? told : toldTruth(w.id, place.id, origin.x, origin.y, bearing, dist);
    const climate = e.climate && CLIMATES[e.climate] ? e.climate : null;
    site = {
      placeId: place.id,
      x: Math.round(truth.x * 1000) / 1000,
      y: Math.round(truth.y * 1000) / 1000,
      altM: Math.max(-400, Math.min(8800, e.altitudeM ?? (terrainOf(e.terrain, 'plains') === 'mountains' ? 1400 : terrainOf(e.terrain, 'plains') === 'hills' ? 400 : 0))),
      terrain: place.kind === 'settlement' ? 'town' : terrainOf(e.terrain, 'plains'),
      climate,
      coast: e.coast ?? false,
      walled: e.walled ?? false,
      known: { level: how, bx: told.x, by: told.y, r: how === 'seen' ? 0 : dist * (how === 'mapped' ? 0.1 : 0.25) * (straight === null ? 2 : 1), source: e.teller || (how === 'mapped' ? 'a map' : how), at: now },
    };
    push(b, { type: 'geo.site', payload: site });
    if (how !== 'seen' && truth !== told && 'wrong' in truth && truth.wrong) notes.push(`${e.place}: the directions were wrong (the engine put it elsewhere)`);
  }
  // The way there.
  if (kind && from && from.placeId !== place.id && !routeBetween(view(b), from.placeId, place.id)) {
    const crossKind = e.crossing && (CROSSINGS as readonly string[]).includes(e.crossing.kind.toLowerCase()) ? (e.crossing.kind.toLowerCase() as (typeof CROSSINGS)[number]) : null;
    const s2 = b.sites[place.id] ?? site;
    const line = Math.hypot(s2.x - from.x, s2.y - from.y);
    const route: Route = {
      id: nextRouteId(view(b), from.placeId, place.id),
      a: from.placeId,
      b: place.id,
      km: Math.max(0.2, Math.round(Math.max(kmGiven ?? line * 1.15, line * 1.02) * 100) / 100),
      kind,
      terrain: terrainOf(e.terrain, s2.terrain === 'town' ? 'plains' : s2.terrain),
      crossing: crossKind ? { kind: crossKind, state: 'intact', since: null, at: 0.5, water: e.crossing!.water } : null,
      pass: terrainOf(e.terrain, 'plains') === 'mountains' && kind !== 'river' && kind !== 'sea',
      known: { level: how, source: e.teller || how, at: now },
    };
    push(b, { type: 'geo.route', payload: route });
    b.world = { ...b.world, geo: { ...b.world.geo, routes: { ...b.world.geo.routes, [route.id]: route } } } as World;
  }
}

const QUALITY: Record<string, number> = { rough: 0.35, crude: 0.3, fair: 0.6, good: 0.75, fine: 0.9, excellent: 0.95 };

/** A map the player got: what it shows, how far off it is, and (for an old one) what has changed since. */
function mapEntry(b: Builder, m: { item: string; ageYears: number; maker: string; quality: string }, notes: string[]): void {
  const w = view(b);
  const item = findItem(w, m.item, (i) => i.template === 'map' || i.tags.includes('map') || /map|chart/i.test(i.name));
  if (!item || w.geo.maps[item.id]) return;
  const now = w.clock.seconds;
  const age = Math.max(0, Math.min(300, m.ageYears || 0));
  const made = Math.max(0, now - Math.round(age * 365.25 * 86400));
  const q = QUALITY[m.quality.trim().toLowerCase()] ?? 0.6;
  const here = w.geo.pos;
  const data: MapData = { itemId: item.id, made, maker: m.maker || 'unknown hand', quality: q, sites: {}, routes: {} };
  for (const s of Object.values(b.sites)) {
    const d = Math.hypot(s.x - here.x, s.y - here.y);
    if (d > 250 || s.placeId.startsWith('p-road-') || s.placeId.startsWith('p-spot-')) continue;
    const err = (1 - q) * 0.09 * Math.max(2, d);
    const a = stableRoll(w.id, 'mapx', item.id, s.placeId) * Math.PI * 2;
    data.sites[s.placeId] = { x: s.x + Math.cos(a) * err, y: s.y + Math.sin(a) * err };
  }
  for (const r of Object.values(w.geo.routes)) {
    if (!data.sites[r.a] || !data.sites[r.b] || r.kind === 'wild') continue;
    data.routes[r.id] = { crossing: r.crossing?.kind ?? null };
    // An old map promises a bridge that may have gone since.
    if (r.crossing?.kind === 'bridge' && r.crossing.state === 'intact' && age >= 3 && stableRoll(w.id, 'bridge', r.id, item.id) < Math.min(0.5, age * 0.03)) {
      const since = made + Math.floor(stableRoll(w.id, 'since', r.id) * (now - made));
      push(b, { type: 'geo.route.update', payload: { id: r.id, changes: { crossing: { ...r.crossing, state: 'gone', since } } } });
      notes.push(`The map's bridge on ${r.id} is gone since it was drawn`);
    }
    if (r.known.level === 'none' || r.known.level === 'told') push(b, { type: 'geo.route.update', payload: { id: r.id, changes: { known: { level: 'mapped', source: 'a map', at: now } } } });
  }
  push(b, { type: 'geo.map', payload: data });
  for (const [placeId, at] of Object.entries(data.sites)) {
    const s = b.sites[placeId]!;
    if (s.known.level === 'seen' || s.known.level === 'mapped') continue;
    push(b, { type: 'geo.know', payload: { placeId, known: { level: 'mapped', bx: at.x, by: at.y, r: Math.max(0.3, (1 - q) * 4), source: `a map by ${data.maker}`, at: now } } });
  }
}

/** Geography, maps and travel intents from one extraction, after the place and the people are in. */
export function travelAfter(world0: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const b: Builder = { world: world0 as World, patches: [], places: { ...world0.places }, sites: { ...world0.geo.sites } };
  const j = world0.travel.journey;
  // Story moved the player somewhere new while on a journey: arrived, or stopped on the way.
  if (j && world0.player.placeId && world0.player.placeId !== j.roadId) {
    const arrived = siteOf(world0, world0.player.placeId)?.placeId === j.to;
    if (arrived) {
      const s = world0.geo.sites[j.to]!;
      push(b, { type: 'travel.state', payload: { state: 'end' } });
      push(b, { type: 'geo.pos', payload: { x: s.x, y: s.y } });
      push(b, { type: 'geo.know', payload: { placeId: s.placeId, known: { level: 'seen', bx: s.x, by: s.y, r: 0, source: 'arrived', at: world0.clock.seconds } } });
    } else push(b, { type: 'travel.state', payload: { state: 'halted', text: 'They stopped along the way.' } });
  }
  for (const p of ensureHereSite(world0)) push(b, p);
  // A place with a site the story moved them to without travel (a skip in the story): they are there now.
  const hereSite = siteOf(view(b), world0.player.placeId);
  if (hereSite && !j && Math.hypot(hereSite.x - world0.geo.pos.x, hereSite.y - world0.geo.pos.y) > 0.05) {
    push(b, { type: 'geo.pos', payload: { x: hereSite.x, y: hereSite.y } });
    if (hereSite.known.level !== 'seen') push(b, { type: 'geo.know', payload: { placeId: hereSite.placeId, known: { level: 'seen', bx: hereSite.x, by: hereSite.y, r: 0, source: 'arrived', at: world0.clock.seconds } } });
  }
  const geography = (raw.geography as z.infer<typeof GeoEntry>[] | null | undefined) ?? [];
  for (const e of geography) {
    const parsed = GeoEntry.safeParse(e);
    if (parsed.success) geoEntry(b, parsed.data, notes);
  }
  const maps = (raw.maps as { item: string; ageYears: number; maker: string; quality: string }[] | null | undefined) ?? [];
  for (const m of maps) mapEntry(b, m, notes);
  const t = raw.travel as { setOff: string | null; stop: string | null; pace: string | null; askedWay: boolean } | null | undefined;
  if (t) {
    if (t.pace && (PACES as readonly string[]).includes(t.pace)) push(b, { type: 'travel.set', payload: { pace: t.pace } });
    const w = view(b);
    if (t.askedWay && w.travel.journey?.lost) push(b, { type: 'travel.found', payload: { how: 'asked the way' } });
    if (t.stop && w.travel.journey) {
      const s = t.stop.trim().toLowerCase();
      push(b, { type: 'travel.state', payload: { state: s === 'camp' ? 'camp' : s === 'end' ? 'end' : 'halted' } });
    } else if (t.setOff) {
      const dest = findPlace(w, t.setOff);
      const site = dest ? siteOf(w, dest.id) : null;
      if (!dest || !site) notes.push(`Set off for "${t.setOff}", which is not on the map yet`);
      else if (!w.travel.journey || w.travel.journey.to !== site.placeId) {
        // Preview what the geography just added, so the planner sees the new sites and roads.
        const r = startJourney(w, site.placeId);
        if ('error' in r) notes.push(r.error);
        else for (const p of r.patches) push(b, p);
      }
    }
  }
  return b.patches;
}

export { CROSSINGS };
