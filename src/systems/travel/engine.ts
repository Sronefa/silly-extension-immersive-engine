import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { Place, World } from '../../core/world';
import { capabilities, pain } from '../body/profile';
import { skillTier } from '../body/skills';
import { encumbrance, isCarried, items, restraints } from '../inventory/rules';
import { lightView, sunAltitude } from '../light/model';
import { calendarFor, playerRef } from '../time';
import { groundAt, weatherAt } from '../weather/model';
import type { Weather } from '../weather/model';
import { believed, believedOnRoute, bearingTo, bearingWord, hoursWords, kmWords, knownPath, nextRouteId, pointOnRoute, siteName, siteOf } from './geo';
import type { HaltKind, Journey, Pace, Route, RouteKind, Site, Terrain, Travel } from './schema';

/**
 * The travel engine (W2). Travel is played through, never skipped: each beat (5 minutes in a group that talks,
 * else the chosen length) the engine walks the player along the way minute by minute at a realistic speed (pace,
 * road or wild ground, terrain, mud and snow, light, load, wounds, size), and stops the beat early when something
 * happens worth a choice: dusk, rain or a storm starting, fog rolling in, a crossing that is not what the map
 * promised, gates shut for the night, exhaustion, or the moment they realise they are lost.
 */

const PACE_FACTOR: Record<Pace, number> = { careful: 0.72, normal: 0.9, hurried: 1.12, forced: 1.28, sneak: 0.45 };
const ROUTE_FACTOR: Record<RouteKind, number> = { road: 1, track: 0.9, path: 0.8, river: 1, sea: 1, wild: 0.62 };
const TERRAIN_FACTOR: Record<Terrain, number> = { plains: 1, farmland: 0.97, forest: 0.72, hills: 0.75, mountains: 0.5, swamp: 0.42, desert: 0.75, tundra: 0.7, jungle: 0.38, coast: 0.9, town: 1 };
/** Base chance per 5 minutes to stray off the way, by kind of way. */
const STRAY: Record<RouteKind, number> = { road: 0, track: 0.0006, path: 0.003, river: 0, sea: 0, wild: 0.012 };

export const PACE_WORDS: Record<Pace, string> = { careful: 'carefully', normal: 'at a steady pace', hurried: 'hurrying', forced: 'on a forced march', sneak: 'sneaking' };

export interface SpeedView {
  kmh: number;
  /** What slows them, in words. */
  factors: string[];
}

function isBoat(r: Route): boolean {
  return r.kind === 'river' || r.kind === 'sea';
}

/** Walking speed now, km/h, and why. */
export function speed(world: Readonly<World>, route: Route, w: Weather, at: number, pos: { x: number; y: number }, pace: Pace): SpeedView {
  const factors: string[] = [];
  if (isBoat(route)) return { kmh: route.kind === 'sea' ? 8 : 6, factors: ['on the water'] };
  const caps = capabilities(world.body, at);
  let v = caps.walkKmh * PACE_FACTOR[pace] * ROUTE_FACTOR[route.kind];
  const road = route.kind === 'road' || route.kind === 'track';
  const tf = TERRAIN_FACTOR[route.terrain];
  v *= road ? Math.sqrt(tf) : tf;
  if (!road && tf < 0.8) factors.push(`${route.terrain} ground`);
  const g = groundAt(world, pos.x, pos.y, at);
  if (g.snowCm > 5) {
    v *= Math.max(0.25, 1 - g.snowCm / 60);
    factors.push(g.snowCm > 30 ? 'deep snow' : 'snow');
  } else if (g.mud > 0.25) {
    v *= 1 - g.mud * (road ? 0.35 : 0.45);
    factors.push(road ? 'a muddy road' : 'soft, wet ground');
  }
  if (g.ice) {
    v *= 0.7;
    factors.push('ice');
  }
  if (w.kind === 'downpour' || (w.kind === 'snow' && w.precip > 0.6)) {
    v *= 0.82;
    factors.push(w.kind === 'snow' ? 'driving snow' : 'heavy rain');
  }
  if (w.wind === 3) {
    v *= 0.8;
    factors.push('a gale');
  }
  if (w.tempC > 30) {
    v *= 0.85;
    factors.push('the heat');
  }
  const view = lightView({ ...world, geo: { ...world.geo, pos } } as World, calendarFor(world), at);
  if (view.level === 'pitch black') {
    v *= road ? 0.3 : 0.15;
    factors.push('pitch darkness');
  } else if (view.level === 'dark') {
    v *= road ? 0.65 : 0.5;
    factors.push('the dark');
  } else if (view.level === 'dim') v *= 0.9;
  if (w.fog > 0.6 && !road) {
    v *= 0.8;
    factors.push('fog');
  }
  const load = encumbrance(world);
  if (load.ratio >= 0.5) {
    v *= load.ratio < 1 ? 0.93 : load.ratio < 1.6 ? 0.76 : load.ratio < 2.5 ? 0.55 : 0.3;
    if (load.ratio >= 1) factors.push(load.word);
  }
  const n = world.body.needs;
  if (n.fatigue > 70) {
    v *= 0.8;
    factors.push('weariness');
  }
  const hurt = pain(world.body);
  if (hurt > 45) {
    v *= hurt > 75 ? 0.5 : 0.75;
    factors.push('pain');
  }
  if (restraints(world).ankles) {
    v *= 0.3;
    factors.push('hobbled ankles');
  }
  return { kmh: Math.max(0.2, v), factors };
}

/** The ways ahead of the player: route and direction for the current leg. */
export function currentLeg(world: Readonly<World>, j: Journey): { route: Route; reverse: boolean } | null {
  const leg = j.legs[j.leg];
  const route = leg ? world.geo.routes[leg.route] : undefined;
  return leg && route ? { route, reverse: leg.reverse } : null;
}

export function remainingKm(world: Readonly<World>, j: Journey): number {
  let km = 0;
  for (let i = j.leg; i < j.legs.length; i++) {
    const r = world.geo.routes[j.legs[i]!.route];
    if (r) km += i === j.leg ? Math.max(0, r.km - j.km) : r.km;
  }
  return km;
}

export function totalKm(world: Readonly<World>, j: Journey): number {
  return j.legs.reduce((s, l) => s + (world.geo.routes[l.route]?.km ?? 0), 0);
}

/* ---------- starting and ending ---------- */

function roadPlace(world: Readonly<World>, to: string, seq: number): Place {
  const dest = world.places[to];
  const name = dest ? (dest.nameKnown ? dest.name : dest.knownAs || 'somewhere') : 'somewhere';
  return { id: `p-road-${seq}`, name: `the way to ${name}`.slice(0, 200), knownAs: '', nameKnown: true, kind: 'outdoors', parentId: null, description: '', firstVisited: null };
}

/**
 * Patches that set off toward a place: along the roads the player knows, or straight across country. Mid-journey,
 * the spot on the way becomes a waypoint first. Returns the reason when it cannot be done.
 */
export function startJourney(world: Readonly<World>, to: string, pace?: Pace): { patches: Patch[] } | { error: string } {
  const dest = world.geo.sites[to];
  if (!dest) return { error: 'That place is not on your map.' };
  const out: Patch[] = [];
  const seq = world.geo.seq + 1;
  let from = siteOf(world, world.player.placeId);
  const j = world.travel.journey;
  if (j || !from) {
    // Strike out from where they stand: the spot becomes a waypoint on the map.
    const placeId = world.player.placeId && world.places[world.player.placeId] ? world.player.placeId : null;
    const wp: Place = placeId && !world.geo.sites[placeId] ? world.places[placeId]! : { id: `p-spot-${seq}`, name: 'a spot along the way', knownAs: '', nameKnown: true, kind: 'outdoors', parentId: null, description: '', firstVisited: null };
    if (!world.places[wp.id]) out.push({ type: 'place.upsert', payload: wp });
    const site: Site = { placeId: wp.id, x: world.geo.pos.x, y: world.geo.pos.y, altM: 0, terrain: 'plains', climate: null, coast: false, walled: false, known: { level: 'seen', bx: world.geo.belief.x, by: world.geo.belief.y, r: world.geo.belief.r, source: 'here', at: world.clock.seconds } };
    if (!world.geo.sites[wp.id]) out.push({ type: 'geo.site', payload: site });
    from = world.geo.sites[wp.id] ?? site;
  }
  if (from.placeId === to) return { error: 'You are already there.' };
  let legs = knownPath(world, from.placeId, to);
  if (!legs || legs.length === 0) {
    // No known road: across country toward where they believe it lies.
    const existing = Object.values(world.geo.routes).find((r) => r.kind === 'wild' && ((r.a === from!.placeId && r.b === to) || (r.b === from!.placeId && r.a === to)));
    if (existing) legs = [{ route: existing.id, reverse: existing.b === from.placeId }];
    else {
      const id = nextRouteId(world, from.placeId, to);
      const km = Math.max(0.3, Math.hypot(dest.x - from.x, dest.y - from.y) * 1.12);
      const terrain = dest.terrain === 'town' ? from.terrain : dest.terrain;
      const route: Route = { id, a: from.placeId, b: to, km: Math.round(km * 100) / 100, kind: 'wild', terrain: terrain === 'town' ? 'plains' : terrain, crossing: null, pass: false, known: { level: 'told', source: 'your own bearing', at: world.clock.seconds } };
      out.push({ type: 'geo.route', payload: route });
      legs = [{ route: id, reverse: false }];
    }
  }
  const road = roadPlace(world, to, seq);
  out.push({ type: 'place.upsert', payload: road });
  out.push({ type: 'player.move', payload: { placeId: road.id } });
  const journey: Journey = { to, from: from.placeId, legs, leg: 0, km: 0, walked: 0, startedAt: world.clock.seconds, state: 'moving', halt: null, lost: null, raised: [], roadId: road.id };
  out.push({ type: 'travel.start', payload: { journey, ...(pace ? { pace } : {}) } });
  return { patches: out };
}

/** Turn around toward where the journey began. */
export function turnBack(world: Readonly<World>): { patches: Patch[] } | { error: string } {
  const j = world.travel.journey;
  if (!j) return { error: 'You are not on the way anywhere.' };
  const legs = j.legs.slice(0, j.leg + 1).reverse().map((l) => ({ route: l.route, reverse: !l.reverse }));
  const cur = world.geo.routes[j.legs[j.leg]!.route];
  const km = cur ? Math.max(0, cur.km - j.km) : 0;
  const journey: Journey = { ...j, to: j.from, from: j.to, legs, leg: 0, km, state: 'moving', halt: null, raised: [] };
  return { patches: [{ type: 'travel.start', payload: { journey } }] };
}

/* ---------- a beat ---------- */

export interface BeatResult {
  minutes: number;
  /** Km walked (wandering included). */
  walked: number;
  /** Km gained along the way. */
  gained: number;
  arrived: string | null;
  halt: { kind: HaltKind; text: string } | null;
  /** What happened on the way, in words. */
  events: string[];
  journey: Journey | null;
  pos: { x: number; y: number };
  belief: { x: number; y: number; r: number };
  seenSites: string[];
  seenRoutes: string[];
  speed: SpeedView;
}

function wetKind(w: Weather): 'dry' | 'rain' | 'snow' {
  if (w.kind === 'snow' || w.kind === 'sleet') return 'snow';
  return w.kind === 'rain' || w.kind === 'downpour' || w.kind === 'hail' ? 'rain' : 'dry';
}

function navTier(world: Readonly<World>): number {
  return Math.max(skillTier(world.body, 'navigation'), skillTier(world.body, 'survival') - 1);
}

function hasMapOrCompass(world: Readonly<World>): { map: boolean; compass: boolean } {
  let map = false;
  let compass = false;
  for (const i of items(world)) {
    if (!isCarried(world, i)) continue;
    if (world.geo.maps[i.id] || i.template === 'map') map = true;
    if (i.template === 'compass' || i.tags.includes('compass')) compass = true;
  }
  return { map, compass };
}

/**
 * Walk one beat. Pure: the same world and minutes always give the same result (stable rolls), so a swipe walks the
 * same road again.
 */
export function walkBeat(world: Readonly<World>, minutes: number): BeatResult {
  const j0 = world.travel.journey;
  const pos0 = { ...world.geo.pos };
  const empty: BeatResult = { minutes: 0, walked: 0, gained: 0, arrived: null, halt: null, events: [], journey: j0, pos: pos0, belief: { ...world.geo.belief }, seenSites: [], seenRoutes: [], speed: { kmh: 0, factors: [] } };
  if (!j0 || j0.state !== 'moving') return empty;
  const j: Journey = structuredClone(j0);
  const cal = calendarFor(world);
  const pace = world.travel.pace;
  const tier = navTier(world);
  const aids = hasMapOrCompass(world);
  let t = world.clock.seconds;
  let pos = { ...pos0 };
  let belief = { ...world.geo.belief };
  let walked = 0;
  let gained = 0;
  let used = 0;
  let arrived: string | null = null;
  let halt: BeatResult['halt'] = null;
  const events: string[] = [];
  const seenSites: string[] = [];
  const seenRoutes: string[] = [];
  let lastSpeed: SpeedView = { kmh: 0, factors: [] };
  let prevW = weatherAt(world, pos.x, pos.y, t);
  const who = playerRef(world);
  const raise = (kind: HaltKind, key: string, text: string): boolean => {
    if (j.raised.includes(key)) return false;
    j.raised.push(key);
    if (j.raised.length > 40) j.raised.shift();
    halt = { kind, text };
    return true;
  };
  const day = (s: number) => Math.floor(s / 86400);

  // Before setting out on this beat: can they go on at all?
  const n = world.body.needs;
  const cannot = (text: string): BeatResult => {
    const h = { kind: 'exhausted' as HaltKind, text };
    return { ...empty, halt: h, journey: { ...j0, state: 'halted', halt: { ...h, at: world.clock.seconds } } };
  };
  if (world.body.status !== 'awake') return cannot(`${who} cannot walk on (${world.body.status}).`);
  if (n.fatigue >= 95) return cannot(`${who} is spent and cannot walk another step without rest.`);

  const total = Math.max(1, Math.round(minutes));
  while (used < total && !halt && !arrived) {
    const leg = currentLeg(world, j);
    if (!leg) break;
    const { route, reverse } = leg;
    const dt = Math.min(5, total - used);
    const w = weatherAt(world, pos.x, pos.y, t);
    const outdoors = !isBoat(route);
    // Things that stop the walk.
    if (j.km === 0 && route.pass && groundAt(world, pos.x, pos.y, t).snowCm > 50) {
      raise('pass', `pass:${route.id}:${day(t)}`, `The pass ahead is choked with snow and cannot be crossed until it melts.`);
      break;
    }
    if (outdoors && wetKind(w) !== 'dry' && wetKind(prevW) === 'dry') {
      const what = wetKind(w) === 'snow' ? 'snow' : 'rain';
      if (raise(what, `${what}:${Math.floor(t / (6 * 3600))}`, `${w.kind === 'downpour' ? 'Heavy rain' : what === 'snow' ? 'Snow' : 'Rain'} begins to fall.`)) break;
    }
    if (outdoors && (w.thunder || w.wind === 3) && !(prevW.thunder || prevW.wind === 3)) {
      if (raise('storm', `storm:${Math.floor(t / (6 * 3600))}`, w.thunder ? 'A thunderstorm breaks over them.' : 'The wind rises to a gale.')) break;
    }
    if (outdoors && w.fog > 0.6 && prevW.fog <= 0.6) {
      if (raise('fog', `fog:${day(t)}:${Math.floor(((t % 86400) / 3600) / 12)}`, 'Fog rolls in; the way ahead fades to grey.')) break;
    }
    const alt = sunAltitude(t, world.settings.latitude);
    if (outdoors && alt < -2 && sunAltitude(t - 300, world.settings.latitude) >= -2) {
      if (raise('dusk', `dusk:${day(t)}`, 'Dusk is falling.')) break;
    }
    const view = lightView({ ...world, geo: { ...world.geo, pos } } as World, cal, t);
    if (outdoors && view.level === 'pitch black' && !view.source) {
      if (raise('dark', `dark:${day(t + 43200)}`, 'It is too dark to see the way.')) break;
    }
    // Move.
    const sp = speed(world, route, w, t, pos, pace);
    lastSpeed = sp;
    let d = (sp.kmh * dt) / 60;
    walked += d;
    if (j.lost) {
      const lost = j.lost;
      if (!lost.noticed) {
        // They think they are on the way; the truth drifts.
        const dir = Math.atan2(lost.dx, lost.dy) || stableRoll(world.id, 'drift', j.startedAt) * Math.PI * 2;
        lost.dx += Math.sin(dir) * d * 0.8;
        lost.dy += Math.cos(dir) * d * 0.8;
        lost.bkm = Math.min(route.km, lost.bkm + d);
        const daylight = alt > 0;
        const notice = 0.06 + tier * 0.03 + (daylight && w.fog < 0.5 ? 0.06 : 0) + (aids.map ? 0.04 : 0) + (aids.compass ? 0.08 : 0);
        if (stableRoll(world.id, 'notice', j.startedAt, Math.floor(t / 300)) < notice * (dt / 5)) {
          lost.noticed = true;
          raise('lost', `lost:${lost.since}`, `${who} realises they have lost the way.`);
        }
      } else {
        // Making their way back: straight with a bearing (sun, stars, compass, skill), half as well without.
        const bearing = aids.compass || tier >= 2 || (alt > 0 && w.cloud < 0.7) || (alt < -12 && w.cloud < 0.4 && tier >= 1);
        const back = d * (bearing ? 0.9 : 0.45);
        const off = Math.hypot(lost.dx, lost.dy);
        if (off <= back) {
          j.lost = null;
          events.push('found the way again');
        } else {
          lost.dx *= (off - back) / off;
          lost.dy *= (off - back) / off;
        }
      }
      const p = pointOnRoute(world, route, j.km, reverse);
      pos = j.lost ? { x: p.x + j.lost.dx, y: p.y + j.lost.dy } : p;
      const bk = j.lost && !j.lost.noticed ? believedOnRoute(world, route, j.lost.bkm, reverse) : null;
      belief = bk ? { x: bk.x, y: bk.y, r: Math.min(30, belief.r + d * 0.3) } : j.lost ? { x: pos.x + j.lost.dx * 0.3, y: pos.y - j.lost.dy * 0.2, r: Math.max(0.5, Math.hypot(j.lost.dx, j.lost.dy) * 1.4) } : { x: p.x, y: p.y, r: 0.1 };
    } else {
      // Crossings and the end of the leg cut the step short.
      const crossAt = route.crossing ? (reverse ? 1 - route.crossing.at : route.crossing.at) * route.km : -1;
      const crossKey = `cross:${route.id}`;
      if (route.crossing && j.km < crossAt && j.km + d >= crossAt && !j.raised.includes(crossKey)) {
        const g = groundAt(world, pos.x, pos.y, t);
        const c = route.crossing;
        const problem =
          c.state === 'gone' && c.kind === 'bridge' ? `The bridge over ${c.water || 'the water'} is gone${c.since ? '' : ''}: only stumps remain. Ford it, swim, or find another way.` :
          c.kind === 'ford' && g.flood > 0.6 ? `${c.water || 'The ford'} is in flood: the water runs fast and deep.` :
          c.kind === 'ferry' && alt < -6 ? `The ferry over ${c.water || 'the water'} does not run at night.` : null;
        if (problem) {
          const part = (crossAt - j.km) / d;
          d *= part;
          j.km = crossAt;
          gained += d;
          used += dt * part;
          t += Math.round(dt * part * 60);
          pos = pointOnRoute(world, route, j.km, reverse);
          belief = { x: pos.x, y: pos.y, r: 0.1 };
          j.raised.push(crossKey);
          halt = { kind: c.kind === 'ford' ? 'flood' : 'crossing', text: problem };
          break;
        }
        events.push(`crossed ${c.water || 'the water'} by the ${c.kind}`);
      }
      const left = route.km - j.km;
      if (d >= left) {
        const part = left / Math.max(1e-6, d);
        j.km = route.km;
        gained += left;
        used += dt * part;
        t += Math.round(dt * part * 60);
        const endId = reverse ? route.a : route.b;
        seenRoutes.push(route.id);
        seenSites.push(endId);
        pos = pointOnRoute(world, route, route.km, reverse);
        belief = { x: pos.x, y: pos.y, r: 0 };
        if (j.leg + 1 < j.legs.length) {
          j.leg++;
          j.km = 0;
          events.push(`passed ${siteName(world, world.geo.sites[endId]!)}`);
          continue;
        }
        // The end of the way.
        const dest = world.geo.sites[j.to];
        const night = sunAltitude(t, world.settings.latitude) < -6;
        if (dest?.walled && night) {
          raise('gates', `gates:${day(t + 43200)}`, `The gates of ${siteName(world, dest)} are shut for the night; they open at dawn.`);
          break;
        }
        arrived = j.to;
        break;
      }
      j.km += d;
      gained += d;
      pos = pointOnRoute(world, route, j.km, reverse);
      belief = { x: pos.x, y: pos.y, r: route.known.level === 'seen' || route.kind === 'road' ? 0.1 : Math.min(5, 0.3 + j.km * 0.05) };
      // Straying from the way.
      const stray = STRAY[route.kind];
      if (stray > 0) {
        const sight = view.level === 'pitch black' ? 8 : view.level === 'dark' ? 4 : w.fog > 0.6 ? 4 : w.fog > 0.3 || w.kind === 'downpour' || (w.kind === 'snow' && w.precip > 0.5) ? 2 : 1;
        const know = route.known.level === 'seen' ? 0.3 : route.known.level === 'mapped' ? 0.8 : 1.4;
        const chance = stray * sight * know * Math.max(0.1, 1 - tier * 0.14) * (aids.map ? 0.7 : 1) * (aids.compass ? 0.5 : 1) * (dt / 5);
        if (stableRoll(world.id, 'stray', j.startedAt, Math.floor(t / 300)) < chance) {
          const side = stableRoll(world.id, 'side', j.startedAt, Math.floor(t / 300)) < 0.5 ? -1 : 1;
          const b = (bearingTo(pos.x, pos.y, (world.geo.sites[j.to] ?? { x: pos.x, y: pos.y + 1 }).x, (world.geo.sites[j.to] ?? { y: pos.y + 1 }).y) + side * (60 + stableRoll(world.id, 'ang', j.startedAt) * 50)) * (Math.PI / 180);
          j.lost = { since: t, dx: Math.sin(b) * 0.05, dy: Math.cos(b) * 0.05, noticed: false, bkm: j.km };
        }
      }
    }
    used += dt;
    t += Math.round(dt * 60);
    prevW = w;
  }
  j.walked += walked;
  const journey: Journey | null = arrived ? null : { ...j, state: halt ? 'halted' : 'moving', halt: halt ? { ...(halt as { kind: HaltKind; text: string }), at: t } : null };
  return {
    minutes: Math.max(0, Math.round(used)),
    walked,
    gained,
    arrived,
    halt,
    events,
    journey,
    pos,
    belief,
    seenSites,
    seenRoutes,
    speed: lastSpeed,
  };
}

/** Patches for a beat: the body walks, the clock moves, the journey and the map follow, arrival moves the player. */
export function beatPatches(world: Readonly<World>, minutes: number): Patch[] {
  const r = walkBeat(world, minutes);
  if (!world.travel.journey) return [];
  const out: Patch[] = [];
  const j0 = world.travel.journey;
  const activity = currentLeg(world, j0) && isBoat(currentLeg(world, j0)!.route) ? 'rest' : 'travel';
  if (r.minutes > 0 && world.body.activity !== activity) out.push({ type: 'body.activity', payload: { activity } });
  if (r.minutes > 0) out.push({ type: 'clock.advance', payload: { seconds: r.minutes * 60 } });
  const text = beatText(world, r);
  out.push({
    type: 'travel.step',
    payload: { journey: r.journey, pos: r.pos, belief: r.belief, seenSites: r.seenSites, seenRoutes: r.seenRoutes, last: { at: world.clock.seconds + r.minutes * 60, minutes: r.minutes, km: Math.round(r.walked * 100) / 100, text: text.slice(0, 400) } },
  });
  if (r.arrived) out.push({ type: 'player.move', payload: { placeId: r.arrived } });
  return out;
}

/** The beat for the narrator, in words. */
export function beatText(world: Readonly<World>, r: BeatResult): string {
  const j = world.travel.journey;
  if (!j) return '';
  const who = playerRef(world);
  const dest = world.geo.sites[j.to];
  const name = dest ? siteName(world, dest) : 'their goal';
  const parts: string[] = [];
  if (r.minutes > 0) parts.push(`${who} walks ${PACE_WORDS[world.travel.pace]} for about ${r.minutes} minutes, ${kmWords(r.walked)}${r.speed.factors.length ? ` (slowed by ${r.speed.factors.slice(0, 3).join(', ')})` : ''}`);
  if (r.events.length) parts.push(`On the way: ${r.events.join('; ')}`);
  if (r.arrived) parts.push(`They arrive at ${name}`);
  else if (r.journey) {
    const left = remainingKm({ ...world, travel: { ...world.travel, journey: r.journey } } as World, r.journey);
    parts.push(`${kmWords(left)} still to ${name}`);
  }
  if (r.halt) parts.push(`Then they stop: ${r.halt.text}`);
  return `${parts.join('. ')}.`;
}

/** Beat length: the player's choice, or 5 minutes in a group that talks and 15 otherwise. */
export function beatMinutes(world: Readonly<World>, text: string): number {
  const asked = durationIn(text, world);
  if (asked !== null) return asked;
  if (world.travel.beat > 0) return world.travel.beat;
  const talking = /["“”«»]/.test(text) || /\b(say|says|said|ask|asks|tell|talk|chat)\b/i.test(text);
  return world.scene.present.length > 0 && talking ? 5 : 15;
}

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, half: 0.5, ten: 10, twenty: 20, thirty: 30, few: 3 };

/** "for two hours", "until dusk", "all day": minutes, or null. Capped at 12 hours. */
export function durationIn(text: string, world: Readonly<World>): number | null {
  const t = text.toLowerCase();
  const m = /\b(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|ten|twenty|thirty|half an?|a few)\s*(minutes?|mins?|hours?|hrs?)\b/.exec(t);
  if (m) {
    const n = NUM[m[1]!.replace(/^half an?$/, 'half').replace(/^a few$/, 'few')] ?? Number(m[1]);
    const mins = /^h/.test(m[2]!) ? n * 60 : n;
    if (Number.isFinite(mins) && mins > 0) return Math.min(720, Math.round(mins));
  }
  if (/\b(until|till|til) (dusk|nightfall|sunset|evening|dark)\b|\ball day\b/.test(t)) {
    const now = world.clock.seconds;
    for (let mins = 15; mins <= 720; mins += 15) if (sunAltitude(now + mins * 60, world.settings.latitude) < -2) return mins;
    return 720;
  }
  return null;
}

/** What the player knows about the journey, for the strip: words only. */
export interface JourneyView {
  to: string;
  from: string;
  /** 0..1 of the way, as far as they know. */
  progress: number;
  done: string;
  left: string;
  eta: string;
  state: Journey['state'];
  halt: string | null;
  haltKind: HaltKind | null;
  lostNoticed: boolean;
  pace: Pace;
  heading: string;
}

export function journeyView(world: Readonly<World>, travel: Travel = world.travel): JourneyView | null {
  const j = travel.journey;
  if (!j) return null;
  const total = totalKm(world, j);
  const believedLeft = j.lost && !j.lost.noticed ? remainingKm(world, { ...j, km: j.lost.bkm }) : remainingKm(world, j);
  const done = Math.max(0, total - believedLeft);
  const leg = currentLeg(world, j);
  const w = weatherAt(world, world.geo.pos.x, world.geo.pos.y, world.clock.seconds);
  const sp = leg ? speed(world, leg.route, w, world.clock.seconds, world.geo.pos, travel.pace) : { kmh: 4 };
  const dest = world.geo.sites[j.to];
  const from = world.geo.sites[j.from];
  const b = dest ? believed(dest) : null;
  return {
    to: dest ? siteName(world, dest) : '?',
    from: from ? siteName(world, from) : '?',
    progress: total > 0 ? Math.min(1, done / total) : 0,
    done: kmWords(done),
    left: kmWords(believedLeft),
    eta: hoursWords(believedLeft / Math.max(0.3, sp.kmh)),
    state: j.state,
    halt: j.halt?.text ?? null,
    haltKind: j.halt?.kind ?? null,
    lostNoticed: Boolean(j.lost?.noticed),
    pace: travel.pace,
    heading: b ? bearingWord(bearingTo(world.geo.belief.x, world.geo.belief.y, b.x, b.y)) : '',
  };
}
