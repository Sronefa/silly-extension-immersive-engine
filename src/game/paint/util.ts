import { PX_PER_M, TILE_H, TILE_W } from '../iso';

/** Painted art is drawn at twice the world size, so it stays sharp on phone screens. */
export const S = 2;

/** A painted image and its ground point (origin) in world pixels inside it. */
export interface Painted {
  canvas: HTMLCanvasElement;
  ox: number;
  oy: number;
  /** Named points (world px from the origin) the renderer needs, such as where a fire burns. */
  anchors?: Record<string, { x: number; y: number }>;
  /** Canvas pixels per world pixel, when not S (big buildings are painted a little smaller). */
  scale?: number;
  /** For big paintings cut into strips 32 px wide (buildings): where the paint starts in each strip, from strip k0. */
  columns?: { k0: number; tops: number[] };
}

export type Ctx = CanvasRenderingContext2D;

export function surface(w: number, h: number, ox: number, oy: number, scale = S): { ctx: Ctx; out: Painted } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  return { ctx, out: scale === S ? { canvas, ox, oy } : { canvas, ox, oy, scale } };
}

/** Small seeded random source, so the same tile paints the same way every time. */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function parse(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function fmt(r: number, g: number, b: number, a = 1): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  if (a < 1) return `rgba(${c(r)},${c(g)},${c(b)},${a})`;
  // Hex, so a mixed color can be mixed again.
  return `#${((1 << 24) | (c(r) << 16) | (c(g) << 8) | c(b)).toString(16).slice(1)}`;
}

/** Mix two colors (t = 0 gives a). */
export function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = parse(a);
  const [r2, g2, b2] = parse(b);
  return fmt(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/** Lighten (amt > 0) or darken (amt < 0) a color. */
export function shade(hex: string, amt: number): string {
  return amt >= 0 ? mix(hex, '#ffffff', amt) : mix(hex, '#000000', -amt);
}

export function rgba(hex: string, a: number): string {
  const [r, g, b] = parse(hex);
  return fmt(r, g, b, a);
}

/** Jitter a color's brightness a little, for hand-painted variation. */
export function jitter(hex: string, r: () => number, amt = 0.08): string {
  return shade(hex, (r() - 0.5) * 2 * amt);
}

export function str(params: Record<string, unknown>, key: string, fallback: string): string {
  const v = params[key];
  return typeof v === 'string' ? v : fallback;
}

export const INK = '#24160e';

/** Ground point (meters relative to the origin, height in meters) to canvas coordinates. */
export function P(ox: number, oy: number, x: number, y: number, zm = 0): [number, number] {
  return [ox + ((x - y) * TILE_W) / 2, oy + ((x + y) * TILE_H) / 2 - zm * PX_PER_M];
}

export function poly(ctx: Ctx, pts: [number, number][], fill?: string | CanvasGradient, stroke?: string, lw = 1): void {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

export interface BoxColors {
  top: string;
  left?: string;
  right?: string;
}

/**
 * An iso box from (x0, y0) to (x0 + w, y0 + d) on the ground, from height z0 to z0 + h (meters), with
 * painted shading: the face toward +y (lower left) in mid tone, the face toward +x (lower right) darker.
 */
export function isoBox(ctx: Ctx, ox: number, oy: number, x0: number, y0: number, w: number, d: number, z0: number, h: number, col: BoxColors, outline = true): void {
  const x1 = x0 + w;
  const y1 = y0 + d;
  const z1 = z0 + h;
  const p = (x: number, y: number, z: number) => P(ox, oy, x, y, z);
  const left = col.left ?? shade(col.top, -0.22);
  const right = col.right ?? shade(col.top, -0.4);
  const ink = outline ? rgba(INK, 0.75) : undefined;
  if (h > 0) {
    const [lx, ly] = p(x0, y1, z1);
    const gl = ctx.createLinearGradient(lx, ly, lx, ly + h * PX_PER_M);
    gl.addColorStop(0, left);
    gl.addColorStop(1, shade(left, -0.18));
    poly(ctx, [p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0)], gl, ink, 0.8);
    const gr = ctx.createLinearGradient(lx, ly, lx, ly + h * PX_PER_M);
    gr.addColorStop(0, right);
    gr.addColorStop(1, shade(right, -0.18));
    poly(ctx, [p(x1, y1, z1), p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0)], gr, ink, 0.8);
  }
  poly(ctx, [p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)], col.top, ink, 0.8);
  if (h > 0) {
    // A soft highlight along the top's front edges.
    ctx.strokeStyle = rgba('#fff4dc', 0.22);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(...p(x0, y1, z1));
    ctx.lineTo(...p(x1, y1, z1));
    ctx.lineTo(...p(x1, y0, z1));
    ctx.stroke();
  }
}

/** Ellipse of a ground circle of radius r (meters) centered at (x, y), height z (meters). */
export function groundEllipse(ctx: Ctx, ox: number, oy: number, x: number, y: number, z: number, r: number): void {
  const [cx, cy] = P(ox, oy, x, y, z);
  ctx.beginPath();
  ctx.ellipse(cx, cy, (r * TILE_W) / Math.SQRT2, (r * TILE_H) / Math.SQRT2, 0, 0, Math.PI * 2);
}

/** Upright cylinder (barrel, stool seat, candle) with shading across its side. */
export function cylinder(ctx: Ctx, ox: number, oy: number, x: number, y: number, r: number, z0: number, h: number, color: string, bulge = 0): void {
  const [cx, cyTop] = P(ox, oy, x, y, z0 + h);
  const [, cyBot] = P(ox, oy, x, y, z0);
  const rx = (r * TILE_W) / Math.SQRT2;
  const ry = (r * TILE_H) / Math.SQRT2;
  const g = ctx.createLinearGradient(cx - rx, 0, cx + rx, 0);
  g.addColorStop(0, shade(color, -0.05));
  g.addColorStop(0.35, shade(color, 0.12));
  g.addColorStop(1, shade(color, -0.45));
  ctx.beginPath();
  ctx.moveTo(cx - rx, cyTop);
  const bx = rx * bulge;
  ctx.bezierCurveTo(cx - rx - bx, cyTop + (cyBot - cyTop) * 0.33, cx - rx - bx, cyTop + (cyBot - cyTop) * 0.66, cx - rx, cyBot);
  ctx.ellipse(cx, cyBot, rx, ry, 0, Math.PI, 0, true);
  ctx.bezierCurveTo(cx + rx + bx, cyTop + (cyBot - cyTop) * 0.66, cx + rx + bx, cyTop + (cyBot - cyTop) * 0.33, cx + rx, cyTop);
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = rgba(INK, 0.75);
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(cx, cyTop, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = shade(color, 0.08);
  ctx.fill();
  ctx.stroke();
}

/** Run `fn` with a flat drawing space mapped onto an iso plane by the given affine transform. */
export function onPlane(ctx: Ctx, m: [number, number, number, number, number, number], fn: () => void): void {
  ctx.save();
  ctx.transform(...m);
  fn();
  ctx.restore();
}

/** Radial glow, for lamp glass and embers. */
export function glow(ctx: Ctx, x: number, y: number, r: number, color: string, a = 0.8): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(color, a));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}
