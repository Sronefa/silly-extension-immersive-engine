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
  /** Can people walk the floor itself (before furniture). */
  floorWalk: boolean[];
  /** The blocking floor prop on each tile (index into `props`), or -1. */
  propAt: number[];
  /** Every prop of the place, where it is now (furniture can be pushed, doors opened). */
  props: PlacedProp[];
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
}

export function levelChar(ch: string): number {
  const code = ch.charCodeAt(0);
  return code <= 57 ? code - 48 : code - 87;
}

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
    floorWalk: new Array(n).fill(false),
    propAt: new Array(n).fill(-1),
    props: [],
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const ch = place.floor[r]![c]!;
      const id = ch === '#' || ch === ' ' ? null : (place.legend[ch] ?? null);
      grid.floor[i] = id;
      grid.level[i] = levelChar(place.heights[r]![c]!);
      grid.floorWalk[i] = id !== null && (pack.tiles[id]?.walk ?? false);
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
    });
  });
  for (const p of grid.props) if (blocks(p)) grid.propAt[p.r * cols + p.c] = p.index;
  for (let i = 0; i < n; i++) grid.walk[i] = grid.floorWalk[i]! && grid.propAt[i] === -1;
  return grid;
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
  const dir = g.stair[i];
  if (!dir) return base;
  const fx = x - c;
  const fy = y - r;
  // Position along the ramp from the low end (0) to the high end (1).
  const t = dir === '+x' ? 1 - fx : dir === '-x' ? fx : dir === '+y' ? 1 - fy : fy;
  return base - 0.5 + t;
}
