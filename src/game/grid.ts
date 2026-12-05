import { LEVEL_M } from './iso';
import type { Pack, PlaceDef, PropDef } from './pack';

/**
 * A place compiled for play: per-tile floor, height and walkability. Tiles are addressed [row, col];
 * a tile covers x in [col, col + 1) and y in [row, row + 1) in meters.
 */
export interface Grid {
  rows: number;
  cols: number;
  maxStep: number;
  /** Floor tile id per tile, or null for void. Row-major. */
  floor: (string | null)[];
  /** Height level per tile. */
  level: number[];
  /** Can people stand on the tile (a floor that walks, no blocking prop). */
  walk: boolean[];
  /** Stair direction per tile ('+x' means the tile's low end is toward +x), or null. */
  stair: (string | null)[];
  /** Sloped ground: corner bits (SLOPE_N...) raised one level above the tile's level; 0 = flat. */
  slope: number[];
  /** Can people walk the floor itself (before furniture). */
  floorWalk: boolean[];
  /** The blocking floor prop on each tile (index into `props`), or -1. */
  propAt: number[];
  /** Every prop of the place, where it is now (furniture can be pushed, doors opened). */
  props: PlacedProp[];
  /** Inner wall tile id on each tile's north edge ('top') and west edge ('left'), or null. */
  wallTop: (string | null)[];
  wallLeft: (string | null)[];
  /** The door (prop index) in that edge's wall, or -1. */
  doorTop: number[];
  doorLeft: number[];
  /** Room index per tile, or -1. */
  room: number[];
}

export interface PlacedProp {
  index: number;
  id: string;
  def: PropDef;
  r: number;
  c: number;
  /** Per-instance painter parameters (merged over the prop's own). */
  params: Record<string, unknown>;
  offset: [number, number];
  flip: boolean;
  /** The back wall it hangs on, or null for a prop standing on the floor. */
  wall: 'top' | 'left' | null;
  /** Doors and other things that open. */
  open: boolean;
  locked: boolean;
  /** The secret this prop is (a hidden door, a trapdoor), or null. */
  secret: string | null;
  /** Still hidden: not drawn, no verbs, and a hidden door is just wall. */
  hidden: boolean;
}

export function levelChar(ch: string): number {
  const code = ch.charCodeAt(0);
  if (code <= 57) return code - 48;
  // A-Z (36-61) for tall land outdoors.
  if (code <= 90) return code - 29;
  return code - 87;
}

/** The character for a height level (0-61). */
export const LEVEL_CHARS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Slope corner bits: which corners of a tile sit one level above its own level. */
export const SLOPE_N = 1;
export const SLOPE_E = 2;
export const SLOPE_S = 4;
export const SLOPE_W = 8;

export function compileGrid(place: PlaceDef, pack: Pack): Grid {
  const rows = place.floor.length;
  const cols = place.floor[0]!.length;
  const n = rows * cols;
  const grid: Grid = {
    rows,
    cols,
    maxStep: place.maxStep,
    floor: new Array(n).fill(null),
    level: new Array(n).fill(0),
    walk: new Array(n).fill(false),
    stair: new Array(n).fill(null),
    slope: new Array(n).fill(0),
    floorWalk: new Array(n).fill(false),
    propAt: new Array(n).fill(-1),
    props: [],
    wallTop: new Array(n).fill(null),
    wallLeft: new Array(n).fill(null),
    doorTop: new Array(n).fill(-1),
    doorLeft: new Array(n).fill(-1),
    room: new Array(n).fill(-1),
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const ch = place.floor[r]![c]!;
      const id = ch === '#' || ch === ' ' ? null : (place.legend[ch] ?? null);
      grid.floor[i] = id;
      grid.level[i] = levelChar(place.heights[r]![c]!);
      grid.floorWalk[i] = id !== null && (pack.tiles[id]?.walk ?? false);
      const sl = place.slopes?.[r]?.[c];
      if (sl) grid.slope[i] = parseInt(sl, 16) || 0;
    }
  }
  for (const s of place.stairs) grid.stair[s.at[0] * cols + s.at[1]] = s.down;
  place.props.forEach((p, index) => {
    const def = pack.props[p.id]!;
    grid.props.push({
      index,
      id: p.id,
      def,
      r: p.at[0],
      c: p.at[1],
      params: p.params ?? {},
      offset: p.offset ?? [0, 0],
      flip: p.flip ?? false,
      wall: def.onWall ? (p.wall ?? 'top') : null,
      open: false,
      locked: p.locked ?? false,
      secret: p.secret ?? null,
      hidden: !!p.secret,
    });
  });
  for (const w of place.walls.inner) {
    const [r, c] = w.at;
    if (!inside(grid, r, c)) continue;
    (w.side === 'top' ? grid.wallTop : grid.wallLeft)[r * cols + c] = w.id;
  }
  for (const p of grid.props) {
    if (!p.wall || !isInner(grid, p)) continue;
    (p.wall === 'top' ? grid.doorTop : grid.doorLeft)[p.r * cols + p.c] = p.index;
  }
  place.rooms.forEach((room, k) => {
    for (const [r0, c0, r1, c1] of room.rects)
      for (let r = Math.max(0, r0); r <= Math.min(rows - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(cols - 1, c1); c++) grid.room[r * cols + c] = k;
  });
  for (const p of grid.props) if (blocks(p)) grid.propAt[p.r * cols + p.c] = p.index;
  for (let i = 0; i < n; i++) grid.walk[i] = grid.floorWalk[i]! && grid.propAt[i] === -1;
  return grid;
}

/** A wall prop on an inner wall (not the back walls along row 0 and column 0). */
export function isInner(g: Grid, p: PlacedProp): boolean {
  if (!p.wall) return false;
  const i = p.r * g.cols + p.c;
  return p.wall === 'top' ? p.r > 0 && g.wallTop[i] !== null : p.c > 0 && g.wallLeft[i] !== null;
}

/** Can one pass through a tile's north ('top') or west ('left') edge: no inner wall, or an open, found door in it. */
export function edgeOpen(g: Grid, r: number, c: number, side: 'top' | 'left'): boolean {
  if (!inside(g, r, c)) return false;
  const i = r * g.cols + c;
  const wall = side === 'top' ? g.wallTop[i] : g.wallLeft[i];
  if (wall === null || wall === undefined) return true;
  const d = side === 'top' ? g.doorTop[i]! : g.doorLeft[i]!;
  const door = d >= 0 ? g.props[d] : undefined;
  return !!door && door.open && !door.hidden;
}

/** The door on the edge between two side-by-side tiles, if any. */
export function doorBetween(g: Grid, r0: number, c0: number, r1: number, c1: number): PlacedProp | null {
  const dr = r1 - r0;
  const dc = c1 - c0;
  if (Math.abs(dr) + Math.abs(dc) !== 1) return null;
  const [r, c, side] = dr === -1 ? [r0, c0, 'top'] : dr === 1 ? [r1, c1, 'top'] : dc === -1 ? [r0, c0, 'left'] : [r1, c1, 'left'];
  if (!inside(g, r, c)) return null;
  const d = (side === 'top' ? g.doorTop : g.doorLeft)[r * g.cols + c]!;
  return d >= 0 ? (g.props[d] ?? null) : null;
}

/** Can one cross from a tile to a neighbor (8 ways) without going through a wall. */
export function crossOk(g: Grid, r0: number, c0: number, r1: number, c1: number): boolean {
  const dr = r1 - r0;
  const dc = c1 - c0;
  if (dr === 0 && dc === 0) return true;
  if (Math.abs(dr) > 1 || Math.abs(dc) > 1) return true;
  if (dr === 0 || dc === 0) {
    if (dr === -1) return edgeOpen(g, r0, c0, 'top');
    if (dr === 1) return edgeOpen(g, r1, c1, 'top');
    if (dc === -1) return edgeOpen(g, r0, c0, 'left');
    return edgeOpen(g, r1, c1, 'left');
  }
  return (crossOk(g, r0, c0, r1, c0) && crossOk(g, r1, c0, r1, c1)) || (crossOk(g, r0, c0, r0, c1) && crossOk(g, r0, c1, r1, c1));
}

/** The room at a point, or -1. */
export function roomAt(g: Grid, x: number, y: number): number {
  const [r, c] = tileOf(x, y);
  return inside(g, r, c) ? g.room[r * g.cols + c]! : -1;
}

/** A standing prop that takes up its floor tile. */
export function blocks(p: PlacedProp): boolean {
  return !p.wall && p.def.block;
}

/** The blocking prop on a tile, if any. */
export function propOn(g: Grid, r: number, c: number): PlacedProp | null {
  if (!inside(g, r, c)) return null;
  const i = g.propAt[r * g.cols + c]!;
  return i >= 0 ? (g.props[i] ?? null) : null;
}

/** Move a floor prop to another tile (pushed furniture). The caller checks that the tile is free. */
export function moveProp(g: Grid, p: PlacedProp, r: number, c: number): void {
  const from = p.r * g.cols + p.c;
  if (g.propAt[from] === p.index) {
    g.propAt[from] = -1;
    g.walk[from] = g.floorWalk[from]!;
  }
  p.r = r;
  p.c = c;
  p.offset = [0, 0];
  const to = r * g.cols + c;
  if (blocks(p)) {
    g.propAt[to] = p.index;
    g.walk[to] = false;
  }
}

/** Height of a prop's top in levels above its floor (what you stand on after climbing it). */
export function topLevels(p: PlacedProp): number {
  return p.def.heightM / LEVEL_M;
}

export function inside(g: Grid, r: number, c: number): boolean {
  return r >= 0 && c >= 0 && r < g.rows && c < g.cols;
}

export function tileOf(x: number, y: number): [number, number] {
  return [Math.floor(y), Math.floor(x)];
}

export function walkable(g: Grid, r: number, c: number): boolean {
  return inside(g, r, c) && g.walk[r * g.cols + c]!;
}

export function levelOf(g: Grid, r: number, c: number): number {
  return inside(g, r, c) ? g.level[r * g.cols + c]! : 0;
}

/** Ground height in levels under a point, with stairs as smooth ramps (half a level each way). */
export function surfaceAt(g: Grid, x: number, y: number): number {
  const [r, c] = tileOf(x, y);
  if (!inside(g, r, c)) return 0;
  const i = r * g.cols + c;
  const base = g.level[i]!;
  const sl = g.slope[i]!;
  if (sl) {
    // Sloped ground: the two triangles of the tile, split like the painting (see cornerSplit).
    const fx = x - c;
    const fy = y - r;
    const [n, e, s, w] = corners(sl);
    return base + slopeHeight(n, e, s, w, fx, fy);
  }
  const dir = g.stair[i];
  if (!dir) return base;
  const fx = x - c;
  const fy = y - r;
  // Position along the ramp from the low end (0) to the high end (1).
  const t = dir === '+x' ? 1 - fx : dir === '-x' ? fx : dir === '+y' ? 1 - fy : fy;
  return base - 0.5 + t;
}

/** The four corner raises (0 or 1) of a slope: north, east, south, west. */
export function corners(sl: number): [number, number, number, number] {
  return [sl & SLOPE_N ? 1 : 0, sl & SLOPE_E ? 1 : 0, sl & SLOPE_S ? 1 : 0, sl & SLOPE_W ? 1 : 0];
}

/**
 * Which diagonal a sloped tile folds along: 'ns' (north to south corner) or 'ew'. It folds along the diagonal
 * whose two corners are level with each other, so a single raised corner makes a little triangle face.
 */
export function cornerSplit(n: number, e: number, s: number, w: number): 'ns' | 'ew' {
  if (n === s) return 'ns';
  if (e === w) return 'ew';
  return 'ns';
}

/** Height (levels above the tile's own) at (fx, fy) in the tile, from its corner raises, on its two triangles. */
export function slopeHeight(n: number, e: number, s: number, w: number, fx: number, fy: number): number {
  if (cornerSplit(n, e, s, w) === 'ns') {
    // Triangles N-E-S (fx > fy) and N-S-W.
    return fx >= fy ? n + (e - n) * (fx - fy) + (s - e) * fy : n + (s - w) * fx + (w - n) * fy;
  }
  // Triangles N-E-W (fx + fy < 1) and E-S-W.
  return fx + fy <= 1 ? n + (e - n) * fx + (w - n) * fy : s + (s - w) * (fx - 1) + (s - e) * (fy - 1);
}
