import { stableRoll } from '../../core/rng';
import type { Place, World } from '../../core/world';
import { placeChain, placeLabel } from '../tracker/views';
import type { Knowledge, KnowledgeLevel, Route, Site } from './schema';
import { KNOWLEDGE } from './schema';

/**
 * The map model: where sites truly are, where the player believes they are, roads between them, and the paths
 * the player can plan from what they know.
 */

export const BEARINGS: Record<string, number> = {
  n: 0, north: 0, nne: 22.5, ne: 45, 'north-east': 45, northeast: 45, ene: 67.5, e: 90, east: 90, ese: 112.5, se: 135, 'south-east': 135, southeast: 135,
  sse: 157.5, s: 180, south: 180, ssw: 202.5, sw: 225, 'south-west': 225, southwest: 225, wsw: 247.5, w: 270, west: 270, wnw: 292.5, nw: 315,
  'north-west': 315, northwest: 315, nnw: 337.5,
};

export function parseBearing(raw: unknown): number | null {
  const s = String(raw ?? '').trim().toLowerCase().replace(/^to the\s+|^the\s+|\s+of here$/g, '');
  if (!s) return null;
  if (s in BEARINGS) return BEARINGS[s]!;
  const n = Number(s);
  return Number.isFinite(n) ? ((n % 360) + 360) % 360 : null;
}

export function bearingWord(deg: number): string {
  const names = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;
}

export function bearingTo(ax: number, ay: number, bx: number, by: number): number {
  return ((Math.atan2(bx - ax, by - ay) * 180) / Math.PI + 360) % 360;
}

export function knowledgeRank(level: KnowledgeLevel): number {
  return KNOWLEDGE.indexOf(level);
}

/** Map-level places: settlements and open country; buildings and rooms sit at their settlement's site. */
export function isMapLevel(p: Place): boolean {
  return p.kind === 'settlement' || p.kind === 'outdoors' || p.kind === 'region';
}

/** The site a place sits at (itself, or the nearest place around it that has one). */
export function siteOf(world: Readonly<World>, placeId: string | null): Site | null {
  for (const p of placeChain(world, placeId)) {
    const s = world.geo.sites[p.id];
    if (s) return s;
  }
  return null;
}

/** The place that should carry a site for this place: the innermost settlement or open-country place around it. */
export function mapPlaceFor(world: Readonly<World>, placeId: string | null): Place | null {
  const chain = placeChain(world, placeId);
  return chain.find((p) => p.kind === 'settlement' || p.kind === 'outdoors') ?? chain.find((p) => p.kind === 'region') ?? chain[chain.length - 1] ?? null;
}

export function siteName(world: Readonly<World>, s: Site): string {
  const p = world.places[s.placeId];
  return p ? placeLabel(p) : 'an unknown place';
}

/** Where the player would put a site on their own map: the truth once seen, else where they were told. */
export function believed(s: Site): { x: number; y: number; r: number } {
  if (s.known.level === 'seen') return { x: s.x, y: s.y, r: 0 };
  return { x: s.known.bx, y: s.known.by, r: s.known.r };
}

export function seenKnowledge(s: Pick<Site, 'x' | 'y'>, at: number, source = 'seen'): Knowledge {
  return { level: 'seen', bx: s.x, by: s.y, r: 0, source, at };
}

/**
 * Where a told place truly lies. People are roughly right: bearings off by up to about 25 degrees, distances by a
 * quarter, and now and then someone sends you the wrong way entirely (about 1 in 12).
 */
export function toldTruth(worldId: string, key: string, fromX: number, fromY: number, bearing: number, km: number): { x: number; y: number; wrong: boolean } {
  const r = (k: string) => stableRoll(worldId, 'told', key, k);
  const wrong = r('wrong') < 0.08;
  const off = wrong ? (r('side') < 0.5 ? -1 : 1) * (70 + r('far') * 50) : (r('b') - 0.5) * 50;
  const dist = km * (0.78 + r('d') * 0.44);
  const b = ((bearing + off) * Math.PI) / 180;
  return { x: fromX + Math.sin(b) * dist, y: fromY + Math.cos(b) * dist, wrong };
}

/* ---------- routes and paths ---------- */

export function routeBetween(world: Readonly<World>, a: string, b: string): Route | undefined {
  return Object.values(world.geo.routes).find((r) => (r.a === a && r.b === b) || (r.a === b && r.b === a));
}

/** Rough hours along a route for planning. */
function legHours(r: Route): number {
  const kmh = { road: 4.5, track: 4, path: 3.5, river: 5, sea: 7, wild: 2.8 }[r.kind];
  return r.km / kmh;
}

/**
 * The quickest way the player knows from one site to another: Dijkstra over the roads they know. Null when they
 * know no way (they can still strike out across country).
 */
export function knownPath(world: Readonly<World>, from: string, to: string): { route: string; reverse: boolean }[] | null {
  if (from === to) return [];
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, { node: string; route: string; reverse: boolean }>();
  const open = new Set<string>([from]);
  const routes = Object.values(world.geo.routes).filter((r) => r.known.level !== 'none');
  while (open.size > 0) {
    let cur = '';
    let best = Infinity;
    for (const n of open) if ((dist.get(n) ?? Infinity) < best) {
      best = dist.get(n)!;
      cur = n;
    }
    open.delete(cur);
    if (cur === to) break;
    for (const r of routes) {
      const next = r.a === cur ? r.b : r.b === cur ? r.a : null;
      if (!next) continue;
      const d = best + legHours(r);
      if (d < (dist.get(next) ?? Infinity)) {
        dist.set(next, d);
        prev.set(next, { node: cur, route: r.id, reverse: r.b === cur });
        open.add(next);
      }
    }
  }
  if (!prev.has(to)) return null;
  const out: { route: string; reverse: boolean }[] = [];
  for (let n = to; n !== from; ) {
    const p = prev.get(n)!;
    out.unshift({ route: p.route, reverse: p.reverse });
    n = p.node;
  }
  return out;
}

/** The point km along a route (from its a end, or from b when reversed). */
export function pointOnRoute(world: Readonly<World>, r: Route, km: number, reverse: boolean): { x: number; y: number } {
  const a = world.geo.sites[reverse ? r.b : r.a];
  const b = world.geo.sites[reverse ? r.a : r.b];
  if (!a || !b) return { x: world.geo.pos.x, y: world.geo.pos.y };
  const f = Math.max(0, Math.min(1, km / r.km));
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/** The believed point km along a route (the ends where the player believes them). */
export function believedOnRoute(world: Readonly<World>, r: Route, km: number, reverse: boolean): { x: number; y: number } {
  const a = world.geo.sites[reverse ? r.b : r.a];
  const b = world.geo.sites[reverse ? r.a : r.b];
  if (!a || !b) return { x: world.geo.belief.x, y: world.geo.belief.y };
  const ba = believed(a);
  const bb = believed(b);
  const f = Math.max(0, Math.min(1, km / r.km));
  return { x: ba.x + (bb.x - ba.x) * f, y: ba.y + (bb.y - ba.y) * f };
}

/** Distance in words: "about 6 km", "a day's walk". */
export function kmWords(km: number): string {
  if (km < 0.3) return 'a few hundred paces';
  if (km < 1.5) return 'about a kilometre';
  if (km < 10) return `about ${Math.round(km)} km`;
  return `about ${Math.round(km / 5) * 5} km`;
}

export function hoursWords(h: number): string {
  if (h < 0.4) return 'a short walk';
  if (h < 1.2) return 'about an hour';
  if (h < 9) return `about ${Math.round(h)} hours`;
  const days = h / 8;
  if (days < 1.4) return "a long day's walk";
  return `about ${Math.round(days)} days on foot`;
}

/** Everyone who is not on the map yet gets a free site id. */
export function nextRouteId(world: Readonly<World>, a: string, b: string): string {
  const base = `r-${a.replace(/^p-/, '')}-${b.replace(/^p-/, '')}`.slice(0, 70);
  if (!world.geo.routes[base]) return base;
  for (let i = 2; ; i++) if (!world.geo.routes[`${base}-${i}`]) return `${base}-${i}`;
}
