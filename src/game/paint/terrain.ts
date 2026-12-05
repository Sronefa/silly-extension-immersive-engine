import { LEVEL_M } from '../iso';
import type { Edges, FlatPainter, Params, SidePainter } from './tiles';
import type { Ctx, Painted } from './util';
import { INK, S, rgba, rng, surface } from './util';

/**
 * Sloped ground outdoors (the land has height): a floor painting laid onto a tile whose corners sit at
 * different heights, folded along one diagonal, with soft shading by slope so hills read; and the earth or
 * rock faces where the ground drops toward the viewer (river banks, terraces, crags). The tops have no
 * outline and overlap their neighbors by a hair, so no grid shows on open land.
 */

/** Light direction for slope shading (from the west and a little north, high): fixed, the sun does the rest. */
const LIGHT = (() => {
  const v = [-0.55, -0.25, 1];
  const l = Math.hypot(v[0]!, v[1]!, v[2]!);
  return v.map((k) => k / l) as [number, number, number];
})();

type Pt = [number, number];

/** The affine map that takes three source points to three destination points. */
function affine(s: [Pt, Pt, Pt], d: [Pt, Pt, Pt]): [number, number, number, number, number, number] {
  const [[u0, v0], [u1, v1], [u2, v2]] = s;
  const det = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
  const solve = (k0: number, k1: number, k2: number): [number, number, number] => {
    const a = ((k1 - k0) * (v2 - v0) - (k2 - k0) * (v1 - v0)) / det;
    const c = ((u1 - u0) * (k2 - k0) - (u2 - u0) * (k1 - k0)) / det;
    return [a, c, k0 - a * u0 - c * v0];
  };
  const [a, c, e] = solve(d[0][0], d[1][0], d[2][0]);
  const [b, dd, f] = solve(d[0][1], d[1][1], d[2][1]);
  return [a, b, c, dd, e, f];
}

/** How much a triangle with these corner heights (levels, world corners in meters) lightens (+) or darkens (-). */
function slopeShade(pts: [number, number, number][]): number {
  const [a, b, c] = pts as [[number, number, number], [number, number, number], [number, number, number]];
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = (b[2] - a[2]) * LEVEL_M;
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = (c[2] - a[2]) * LEVEL_M;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  if (nz < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const l = Math.hypot(nx, ny, nz) || 1;
  const dot = (nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]) / l;
  return Math.max(-0.24, Math.min(0.14, (dot - LIGHT[2]) * 1.4));
}

export interface TopSpec {
  floor: FlatPainter;
  floorParams: Params;
  edges: Edges;
  /** Corner raises (0 or 1): north, east, south, west. */
  corners: [number, number, number, number];
  split: 'ns' | 'ew';
  seed: number;
  /** A neighbor's ground creeping over this tile's edges (grass over a path): its painter and which edges. */
  fringe?: { floor: FlatPainter; params: Params; edges: Edges } | null;
}

/** A ground tile's top. The origin is the tile's center at its own level. */
export function paintTop(spec: TopSpec): Painted {
  const [n, e, s, w] = spec.corners;
  const { ctx, out } = surface(68, 54, 34, 34);
  const ox = out.ox;
  const oy = out.oy;
  const flat = surface(64, 64, 0, 0);
  const r = rng(spec.seed);
  spec.floor(flat.ctx, spec.floorParams, r, spec.edges);
  if (spec.fringe) fringe(flat.ctx, spec.fringe, r);
  // Corners on screen, pushed out from the middle by a hair so neighbors overlap (no seams).
  const grow = 0.7;
  const dst = (dx: number, dy: number, raise: number): Pt => {
    const l = Math.hypot(dx, dy) || 1;
    return [ox + dx + (dx / l) * grow, oy + dy - raise * 16 + (dy / l) * grow * 0.5];
  };
  const N = dst(0, -16, n);
  const E = dst(32, 0, e);
  const Sx = dst(0, 16, s);
  const W = dst(-32, 0, w);
  const src = { N: [0, 0] as Pt, E: [64, 0] as Pt, S: [64, 64] as Pt, W: [0, 64] as Pt };
  const world = { N: [0, 0, n], E: [1, 0, e], S: [1, 1, s], W: [0, 1, w] } as Record<string, [number, number, number]>;
  const scr = { N, E, S: Sx, W } as Record<string, Pt>;
  const tris: ['N' | 'E' | 'S' | 'W', 'N' | 'E' | 'S' | 'W', 'N' | 'E' | 'S' | 'W'][] =
    spec.split === 'ns'
      ? [
          ['N', 'E', 'S'],
          ['N', 'S', 'W'],
        ]
      : [
          ['N', 'E', 'W'],
          ['E', 'S', 'W'],
        ];
  for (const t of tris) {
    const m = affine([src[t[0]], src[t[1]], src[t[2]]], [scr[t[0]]!, scr[t[1]]!, scr[t[2]]!]);
    ctx.save();
    ctx.beginPath();
    // The clip is grown by half a pixel too, so the two triangles meet without a hairline.
    const cx = (scr[t[0]]![0] + scr[t[1]]![0] + scr[t[2]]![0]) / 3;
    const cy = (scr[t[0]]![1] + scr[t[1]]![1] + scr[t[2]]![1]) / 3;
    t.forEach((k, i) => {
      const [x, y] = scr[k]!;
      const dx = x - cx;
      const dy = y - cy;
      const l = Math.hypot(dx, dy) || 1;
      const px = x + (dx / l) * 0.6;
      const py = y + (dy / l) * 0.6;
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.closePath();
    ctx.clip();
    ctx.save();
    ctx.transform(...m);
    ctx.drawImage(flat.out.canvas, 0, 0, 64 * S, 64 * S, 0, 0, 64, 64);
    ctx.restore();
    if (n || e || s || w) {
      const k = slopeShade([world[t[0]]!, world[t[1]]!, world[t[2]]!]);
      if (Math.abs(k) > 0.01) {
        ctx.fillStyle = k > 0 ? rgba('#fff6dc', k) : rgba('#10142a', -k);
        ctx.fillRect(0, 0, 68, 54);
      }
    }
    ctx.restore();
  }
  flat.out.canvas.width = flat.out.canvas.height = 0;
  return out;
}

export interface SkirtSpec {
  side: SidePainter;
  sideParams: Params;
  /** 'L': the face toward +y (lower left on screen), from the west corner to the south corner; 'R': toward +x, south to east. */
  face: 'L' | 'R';
  /** Rise of the top edge from its start to its end, in levels (-1, 0 or 1). */
  tilt: number;
  /** How far it drops at its start and its end, in levels. */
  d0: number;
  d1: number;
  seed: number;
}

/** The face of ground dropping toward the viewer. The origin is the face's start corner at its top. */
export function paintSkirt(spec: SkirtSpec): Painted {
  const ex = 32;
  const ey = spec.face === 'L' ? 16 : -16;
  const t1 = -spec.tilt * 16;
  const pts: Pt[] = [
    [0, 0],
    [ex, ey + t1],
    [ex, ey + t1 + spec.d1 * 16],
    [0, spec.d0 * 16],
  ];
  const ys = pts.map((p) => p[1]);
  const top = Math.min(...ys) - 2;
  const bottom = Math.max(...ys) + 2;
  const { ctx, out } = surface(ex + 4, bottom - top, 2, -top);
  const ox = out.ox;
  const oy = out.oy;
  const r = rng(spec.seed);
  // Plane coordinates: u along the edge (0..64), v down.
  const m: [number, number, number, number, number, number] = [0.5, spec.face === 'L' ? 0.25 : -0.25, 0, 1, ox, oy];
  const vTop0 = 0;
  const vTop1 = t1;
  const vBot0 = spec.d0 * 16;
  const vBot1 = t1 + spec.d1 * 16;
  const vMin = Math.min(vTop0, vTop1);
  const h = Math.max(vBot0, vBot1) - vMin;
  ctx.save();
  ctx.transform(...m);
  ctx.beginPath();
  ctx.moveTo(-0.5, vTop0 - 0.6);
  ctx.lineTo(64.5, vTop1 - 0.6);
  ctx.lineTo(64.5, vBot1 + 0.6);
  ctx.lineTo(-0.5, vBot0 + 0.6);
  ctx.closePath();
  ctx.clip();
  ctx.translate(0, vMin);
  spec.side(ctx, spec.sideParams, r, Math.max(2, h));
  ctx.translate(0, -vMin);
  // Shade only what was painted (a bridge's side is open between its posts).
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = rgba('#000000', spec.face === 'L' ? 0.2 : 0.38);
  ctx.fillRect(-1, vMin - 2, 66, h + 4);
  // Soft dark where it meets the ground below.
  const g = ctx.createLinearGradient(0, Math.max(vBot0, vBot1) - 10, 0, Math.max(vBot0, vBot1));
  g.addColorStop(0, rgba('#000000', 0));
  g.addColorStop(1, rgba('#000000', 0.22));
  ctx.fillStyle = g;
  ctx.fillRect(-1, vMin - 2, 66, h + 4);
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
  // A thin rim where the top turns over.
  edge(ctx, [ox, oy], [ox + ex, oy + ey + t1]);
  return out;
}

function edge(ctx: Ctx, a: Pt, b: Pt): void {
  ctx.strokeStyle = rgba(INK, 0.35);
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();
}

/** Grass creeping in over the edges of a path or a yard: the neighbor's own painting inside a ragged band. */
function fringe(ctx: Ctx, f: NonNullable<TopSpec['fringe']>, r: () => number): void {
  const band = (pt: (t: number, d: number) => Pt) => {
    ctx.save();
    ctx.beginPath();
    const n = 10;
    ctx.moveTo(...pt(-0.05, -2));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const d = 5 + r() * 9 + Math.sin(t * 9 + r() * 6) * 2;
      ctx.lineTo(...pt(t, d));
    }
    ctx.lineTo(...pt(1.05, -2));
    ctx.closePath();
    ctx.clip();
    f.floor(ctx, f.params, r, { n: false, s: false, w: false, e: false });
    ctx.restore();
    // A darker line of tufts along the band's edge.
    ctx.fillStyle = rgba('#2e4a1c', 0.25);
    for (let i = 0; i < 14; i++) {
      const [x, y] = pt(r(), 4 + r() * 8);
      ctx.fillRect(x, y, 1.6, 1.2);
    }
  };
  if (f.edges.n) band((t, d) => [t * 64, d]);
  if (f.edges.s) band((t, d) => [t * 64, 64 - d]);
  if (f.edges.w) band((t, d) => [d, t * 64]);
  if (f.edges.e) band((t, d) => [64 - d, t * 64]);
}
