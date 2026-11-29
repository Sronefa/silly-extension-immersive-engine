import type { BulkPort } from '../../core/ports';
import type { Place, World } from '../../core/world';
import { siteOf } from '../../systems/travel/geo';
import type { Route, Site, Terrain } from '../../systems/travel/schema';
import type { PlaceInput } from './build';
import { hashSeed } from './build';

/**
 * Outdoors: the land around the player in 24 m chunks, built from the world map (sites, roads, rivers and
 * their crossings) and saved once seen, so it never changes under the player's feet.
 *
 * - 1 tile = 1 m. Map km become tiles: col = x km * 1000 (east), row = -y km * 1000 (north is up the map).
 * - The game shows a window of 3 x 3 chunks around the player and moves it as the player walks.
 * - Ground follows the nearest sites' terrain with soft borders: grass and copses on plains, fields on
 *   farmland, thick woods that thin near villages, hills and mountains with real height, mud and pools in a
 *   swamp, sand, snow, jungle.
 * - Roads run between their sites and wind a little; cobbles near towns, packed earth elsewhere. A river
 *   crosses a road where the map says, with the crossing it has: a bridge, a ford, or a ferry landing.
 * - Settlements are streets, a square with a well, and houses. The story's buildings in a settlement get a
 *   house each (nearest the square first); their doors lead inside. Other houses are locked.
 */

export const CHUNK = 24;
/** Chunks per side of the window the game shows. */
const SPAN = 3;
const SIZE = CHUNK * SPAN;
/** A house's roof, in levels (2.8 m). */
const ROOF = 7;
const LEVEL_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

const LEGEND: Record<string, string> = {
  g: 'grass',
  y: 'grass-dry',
  j: 'jungle',
  f: 'field',
  d: 'dirt',
  c: 'cobble',
  k: 'rock',
  a: 'sand',
  n: 'snow',
  m: 'mud',
  w: 'water-shallow',
  W: 'water-deep',
  b: 'bridge',
  t: 'roof-thatch',
  l: 'roof-slate',
  o: 'roof-stone',
};
const ROOFS = new Set(['t', 'l', 'o']);
const SOLID = new Set(['W', ...ROOFS]);

/** One saved chunk: floor and height per tile (row-major strings), wild things, and house doors. */
interface Chunk {
  v: 1;
  floor: string;
  level: string;
  props: [number, number, string][];
  doors: Door[];
}

interface Door {
  /** Local [row, col] in the chunk. */
  at: [number, number];
  side: '-y' | '-x';
  town: string;
  house: number;
}

/** An outdoor window ready for the game view. */
export interface GameOutdoor {
  kind: 'outdoor';
  place: PlaceInput;
  /** Global [row, col] of the window's top-left tile. */
  origin: [number, number];
  /** Where the player stands, [x, y] in the window. */
  start: [number, number];
}

/* ---------- noise ---------- */

function hash2(seed: number, x: number, y: number): number {
  let h = (seed ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(seed: number, x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(seed, xi, yi);
  const b = hash2(seed, xi + 1, yi);
  const c = hash2(seed, xi, yi + 1);
  const d = hash2(seed, xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(seed: number, x: number, y: number, scale: number): number {
  return 0.62 * vnoise(seed, x / scale, y / scale) + 0.38 * vnoise(seed + 7, (x * 2.7) / scale, (y * 2.7) / scale);
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/* ---------- what the map says ---------- */

interface SiteAt {
  site: Site;
  place: Place | undefined;
  col: number;
  row: number;
}

interface Line {
  ax: number;
  ay: number;
  len: number;
  ux: number;
  uy: number;
  /** Winding: how far the way swings to the side, and how long a swing is. */
  amp: number;
  wave: number;
  phase: number;
  /** Rivers wind around their crossing point (zero offset there); roads around their ends. */
  river: boolean;
}

interface Way {
  line: Line;
  route: Route;
  half: number;
  /** Cobbled near a town. */
  townA: boolean;
  townB: boolean;
}

interface River {
  line: Line;
  /** The road it crosses here and how. */
  crossing: { route: string; kind: 'bridge' | 'ford' | 'ferry'; intact: boolean } | null;
}

interface House {
  n: number;
  r0: number;
  c0: number;
  r1: number;
  c1: number;
  door: [number, number];
  side: '-y' | '-x';
  roof: string;
}

interface Town {
  id: string;
  name: string;
  row: number;
  col: number;
  R: number;
  big: boolean;
  street: number;
  block: number;
  houses: House[];
}

interface Lands {
  seed: number;
  sites: SiteAt[];
  ways: Way[];
  rivers: River[];
  towns: Town[];
  signs: [number, number][];
}

const TERRAIN_AMP: Record<Terrain, number> = { plains: 0.6, farmland: 0.3, forest: 1.2, hills: 3.5, mountains: 7, swamp: 0, desert: 1.6, tundra: 1, jungle: 1, coast: 0.4, town: 0.3 };
const HALF: Partial<Record<Route['kind'], number>> = { road: 1.6, track: 1.1, path: 0.6 };

function lineBetween(ax: number, ay: number, bx: number, by: number, seed: number, river: boolean): Line {
  const len = Math.max(1, Math.hypot(bx - ax, by - ay));
  return {
    ax,
    ay,
    len,
    ux: (bx - ax) / len,
    uy: (by - ay) / len,
    amp: river ? 26 : Math.min(16, len * 0.02),
    wave: river ? 380 : 240,
    phase: (seed % 1000) / 159,
    river,
  };
}

/** Distance from a point to a winding line (and how far along it, 0..1). */
function distTo(l: Line, x: number, y: number): { d: number; t: number } {
  const px = x - l.ax;
  const py = y - l.ay;
  const along = px * l.ux + py * l.uy;
  const t = along / l.len;
  if (t < 0) return { d: Math.hypot(px, py), t: 0 };
  if (t > 1) return { d: Math.hypot(x - (l.ax + l.ux * l.len), y - (l.ay + l.uy * l.len)), t: 1 };
  const side = -px * l.uy + py * l.ux;
  const m = l.river ? l.amp * Math.sin((2 * Math.PI * (along - l.len / 2)) / l.wave) : l.amp * Math.sin(Math.PI * t) * Math.sin((2 * Math.PI * along) / l.wave + l.phase);
  return { d: Math.abs(side - m), t };
}

function pointOn(l: Line, t: number): [number, number] {
  const along = t * l.len;
  const m = l.river ? 0 : l.amp * Math.sin(Math.PI * t) * Math.sin((2 * Math.PI * along) / l.wave + l.phase);
  return [l.ax + l.ux * along - l.uy * m, l.ay + l.uy * along + l.ux * m];
}

const isTown = (s: SiteAt) => s.place?.kind === 'settlement' || s.site.terrain === 'town';

function townOf(s: SiteAt, seed: number): Town {
  const big = s.site.terrain === 'town' || s.site.walled;
  const R = big ? 64 : 40;
  const street = big ? 3 : 2;
  const block = 16;
  const row = Math.round(s.row);
  const col = Math.round(s.col);
  const houses: House[] = [];
  const k = Math.ceil(R / block);
  const ts = hashSeed(`${seed}:${s.site.placeId}`);
  const roofs = big ? ['l', 'l', 't', 'o'] : ['t', 't', 't', 'l'];
  for (let bi = -k; bi < k; bi++) {
    for (let bj = -k; bj < k; bj++) {
      const r0 = row + bi * block + street;
      const r1 = row + (bi + 1) * block - 1;
      const c0 = col + bj * block + street;
      const c1 = col + (bj + 1) * block - 1;
      const rnd = (n: number) => hash2(ts, bi * 31 + n, bj * 17 - n);
      const add = (h: Omit<House, 'n' | 'roof'>, n: number) => {
        if (rnd(n + 40) < (big ? 0.08 : 0.2)) return;
        const corners = [[h.r0, h.c0], [h.r0, h.c1], [h.r1, h.c0], [h.r1, h.c1]] as const;
        // Inside the settlement and clear of the square.
        if (corners.some(([r, c]) => Math.hypot(r - row, c - col) > R - 1)) return;
        if (corners.some(([r, c]) => Math.hypot(r - row, c - col) < 8)) return;
        houses.push({ ...h, n: 0, roof: roofs[Math.floor(rnd(n + 50) * roofs.length)]! });
      };
      // Two houses along the block's south side, doors to the street; one in the north-east, door east.
      const wA = 4 + Math.floor(rnd(1) * 3);
      const hA = 4 + Math.floor(rnd(2) * 2);
      add({ r0: r1 - hA, c0: c0 + 1, r1: r1 - 1, c1: c0 + wA, door: [r1, c0 + 1 + Math.floor(wA / 2)], side: '-y' }, 1);
      const bc0 = c0 + wA + 3;
      const wB = c1 - 1 - bc0 + 1;
      if (wB >= 4) {
        const hB = 4 + Math.floor(rnd(3) * 2);
        add({ r0: r1 - hB, c0: bc0, r1: r1 - 1, c1: c1 - 1, door: [r1, bc0 + Math.floor(wB / 2)], side: '-y' }, 2);
      }
      const wC = 4 + Math.floor(rnd(4) * 3);
      const hC = 4;
      add({ r0: r0 + 1, c0: c1 - wC, r1: r0 + hC, c1: c1 - 1, door: [r0 + 1 + Math.floor(hC / 2), c1], side: '-x' }, 3);
    }
  }
  houses.sort((a, b) => Math.hypot(a.door[0] - row, a.door[1] - col) - Math.hypot(b.door[0] - row, b.door[1] - col) || a.door[0] - b.door[0] || a.door[1] - b.door[1]);
  houses.forEach((h, i) => (h.n = i));
  return { id: s.site.placeId, name: s.place?.name ?? 'a village', row, col, R, big, street, block, houses };
}

function lands(world: Readonly<World>): Lands {
  const seed = hashSeed(`lands:${world.id}`);
  const sites: SiteAt[] = Object.values(world.geo.sites).map((site) => ({ site, place: world.places[site.placeId], col: site.x * 1000, row: -site.y * 1000 }));
  const byId = new Map(sites.map((s) => [s.site.placeId, s]));
  const ways: Way[] = [];
  const rivers: River[] = [];
  const signs: [number, number][] = [];
  const towns = sites.filter(isTown).map((s) => townOf(s, seed));
  const townAt = new Map(towns.map((t) => [t.id, t]));
  for (const route of Object.values(world.geo.routes)) {
    const a = byId.get(route.a);
    const b = byId.get(route.b);
    if (!a || !b) continue;
    const rs = hashSeed(`${seed}:${route.id}`);
    if (route.kind === 'river') {
      rivers.push({ line: lineBetween(a.col, a.row, b.col, b.row, rs, true), crossing: null });
      continue;
    }
    const half = HALF[route.kind];
    if (half === undefined) continue;
    const line = lineBetween(a.col, a.row, b.col, b.row, rs, false);
    ways.push({ line, route, half, townA: townAt.has(route.a), townB: townAt.has(route.b) });
    if (route.crossing) {
      const [px, py] = pointOn(line, route.crossing.at);
      // The river runs across the road, a few km each way.
      const L = 4000;
      const nx = -line.uy;
      const ny = line.ux;
      rivers.push({
        line: lineBetween(px - nx * (L / 2), py - ny * (L / 2), px + nx * (L / 2), py + ny * (L / 2), rs + 1, true),
        crossing: { route: route.id, kind: route.crossing.kind, intact: route.crossing.state === 'intact' },
      });
    }
    // A signpost where the road leaves a settlement.
    for (const [end, t] of [[townAt.get(route.a), 0], [townAt.get(route.b), 1]] as const) {
      if (!end) continue;
      const k = Math.min(0.5, (end.R + 3) / line.len);
      const [x, y] = pointOn(line, t === 0 ? k : 1 - k);
      signs.push([Math.round(y - line.ux * (half + 1.5)), Math.round(x + line.uy * (half + 1.5))]);
    }
  }
  return { seed, sites, ways, rivers, towns, signs };
}

/* ---------- one tile ---------- */

interface Tile {
  ch: string;
  level: number;
  prop: string | null;
  door: Omit<Door, 'at'> | null;
}

function wild(L: Lands, row: number, col: number): Tile {
  // The nearest sites, warped by noise so borders wander; their terrain blends by weight.
  const warp = 1 + (fbm(L.seed + 3, col, row, 180) - 0.5) * 0.6;
  let best: SiteAt | null = null;
  let bestD = Infinity;
  let wsum = 0;
  let amp = 0;
  let townD = Infinity;
  for (const s of L.sites) {
    const d = Math.hypot(col - s.col, row - s.row) * warp + 1;
    if (d < bestD) {
      bestD = d;
      best = s;
    }
    const w = 1 / (d * d);
    wsum += w;
    amp += w * TERRAIN_AMP[s.site.terrain];
    if (isTown(s)) townD = Math.min(townD, d);
  }
  const terrain: Terrain = best?.site.terrain ?? 'plains';
  amp = wsum > 0 ? amp / wsum : 0.6;
  const alt = best?.site.altM ?? 100;
  const n = fbm(L.seed, col, row, 42);
  let level = Math.max(0, Math.round((n - 0.3) * 2 * amp));
  const r = hash2(L.seed + 11, col, row);
  const r2 = hash2(L.seed + 12, col, row);
  // Woods thin out toward villages (wood is cut, land is cleared).
  const cleared = smooth(60, 500, townD);
  let ch = 'g';
  let prop: string | null = null;
  const tree = (density: number, pine = alt > 700) => {
    if (r < density) prop = pine || r2 < 0.2 ? 'tree-pine' : 'tree-oak';
    else if (r < density * 1.35) prop = 'bush';
  };
  switch (terrain) {
    case 'plains':
    case 'town': {
      ch = n > 0.66 ? 'y' : 'g';
      // Copses: trees where a slow noise is high.
      const copse = fbm(L.seed + 5, col, row, 90);
      tree(copse > 0.62 ? 0.12 * cleared + 0.01 : 0.006);
      if (!prop && r > 0.997) prop = 'rock';
      break;
    }
    case 'farmland': {
      // Fields in parcels with grass and hedges between.
      const pr = Math.floor((row + 1000003) / 22);
      const pc = Math.floor((col + 1000003) / 30);
      const inner = (row + 1000003) % 22 > 1 && (col + 1000003) % 30 > 1;
      if (inner && hash2(L.seed + 21, pr, pc) < 0.7) ch = 'f';
      else if (!inner && r < 0.25) prop = 'bush';
      break;
    }
    case 'forest':
      tree(0.05 + 0.17 * cleared);
      break;
    case 'jungle':
      ch = 'j';
      if (r < 0.22 * cleared + 0.03) prop = r2 < 0.4 ? 'tree-palm' : 'tree-oak';
      else if (r < 0.3) prop = 'bush';
      break;
    case 'hills':
      ch = level >= 3 && n > 0.75 ? 'k' : 'g';
      tree(0.03);
      if (!prop && r > 0.985) prop = 'rock';
      break;
    case 'mountains':
      ch = level >= 4 || n > 0.7 ? 'k' : 'g';
      if (ch === 'g') tree(0.06, true);
      if (!prop && r > 0.96) prop = 'rock';
      if (level >= 7 && alt > 1800) ch = 'n';
      break;
    case 'swamp': {
      const wet = fbm(L.seed + 9, col, row, 14);
      ch = wet > 0.62 ? (wet > 0.74 ? 'W' : 'w') : 'm';
      level = 0;
      if (ch !== 'W' && r < 0.1) prop = 'reeds';
      else if (ch === 'm' && r < 0.13) prop = 'tree-oak';
      break;
    }
    case 'desert':
      ch = 'a';
      if (r > 0.995) prop = 'rock';
      break;
    case 'tundra':
      ch = 'n';
      if (r < 0.008) prop = 'tree-pine';
      else if (r > 0.993) prop = 'rock';
      break;
    case 'coast':
      ch = n > 0.5 ? 'a' : 'y';
      if (r < 0.01) prop = 'bush';
      break;
  }
  return { ch, level, prop, door: null };
}

function tileAt(L: Lands, row: number, col: number): Tile {
  // Settlements first: streets, the square, houses, yards.
  for (const t of L.towns) {
    const d = Math.hypot(row - t.row, col - t.col);
    if (d > t.R + 2) continue;
    const pave = t.big ? 'c' : 'd';
    if (d < 7) return { ch: pave, level: 0, prop: row === t.row + 3 && col === t.col + 3 ? 'well' : null, door: null };
    for (const h of t.houses) {
      if (row >= h.r0 && row <= h.r1 && col >= h.c0 && col <= h.c1) return { ch: h.roof, level: ROOF, prop: null, door: null };
      if (row === h.door[0] && col === h.door[1]) return { ch: 'd', level: 0, prop: 'house-door', door: { side: h.side, town: t.id, house: h.n } };
    }
    const sr = (((row - t.row) % t.block) + t.block) % t.block;
    const sc = (((col - t.col) % t.block) + t.block) % t.block;
    if (d <= t.R && (sr < t.street || sc < t.street)) return { ch: pave, level: 0, prop: null, door: null };
    if (d <= t.R) {
      const r = hash2(L.seed + 31, col, row);
      // Yards: grass worn to earth in patches.
      const worn = fbm(L.seed + 33, col, row, 6) > 0.68;
      return { ch: worn ? 'd' : 'g', level: 0, prop: r > 0.985 ? 'tree-oak' : r > 0.975 ? 'bush' : null, door: null };
    }
  }
  const tile = wild(L, row, col);
  // Rivers: deep in the middle, shallow at the banks; the land runs flat down to them.
  let near = Infinity;
  let river: River | null = null;
  for (const rv of L.rivers) {
    const { d } = distTo(rv.line, col, row);
    if (d < near) {
      near = d;
      river = rv;
    }
  }
  let way: Way | null = null;
  let wayD = Infinity;
  for (const w of L.ways) {
    const { d } = distTo(w.line, col, row);
    if (d - w.half < wayD) {
      wayD = d - w.half;
      way = w;
    }
  }
  const flat = Math.min(smooth(1, 14, wayD), smooth(4, 16, near));
  tile.level = Math.round(tile.level * flat);
  if (near < 6.5) {
    tile.prop = near > 4.5 && hash2(L.seed + 41, col, row) < 0.25 ? 'reeds' : null;
    if (near < 4.5) tile.ch = near < 3 ? 'W' : 'w';
    tile.level = 0;
  }
  if (way && wayD < 0) {
    tile.level = 0;
    tile.prop = null;
    const end = Math.min(Math.hypot(col - way.line.ax, row - way.line.ay), Math.hypot(col - (way.line.ax + way.line.ux * way.line.len), row - (way.line.ay + way.line.uy * way.line.len)));
    const cobbled = way.route.kind === 'road' && end < 140 && (way.townA || way.townB);
    if (near < 4.5) {
      const cross = river?.crossing?.route === way.route.id ? river.crossing : null;
      if (!cross) tile.ch = 'w';
      else if (cross.kind === 'bridge') tile.ch = cross.intact ? 'b' : tile.ch;
      else if (cross.kind === 'ford') tile.ch = 'w';
      // A ferry: a landing stage at each bank, deep water between.
      else tile.ch = near >= 3 ? 'b' : 'W';
    } else tile.ch = cobbled ? 'c' : 'd';
  } else if (way && wayD < 1.5) tile.prop = null;
  if (tile.ch === 'W' || tile.ch === 'w') tile.prop = tile.prop === 'reeds' && tile.ch === 'w' ? 'reeds' : null;
  if (L.signs.some(([r, c]) => r === row && c === col) && !SOLID.has(tile.ch) && tile.ch !== 'w') tile.prop = 'signpost';
  return tile;
}

function makeChunk(L: Lands, cx: number, cy: number): Chunk {
  let floor = '';
  let level = '';
  const props: Chunk['props'] = [];
  const doors: Door[] = [];
  for (let r = 0; r < CHUNK; r++) {
    for (let c = 0; c < CHUNK; c++) {
      const t = tileAt(L, cy * CHUNK + r, cx * CHUNK + c);
      floor += t.ch;
      level += LEVEL_CHARS[Math.min(35, t.level)]!;
      if (t.door) doors.push({ at: [r, c], ...t.door });
      else if (t.prop) props.push([r, c, t.prop]);
    }
  }
  return { v: 1, floor, level, props, doors };
}

/** The story's buildings in a settlement, in the order they get houses (oldest known first, then by name). */
function buildingsOf(world: Readonly<World>, townId: string): Place[] {
  return Object.values(world.places)
    .filter((p) => p.kind === 'building' && siteOf(world, p.id)?.placeId === townId && p.id !== townId)
    .sort((a, b) => (a.firstVisited ?? Infinity) - (b.firstVisited ?? Infinity) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function ambientAt(seconds: number): string {
  const h = (seconds / 3600) % 24;
  if (h >= 7 && h < 18) return '#f2eee6';
  if ((h >= 5 && h < 7) || (h >= 18 && h < 20)) return '#b89890';
  return '#3a4266';
}

export class OutdoorService {
  constructor(private readonly bulk: BulkPort) {}

  private key(worldId: string, cx: number, cy: number): string {
    return `iee:chunk:${worldId}:${cx}:${cy}`;
  }

  private async chunk(world: Readonly<World>, L: () => Lands, cx: number, cy: number): Promise<Chunk> {
    const k = this.key(world.id, cx, cy);
    const have = (await this.bulk.get(k)) as Chunk | undefined;
    if (have && have.v === 1 && have.floor?.length === CHUNK * CHUNK && Array.isArray(have.props) && Array.isArray(have.doors)) return have;
    const made = makeChunk(L(), cx, cy);
    // Saved once built: the land the player has seen stays as it was.
    await this.bulk.set(k, made);
    return made;
  }

  /** Is the place outdoors on the map (a settlement or open country with a site), not inside a building? */
  static outdoors(world: Readonly<World>, placeId: string | null = world.player.placeId): boolean {
    const p = placeId ? world.places[placeId] : undefined;
    if (!p || p.kind === 'building' || p.kind === 'room') return false;
    return siteOf(world, placeId) !== null;
  }

  /** Where the player is now, in tiles: the true map position. */
  static here(world: Readonly<World>): [number, number] {
    return [-world.geo.pos.y * 1000, world.geo.pos.x * 1000];
  }

  /** The tile in front of a building's street door, or null when it has no house in its settlement. */
  doorOf(world: Readonly<World>, buildingId: string): [number, number] | null {
    const site = siteOf(world, buildingId);
    if (!site) return null;
    const L = lands(world);
    const town = L.towns.find((t) => t.id === site.placeId);
    if (!town) return null;
    const n = buildingsOf(world, town.id).findIndex((b) => b.id === buildingId);
    const h = n >= 0 ? town.houses[n] : undefined;
    if (!h) return null;
    return h.side === '-y' ? [h.door[0] + 0.85, h.door[1] + 0.5] : [h.door[0] + 0.5, h.door[1] + 0.85];
  }

  /** The window of land around a spot (global [row, col] in tiles; the player's map position by default). */
  async window(world: Readonly<World>, at: [number, number] = OutdoorService.here(world)): Promise<GameOutdoor> {
    let cache: Lands | null = null;
    const L = () => (cache ??= lands(world));
    const ccx = Math.floor(at[1] / CHUNK);
    const ccy = Math.floor(at[0] / CHUNK);
    const r0 = (ccy - 1) * CHUNK;
    const c0 = (ccx - 1) * CHUNK;
    const floor: string[][] = Array.from({ length: SIZE }, () => []);
    const level: string[][] = Array.from({ length: SIZE }, () => []);
    const props: PlaceInput['props'] = [];
    const doors: (Door & { gr: number; gc: number })[] = [];
    for (let j = 0; j < SPAN; j++) {
      for (let i = 0; i < SPAN; i++) {
        const ch = await this.chunk(world, L, ccx - 1 + i, ccy - 1 + j);
        for (let r = 0; r < CHUNK; r++) {
          floor[j * CHUNK + r]!.push(ch.floor.slice(r * CHUNK, (r + 1) * CHUNK));
          level[j * CHUNK + r]!.push(ch.level.slice(r * CHUNK, (r + 1) * CHUNK));
        }
        for (const [r, c, id] of ch.props) props.push({ id, at: [j * CHUNK + r, i * CHUNK + c] });
        for (const d of ch.doors) doors.push({ ...d, gr: j * CHUNK + d.at[0], gc: i * CHUNK + d.at[1] });
      }
    }
    // House doors: the story's buildings get theirs, the rest are locked.
    const owners = new Map<string, Place[]>();
    for (const d of doors) {
      if (!owners.has(d.town)) owners.set(d.town, buildingsOf(world, d.town));
      const b = owners.get(d.town)![d.house];
      props.push({ id: 'house-door', at: [d.gr, d.gc], params: b ? { side: d.side, building: b.id, label: `door of ${b.name}` } : { side: d.side }, locked: !b });
    }
    const rows = floor.map((r) => r.join(''));
    const heights = level.map((r) => r.join(''));
    const free = (r: number, c: number) => {
      const ch = rows[r]?.[c];
      return !!ch && !SOLID.has(ch) && heights[r]![c] === '0' && !props.some((p) => p.at[0] === r && p.at[1] === c && p.id !== 'house-door' && p.id !== 'reeds');
    };
    // Stand on the spot, or the nearest free tile to it.
    let lx = at[1] - c0;
    let ly = at[0] - r0;
    if (!free(Math.floor(ly), Math.floor(lx))) {
      search: for (let rad = 1; rad < 20; rad++) {
        for (let dr = -rad; dr <= rad; dr++) {
          for (let dc = -rad; dc <= rad; dc++) {
            if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad) continue;
            if (free(Math.floor(ly) + dr, Math.floor(lx) + dc)) {
              ly = Math.floor(ly) + dr + 0.5;
              lx = Math.floor(lx) + dc + 0.5;
              break search;
            }
          }
        }
      }
    }
    const used = new Set(rows.join(''));
    const legend = Object.fromEntries(Object.entries(LEGEND).filter(([k]) => used.has(k)));
    return {
      kind: 'outdoor',
      origin: [r0, c0],
      start: [lx, ly],
      place: {
        id: `outdoor:${ccx}:${ccy}`,
        name: this.nameAt(world, L(), at),
        pack: 'fantasy-iso',
        legend,
        floor: rows,
        heights,
        stairs: [],
        walls: { top: new Array(SIZE).fill('-'), left: new Array(SIZE).fill('-'), inner: [] },
        props,
        spawn: [lx, ly],
        rooms: [],
        exits: [],
        secrets: [],
        maxStep: 1,
        vibe: { ambient: ambientAt(world.clock.seconds), background: '#141a14' },
        actors: [],
      },
    };
  }

  /** What to call where the player stands: the settlement they are in, or the country near a place. */
  private nameAt(world: Readonly<World>, L: Lands, at: [number, number]): string {
    const town = L.towns.find((t) => Math.hypot(at[0] - t.row, at[1] - t.col) <= t.R + 4);
    if (town) return town.name;
    let best: SiteAt | null = null;
    let d = Infinity;
    for (const s of L.sites) {
      const k = Math.hypot(at[0] - s.row, at[1] - s.col);
      if (k < d) {
        d = k;
        best = s;
      }
    }
    if (!best?.place) return 'Open country';
    return d < 300 ? `Near ${best.place.name}` : `The country toward ${best.place.name}`;
  }
}

/** For tests: one tile of the land. */
export function landTile(world: Readonly<World>, row: number, col: number): { floor: string; level: number; prop: string | null } {
  const t = tileAt(lands(world), row, col);
  return { floor: LEGEND[t.ch]!, level: t.level, prop: t.door ? 'house-door' : t.prop };
}

/** Where a road's crossing lies, global [row, col] in tiles (for tests and the travel view). */
export function crossingAt(world: Readonly<World>, routeId: string): [number, number] | null {
  const route = world.geo.routes[routeId];
  if (!route?.crossing) return null;
  const L = lands(world);
  const way = L.ways.find((w) => w.route.id === routeId);
  if (!way) return null;
  const [x, y] = pointOn(way.line, route.crossing.at);
  return [y, x];
}
