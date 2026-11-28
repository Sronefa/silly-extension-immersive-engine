import type { Pack, PlaceDef } from './pack';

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
}

export function levelChar(ch: string): number {
  const code = ch.charCodeAt(0);
  return code <= 57 ? code - 48 : code - 87;
}

export function compileGrid(place: PlaceDef, pack: Pack): Grid {
  const rows = place.floor.length;
  const cols = place.floor[0]!.length;
  const n = rows * cols;
  const grid: Grid = { rows, cols, maxStep: place.maxStep, floor: new Array(n).fill(null), level: new Array(n).fill(0), walk: new Array(n).fill(false), stair: new Array(n).fill(null) };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const ch = place.floor[r]![c]!;
      const id = ch === '#' || ch === ' ' ? null : (place.legend[ch] ?? null);
      grid.floor[i] = id;
      grid.level[i] = levelChar(place.heights[r]![c]!);
      grid.walk[i] = id !== null && (pack.tiles[id]?.walk ?? false);
    }
  }
  for (const s of place.stairs) grid.stair[s.at[0] * cols + s.at[1]] = s.down;
  for (const p of place.props) {
    const def = pack.props[p.id];
    if (def?.block) grid.walk[p.at[0] * cols + p.at[1]] = false;
  }
  return grid;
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
