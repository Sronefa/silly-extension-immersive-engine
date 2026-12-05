import type { BulkPort } from '../../core/ports';
import type { Place, World } from '../../core/world';
import { siteOf } from '../../systems/travel/geo';
import type { Route, Site, Terrain } from '../../systems/travel/schema';
import type { BuildingInput, PlaceInput } from './build';
import { hashSeed } from './build';

/**
 * Outdoors: the land around the player in 24 m chunks, built from the world map (sites, roads, rivers and
 * their crossings) and saved once seen, so it never changes under the player's feet.
 *
 * - 1 tile = 1 m. Map km become tiles: col = x km * 1000 (east), row = -y km * 1000 (north is up the map).
 * - The game shows a window of 3 x 3 chunks around the player and moves it as the player walks.
 * - The land has real height: the sites' altitudes blend into a slow rise and fall, and each terrain adds its
 *   own relief on top (gentle swells on farmland, rolling hills, terraced crags in the mountains). Ground is
 *   sloped where it rises less than a level (0.4 m) per meter and breaks into banks and cliffs where it rises
 *   faster. Rivers cut valleys and lie below their banks; roads smooth the ground along them; settlements sit on
 *   gentler land, each house on its own levelled pad with its foundation showing where the ground falls away.
 * - Ground follows the nearest sites' terrain with soft borders: grass and copses on plains, fields on
 *   farmland, thick woods that thin near villages, rock on crags, snow up high, mud and pools in a swamp.
 * - Roads run between their sites and wind a little; cobbles near towns, packed earth elsewhere. A river
 *   crosses a road where the map says, with the crossing it has: a bridge, a ford, or a ferry landing.
 * - Settlements are streets, a square with a well, and houses built in the local way (timber and thatch in a
 *   farming village, logs and shingles in the woods, stone and slate up high, adobe in the desert), each with a
 *   use (home, tavern, smithy...). The story's buildings get a house each (nearest the square first); their
 *   doors lead inside. Other houses are locked.
 */

export const CHUNK = 24;
/** Chunks per side of the window the game shows. */
const SPAN = 3;
const SIZE = CHUNK * SPAN;
const LEVEL_M = 0.4;
/** A storey's wall height in levels (2.8 m), and the plinth under the first. */
const STOREY = 7;
const LEVEL_CHARS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const MAX_LEVEL = LEVEL_CHARS.length - 1;
const CHUNK_V = 3;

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
  h: 'house',
  e: 'garden',
  v: 'field-green',
  o: 'field-fallow',
  F: 'flagstone',
};
const SOLID = new Set(['W', 'h']);

/** One saved chunk: floor, height and slope per tile (row-major), wild things, house doors and houses. */
interface Chunk {
  v: typeof CHUNK_V;
  floor: string;
  /** Height level per tile (absolute: the window subtracts its lowest). */
  h: number[];
  /** Slope corner bits per tile, one hex digit each. */
  s: string;
  props: [number, number, string][];
  doors: Door[];
  /** The houses that stand in this chunk (a house across a border is in both). */
  houses: HouseRec[];
}

interface Door {
  /** Local [row, col] in the chunk. */
  at: [number, number];
  side: '-y' | '-x';
  town: string;
  house: number;
}

type Roof = BuildingInput['roof'];

/** A house as saved: global tiles, its pad level and how it is built. */
interface HouseRec {
  town: string;
  n: number;
  r0: number;
  c0: number;
  r1: number;
  c1: number;
  pad: number;
  low: number;
  storeys: number;
  roof: Roof;
  roofMat: string;
  walls: string;
  use: string;
  side: '-y' | '-x';
  door: [number, number];
  seed: number;
}

/** An outdoor window ready for the game view. */
export interface GameOutdoor {
  kind: 'outdoor';
  place: PlaceInput;
  /** Global [row, col] of the window's top-left tile. */
  origin: [number, number];
  /** Where the player stands, [x, y] in the window. */
  start: [number, number];
  /** The absolute level the window's heights count from (level 0 in the window). */
  base: number;
}

/** A settlement's layout, for the people who live there (read only). */
export interface TownPlan {
  /** The settlement's place id. */
  id: string;
  name: string;
  /** Center of the square, global tiles. */
  row: number;
  col: number;
  R: number;
  big: boolean;
  /** The square: center and radius (tiles). */
  square: { row: number; col: number; r: number };
  /** The well, global [row, col]. */
  well: [number, number];
  houses: { n: number; door: [number, number]; side: '-y' | '-x'; r0: number; c0: number; r1: number; c1: number; use: string; storeys: number; building: string | null }[];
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
  roof: Roof;
  roofMat: string;
  walls: string;
  storeys: number;
  use: string;
  seed: number;
  /** Level of its pad (worked out when first needed). */
  pad?: number;
}

interface Town {
  id: string;
  name: string;
  row: number;
  col: number;
  R: number;
  big: boolean;
  houses: House[];
  /** The plan: streets, houses and paths on a grid around the centre. */
  plan: { grid: Uint8Array; N0: number; SZ: number };
  /** A river runs through it. */
  wet: boolean;
  /** A town wall rings it (gates where the roads come in). */
  walled?: boolean;
  /** A harbour town: the way to the sea (its pier runs out that way). */
  sea?: [number, number];
  /** A lone farmstead out in the country (no square, no lanes, not a place on the world map). */
  farm?: boolean;
  /** Level of the square (worked out when first needed). */
  level?: number;
  /** A village pond on the green: its middle, or null (worked out when first needed). */
  pond?: [number, number] | null;
  /** The land it stands on (yards are sand in the desert, snow on the tundra). */
  terrain: Terrain;
}

interface Lands {
  seed: number;
  sites: SiteAt[];
  ways: Way[];
  rivers: River[];
  towns: Town[];
  signs: [number, number][];
  /** The sea off coastal places. */
  seas: Sea[];
  /** Things to find out in the wild: standing stones, a ruined tower, a woodcutters' camp. */
  marks: Mark[];
}

interface Mark {
  kind: 'stones' | 'ruin' | 'camp';
  row: number;
  col: number;
  R: number;
}

/** The sea off a coastal place: seaward direction (cols, rows), and how far out from its centre the shore runs. */
interface Sea {
  id: string;
  col: number;
  row: number;
  nx: number;
  ny: number;
  d: number;
}

/** How much each terrain rises and falls around its slow altitude, in meters. */
const RELIEF: Record<Terrain, number> = { plains: 2.6, farmland: 1.6, forest: 3.6, hills: 11, mountains: 24, swamp: 0.3, desert: 5, tundra: 3, jungle: 4, coast: 2, town: 1.5 };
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

/* ---------- how a settlement builds ---------- */

interface Style {
  walls: string[];
  mats: string[];
  roofs: ('gable' | 'hip' | 'flat')[];
  storeys: [number, number];
}

/** The local way of building, from the land, the climate and the size of the place. */
function styleOf(s: SiteAt, big: boolean): Style {
  const t = s.site.terrain;
  const clim = (s.site.climate ?? '').toLowerCase();
  const cold = t === 'tundra' || /cold|snow|arctic|subarctic|alpine|frozen/.test(clim) || s.site.altM > 1100;
  const hot = t === 'desert' || /desert|arid|dry/.test(clim);
  if (hot) return { walls: ['adobe'], mats: ['flat'], roofs: ['flat'], storeys: big ? [1, 3] : [1, 2] };
  if (cold || t === 'mountains') return { walls: ['stone', 'stone', 'log'], mats: ['slate', 'stone', 'turf'], roofs: ['gable', 'gable', 'hip'], storeys: big ? [1, 3] : [1, 2] };
  if (t === 'jungle' || /tropic|humid/.test(clim)) return { walls: ['timber', 'plaster'], mats: ['thatch'], roofs: ['hip', 'hip', 'gable'], storeys: [1, 1] };
  if (t === 'swamp') return { walls: ['log', 'timber'], mats: ['thatch', 'shingle'], roofs: ['gable'], storeys: [1, 1] };
  if (t === 'forest') return { walls: ['log', 'log', 'timber'], mats: ['shingle', 'shingle', 'thatch'], roofs: ['gable', 'gable', 'hip'], storeys: big ? [1, 3] : [1, 2] };
  if (t === 'coast' || s.site.coast) return { walls: ['plaster', 'stone', 'timber'], mats: ['slate', 'tile', 'thatch'], roofs: ['gable', 'hip'], storeys: big ? [2, 3] : [1, 2] };
  if (big) return { walls: ['timber', 'timber', 'stone', 'brick', 'plaster'], mats: ['slate', 'tile', 'tile', 'shingle'], roofs: ['gable', 'gable', 'gable', 'hip'], storeys: [2, 3] };
  return { walls: ['timber', 'timber', 'stone', 'plaster'], mats: ['thatch', 'thatch', 'thatch', 'shingle', 'slate'], roofs: ['gable', 'gable', 'gable', 'hip'], storeys: [1, 2] };
}

/** What a story building is, from its name. */
function useFromName(name: string): string | null {
  const n = name.toLowerCase();
  if (/\b(inn|tavern|alehouse|taproom|pub|gull|flagon|tankard)\b/.test(n) || /^the .+ arms$/.test(n)) return 'tavern';
  if (/smith|forge|anvil/.test(n)) return 'smithy';
  if (/bake|bread/.test(n)) return 'bakery';
  if (/temple|church|chapel|shrine|abbey|priory|sanctum/.test(n)) return 'temple';
  if (/stable|livery/.test(n)) return 'stable';
  if (/shop|store|market|merchant|trader|emporium|apothec|herbal|tailor|cobbler/.test(n)) return 'shop';
  if (/mill/.test(n)) return 'workshop';
  if (/warehouse|granary|barn/.test(n)) return 'warehouse';
  if (/hall|keep|manor|guild/.test(n)) return 'hall';
  return null;
}

function townR(s: SiteAt): number {
  return s.site.terrain === 'town' || s.site.walled ? 64 : 40;
}

function townOf(s: SiteAt, seed: number, roads: number[] = [], riverD: (x: number, y: number) => number = () => Infinity, sea: Sea | null = null, seaAt: (x: number, y: number) => number = () => -Infinity): Town {
  const big = s.site.terrain === 'town' || s.site.walled;
  const R = townR(s);
  const row = Math.round(s.row);
  const col = Math.round(s.col);
  const houses: House[] = [];
  const ts = hashSeed(`${seed}:${s.site.placeId}`);
  const style = styleOf(s, big);
  let rn = 0;
  const rnd = () => hash2(ts, rn++, 7919);
  // The plan grid around the centre: 1 street, 2 house, 3 a trodden path to a door.
  const N0 = R + 4;
  const SZ = N0 * 2 + 1;
  const grid = new Uint8Array(SZ * SZ);
  const at = (r: number, c: number) => (r - row + N0) * SZ + (c - col + N0);
  const inBox = (r: number, c: number) => Math.abs(r - row) <= N0 && Math.abs(c - col) <= N0;
  const hw = big ? 1.6 : 1.15;

  // Lanes wander out from the square: one along each road that comes in (straightening to meet it at the edge),
  // and a few more between them; a town also has a ring street part way out.
  const lanes: [number, number][][] = [];
  const angDiff = (a: number, b: number) => Math.abs(((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  const dirs: { a: number; road: boolean }[] = [];
  // A harbour town's main street runs down to the water (its pier carries on from there).
  // (Straight along the grid, the way nearest the sea's, so the pier runs out square.)
  const harbour: [number, number] | null = sea ? (Math.abs(sea.nx) >= Math.abs(sea.ny) ? [Math.sign(sea.nx), 0] : [0, Math.sign(sea.ny)]) : null;
  if (harbour) dirs.push({ a: Math.atan2(harbour[1], harbour[0]), road: true });
  for (const a of roads) if (dirs.every((d) => angDiff(d.a, a) > 0.35)) dirs.push({ a, road: true });
  const want = big ? 6 : 4 + (rnd() < 0.5 ? 1 : 0);
  for (let tries = 0; dirs.length < want && tries < 60; tries++) {
    const a = rnd() * Math.PI * 2;
    if (dirs.every((d) => angDiff(d.a, a) > (big ? 0.7 : 0.85))) dirs.push({ a, road: false });
  }
  dirs.forEach((d, i) => {
    const len = d.road ? R + 4 : R * (0.6 + 0.35 * rnd());
    const bend = d.road ? 0 : (rnd() - 0.5) * 0.8;
    const pts: [number, number][] = [];
    let pr = row;
    let pc = col;
    for (let t = 0; t <= len; t += 3) {
      const a = d.a + (bend * t) / len;
      const taper = d.road ? Math.min(1, (len - t) / 12) : 1;
      const wob = (fbm(ts + 100 + i, t, i * 37, 16) - 0.5) * (big ? 4 : 7) * Math.min(1, t / 10) * taper;
      pts.push([pr + Math.cos(a) * wob, pc - Math.sin(a) * wob]);
      pr += Math.sin(a) * 3;
      pc += Math.cos(a) * 3;
    }
    lanes.push(pts);
  });
  if (big) {
    const rr = R * 0.55;
    const pts: [number, number][] = [];
    for (let k = 0; k <= 48; k++) {
      const a = (k / 48) * Math.PI * 2;
      const w = rr + (fbm(ts + 200, k, 0, 6) - 0.5) * 6;
      pts.push([row + Math.sin(a) * w, col + Math.cos(a) * w]);
    }
    lanes.push(pts);
  }
  for (const pts of lanes) {
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ar, ac] = pts[k]!;
      const [br, bc] = pts[k + 1]!;
      for (let r = Math.floor(Math.min(ar, br) - hw - 1); r <= Math.ceil(Math.max(ar, br) + hw + 1); r++) {
        for (let c = Math.floor(Math.min(ac, bc) - hw - 1); c <= Math.ceil(Math.max(ac, bc) + hw + 1); c++) {
          if (!inBox(r, c) || Math.hypot(r - row, c - col) > R + 3) continue;
          const vr = br - ar;
          const vc = bc - ac;
          const l2 = vr * vr + vc * vc || 1;
          const u = Math.max(0, Math.min(1, ((r + 0.5 - ar) * vr + (c + 0.5 - ac) * vc) / l2));
          if (Math.hypot(r + 0.5 - (ar + vr * u), c + 0.5 - (ac + vc * u)) < hw) grid[at(r, c)] = 1;
        }
      }
    }
  }

  // A river through the place: its bed and banks stay open (lanes cross it on bridges).
  let wet = false;
  for (let r = row - N0; r <= row + N0; r++) {
    for (let c = col - N0; c <= col + N0; c++) {
      if (riverD(c + 0.5, r + 0.5) < 8.5) {
        wet = true;
        if (grid[at(r, c)] !== 1) grid[at(r, c)] = 4;
      }
    }
  }
  // Where a lane meets the water it crosses on a straight bridge (2 wide, 3 in a town), square to the lane.
  if (wet) {
    for (const pts of lanes) {
      let inside: [number, number][] = [];
      const spans: [number, number][][] = [];
      for (let k = 0; k < pts.length; k++) {
        const [pr, pc] = pts[k]!;
        if (riverD(pc + 0.5, pr + 0.5) < 6) inside.push([pr, pc]);
        else if (inside.length) {
          spans.push([...inside, [pr, pc]]);
          inside = [];
        }
      }
      if (inside.length) spans.push(inside);
      for (const sp of spans) {
        const [ar, ac] = sp[0]!;
        const [br, bc] = sp[sp.length - 1]!;
        const bw = big ? 3 : 2;
        const alongCols = Math.abs(bc - ac) >= Math.abs(br - ar);
        const mid = Math.round(alongCols ? (ar + br) / 2 : (ac + bc) / 2) - Math.floor(bw / 2);
        // Run the deck out until both ends stand on dry bank.
        const centre = alongCols ? (ac + bc) / 2 : (ar + br) / 2;
        let lo = Math.round(centre);
        let hi = lo;
        const dry = (v: number) => {
          for (let w = 0; w < bw; w++) {
            const [r, c] = alongCols ? [mid + w, v] : [v, mid + w];
            if (riverD(c + 0.5, r + 0.5) < 4.5) return false;
          }
          return true;
        };
        while (!dry(lo) && centre - lo < 20) lo--;
        while (!dry(hi) && hi - centre < 20) hi++;
        for (let v = lo; v <= hi; v++) {
          for (let w = 0; w < bw; w++) {
            const [r, c] = alongCols ? [mid + w, v] : [v, mid + w];
            if (inBox(r, c)) grid[at(r, c)] = 5;
          }
        }
        // Ramps on: the lane on each bank joins the deck's ends.
        for (const v of [lo - 1, lo - 2, hi + 1, hi + 2]) {
          for (let w = 0; w < bw; w++) {
            const [r, c] = alongCols ? [mid + w, v] : [v, mid + w];
            if (inBox(r, c) && grid[at(r, c)] !== 5) grid[at(r, c)] = 1;
          }
        }
      }
    }
  }
  // Houses front the lanes on both sides, set back a step or two, with room between them.
  const free = (r0: number, c0: number, r1: number, c1: number) => {
    for (let r = r0 - 1; r <= r1 + 1; r++) for (let c = c0 - 1; c <= c1 + 1; c++) if (!inBox(r, c) || grid[at(r, c)] === 1 || grid[at(r, c)] === 4) return false;
    for (const [r, c] of [[r0, c0], [r0, c1], [r1, c0], [r1, c1]] as const) {
      const d = Math.hypot(r - row, c - col);
      if (d > R - 1 || d < (big ? 8.5 : 10)) return false;
    }
    // Room between neighbours: a passage in a town, a yard's width in a village.
    // In the heart of a town the houses stand wall to wall along the streets.
    const g = big ? (Math.hypot((r0 + r1) / 2 - row, (c0 + c1) / 2 - col) < R * 0.6 ? 0 : 1) : 2;
    if (!houses.every((h) => r0 > h.r1 + g || r1 < h.r0 - g || c0 > h.c1 + g || c1 < h.c0 - g)) return false;
    // Not down by the water.
    return !sea || [[r0, c0], [r0, c1], [r1, c0], [r1, c1]].every(([r, c]) => seaAt(c!, r!) <= -6);
  };
  lanes.forEach((pts, li) => {
    for (const side of [1, -1]) {
      let k = big && li === lanes.length - 1 ? 0 : big ? 2 : 3;
      while (k + 1 < pts.length) {
        const [pr, pc] = pts[k]!;
        const [qr, qc] = pts[k + 1]!;
        const ul = Math.hypot(qr - pr, qc - pc) || 1;
        const ur = (qr - pr) / ul;
        const uc = (qc - pc) / ul;
        const nr = uc * side;
        const nc = -ur * side;
        const w = (big ? 5 : 4) + Math.floor(rnd() * 3);
        const h = (big ? 5 : 4) + Math.floor(rnd() * 2);
        const set = big ? 1 : 1 + Math.floor(rnd() * 2);
        const half = Math.abs(nr) > Math.abs(nc) ? h / 2 : w / 2;
        const cr = pr + nr * (hw + set + half);
        const cc = pc + nc * (hw + set + half);
        const r0 = Math.round(cr - h / 2);
        const c0 = Math.round(cc - w / 2);
        const r1 = r0 + h - 1;
        const c1 = c0 + w - 1;
        if (rnd() > (big ? 0.06 : 0.16) && free(r0, c0, r1, c1)) {
          // The door on the side toward the lane when that side shows (south or east); else round the back.
          const dr = pr - (r0 + r1) / 2;
          const dc = pc - (c0 + c1) / 2;
          const southish = dr > 0 && dr >= dc;
          const eastish = dc > 0 && dc > dr;
          const sideOf: '-y' | '-x' = southish ? '-y' : eastish ? '-x' : -dr > -dc ? '-x' : '-y';
          const door: [number, number] = sideOf === '-y' ? [r1 + 1, c0 + Math.floor(w / 2)] : [r0 + Math.floor(h / 2), c1 + 1];
          houses.push(newHouse({ r0, c0, r1, c1, door, side: sideOf }, rnd, style, Math.hypot(cr - row, cc - col) > R * 0.62, big));
          for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) grid[at(r, c)] = 2;
          k += Math.max(big ? 1 : 2, Math.ceil((Math.abs(nr) > Math.abs(nc) ? w : h) / 3) + (big ? 0 : 1));
        } else k += 1;
      }
    }
  });
  // Back rows: more houses in the space behind the street fronts, reached by paths (a town fills in more).
  for (let i = 0; i < (big ? 900 : 120); i++) {
    const a = rnd() * Math.PI * 2;
    const dist = (big ? 10 : 12) + rnd() * (R - 14);
    const w = (big ? 5 : 4) + Math.floor(rnd() * 3);
    const h = (big ? 5 : 4) + Math.floor(rnd() * 2);
    const r0 = Math.round(row + Math.sin(a) * dist - h / 2);
    const c0 = Math.round(col + Math.cos(a) * dist - w / 2);
    const r1 = r0 + h - 1;
    const c1 = c0 + w - 1;
    if (!free(r0, c0, r1, c1)) continue;
    // Not right against a street (those are the fronts) but not far from one either.
    let near = Infinity;
    for (let r = r0 - 6; r <= r1 + 6; r += 2) for (let c = c0 - 6; c <= c1 + 6; c += 2) if (inBox(r, c) && grid[at(r, c)] === 1) near = Math.min(near, Math.max(r0 - r, r - r1, c0 - c, c - c1, 0));
    if (near > 6) continue;
    const side: '-y' | '-x' = rnd() < 0.5 ? '-y' : '-x';
    const door: [number, number] = side === '-y' ? [r1 + 1, c0 + Math.floor(w / 2)] : [r0 + Math.floor(h / 2), c1 + 1];
    houses.push(newHouse({ r0, c0, r1, c1, door, side }, rnd, style, dist > R * 0.62, big));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) grid[at(r, c)] = 2;
  }
  // Trodden paths from each door to the nearest street (round the house when the door faces away).
  const kept: House[] = [];
  for (const h of houses) {
    const [sr, sc] = h.door;
    if (!inBox(sr, sc) || grid[at(sr, sc)] === 2) continue;
    const prev = new Map<number, number>([[at(sr, sc), -1]]);
    let q: [number, number][] = [[sr, sc]];
    let goal = -1;
    for (let step = 0; step < 18 && q.length && goal < 0; step++) {
      const next: [number, number][] = [];
      for (const [r, c] of q) {
        if (grid[at(r, c)] === 1 || (Math.hypot(r - row, c - col) < 7)) {
          goal = at(r, c);
          break;
        }
        for (const [er, ec] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const r2 = r + er;
          const c2 = c + ec;
          if (!inBox(r2, c2) || grid[at(r2, c2)] === 2 || grid[at(r2, c2)] === 4 || prev.has(at(r2, c2))) continue;
          prev.set(at(r2, c2), at(r, c));
          next.push([r2, c2]);
        }
      }
      q = next;
    }
    if (goal < 0) {
      for (let r = h.r0; r <= h.r1; r++) for (let c = h.c0; c <= h.c1; c++) grid[at(r, c)] = 0;
      continue;
    }
    for (let i = prev.get(goal)!; i >= 0; i = prev.get(i)!) if (grid[i] === 0) grid[i] = 3;
    kept.push(h);
  }
  houses.length = 0;
  houses.push(...kept);
  houses.sort((a, b) => Math.hypot(a.door[0] - row, a.door[1] - col) - Math.hypot(b.door[0] - row, b.door[1] - col) || a.door[0] - b.door[0] || a.door[1] - b.door[1]);
  houses.forEach((h, i) => (h.n = i));
  // A village has its church a little way from the square (the biggest house there), and farming villages a
  // windmill out on the edge; a town has a church too.
  if (houses.length >= 8) {
    const area = (h: House) => (h.r1 - h.r0 + 1) * (h.c1 - h.c0 + 1);
    const near = houses.slice(3, Math.max(6, Math.floor(houses.length * 0.45)));
    const church = near.reduce((a, b) => (area(b) > area(a) ? b : a), near[0]!);
    church.use = 'temple';
    church.storeys = 1;
    church.walls = style.walls.includes('stone') ? 'stone' : church.walls;
    if (church.roof === 'flat' && style.roofs.some((k) => k !== 'flat')) church.roof = 'hip';
    // A town keeps its hall on the square: the biggest of the houses nearest it after the first few.
    if (big) {
      const front = houses.slice(2, 7).filter((h) => h.use !== 'temple' && h.r1 - h.r0 >= 4 && h.c1 - h.c0 >= 4);
      const hall = front.reduce<House | null>((a, b) => (!a || area(b) > area(a) ? b : a), null);
      if (hall) {
        hall.use = 'hall';
        hall.storeys = Math.max(2, hall.storeys);
        hall.walls = style.walls.includes('stone') ? 'stone' : hall.walls;
      }
    }
    const farming = !big && ['farmland', 'plains', 'hills', 'coast', 'town'].includes(s.site.terrain);
    if (farming) {
      const edge = houses.slice(Math.floor(houses.length * 0.6)).filter((h) => h.use !== 'temple' && h.r1 - h.r0 >= 3 && h.c1 - h.c0 >= 3);
      const mill = edge[Math.floor(hash2(ts, 7, 7) * edge.length)];
      if (mill) {
        mill.use = 'mill';
        mill.storeys = 2;
      }
    }
  }
  // The trades every settlement keeps near its square, so the drawn houses and the townsfolk agree: the inn on the
  // square, then a smithy and a bakery (and in a town a second inn, a second bakery and more shops).
  const trades = houses.length < 4 ? [] : houses.length < 6 ? ['tavern', 'smithy'] : big ? ['tavern', 'smithy', 'bakery', 'shop', 'tavern', 'bakery', 'shop'] : ['tavern', 'smithy', 'bakery'];
  const notSpecial = (h: House) => h.use !== 'temple' && h.use !== 'hall' && h.use !== 'mill';
  const pool = houses.slice(0, Math.max(trades.length + 3, Math.ceil(houses.length * 0.5))).filter(notSpecial);
  const order = pool.map((h, i) => ({ h, r: i === 0 ? -1 : hash2(ts, 11, h.n) })).sort((a, b) => a.r - b.r);
  trades.forEach((u, i) => {
    const h = order[i]?.h;
    if (!h) return;
    h.use = u;
    if (u === 'tavern') h.storeys = Math.max(2, h.storeys);
  });
  return { id: s.site.placeId, name: s.place?.name ?? 'a village', row, col, R, big, houses, terrain: s.site.terrain, plan: { grid, N0, SZ }, wet, walled: !!s.site.walled, ...(harbour ? { sea: harbour } : {}) };
}

/** Farming country is lived in: lone farmsteads on a loose grid near the farming and grazing sites, away from
 *  villages, roads and rivers. Each is a farmhouse and a barn round a trodden yard. */
const FARM_CELL = 230;
function farmsteads(seed: number, sites: SiteAt[], towns: Town[], ways: Way[], riverD: (x: number, y: number) => number): Town[] {
  const out: Town[] = [];
  const seen = new Set<string>();
  for (const s of sites) {
    if (isTown(s) || !['farmland', 'plains', 'hills'].includes(s.site.terrain)) continue;
    const share = s.site.terrain === 'farmland' ? 0.55 : s.site.terrain === 'plains' ? 0.3 : 0.18;
    const local = sites.filter((o) => Math.abs(o.col - s.col) < 2600 && Math.abs(o.row - s.row) < 2600);
    const localTowns = towns.filter((t) => Math.abs(t.col - s.col) < 1500 && Math.abs(t.row - s.row) < 1500);
    const localWays = ways.filter((w) => distTo(w.line, s.col, s.row).d < 1700);
    const g0x = Math.floor((s.col - 1100) / FARM_CELL);
    const g0y = Math.floor((s.row - 1100) / FARM_CELL);
    for (let gy = g0y; gy <= g0y + Math.ceil(2200 / FARM_CELL); gy++) {
      for (let gx = g0x; gx <= g0x + Math.ceil(2200 / FARM_CELL); gx++) {
        const key = `${gx}:${gy}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (hash2(seed + 61, gx, gy) > share) continue;
        const col = Math.round((gx + 0.2 + hash2(seed + 62, gx, gy) * 0.6) * FARM_CELL);
        const row = Math.round((gy + 0.2 + hash2(seed + 63, gx, gy) * 0.6) * FARM_CELL);
        // Its own land: the nearest site decides what it is.
        let near = s;
        let nd = Infinity;
        for (const o of local) {
          const d = Math.hypot(o.col - col, o.row - row);
          if (d < nd) {
            nd = d;
            near = o;
          }
        }
        if (nd > 1300 || isTown(near) || !['farmland', 'plains', 'hills'].includes(near.site.terrain)) continue;
        if (localTowns.some((t) => Math.hypot(t.col - col, t.row - row) < t.R + 140)) continue;
        if (localWays.some((w) => distTo(w.line, col, row).d < 26) || riverD(col, row) < 30) continue;
        out.push(farmOf(seed, gx, gy, row, col, near));
      }
    }
  }
  return out;
}

const MARK_CELL = 520;

/**
 * Things to come upon out in the wild, a few in every few square kilometers, away from villages, roads and
 * water: a ring of standing stones on open ground, the broken walls of an old tower in the hills and mountains,
 * a woodcutters' clearing in the forest. The land they are in decides which.
 */
function landmarks(seed: number, sites: SiteAt[], towns: Town[], ways: Way[], riverD: (x: number, y: number) => number, seaAt: (x: number, y: number) => number): Mark[] {
  const out: Mark[] = [];
  const seen = new Set<string>();
  for (const s of sites) {
    if (isTown(s)) continue;
    const local = sites.filter((o) => Math.abs(o.col - s.col) < 2600 && Math.abs(o.row - s.row) < 2600);
    const localTowns = towns.filter((t) => Math.abs(t.col - s.col) < 1600 && Math.abs(t.row - s.row) < 1600);
    const localWays = ways.filter((w) => distTo(w.line, s.col, s.row).d < 1700);
    const g0x = Math.floor((s.col - 1100) / MARK_CELL);
    const g0y = Math.floor((s.row - 1100) / MARK_CELL);
    for (let gy = g0y; gy <= g0y + Math.ceil(2200 / MARK_CELL); gy++) {
      for (let gx = g0x; gx <= g0x + Math.ceil(2200 / MARK_CELL); gx++) {
        const key = `${gx}:${gy}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const col = Math.round((gx + 0.2 + hash2(seed + 71, gx, gy) * 0.6) * MARK_CELL);
        const row = Math.round((gy + 0.2 + hash2(seed + 72, gx, gy) * 0.6) * MARK_CELL);
        let near = s;
        let nd = Infinity;
        for (const o of local) {
          const d = Math.hypot(o.col - col, o.row - row);
          if (d < nd) {
            nd = d;
            near = o;
          }
        }
        if (nd > 1400 || isTown(near)) continue;
        const t = near.site.terrain;
        const k = hash2(seed + 73, gx, gy);
        const kind: Mark['kind'] | null =
          t === 'forest' || t === 'jungle' ? (k < 0.4 ? 'camp' : k < 0.52 ? 'stones' : null)
          : t === 'hills' || t === 'mountains' ? (k < 0.3 ? 'ruin' : k < 0.5 ? 'stones' : null)
          : t === 'plains' || t === 'farmland' || t === 'tundra' || t === 'coast' ? (k < 0.22 ? 'stones' : k < 0.36 ? 'ruin' : null)
          : t === 'desert' || t === 'swamp' ? (k < 0.2 ? 'ruin' : null)
          : null;
        if (!kind) continue;
        const R = kind === 'stones' ? 8 : kind === 'ruin' ? 7 : 10;
        if (localTowns.some((tw) => Math.hypot(tw.col - col, tw.row - row) < tw.R + R + 40)) continue;
        if (localWays.some((w) => distTo(w.line, col, row).d < R + 12) || riverD(col, row) < R + 14 || seaAt(col, row) > -R - 10) continue;
        out.push({ kind, row, col, R });
      }
    }
  }
  return out;
}

/** What a landmark puts on one tile of the wild (changes the tile in place). */
function markTile(L: Lands, m: Mark, row: number, col: number, tile: Tile): void {
  const dx = col + 0.5 - m.col;
  const dy = row + 0.5 - m.row;
  const d = Math.hypot(dx, dy);
  const h = hash2(L.seed + 75, row, col);
  if (d > m.R) return;
  if (m.kind === 'stones') {
    // A ring of nine stones on short grass, one fallen; a flat stone in the middle.
    tile.prop = null;
    if (tile.ch !== 'n' && tile.ch !== 'a') tile.ch = d < m.R - 1 ? 'y' : tile.ch;
    if (Math.round(dx) === 0 && Math.round(dy) === 0) tile.prop = 'rock';
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + hash2(L.seed + 76, m.row, m.col);
      if (Math.floor(m.col + Math.cos(a) * 5.5) === col && Math.floor(m.row + Math.sin(a) * 5.5) === row) tile.prop = i === 4 ? 'stone-small' : 'standing-stone';
    }
    return;
  }
  if (m.kind === 'ruin') {
    // The stump of a round tower: broken walls standing to different heights, a gap where the door was, rubble.
    const ground = q(groundM(L, m.col, m.row));
    if (d >= 2.4 && d < 3.6) {
      const a = Math.atan2(dy, dx);
      const door = Math.abs(((a - 1.2 + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.45;
      const tall = Math.round(fbm(L.seed + 77, Math.cos(a) * 9, Math.sin(a) * 9, 3) * 16) - 3;
      if (!door && tall > 0) {
        tile.ch = 'F';
        tile.flat = ground + tall;
        tile.prop = null;
        return;
      }
    }
    tile.prop = d < 6 && h < 0.18 ? 'stone-small' : d < 6.5 && h > 0.94 ? 'rock' : tile.prop && /^tree/.test(tile.prop) && d < 5 ? null : tile.prop;
    if (d < 2.4) tile.ch = h < 0.5 ? 'd' : tile.ch;
    return;
  }
  // The woodcutters' clearing: trees felled to stumps, logs and a woodpile, a cart, a fire ring.
  tile.prop = null;
  tile.ch = h < 0.25 ? 'd' : 'g';
  if (Math.round(dx) === 0 && Math.round(dy) === 0) tile.prop = 'campfire';
  else if (Math.round(dx) === 3 && Math.round(dy) === -2) tile.prop = 'woodpile';
  else if (Math.round(dx) === -3 && Math.round(dy) === 2) tile.prop = 'cart';
  else if (Math.round(dx) === -2 && Math.round(dy) === -3) tile.prop = 'log';
  else if (d > 3 && h > 0.8) tile.prop = h > 0.93 ? 'log' : 'stump';
}

function farmOf(seed: number, gx: number, gy: number, row: number, col: number, s: SiteAt): Town {
  const R = 16;
  const ts = hashSeed(`${seed}:farm:${gx}:${gy}`);
  let rn = 0;
  const rnd = () => hash2(ts, rn++, 4241);
  const style = styleOf(s, false);
  const N0 = R + 4;
  const SZ = N0 * 2 + 1;
  const grid = new Uint8Array(SZ * SZ);
  const at = (r: number, c: number) => (r - row + N0) * SZ + (c - col + N0);
  // The farmhouse north-west of the yard, door to the yard; the barn east of it, its doors to the yard too.
  const w1 = 5 + Math.floor(rnd() * 2);
  const h1 = 4 + Math.floor(rnd() * 2);
  const house = newHouse({ r0: row - h1 - 2, c0: col - w1 - 1, r1: row - 3, c1: col - 2, door: [row - 2, col - 2 - Math.floor(w1 / 2)], side: '-y' }, rnd, style, true, false);
  house.use = 'farm';
  house.storeys = Math.min(house.storeys, 2);
  const w2 = 4 + Math.floor(rnd() * 2);
  const h2 = 6 + Math.floor(rnd() * 2);
  const barn = newHouse({ r0: row - 2, c0: col + 3, r1: row - 3 + h2, c1: col + 2 + w2, door: [row - 3 + h2 + 1, col + 3 + Math.floor(w2 / 2)], side: '-y' }, rnd, style, true, false);
  barn.use = rnd() < 0.5 ? 'stable' : 'warehouse';
  barn.storeys = 1;
  barn.roof = barn.roof === 'flat' ? 'flat' : barn.c1 - barn.c0 >= barn.r1 - barn.r0 ? 'gable-x' : 'gable-y';
  const houses = [house, barn];
  houses.forEach((h, i) => {
    h.n = i;
    for (let r = h.r0; r <= h.r1; r++) for (let c = h.c0; c <= h.c1; c++) grid[at(r, c)] = 2;
  });
  // The trodden yard between them.
  for (let r = row - 2; r <= row + 4; r++) for (let c = col - 6; c <= col + 2; c++) if (grid[at(r, c)] === 0) grid[at(r, c)] = 3;
  return { id: `farm:${gx}:${gy}`, name: 'a farmstead', row, col, R, big: false, houses, terrain: s.site.terrain, plan: { grid, N0, SZ }, wet: false, farm: true };
}

/** A house's build: roof from the local style along its longer side, its use, storeys and seed. */
function newHouse(h: Pick<House, 'r0' | 'c0' | 'r1' | 'c1' | 'door' | 'side'>, rnd: () => number, style: Style, outskirts: boolean, big: boolean): House {
  const rows = h.r1 - h.r0 + 1;
  const cols = h.c1 - h.c0 + 1;
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const kind = pick(style.roofs);
  const roof: Roof = kind === 'flat' || kind === 'hip' ? kind : cols >= rows ? 'gable-x' : 'gable-y';
  const [s0, s1] = style.storeys;
  const u = rnd();
  const use = outskirts && !big && u < 0.22 ? 'farm' : u < 0.08 ? 'workshop' : u < 0.13 ? 'stable' : big && u < 0.25 ? 'shop' : big && u < 0.3 ? 'warehouse' : !big && u < 0.16 ? 'shop' : 'home';
  return { ...h, n: 0, roof, roofMat: pick(style.mats), walls: pick(style.walls), storeys: Math.min(s1, s0 + Math.floor(rnd() * (s1 - s0 + 1))), use, seed: Math.floor(rnd() * 1e9) };
}

/** What the town's plan has at a tile: 0 open, 1 street, 2 house, 3 path, 4 river bank, 5 bridge. */
function planAt(t: Town, row: number, col: number): number {
  const { grid, N0, SZ } = t.plan;
  const r = row - t.row + N0;
  const c = col - t.col + N0;
  if (r < 0 || c < 0 || r >= SZ || c >= SZ) return 0;
  return grid[r * SZ + c]!;
}

/** Where a village keeps its pond: open green clear of lanes and houses, fairly level, between the square and
 *  the edge. Not in towns, by rivers or the sea, in the desert or on the tundra. */
function pondOf(L: Lands, t: Town): [number, number] | null {
  if (t.pond !== undefined) return t.pond;
  t.pond = null;
  if (t.big || t.farm || t.wet || t.sea || t.terrain === 'desert' || t.terrain === 'tundra') return null;
  const h = hash2(L.seed + 61, t.row, t.col);
  if (h > 0.85) return null;
  for (let k = 0; k < 60; k++) {
    const a = (k / 12) * Math.PI * 2 + h * 6;
    const d = 9 + (k % 5) * 3;
    if (d > t.R - 4) continue;
    const pr = Math.round(t.row + Math.sin(a) * d);
    const pc = Math.round(t.col + Math.cos(a) * d);
    let ok = true;
    for (let dr = -5; dr <= 5 && ok; dr++) for (let dc = -5; dc <= 5 && ok; dc++) if (planAt(t, pr + dr, pc + dc) !== 0) ok = false;
    if (!ok) continue;
    const g = [groundM(L, pc - 3, pr - 3), groundM(L, pc + 3, pr - 3), groundM(L, pc - 3, pr + 3), groundM(L, pc + 3, pr + 3)];
    if (Math.max(...g) - Math.min(...g) > 0.6) continue;
    t.pond = [pr, pc];
    break;
  }
  return t.pond;
}

/** The last lands worked out, and what they were worked out from: the same world map gives the same lands. */
let landsMemo: { key: string; L: Lands } | null = null;

const noKnown = (k: string, v: unknown) => (k === 'known' ? undefined : v);

function lands(world: Readonly<World>): Lands {
  // What the player knows of the map changes as they walk; the land does not, so that is left out of the key.
  const key = `${world.id}|${JSON.stringify(world.geo.sites, noKnown)}|${JSON.stringify(world.geo.routes, noKnown)}|${Object.keys(world.geo.sites)
    .map((id) => `${world.places[id]?.name ?? ''}:${world.places[id]?.kind ?? ''}`)
    .join(',')}`;
  if (landsMemo?.key === key) return landsMemo.L;
  const L = buildLands(world);
  landsMemo = { key, L };
  return L;
}

function buildLands(world: Readonly<World>): Lands {
  const seed = hashSeed(`lands:${world.id}`);
  const sites: SiteAt[] = Object.values(world.geo.sites).map((site) => ({ site, place: world.places[site.placeId], col: site.x * 1000, row: -site.y * 1000 }));
  const byId = new Map(sites.map((s) => [s.site.placeId, s]));
  const ways: Way[] = [];
  const rivers: River[] = [];
  const signs: [number, number][] = [];
  // Which ways the roads leave each settlement (its lanes follow them out).
  const roadDirs = new Map<string, number[]>();
  for (const route of Object.values(world.geo.routes)) {
    if (route.kind === 'river' || HALF[route.kind] === undefined) continue;
    const a = byId.get(route.a);
    const b = byId.get(route.b);
    if (!a || !b) continue;
    for (const [from, to] of [[a, b], [b, a]] as const) {
      const list = roadDirs.get(from.site.placeId) ?? [];
      list.push(Math.atan2(to.row - from.row, to.col - from.col));
      roadDirs.set(from.site.placeId, list);
    }
  }
  const townSites = new Map(sites.filter(isTown).map((s) => [s.site.placeId, s]));
  const townAt = { has: (id: string) => townSites.has(id), get: (id: string) => (townSites.has(id) ? { R: townR(townSites.get(id)!) } : undefined) };
  for (const route of Object.values(world.geo.routes)) {
    const a = byId.get(route.a);
    const b = byId.get(route.b);
    if (!a || !b) continue;
    const rs = hashSeed(`${seed}:${route.id}`);
    if (route.kind === 'river') {
      // A river beside a settlement, not through its square: its end there moves off to one side.
      const len = Math.hypot(b.col - a.col, b.row - a.row) || 1;
      const nx = -(b.row - a.row) / len;
      const ny = (b.col - a.col) / len;
      const shift = (e: SiteAt) => (townSites.has(e.site.placeId) ? townR(e) * 0.7 : 0);
      const sa = shift(a);
      const sb = shift(b);
      rivers.push({ line: lineBetween(a.col + nx * sa, a.row + ny * sa, b.col + nx * sb, b.row + ny * sb, rs, true), crossing: null });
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
  const riverD = (x: number, y: number) => rivers.reduce((m, rv) => Math.min(m, distTo(rv.line, x, y).d), Infinity);
  const seas = seasOf(seed, sites);
  const seaAt = (x: number, y: number) => seaS({ seed, sites, ways, rivers, towns: [], signs, seas, marks: [] }, x, y);
  const towns = [...townSites.values()].map((s) => townOf(s, seed, roadDirs.get(s.site.placeId), riverD, seas.find((q) => q.id === s.site.placeId) ?? null, seaAt));
  towns.push(...farmsteads(seed, sites, towns, ways, riverD));
  const marks = landmarks(seed, sites, towns, ways, riverD, seaAt);
  return { seed, sites, ways, rivers, towns, signs, seas, marks };
}

/* ---------- the sea ---------- */

/**
 * The sea off each coastal place (the world map marks a place coastal but draws no coastline): it lies away
 * from the land, on the side away from the places inland. A town's shore runs through its outer edge, so its
 * main street runs down to a harbour; a stretch of coast has its shore a little way out.
 */
function seasOf(seed: number, sites: SiteAt[]): Sea[] {
  const seas: Sea[] = [];
  for (const s of sites) {
    if (!s.site.coast && s.site.terrain !== 'coast') continue;
    let vx = 0;
    let vy = 0;
    for (const o of sites) {
      if (o === s || o.site.coast || o.site.terrain === 'coast') continue;
      const d = Math.hypot(o.col - s.col, o.row - s.row);
      if (d > 6000 || d < 1) continue;
      vx += (s.col - o.col) / (d * d);
      vy += (s.row - o.row) / (d * d);
    }
    let n = Math.hypot(vx, vy);
    if (n < 1e-12) {
      const a = hash2(seed + 61, Math.round(s.col), Math.round(s.row)) * Math.PI * 2;
      vx = Math.cos(a);
      vy = Math.sin(a);
      n = 1;
    }
    seas.push({ id: s.site.placeId, col: s.col, row: s.row, nx: vx / n, ny: vy / n, d: isTown(s) ? townR(s) * 0.8 : 70 });
  }
  return seas;
}

/**
 * How far out to sea a point is (meters; negative inland). The shore wobbles, bends back into headlands away
 * from its place, and gives way to the land near any other place.
 */
function seaS(L: Lands, x: number, y: number): number {
  if (!L.seas.length) return -Infinity;
  let best = -Infinity;
  let dmin = Infinity;
  for (const s of L.sites) dmin = Math.min(dmin, Math.hypot(x - s.col, y - s.row));
  for (const sea of L.seas) {
    const px = x - sea.col;
    const py = y - sea.row;
    const ds = Math.hypot(px, py);
    if (ds > 5000) continue;
    const along = px * sea.nx + py * sea.ny;
    const lat = Math.abs(px * -sea.ny + py * sea.nx);
    const wob = (fbm(L.seed + 63, x, y, 40) - 0.5) * 14 + (fbm(L.seed + 65, x, y, 220) - 0.5) * 50;
    const v = along - sea.d + wob - Math.max(0, lat - 700) * 0.5 - (ds - dmin) * 0.6;
    if (v > best) best = v;
  }
  return best;
}

/* ---------- the height of the land ---------- */

/** The slow altitude between sites (meters), without local relief: what a river's surface follows. */
function altAt(L: Lands, x: number, y: number): number {
  let ws = 0;
  let a = 0;
  for (const s of L.sites) {
    const d2 = (x - s.col) ** 2 + (y - s.row) ** 2 + 250 * 250;
    const w = 1 / d2;
    ws += w;
    a += w * s.site.altM;
  }
  return ws > 0 ? a / ws : 100;
}

/** The land's height in meters at a point, before roads and rivers shape it. */
function landM(L: Lands, x: number, y: number): number {
  const warp = 1 + (fbm(L.seed + 3, x, y, 180) - 0.5) * 0.6;
  let ws = 0;
  let relief = 0;
  for (const s of L.sites) {
    const d = Math.hypot(x - s.col, y - s.row) * warp + 1;
    const w = 1 / (d * d);
    ws += w;
    relief += w * RELIEF[s.site.terrain];
  }
  relief = ws > 0 ? relief / ws : 2;
  // Settlements were built on gentler ground (and levelled over the years).
  let tame = 1;
  for (const t of L.towns) tame = Math.min(tame, smooth(t.R * 0.7, t.R + 90, Math.hypot(x - t.col, y - t.row)));
  relief *= 0.35 + 0.65 * tame;
  const n = fbm(L.seed, x, y, 64) - 0.5;
  const fine = fbm(L.seed + 17, x, y, 17) - 0.5;
  let local = (n * 1.6 + fine * 0.45) * relief;
  if (relief > 7) {
    // Crags: the higher relief breaks into shelves and steep risers (the cliffs of hills and mountains).
    const step = 2.4 + relief * 0.08;
    const v = local / step;
    const f = v - Math.floor(v);
    const crag = smooth(7, 16, relief) * smooth(0.35, 0.6, fbm(L.seed + 29, x, y, 120));
    local = local * (1 - crag) + step * (Math.floor(v) + smooth(0.55, 0.95, f)) * crag;
  }
  return altAt(L, x, y) + local;
}

/** The nearest way to a point and the distance past its edge (negative on it). */
function nearestWay(L: Lands, x: number, y: number): { way: Way | null; d: number; t: number } {
  let way: Way | null = null;
  let best = Infinity;
  let bt = 0;
  for (const w of L.ways) {
    const { d, t } = distTo(w.line, x, y);
    if (d - w.half < best) {
      best = d - w.half;
      way = w;
      bt = t;
    }
  }
  return { way, d: best, t: bt };
}

function nearestRiver(L: Lands, x: number, y: number): { river: River | null; d: number } {
  let river: River | null = null;
  let near = Infinity;
  for (const rv of L.rivers) {
    const { d } = distTo(rv.line, x, y);
    if (d < near) {
      near = d;
      river = rv;
    }
  }
  return { river, d: near };
}

/** A river's surface (meters): well below the slow altitude, so its valley shows. It is taken on the river's
 *  axis, so the water lies level from bank to bank and steps down only along its flow. */
function waterM(L: Lands, x: number, y: number): number {
  const { river } = nearestRiver(L, x, y);
  if (!river) return altAt(L, x, y) - 1.6;
  const l = river.line;
  const along = Math.max(0, Math.min(l.len, (x - l.ax) * l.ux + (y - l.ay) * l.uy));
  return altAt(L, l.ax + l.ux * along, l.ay + l.uy * along) - 1.6;
}

/** The ground's height in meters with roads and rivers: roads ride the land smoothly, rivers cut their valleys. */
function groundM(L: Lands, x: number, y: number): number {
  let h = landM(L, x, y);
  const { way, d: wd, t } = nearestWay(L, x, y);
  let deck = false;
  let ford = false;
  if (way && wd < 7) {
    // Along a road the ground follows the road's own line (no lurch from one side to the other).
    const [cx, cy] = pointOn(way.line, t);
    const hc = landM(L, cx, cy) * 0.7 + altAt(L, cx, cy) * 0.3;
    h += (hc - h) * (1 - smooth(0.3, 7, wd));
    const { river } = nearestRiver(L, x, y);
    const cross = river?.crossing?.route === way.route.id ? river.crossing : null;
    deck = wd < 0.8 && !!cross && cross.kind !== 'ford' && cross.intact;
    // A ford: the road runs down into the water and up the other side.
    ford = wd < 2.5 && (!cross || cross.kind === 'ford' || !cross.intact);
  }
  const { d: near } = nearestRiver(L, x, y);
  if (near < 16 && !deck) {
    const bank = waterM(L, x, y) + (ford ? 0 : 0.7);
    const k = ford ? smooth(3.5, 16, near) : smooth(4.5, 16, near);
    h = bank + (Math.max(h, bank) - bank) * k;
  }
  // Down to the sea: the land slopes to the shore over a hundred and fifty meters, then under the water.
  const sea = seaS(L, x, y);
  if (sea > -160) {
    h += (0.6 - h) * smooth(-160, -1, sea);
    if (sea > 0) h = 0.6 - Math.min(3, sea * 0.4);
  }
  return h;
}

const q = (m: number) => Math.round(m / LEVEL_M);

/** A house's pad: the level of the street at its door. */
function padOf(L: Lands, h: House): number {
  h.pad ??= q(groundM(L, h.door[1] + 0.5, h.door[0] + 0.5));
  return h.pad;
}

function squareOf(L: Lands, t: Town): number {
  t.level ??= q(groundM(L, t.col, t.row));
  return t.level;
}

/** The level of a tile corner (global vertex row, col): settlements' pads and square first, then the land. */
function vertexLevel(L: Lands, row: number, col: number): number {
  for (const t of L.towns) {
    const d = Math.hypot(row - t.row, col - t.col);
    if (d > t.R + 3) continue;
    if (d < 8 && !t.farm) return squareOf(L, t);
    // A house's own corners first, then the margin round it (neighbours can stand close in a town).
    for (const h of t.houses) if (row >= h.r0 && row <= h.r1 + 1 && col >= h.c0 && col <= h.c1 + 1) return padOf(L, h);
    for (const h of t.houses) if (row >= h.r0 - 1 && row <= h.r1 + 2 && col >= h.c0 - 1 && col <= h.c1 + 2) return padOf(L, h);
  }
  return q(groundM(L, col, row));
}

/* ---------- one tile ---------- */

interface Tile {
  ch: string;
  prop: string | null;
  door: Omit<Door, 'at'> | null;
  /** A level the tile must have whatever its corners say (water, a bridge deck, a house). */
  flat: number | null;
}

function wild(L: Lands, row: number, col: number, steep: boolean): Tile {
  // The nearest sites, warped by noise so borders wander; their terrain blends by weight.
  const warp = 1 + (fbm(L.seed + 3, col, row, 180) - 0.5) * 0.6;
  let best: SiteAt | null = null;
  let bestD = Infinity;
  let townD = Infinity;
  for (const s of L.sites) {
    const d = Math.hypot(col - s.col, row - s.row) * warp + 1;
    if (d < bestD) {
      bestD = d;
      best = s;
    }
    if (isTown(s)) townD = Math.min(townD, d);
  }
  const terrain: Terrain = best?.site.terrain ?? 'plains';
  const alt = best?.site.altM ?? 100;
  const n = fbm(L.seed, col, row, 42);
  const r = hash2(L.seed + 11, col, row);
  const r2 = hash2(L.seed + 12, col, row);
  // Woods thin out toward villages (wood is cut, land is cleared).
  const cleared = smooth(60, 500, townD);
  let ch = 'g';
  let prop: string | null = null;
  const r3 = hash2(L.seed + 13, col, row);
  const tree = (density: number, pine = alt > 700, birch = 0.18) => {
    if (r < density) prop = pine || r2 < 0.2 ? 'tree-pine' : r2 < 0.2 + birch ? 'tree-birch' : r2 > 0.97 ? 'tree-dead' : 'tree-oak';
    else if (r < density * 1.35) prop = 'bush';
  };
  // Undergrowth: tufts in the open, ferns, logs, stumps and mushrooms under trees.
  const under = (shade: number) => {
    if (prop) return;
    if (r3 < 0.05) prop = 'grass-tuft';
    else if (shade > 0 && r3 < 0.05 + 0.08 * shade) prop = r3 < 0.05 + 0.04 * shade ? 'fern' : r3 < 0.05 + 0.055 * shade ? 'mushrooms' : r3 < 0.05 + 0.068 * shade ? 'log' : 'stump';
  };
  switch (terrain) {
    case 'plains':
    case 'town': {
      ch = n > 0.66 ? 'y' : 'g';
      // Copses: trees where a slow noise is high.
      const copse = fbm(L.seed + 5, col, row, 90);
      tree(copse > 0.62 ? 0.12 * cleared + 0.01 : 0.006);
      // Stumps where a copse was cut back near a village.
      if (!prop && copse > 0.62 && cleared < 0.6 && r3 > 0.985) prop = 'stump';
      under(copse > 0.62 ? 0.4 : 0);
      if (!prop && r > 0.997) prop = 'rock';
      if (steep) ch = 'g';
      break;
    }
    case 'farmland': {
      // Fields in parcels with grass and hedges between.
      // Parcels 22 by 30 m (true modulo: rows are negative north of the map's origin).
      const pr = Math.floor(row / 22);
      const pc = Math.floor(col / 30);
      const mr = row - pr * 22;
      const mc = col - pc * 30;
      const inner = mr > 1 && mc > 1;
      const crop = hash2(L.seed + 21, pr, pc);
      if (inner && !steep && crop < 0.75) {
        // Wheat, greens or a field left to rest; a scarecrow stands in some wheat.
        ch = crop < 0.4 ? 'f' : crop < 0.6 ? 'v' : 'o';
        if (ch === 'f' && mr === 11 && mc === 15 && hash2(L.seed + 23, pr, pc) < 0.5) prop = 'scarecrow';
      } else if (inner && !steep && crop < 0.86 && townD < 1200) {
        // An orchard near the village: apple trees in rows in the grass.
        if (mr % 5 === 3 && mc % 5 === 3) prop = 'tree-apple';
        else if (mr === 2 && mc === 2 && hash2(L.seed + 69, pr, pc) < 0.6) prop = 'beehive';
        else if (r < 0.04) prop = 'grass-tuft';
      }
      else if (!inner && !steep && (mr === 0 || mc === 0) && !(mr === 0 && mc >= 14 && mc <= 15) && !(mc === 0 && mr >= 10 && mr <= 11)) {
        // Field boundaries: hedgerows in the lowland, dry-stone walls up in the hills; a gateway in each side.
        const stony = alt > 280 || fbm(L.seed + 25, pc, pr, 3) > 0.7;
        prop = (stony ? 'wall-' : 'hedge-') + (mr === 0 ? 'x' : 'y');
        if (!stony && hash2(L.seed + 27, row, col) < 0.06) prop = 'tree-oak';
      }
      else if (!inner && r < 0.12) prop = 'grass-tuft';
      break;
    }
    case 'forest': {
      // Open glades and thick stands: a slow noise thins the wood so the ground shows through.
      const stand = fbm(L.seed + 15, col, row, 26);
      const thick = stand < 0.38 ? 0.12 : stand > 0.62 ? 1.25 : 0.75;
      tree((0.03 + 0.1 * cleared) * thick, alt > 700, 0.28);
      if (stand < 0.38 && !prop && r3 > 0.94) prop = 'flowers';
      under(stand < 0.38 ? 0.3 : 1);
      break;
    }
    case 'jungle':
      ch = 'j';
      if (r < 0.22 * cleared + 0.03) prop = r2 < 0.4 ? 'tree-palm' : 'tree-oak';
      else if (r < 0.3) prop = 'bush';
      else if (r3 < 0.12) prop = 'fern';
      break;
    case 'hills': {
      ch = steep || n > 0.8 ? 'k' : 'g';
      // Sheep runs near the villages: big enclosures of dry-stone wall, a gateway in each side, sheep grazing.
      if (townD < 1100 && alt < 700 && !steep) {
        const pr = Math.floor(row / 36);
        const pc = Math.floor(col / 44);
        const mr = row - pr * 36;
        const mc = col - pc * 44;
        if (hash2(L.seed + 29, pr, pc) < 0.6) {
          if ((mr === 0 || mc === 0) && !(mr === 0 && mc >= 20 && mc <= 21) && !(mc === 0 && mr >= 16 && mr <= 17)) {
            prop = mr === 0 ? 'wall-x' : 'wall-y';
            break;
          }
          ch = n > 0.86 ? 'k' : 'g';
          if (r > 0.993) { prop = 'sheep'; break; }
        }
      }
      if (!steep) tree(0.03, alt > 700, 0.35);
      if (!prop && r > 0.985) prop = r3 < 0.3 ? 'stone-small' : 'rock';
      if (!prop && r3 > 0.994) prop = 'tree-dead';
      if (ch === 'g') under(0);
      break;
    }
    case 'mountains':
      ch = steep || n > 0.7 ? 'k' : 'g';
      if (ch === 'g') tree(0.06, true);
      if (!prop && r > 0.96) prop = 'rock';
      if (alt > 1800 && n > 0.55) ch = 'n';
      break;
    case 'swamp': {
      const wet = fbm(L.seed + 9, col, row, 14);
      ch = wet > 0.62 ? (wet > 0.74 ? 'W' : 'w') : 'm';
      if (ch !== 'W' && r < 0.1) prop = 'reeds';
      else if (ch === 'm' && r < 0.13) prop = r2 < 0.4 ? 'tree-willow' : r2 < 0.65 ? 'tree-dead' : 'tree-oak';
      else if (ch === 'm' && r3 < 0.04) prop = r3 < 0.02 ? 'mushrooms' : 'log';
      break;
    }
    case 'desert':
      ch = steep ? 'k' : 'a';
      if (r > 0.995) prop = 'rock';
      break;
    case 'tundra':
      ch = 'n';
      if (r < 0.008) prop = r2 < 0.2 ? 'tree-dead' : 'tree-pine';
      else if (r > 0.993) prop = 'rock';
      break;
    case 'coast':
      ch = n > 0.5 ? 'a' : 'y';
      if (r < 0.01) prop = 'bush';
      break;
  }
  if (steep && prop && prop !== 'rock') prop = null;
  return { ch, prop, door: null, flat: null };
}

/** The bare ground of a settlement's yards: sand in the desert, snow on the tundra, else grass. */
function yardGround(t: Town): string {
  return t.terrain === 'desert' ? 'a' : t.terrain === 'tundra' ? 'n' : t.terrain === 'jungle' ? 'j' : 'g';
}

const FRONT_USES = new Set(['home', 'shop', 'bakery', 'tavern']);

/** Yard things around houses: gardens, woodpiles, fences, a cart, flowers; more of them on farms. */
function yard(L: Lands, t: Town, row: number, col: number): Tile {
  const r = hash2(L.seed + 31, col, row);
  // Yards: grass worn to earth in patches.
  // Yards wear to bare earth; in the crowded heart of a town most of the ground is trodden.
  const inner = t.big && Math.hypot(row - t.row, col - t.col) < t.R * 0.65;
  const worn = fbm(L.seed + 33, col, row, 6) > (inner ? 0.42 : 0.74);
  const ground = yardGround(t);
  let ch = worn ? 'd' : ground;
  const treeKind = t.terrain === 'desert' || t.terrain === 'jungle' || t.terrain === 'coast' ? 'tree-palm' : t.terrain === 'mountains' || t.terrain === 'tundra' ? 'tree-pine' : 'tree-oak';
  let prop: string | null = r > (t.big ? 0.996 : 0.985) ? (t.terrain === 'desert' && r < 0.992 ? null : treeKind) : r > 0.975 ? (t.terrain === 'desert' ? 'rock' : 'bush') : null;
  // Kitchen gardens behind houses (north of a south-door house).
  for (const h of t.houses) {
    // The churchyard: rows of graves behind the church and along its far side.
    if (h.use === 'temple') {
      const behind = row >= h.r0 - 5 && row <= h.r0 - 2 && col >= h.c0 - 1 && col <= h.c1;
      const beside = col >= h.c0 - 5 && col <= h.c0 - 2 && row >= h.r0 - 1 && row <= h.r1;
      if (behind || beside) {
        const grave = ((row + col) & 1) === 0 && hash2(L.seed + 45, row, col) < 0.85;
        return { ch: yardGround(t), prop: grave ? 'gravestone' : null, door: null, flat: null };
      }
    }
    if (h.side === '-y' && row >= h.r0 - 3 && row <= h.r0 - 2 && col >= h.c0 && col <= h.c1) {
      const gr = hash2(L.seed + 35, h.n, t.row);
      if (gr < 0.55) {
        const v = hash2(L.seed + 47, row, col);
        return { ch: 'e', prop: v < 0.7 ? 'veg' : v > 0.985 ? 'beehive' : null, door: null, flat: null };
      }
      // Or the washing hung out behind.
      if (gr > 0.7 && row === h.r0 - 2 && col === h.c0 + 1 && (h.use === 'home' || h.use === 'tavern')) return { ch, prop: 'laundry-x', door: null, flat: null };
    }
    // Front gardens: a flower bed under the windows and a low picket fence along it, on village homes.
    if (FRONT_USES.has(h.use) && t.terrain !== 'desert' && t.terrain !== 'tundra' && hash2(L.seed + 49, h.n, t.col) < (t.big ? 0.3 : 0.65)) {
      const along = h.side === '-y' ? col >= h.c0 && col <= h.c1 : row >= h.r0 && row <= h.r1;
      const out = h.side === '-y' ? row - h.r1 : col - h.c1;
      const onDoor = h.side === '-y' ? col === h.door[1] : row === h.door[0];
      if (along && !onDoor && (out === 1 || out === 2)) {
        if (out === 1) {
          const k = hash2(L.seed + 51, row, col);
          return { ch: ground === 'g' ? 'g' : 'e', prop: k < 0.65 ? 'flowers' : k < 0.8 ? 'bush' : null, door: null, flat: null };
        }
        return { ch, prop: h.side === '-y' ? 'picket-x' : 'picket-y', door: null, flat: null };
      }
    }
    // Beside the house: a woodpile, barrels, a bench, a cart.
    const beside = (h.side === '-y' && row === h.r1 && (col === h.c0 - 1 || col === h.c1 + 1)) || (h.side === '-x' && col === h.c1 && (row === h.r0 - 1 || row === h.r1 + 1));
    if (beside) {
      const k = hash2(L.seed + 37, row, col);
      const things = h.use === 'smithy' ? ['anvil', 'barrel', 'woodpile'] : h.use === 'stable' ? ['horse', 'haystack', 'trough', 'horse', 'cart'] : h.use === 'farm' ? ['haystack', 'chickens', 'cart', 'woodpile', 'trough', 'horse'] : h.use === 'tavern' ? ['barrel', 'bench', 'horse', 'barrel'] : ['woodpile', 'barrel', 'bench', 'flowers', 'crate'];
      if (k < 0.75) prop = things[Math.floor(k * 13) % things.length]!;
      return { ch: 'd', prop, door: null, flat: null };
    }
    // Fences: a low fence around farm yards, a step out from the house.
    if (h.use === 'farm') {
      const fr0 = h.r0 - 3;
      const fr1 = h.r1 + 2;
      const fc0 = h.c0 - 2;
      const fc1 = h.c1 + 2;
      const onEdge = (row === fr0 || (row === fr1 && h.side !== '-y')) && col >= fc0 && col <= fc1 || ((col === fc0 || (col === fc1 && h.side !== '-x')) && row >= fr0 && row <= fr1);
      const gate = (h.side === '-y' && row === fr1) || (h.side === '-x' && col === fc1);
      if (onEdge && !gate) return { ch, prop: row === fr0 || row === fr1 ? 'fence-x' : 'fence-y', door: null, flat: null };
    }
  }
  if (!prop && r < 0.012 && ground === 'g') prop = 'flowers';
  if (!prop && !t.big && r > 0.955 && r < 0.962 && ground !== 'a') prop = 'chickens';
  if (worn && !prop && r < 0.03) prop = 'stone-small';
  if (ch === 'd' && r > 0.6 && r < 0.62) ch = ground;
  return { ch, prop, door: null, flat: null };
}

/**
 * A town wall: a ring of masonry two meters thick and about 2.4 m high (the wall walk on top), round towers
 * standing higher every thirty meters or so, a gate where each road comes in (flanked by towers), open where a
 * river runs through. Null where there is no wall (a gate, the water).
 */
function townWall(L: Lands, t: Town, row: number, col: number): Tile | null {
  const way = nearestWay(L, col + 0.5, row + 0.5);
  if (way.way && way.d < 3) return null;
  if (t.wet && nearestRiver(L, col + 0.5, row + 0.5).d < 7) return null;
  const ground = q(groundM(L, col + 0.5, row + 0.5));
  const a = Math.atan2(row - t.row, col - t.col) / (Math.PI * 2) + 0.5;
  const k = a * Math.round((Math.PI * 2 * t.R) / 30);
  const tower = (way.way && way.d < 5.5) || Math.abs(k - Math.round(k)) < 0.06;
  // Battlements along the outer edge of the wall walk.
  const outer = Math.hypot(row + 0.5 - t.row, col + 0.5 - t.col) >= t.R + 1.5 && ((row + col) & 1) === 0;
  return { ch: 'F', prop: outer ? 'merlons' : null, door: null, flat: ground + (tower ? 10 : 6) };
}

function tileAt(L: Lands, row: number, col: number, steep: boolean): Tile {
  // The sea: shallows by the shore, deep water out; a harbour town's pier runs out with boats moored along it.
  const sea = seaS(L, col + 0.5, row + 0.5);
  if (sea > -3.5) {
    let harbour: Town | null = null;
    for (const t of L.towns) if (t.sea && Math.hypot(row - t.row, col - t.col) < t.R + 40) harbour = t;
    if (harbour) {
      const [nx, ny] = harbour.sea!;
      const px = col + 0.5 - harbour.col;
      const py = row + 0.5 - harbour.row;
      const lat = Math.abs(px * -ny + py * nx);
      const along = px * nx + py * ny;
      if (lat < 1.6 && sea < 26) return { ch: 'b', prop: lat > 1 && Math.floor(along) % 5 === 0 ? 'bollard' : null, door: null, flat: 3 };
      if (lat > 2.2 && lat < 3.4 && sea > 4 && sea < 24 && Math.floor(along) % 7 === 0) return { ch: sea < 6 ? 'w' : 'W', prop: 'boat', door: null, flat: 0 };
    }
    if (sea > 0) return { ch: sea < 6 ? 'w' : 'W', prop: null, door: null, flat: 0 };
    // The beach (not in a town's streets and yards).
    if (!L.towns.some((t) => Math.hypot(row - t.row, col - t.col) < t.R + 2 && planAt(t, row, col) !== 0)) return { ch: 'a', prop: hash2(L.seed + 67, row, col) < 0.03 ? 'stone-small' : null, door: null, flat: null };
  }
  // Settlements first: streets, the square, houses, yards.
  for (const t of L.towns) {
    const d = Math.hypot(row - t.row, col - t.col);
    if (d > t.R + (t.walled ? 3 : 2)) continue;
    if (t.walled && d >= t.R + 0.5 && d < t.R + 2.5) {
      const wall = townWall(L, t, row, col);
      if (wall) return wall;
      continue;
    }
    const pave = t.big && t.terrain !== 'desert' ? 'c' : 'd';
    if (d < 7 && !t.farm) {
      // The square: the well, and in a town a market stall or two.
      let prop: string | null = row === t.row + 3 && col === t.col + 3 ? 'well' : null;
      // A town has a fountain in the middle of its square as well.
      if (!prop && t.big && t.terrain !== 'desert' && row === t.row && col === t.col) prop = 'fountain';
      // Half the villages keep a maypole on the green.
      if (!prop && !t.big && row === t.row - 3 && col === t.col - 3 && t.terrain !== 'desert' && hash2(L.seed + 67, t.row, t.col) < 0.5) prop = 'maypole';
      if (!prop && t.big && ((row === t.row - 3 && col === t.col - 2) || (row === t.row - 3 && col === t.col + 2))) prop = 'market-stall';
      if (!prop && ((row === t.row - 5 && col === t.col + 4) || (row === t.row + 5 && col === t.col - 4))) prop = t.big ? 'lamp-post' : 'bench';
      return { ch: pave, prop, door: null, flat: null };
    }
    for (const h of t.houses) {
      if (row >= h.r0 && row <= h.r1 && col >= h.c0 && col <= h.c1) return { ch: 'h', prop: null, door: null, flat: padOf(L, h) + STOREY * h.storeys + 1 };
      if (row === h.door[0] && col === h.door[1]) return { ch: 'd', prop: 'house-door', door: { side: h.side, town: t.id, house: h.n }, flat: null };
    }
    const plan = planAt(t, row, col);
    if (t.wet) {
      const { d: near } = nearestRiver(L, col + 0.5, row + 0.5);
      if (near < 4.5) {
        const water = q(waterM(L, col + 0.5, row + 0.5));
        if (plan === 5) return { ch: t.big ? 'F' : 'b', prop: null, door: null, flat: water + 3 };
        const h = hash2(L.seed + 59, col, row);
        const prop = near >= 3 ? (h < 0.16 ? 'reeds' : h < 0.26 ? 'lilies' : null) : null;
        return { ch: near < 3 ? 'W' : 'w', prop, door: null, flat: water };
      }
      if (near < 6.5 && plan !== 1 && plan !== 3 && plan !== 5) return { ch: yardGround(t), prop: hash2(L.seed + 41, col, row) < 0.3 ? 'reeds' : null, door: null, flat: null };
    }
    if (plan === 1 || plan === 5) return { ch: t.big && d < t.R * 0.7 && t.terrain !== 'desert' ? 'c' : 'd', prop: null, door: null, flat: null };
    if (plan === 3) return { ch: 'd', prop: null, door: null, flat: null };
    // The village pond: still water level in a dip of the green, rushes round it, ducks on it.
    const pond = d <= t.R ? pondOf(L, t) : null;
    if (pond) {
      const pd = Math.hypot(row - pond[0], col - pond[1]);
      if (pd < 2.9) {
        const h = hash2(L.seed + 63, row, col);
        return { ch: pd < 1.5 ? 'W' : 'w', prop: pd >= 1.5 ? (h < 0.22 ? 'reeds' : h < 0.3 ? 'lilies' : null) : h < 0.25 ? 'ducks' : null, door: null, flat: q(groundM(L, pond[1] + 0.5, pond[0] + 0.5)) - 1 };
      }
      if (pd < 3.9 && hash2(L.seed + 65, row, col) < 0.25) return { ch: yardGround(t), prop: 'reeds', door: null, flat: null };
    }
    if (d <= t.R) {
      // Lamp posts beside the streets of a town.
      if (t.big && hash2(L.seed + 39, row, col) < 0.05 && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => planAt(t, row + a!, col + b!) === 1)) return { ch: yardGround(t), prop: 'lamp-post', door: null, flat: null };
      return yard(L, t, row, col);
    }
  }
  const tile = wild(L, row, col, steep);
  for (const m of L.marks) if (Math.abs(row - m.row) <= m.R && Math.abs(col - m.col) <= m.R) markTile(L, m, row, col, tile);
  // Rivers: deep in the middle, shallow at the banks, the water flat in its bed.
  const { river, d: near } = nearestRiver(L, col + 0.5, row + 0.5);
  const { way, d: wayD } = nearestWay(L, col + 0.5, row + 0.5);
  const water = q(waterM(L, col + 0.5, row + 0.5));
  if (near < 6.5) {
    tile.prop = near > 4.5 && hash2(L.seed + 41, col, row) < 0.25 ? 'reeds' : null;
  } else if (near < 11 && !steep && !SOLID.has(tile.ch) && (tile.ch === 'g' || tile.ch === 'm' || tile.ch === 'y')) {
    // Willows lean over the water a little way up the banks.
    const w = hash2(L.seed + 43, col, row);
    if (w < 0.035) tile.prop = 'tree-willow';
    else if (w < 0.06 && !tile.prop) tile.prop = 'reeds';
  }
  if (near < 6.5) {
    if (near < 4.5) {
      tile.ch = near < 3 ? 'W' : 'w';
      tile.flat = water;
      // Rushes stand in the shallows along the banks, lily pads float where the water is still.
      const h = hash2(L.seed + 59, col, row);
      if (tile.ch === 'w') tile.prop = h < 0.28 ? 'reeds' : h < 0.4 ? 'lilies' : null;
    }
  }
  if (way && wayD < 0) {
    tile.prop = null;
    const end = Math.min(Math.hypot(col - way.line.ax, row - way.line.ay), Math.hypot(col - (way.line.ax + way.line.ux * way.line.len), row - (way.line.ay + way.line.uy * way.line.len)));
    const cobbled = way.route.kind === 'road' && end < 140 && (way.townA || way.townB);
    if (near < 4.5) {
      const cross = river?.crossing?.route === way.route.id ? river.crossing : null;
      const deck = Math.max(water + 3, q(groundM(L, col + 0.5, row + 0.5)));
      if (!cross) tile.ch = 'w';
      else if (cross.kind === 'bridge') {
        if (cross.intact) {
          // A cobbled road near a town crosses on a stone bridge, a country road on a timber one.
          tile.ch = cobbled ? 'F' : 'b';
          tile.flat = deck;
        }
      } else if (cross.kind === 'ford') tile.ch = 'w';
      // A ferry: a landing stage at each bank, deep water between.
      else if (near >= 3) {
        tile.ch = 'b';
        tile.flat = water + 1;
      } else tile.ch = 'W';
    } else tile.ch = cobbled ? 'c' : 'd';
  } else if (way && wayD < 1.5) tile.prop = null;
  else if (way && wayD < 2.6 && !steep && !SOLID.has(tile.ch) && tile.ch !== 'w' && tile.ch !== 'W') {
    // By the roadside now and then: a milestone, or a little shrine where travellers pray for the way.
    const h = hash2(L.seed + 53, row, col);
    if (h < 0.006) tile.prop = 'milestone';
    else if (h < 0.0095) tile.prop = 'shrine';
  }
  if (tile.ch === 'W' || tile.ch === 'w') tile.prop = (tile.prop === 'reeds' || tile.prop === 'lilies') && tile.ch === 'w' ? tile.prop : null;
  if (L.signs.some(([r, c]) => r === row && c === col) && !SOLID.has(tile.ch) && tile.ch !== 'w') tile.prop = 'signpost';
  return tile;
}

/** A tile's level and slope from its corners: sloped where they differ by one level, a ledge where more. */
function shapeOf(nw: number, ne: number, se: number, sw: number): { level: number; slope: number; steep: boolean } {
  const lo = Math.min(nw, ne, se, sw);
  const hi = Math.max(nw, ne, se, sw);
  if (hi - lo <= 1) return { level: lo, slope: (nw > lo ? 1 : 0) | (ne > lo ? 2 : 0) | (se > lo ? 4 : 0) | (sw > lo ? 8 : 0), steep: false };
  return { level: Math.round((nw + ne + se + sw) / 4), slope: 0, steep: true };
}

/**
 * The lands as one chunk needs them: only the sites, settlements, roads and rivers near enough to matter there
 * (far sites weigh next to nothing in the height blend), so a chunk builds in a few milliseconds even in a world
 * with hundreds of places. The cut depends only on the chunk, so the same chunk always comes out the same.
 */
function localLands(L: Lands, cx: number, cy: number): Lands {
  const mx = (cx + 0.5) * CHUNK;
  const my = (cy + 0.5) * CHUNK;
  const far = CHUNK * 0.71;
  let sites = L.sites.filter((s) => Math.hypot(s.col - mx, s.row - my) < 12000);
  if (!sites.length) sites = L.sites;
  return {
    ...L,
    sites,
    towns: L.towns.filter((t) => Math.hypot(t.col - mx, t.row - my) < t.R + 620 + far),
    ways: L.ways.filter((w) => distTo(w.line, mx, my).d < far + 40),
    rivers: L.rivers.filter((rv) => distTo(rv.line, mx, my).d < far + 40),
    signs: L.signs.filter(([r, c]) => Math.hypot(c - mx, r - my) < far + 4),
    seas: L.seas.filter((q) => Math.hypot(q.col - mx, q.row - my) < 5200),
    marks: L.marks.filter((m) => Math.hypot(m.col - mx, m.row - my) < m.R + far + 2),
  };
}

function makeChunk(Lall: Lands, cx: number, cy: number): Chunk {
  const L = localLands(Lall, cx, cy);
  let floor = '';
  let slopes = '';
  const h: number[] = [];
  const props: Chunk['props'] = [];
  const doors: Door[] = [];
  const R0 = cy * CHUNK;
  const C0 = cx * CHUNK;
  const V = CHUNK + 1;
  const vert = new Array<number>(V * V);
  for (let r = 0; r < V; r++) for (let c = 0; c < V; c++) vert[r * V + c] = vertexLevel(L, R0 + r, C0 + c);
  for (let r = 0; r < CHUNK; r++) {
    for (let c = 0; c < CHUNK; c++) {
      const shape = shapeOf(vert[r * V + c]!, vert[r * V + c + 1]!, vert[(r + 1) * V + c + 1]!, vert[(r + 1) * V + c]!);
      const t = tileAt(L, R0 + r, C0 + c, shape.steep);
      floor += t.ch;
      if (t.flat !== null) {
        h.push(t.flat);
        slopes += '0';
      } else {
        h.push(shape.level);
        slopes += shape.slope.toString(16);
      }
      if (t.door) doors.push({ at: [r, c], ...t.door });
      else if (t.prop) props.push([r, c, t.prop]);
    }
  }
  const houses: HouseRec[] = [];
  for (const t of L.towns) {
    for (const hs of t.houses) {
      if (hs.r1 < R0 || hs.r0 >= R0 + CHUNK || hs.c1 < C0 || hs.c0 >= C0 + CHUNK) continue;
      // The lowest ground along its visible sides, for the foundation.
      let low = padOf(L, hs);
      for (let c = hs.c0 - 1; c <= hs.c1 + 2; c++) low = Math.min(low, vertexLevel(L, hs.r1 + 2, c));
      for (let r = hs.r0 - 1; r <= hs.r1 + 2; r++) low = Math.min(low, vertexLevel(L, r, hs.c1 + 2));
      houses.push({ town: t.id, n: hs.n, r0: hs.r0, c0: hs.c0, r1: hs.r1, c1: hs.c1, pad: padOf(L, hs), low, storeys: hs.storeys, roof: hs.roof, roofMat: hs.roofMat, walls: hs.walls, use: hs.use, side: hs.side, door: hs.door, seed: hs.seed });
    }
  }
  return { v: CHUNK_V, floor, h, s: slopes, props, doors, houses };
}

/** The story's buildings in a settlement, in the order they get houses (oldest known first, then by name). */
/** What a house is in the end: the story's building there decides (a plain home when its name says nothing), and
 *  the village's own church gives way when the story has a temple of its own. */
function useOf(story: Place[], h: { n: number; use: string }): string {
  const owner = story[h.n];
  if (owner) return useFromName(owner.name) ?? (h.use === 'temple' || h.use === 'mill' || h.use === 'hall' ? 'home' : h.use);
  // The story's own church, hall, inn, smithy or bakery stands in for ours (ours becomes a home).
  if (['temple', 'hall', 'tavern', 'smithy', 'bakery'].includes(h.use) && story.some((p) => useFromName(p.name) === h.use)) return 'home';
  return h.use;
}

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

  /** Chunks already read or built this session (reading them back from storage is slow on a phone). */
  private readonly recent = new Map<string, Chunk>();

  private async chunk(world: Readonly<World>, L: () => Lands, cx: number, cy: number): Promise<Chunk> {
    const k = this.key(world.id, cx, cy);
    const mem = this.recent.get(k);
    if (mem) {
      this.recent.delete(k);
      this.recent.set(k, mem);
      return mem;
    }
    const got = await this.read(k, world, L, cx, cy);
    this.recent.set(k, got);
    if (this.recent.size > 48) this.recent.delete(this.recent.keys().next().value!);
    return got;
  }

  private async read(k: string, world: Readonly<World>, L: () => Lands, cx: number, cy: number): Promise<Chunk> {
    const have = (await this.bulk.get(k)) as Chunk | undefined;
    // Chunks from before the land had height (v1) are built again.
    if (have && have.v === CHUNK_V && have.floor?.length === CHUNK * CHUNK && Array.isArray(have.h) && Array.isArray(have.props) && Array.isArray(have.doors) && Array.isArray(have.houses)) return have;
    const made = makeChunk(L(), cx, cy);
    // Saved once built: the land the player has seen stays as it was. The write goes on in the background (the
    // chunk is kept in memory meanwhile; were it lost, the same land would be built again from the same world).
    this.bulk.set(k, made).catch((err: unknown) => console.warn('[Immersive Engine] could not save a chunk of land', err));
    return made;
  }

  /**
   * Get the land around the window ready before the player walks into it: the ring of chunks just outside it,
   * one at a time in quiet moments, so moving on later needs no building and no reading from storage.
   */
  warm(world: Readonly<World>, at: [number, number] = OutdoorService.here(world)): void {
    const ccx = Math.floor(at[1] / CHUNK);
    const ccy = Math.floor(at[0] / CHUNK);
    const todo: [number, number][] = [];
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (Math.max(Math.abs(i), Math.abs(j)) === 2) todo.push([ccx + i, ccy + j]);
    // The middles of the four sides first (a straight step needs them), the corners last.
    todo.sort((a, b) => (a[0] - ccx) ** 2 + (a[1] - ccy) ** 2 - ((b[0] - ccx) ** 2 + (b[1] - ccy) ** 2));
    const token = (this.warming = {});
    let cache: Lands | null = null;
    const L = () => (cache ??= lands(world));
    const next = () => {
      if (this.warming !== token) return;
      const c = todo.shift();
      if (!c) return;
      void this.chunk(world, L, c[0], c[1]).then(() => setTimeout(next, 30));
    };
    setTimeout(next, 400);
  }

  private warming: object | null = null;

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
    const slope: string[][] = Array.from({ length: SIZE }, () => []);
    const abs = new Array<number>(SIZE * SIZE).fill(0);
    const props: PlaceInput['props'] = [];
    const doors: (Door & { gr: number; gc: number })[] = [];
    const houses = new Map<string, HouseRec>();
    // Read the nine chunks at once (storage is slow one by one on a phone), then lay them side by side.
    const got = await Promise.all(Array.from({ length: SPAN * SPAN }, (_, n) => this.chunk(world, L, ccx - 1 + (n % SPAN), ccy - 1 + Math.floor(n / SPAN))));
    for (let j = 0; j < SPAN; j++) {
      for (let i = 0; i < SPAN; i++) {
        const ch = got[j * SPAN + i]!;
        for (let r = 0; r < CHUNK; r++) {
          floor[j * CHUNK + r]!.push(ch.floor.slice(r * CHUNK, (r + 1) * CHUNK));
          slope[j * CHUNK + r]!.push(ch.s.slice(r * CHUNK, (r + 1) * CHUNK));
          for (let c = 0; c < CHUNK; c++) abs[(j * CHUNK + r) * SIZE + i * CHUNK + c] = ch.h[r * CHUNK + c]!;
        }
        for (const [r, c, id] of ch.props) props.push({ id, at: [j * CHUNK + r, i * CHUNK + c] });
        for (const d of ch.doors) doors.push({ ...d, gr: j * CHUNK + d.at[0], gc: i * CHUNK + d.at[1] });
        for (const h of ch.houses) houses.set(`${h.town}:${h.n}`, h);
      }
    }
    // Heights count from the window's lowest ground (water included), so they fit the place format.
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of abs) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    const base = Math.max(lo, hi - MAX_LEVEL);
    const rel = (v: number) => Math.max(0, Math.min(MAX_LEVEL, v - base));
    const heights = Array.from({ length: SIZE }, (_, r) => {
      let s = '';
      for (let c = 0; c < SIZE; c++) s += LEVEL_CHARS[rel(abs[r * SIZE + c]!)]!;
      return s;
    });
    // House doors: the story's buildings get theirs, the rest are locked.
    const owners = new Map<string, Place[]>();
    const ownerOf = (town: string, n: number) => {
      if (!owners.has(town)) owners.set(town, buildingsOf(world, town));
      return owners.get(town)![n];
    };
    for (const d of doors) {
      const b = ownerOf(d.town, d.house);
      props.push({ id: 'house-door', at: [d.gr, d.gc], params: b ? { side: d.side, building: b.id, label: `door of ${b.name}` } : { side: d.side }, locked: !b });
    }
    const buildings: BuildingInput[] = [];
    for (const h of houses.values()) {
      ownerOf(h.town, h.n);
      const use = useOf(owners.get(h.town)!, h);
      buildings.push({
        at: [h.r0 - r0, h.c0 - c0],
        size: [h.r1 - h.r0 + 1, h.c1 - h.c0 + 1],
        base: rel(h.pad),
        low: rel(h.low),
        storeys: use === 'tavern' || use === 'hall' ? Math.max(2, h.storeys) : use === 'stable' || use === 'farm' || use === 'warehouse' ? 1 : h.storeys,
        roof: h.roof,
        roofMat: h.roofMat,
        walls: h.walls,
        use,
        door: h.side === '-y' ? { side: '+y', u: h.door[1] - h.c0 + 0.5 } : { side: '+x', u: h.door[0] - h.r0 + 0.5 },
        seed: h.seed,
      });
    }
    const rows = floor.map((r) => r.join(''));
    const slopes = slope.map((r) => r.join(''));
    const blocked = new Set(props.filter((p) => p.id !== 'house-door' && p.id !== 'reeds' && p.id !== 'flowers' && p.id !== 'stone-small' && p.id !== 'grass-tuft' && p.id !== 'fern' && p.id !== 'mushrooms' && p.id !== 'veg' && p.id !== 'sheep' && p.id !== 'campfire' && p.id !== 'chickens' && p.id !== 'lilies' && p.id !== 'ducks').map((p) => `${p.at[0]},${p.at[1]}`));
    const free = (r: number, c: number) => {
      const ch = rows[r]?.[c];
      return !!ch && !SOLID.has(ch) && !blocked.has(`${r},${c}`);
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
      base,
      place: {
        id: `outdoor:${ccx}:${ccy}`,
        name: this.nameAt(world, L(), at),
        pack: 'fantasy-iso',
        legend,
        floor: rows,
        heights,
        slopes,
        buildings,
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

  /** Lone farmsteads within r tiles of a spot, nearest first: their yards' middles, global [row, col]. */
  farmsNear(world: Readonly<World>, at: [number, number], r: number): [number, number][] {
    return lands(world)
      .towns.filter((t) => t.farm && Math.hypot(t.row - at[0], t.col - at[1]) <= r)
      .sort((a, b) => Math.hypot(a.row - at[0], a.col - at[1]) - Math.hypot(b.row - at[0], b.col - at[1]))
      .map((t) => [t.row, t.col]);
  }

  /** Landmarks in the wild near a point (standing stones, ruins, camps), nearest first. */
  marksNear(world: Readonly<World>, at: [number, number], r: number): { kind: string; at: [number, number] }[] {
    return lands(world)
      .marks.filter((m) => Math.hypot(m.row - at[0], m.col - at[1]) <= r)
      .sort((a, b) => Math.hypot(a.row - at[0], a.col - at[1]) - Math.hypot(b.row - at[0], b.col - at[1]))
      .map((m) => ({ kind: m.kind, at: [m.row, m.col] as [number, number] }));
  }

  /** Harbour towns near a point: where each one's shore meets its main street [row, col], and the way out to sea. */
  harboursNear(world: Readonly<World>, at: [number, number], r: number): { at: [number, number]; sea: [number, number] }[] {
    const L = lands(world);
    return L.towns
      .filter((t) => t.sea && Math.hypot(t.row - at[0], t.col - at[1]) <= r)
      .map((t) => {
        // Walk out from the square along the main street to the water's edge.
        const [nx, ny] = t.sea!;
        let k = 0;
        while (k < t.R * 3 && seaS(L, t.col + 0.5 + nx * k, t.row + 0.5 + ny * k) < 0) k++;
        return { at: [Math.round(t.row + ny * k), Math.round(t.col + nx * k)] as [number, number], sea: t.sea! };
      });
  }

  /** What to call where the player stands: the settlement they are in, or the country near a place. */
  private nameAt(world: Readonly<World>, L: Lands, at: [number, number]): string {
    const town = L.towns.find((t) => !t.farm && Math.hypot(at[0] - t.row, at[1] - t.col) <= t.R + 4);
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

/** The settlements' layouts (squares, wells, houses with their doors and uses), for the people who live there. */
export function townPlans(world: Readonly<World>): TownPlan[] {
  const L = lands(world);
  return L.towns.filter((t) => !t.farm).map((t) => {
    const story = buildingsOf(world, t.id);
    return {
      id: t.id,
      name: t.name,
      row: t.row,
      col: t.col,
      R: t.R,
      big: t.big,
      square: { row: t.row, col: t.col, r: 7 },
      well: [t.row + 3, t.col + 3] as [number, number],
      houses: t.houses.map((h) => {
        const b = story[h.n];
        const use = useOf(story, h);
        return {
          n: h.n,
          door: h.door,
          side: h.side,
          r0: h.r0,
          c0: h.c0,
          r1: h.r1,
          c1: h.c1,
          use,
          storeys: use === 'tavern' || use === 'hall' ? Math.max(2, h.storeys) : h.storeys,
          building: b?.id ?? null,
        };
      }),
    };
  });
}

/** For tests: one tile of the land (its level is absolute, in 0.4 m levels). */
export function landTile(world: Readonly<World>, row: number, col: number): { floor: string; level: number; prop: string | null } {
  const L = lands(world);
  const shape = shapeOf(vertexLevel(L, row, col), vertexLevel(L, row, col + 1), vertexLevel(L, row + 1, col + 1), vertexLevel(L, row + 1, col));
  const t = tileAt(L, row, col, shape.steep);
  return { floor: LEGEND[t.ch]!, level: t.flat ?? shape.level, prop: t.door ? 'house-door' : t.prop };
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
