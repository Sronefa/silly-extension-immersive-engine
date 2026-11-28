import type { Grid } from './grid';
import { inside, levelOf, tileOf, walkable } from './grid';
import type { Vec2 } from './iso';

/**
 * Free movement on the grid: characters are never snapped to tile centers. A character is a small
 * square footprint (half size `radius`) that may stand where every tile under it is walkable and no
 * more than `maxStep` levels above or below the tile under its center.
 */

export function canStand(g: Grid, x: number, y: number, radius: number, fromLevel: number): boolean {
  const pts: [number, number][] = [
    [x, y],
    [x - radius, y - radius],
    [x + radius, y - radius],
    [x - radius, y + radius],
    [x + radius, y + radius],
  ];
  for (const [px, py] of pts) {
    const [r, c] = tileOf(px, py);
    if (!walkable(g, r, c)) return false;
    if (Math.abs(levelOf(g, r, c) - fromLevel) > g.maxStep) return false;
  }
  return true;
}

function levelUnder(g: Grid, x: number, y: number): number {
  const [r, c] = tileOf(x, y);
  return levelOf(g, r, c);
}

/**
 * Move by (dx, dy), sliding along walls and ledges instead of stopping dead. Long moves are split so a
 * fast step can never jump over a blocked tile.
 */
export function moveWithCollision(g: Grid, pos: Vec2, dx: number, dy: number, radius: number): Vec2 {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.2));
  let x = pos.x;
  let y = pos.y;
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    const from = levelUnder(g, x, y);
    if (canStand(g, x + sx, y + sy, radius, from)) {
      x += sx;
      y += sy;
    } else if (sx !== 0 && canStand(g, x + sx, y, radius, from)) {
      x += sx;
    } else if (sy !== 0 && canStand(g, x, y + sy, radius, from)) {
      y += sy;
    } else {
      break;
    }
  }
  return { x, y };
}

/** Can a character walk the straight line from a to b (used to straighten paths). */
export function segmentClear(g: Grid, a: Vec2, b: Vec2, radius: number): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(len / 0.1));
  let level = levelUnder(g, a.x, a.y);
  for (let i = 1; i <= n; i++) {
    const x = a.x + ((b.x - a.x) * i) / n;
    const y = a.y + ((b.y - a.y) * i) / n;
    if (!canStand(g, x, y, radius, level)) return false;
    level = levelUnder(g, x, y);
  }
  return true;
}

function stepOk(g: Grid, r0: number, c0: number, r1: number, c1: number): boolean {
  return walkable(g, r1, c1) && Math.abs(levelOf(g, r1, c1) - levelOf(g, r0, c0)) <= g.maxStep;
}

const DIRS: [number, number, number][] = [
  [0, 1, 1],
  [1, 0, 1],
  [0, -1, 1],
  [-1, 0, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/**
 * A* over tiles (8 ways, no cutting corners), then straightened so the walk looks natural. The last
 * point is the exact spot that was asked for, not the tile center. Returns null when it cannot be reached.
 */
export function findPath(g: Grid, from: Vec2, to: Vec2, radius: number): Vec2[] | null {
  const [sr, sc] = tileOf(from.x, from.y);
  const [tr, tc] = tileOf(to.x, to.y);
  if (!inside(g, sr, sc) || !walkable(g, tr, tc)) return null;
  const n = g.rows * g.cols;
  const start = sr * g.cols + sc;
  const goal = tr * g.cols + tc;
  const gScore = new Float64Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const open: { i: number; f: number }[] = [{ i: start, f: 0 }];
  gScore[start] = 0;
  const h = (i: number) => {
    const dr = Math.abs(Math.floor(i / g.cols) - tr);
    const dc = Math.abs((i % g.cols) - tc);
    return Math.max(dr, dc) + (Math.SQRT2 - 1) * Math.min(dr, dc);
  };
  while (open.length) {
    let best = 0;
    for (let k = 1; k < open.length; k++) if (open[k]!.f < open[best]!.f) best = k;
    const { i } = open.splice(best, 1)[0]!;
    if (i === goal) break;
    if (closed[i]) continue;
    closed[i] = 1;
    const r = Math.floor(i / g.cols);
    const c = i % g.cols;
    for (const [dr, dc, cost] of DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      if (!stepOk(g, r, c, nr, nc)) continue;
      if (dr !== 0 && dc !== 0 && (!stepOk(g, r, c, r + dr, c) || !stepOk(g, r, c, r, c + dc))) continue;
      const j = nr * g.cols + nc;
      const score = gScore[i]! + cost;
      if (score < gScore[j]!) {
        gScore[j] = score;
        came[j] = i;
        open.push({ i: j, f: score + h(j) });
      }
    }
  }
  if (start !== goal && came[goal] === -1) return null;
  const tiles: number[] = [];
  for (let i = goal; i !== start && i !== -1; i = came[i]!) tiles.push(i);
  tiles.reverse();
  const points: Vec2[] = tiles.slice(0, -1).map((i) => ({ x: (i % g.cols) + 0.5, y: Math.floor(i / g.cols) + 0.5 }));
  points.push({ x: to.x, y: to.y });
  return straighten(g, from, points, radius);
}

function straighten(g: Grid, from: Vec2, points: Vec2[], radius: number): Vec2[] {
  const out: Vec2[] = [];
  let at = from;
  let k = 0;
  while (k < points.length) {
    let far = k;
    for (let j = points.length - 1; j > k; j--) {
      if (segmentClear(g, at, points[j]!, radius)) {
        far = j;
        break;
      }
    }
    out.push(points[far]!);
    at = points[far]!;
    k = far + 1;
  }
  return out;
}

/** The walkable spot nearest to a point (for a tap on a table or a wall), searching outward by rings. */
export function nearestWalkable(g: Grid, x: number, y: number, radius: number, maxRing = 4): Vec2 | null {
  const [r0, c0] = tileOf(x, y);
  for (let ring = 0; ring <= maxRing; ring++) {
    let best: Vec2 | null = null;
    let bestD = Infinity;
    for (let r = r0 - ring; r <= r0 + ring; r++) {
      for (let c = c0 - ring; c <= c0 + ring; c++) {
        if (Math.max(Math.abs(r - r0), Math.abs(c - c0)) !== ring || !walkable(g, r, c)) continue;
        // Closest point of that tile to the tap, kept off its edges.
        const px = Math.min(Math.max(x, c + radius + 0.01), c + 1 - radius - 0.01);
        const py = Math.min(Math.max(y, r + radius + 0.01), r + 1 - radius - 0.01);
        const d = Math.hypot(px - x, py - y);
        if (d < bestD && canStand(g, px, py, radius, levelOf(g, r, c))) {
          bestD = d;
          best = { x: px, y: py };
        }
      }
    }
    if (best) return best;
  }
  return null;
}
