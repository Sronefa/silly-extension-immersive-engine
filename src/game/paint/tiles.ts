import { LEVEL_PX, PX_PER_M } from '../iso';
import type { Ctx, Painted } from './util';
import { INK, isoBox, jitter, mix, onPlane, poly, rgba, rng, shade, str, surface } from './util';

/**
 * Floor, side and wall painters. Floors paint a flat 64 x 64 square that is then laid onto the iso
 * diamond; sides and walls paint a flat strip 64 wide and stood up on their plane. So the painters stay
 * simple to write (and to add in a mod), and the projection is done once here.
 */

export type Params = Record<string, unknown>;
/** Which sides of a floor tile touch a different floor: -y, +y, -x, +x. */
export interface Edges {
  n: boolean;
  s: boolean;
  w: boolean;
  e: boolean;
}
export type FlatPainter = (ctx: Ctx, p: Params, r: () => number, edges: Edges) => void;
export type SidePainter = (ctx: Ctx, p: Params, r: () => number, h: number) => void;
export type WallPainter = (ctx: Ctx, p: Params, r: () => number, h: number) => void;

function planks(ctx: Ctx, p: Params, r: () => number): void {
  const base = str(p, 'base', '#8a5a34');
  const dark = str(p, 'dark', '#5e3a20');
  const light = str(p, 'light', '#a8744a');
  for (let b = 0; b < 4; b++) {
    const v = b * 16;
    const seam = 10 + r() * 44;
    for (const [u0, u1] of [
      [0, seam],
      [seam, 64],
    ] as const) {
      const c = jitter(base, r, 0.09);
      const g = ctx.createLinearGradient(0, v, 0, v + 16);
      g.addColorStop(0, shade(c, 0.06));
      g.addColorStop(1, shade(c, -0.08));
      ctx.fillStyle = g;
      ctx.fillRect(u0, v, u1 - u0, 16);
      // Grain.
      ctx.strokeStyle = rgba(dark, 0.28);
      ctx.lineWidth = 0.6;
      for (let k = 0; k < 3; k++) {
        const gy = v + 3 + r() * 10;
        ctx.beginPath();
        ctx.moveTo(u0, gy);
        ctx.bezierCurveTo(u0 + (u1 - u0) * 0.3, gy + (r() - 0.5) * 3, u0 + (u1 - u0) * 0.7, gy + (r() - 0.5) * 3, u1, gy + (r() - 0.5) * 2);
        ctx.stroke();
      }
      if (r() < 0.25) {
        // A knot.
        ctx.fillStyle = rgba(dark, 0.45);
        ctx.beginPath();
        ctx.ellipse(u0 + (u1 - u0) * r(), v + 5 + r() * 6, 2.2, 1.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.fillStyle = rgba(light, 0.35);
    ctx.fillRect(0, v + 0.5, 64, 0.9);
    ctx.fillStyle = rgba(INK, 0.55);
    ctx.fillRect(0, v + 15, 64, 1.1);
    ctx.fillRect(seam - 0.5, v, 1, 16);
    ctx.fillStyle = rgba('#1a120c', 0.6);
    for (const nu of [seam + 2.5, seam - 3]) {
      ctx.beginPath();
      ctx.arc(nu, v + 4, 0.7, 0, Math.PI * 2);
      ctx.arc(nu, v + 12, 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function flagstone(ctx: Ctx, p: Params, r: () => number): void {
  const base = str(p, 'base', '#7d7a74');
  const dark = str(p, 'dark', '#4f4b47');
  const light = str(p, 'light', '#9b978f');
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, 64, 64);
  const rows = [0, 22 + r() * 6, 64];
  for (let i = 0; i < 2; i++) {
    let u = 0;
    while (u < 64) {
      const w = Math.min(64 - u, 18 + r() * 18);
      const x = u + 1.4;
      const y = rows[i]! + 1.4;
      const ww = w - 2.8;
      const hh = rows[i + 1]! - rows[i]! - 2.8;
      const g = ctx.createLinearGradient(x, y, x + ww, y + hh);
      const c = jitter(base, r, 0.1);
      g.addColorStop(0, mix(c, light, 0.35));
      g.addColorStop(1, shade(c, -0.12));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(x, y, ww, hh, 3);
      ctx.fill();
      for (let k = 0; k < 5; k++) {
        ctx.fillStyle = rgba(r() < 0.5 ? dark : light, 0.35);
        ctx.fillRect(x + r() * ww, y + r() * hh, 1, 1);
      }
      u += w;
    }
  }
}

function rug(ctx: Ctx, p: Params, r: () => number, e: Edges): void {
  const base = str(p, 'base', '#8e2f2a');
  const border = str(p, 'border', '#d9a84a');
  const inner = str(p, 'inner', '#5c1d1d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 64, 64);
  // Woven texture.
  for (let k = 0; k < 120; k++) {
    ctx.fillStyle = rgba(r() < 0.5 ? '#000000' : '#ffffff', 0.05);
    ctx.fillRect(r() * 64, r() * 64, 2, 1);
  }
  ctx.strokeStyle = inner;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(32, 10);
  ctx.lineTo(54, 32);
  ctx.lineTo(32, 54);
  ctx.lineTo(10, 32);
  ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = border;
  ctx.beginPath();
  ctx.arc(32, 32, 3, 0, Math.PI * 2);
  ctx.fill();
  const band = (x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = border;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = inner;
    ctx.fillRect(x + (w > h ? 0 : w / 2 - 0.75), y + (w > h ? h / 2 - 0.75 : 0), w > h ? w : 1.5, w > h ? 1.5 : h);
  };
  if (e.n) band(0, 2, 64, 6);
  if (e.s) band(0, 56, 64, 6);
  if (e.w) band(2, 0, 6, 64);
  if (e.e) band(56, 0, 6, 64);
  // Fringe on the short ends.
  ctx.strokeStyle = shade(border, 0.2);
  ctx.lineWidth = 0.8;
  if (e.w)
    for (let v = 1; v < 64; v += 3) {
      ctx.beginPath();
      ctx.moveTo(2, v);
      ctx.lineTo(-1.5, v + (r() - 0.5));
      ctx.stroke();
    }
  if (e.e)
    for (let v = 1; v < 64; v += 3) {
      ctx.beginPath();
      ctx.moveTo(62, v);
      ctx.lineTo(65.5, v + (r() - 0.5));
      ctx.stroke();
    }
}

function doormat(ctx: Ctx, p: Params, r: () => number, e: Edges): void {
  planks(ctx, { base: '#8a5a34', dark: '#5e3a20', light: '#a8744a' }, r);
  const base = str(p, 'base', '#b08d4f');
  const dark = str(p, 'dark', '#7d6334');
  ctx.fillStyle = rgba('#000000', 0.25);
  ctx.beginPath();
  ctx.roundRect(9, 13, 48, 40, 4);
  ctx.fill();
  ctx.fillStyle = base;
  ctx.beginPath();
  ctx.roundRect(8, 11, 48, 40, 4);
  ctx.fill();
  ctx.strokeStyle = rgba(dark, 0.7);
  ctx.lineWidth = 0.7;
  for (let k = 0; k < 70; k++) {
    const x = 10 + r() * 44;
    const y = 13 + r() * 36;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (r() - 0.5) * 3, y + 2);
    ctx.stroke();
  }
  ctx.strokeStyle = dark;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(11, 14, 42, 34, 3);
  ctx.stroke();
  void e;
}

function planksSide(ctx: Ctx, p: Params, r: () => number, h: number): void {
  const base = str(p, 'base', '#6e4528');
  const dark = str(p, 'dark', '#43281a');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 64, h);
  for (let v = 0; v < h; v += 8) {
    ctx.fillStyle = jitter(base, r, 0.08);
    ctx.fillRect(0, v, 64, 7);
    ctx.fillStyle = rgba(dark, 0.8);
    ctx.fillRect(0, v + 7, 64, 1);
  }
  ctx.fillStyle = rgba(dark, 0.9);
  ctx.fillRect(0, 0, 2.5, h);
  ctx.fillRect(61.5, 0, 2.5, h);
}

function stoneSide(ctx: Ctx, p: Params, r: () => number, h: number): void {
  const base = str(p, 'base', '#6a6660');
  const dark = str(p, 'dark', '#3e3a36');
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, 64, h);
  let row = 0;
  for (let v = 0; v < h; v += 8, row++) {
    let u = row % 2 ? -6 : 0;
    while (u < 64) {
      const w = 10 + r() * 8;
      ctx.fillStyle = jitter(base, r, 0.12);
      ctx.beginPath();
      ctx.roundRect(u + 0.8, v + 0.8, w - 1.6, 6.4, 1.5);
      ctx.fill();
      u += w;
    }
  }
}

/** The top of a staircase going down: a dark well with the first steps showing. */
function stairHole(ctx: Ctx, p: Params): void {
  const base = str(p, 'base', '#8f5f37');
  const dark = str(p, 'dark', '#2a1a10');
  const light = str(p, 'light', '#b07c4e');
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, 64, 64);
  for (let k = 0; k < 4; k++) {
    const v = 4 + k * 15;
    const g = ctx.createLinearGradient(0, v, 0, v + 11);
    g.addColorStop(0, mix(base, light, 0.3 - k * 0.08));
    g.addColorStop(1, shade(base, -0.25 - k * 0.15));
    ctx.fillStyle = g;
    ctx.globalAlpha = 1 - k * 0.22;
    ctx.fillRect(4, v, 56, 10);
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = rgba(INK, 0.7);
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 62, 62);
}

export const FLOORS: Record<string, FlatPainter> = { planks, flagstone, rug, doormat, stairHole };
export const SIDES: Record<string, SidePainter> = { planksSide, stoneSide };

function timberWall(ctx: Ctx, p: Params, r: () => number, h: number): void {
  const plaster = str(p, 'plaster', '#d8c7a3');
  const timber = str(p, 'timber', '#5b3a22');
  const wains = str(p, 'wainscot', '#7a4e2d');
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, shade(plaster, -0.12));
  g.addColorStop(1, shade(plaster, 0.02));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, h);
  for (let k = 0; k < 40; k++) {
    ctx.fillStyle = rgba(r() < 0.6 ? '#8a7656' : '#ffffff', 0.08);
    ctx.beginPath();
    ctx.arc(r() * 64, r() * h, 1 + r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  const wTop = h - 0.95 * PX_PER_M;
  // Wainscot planks.
  for (let u = 0; u < 64; u += 8) {
    ctx.fillStyle = jitter(wains, r, 0.07);
    ctx.fillRect(u, wTop, 8, h - wTop);
    ctx.fillStyle = rgba(INK, 0.5);
    ctx.fillRect(u + 7.4, wTop, 0.8, h - wTop);
  }
  ctx.fillStyle = rgba('#000000', 0.25);
  ctx.fillRect(0, h - 3, 64, 3);
  // Timber frame: top beam, rail, post, sometimes a brace.
  const beam = (x: number, y: number, w: number, hh: number) => {
    ctx.fillStyle = timber;
    ctx.fillRect(x, y, w, hh);
    ctx.fillStyle = rgba('#ffffff', 0.12);
    ctx.fillRect(x, y, w, 0.8);
    ctx.fillStyle = rgba(INK, 0.5);
    ctx.fillRect(x, y + hh - 0.8, w, 0.8);
  };
  beam(0, 0, 64, 7);
  beam(0, wTop - 4, 64, 5);
  beam(0, 0, 5, h);
  if (p.window) {
    const x0 = 16;
    const x1 = 48;
    const y0 = wTop - 62;
    const y1 = wTop - 14;
    ctx.fillStyle = timber;
    ctx.fillRect(x0 - 3, y0 - 3, x1 - x0 + 6, y1 - y0 + 6);
    const gl = ctx.createLinearGradient(0, y0, 0, y1);
    gl.addColorStop(0, '#1b2540');
    gl.addColorStop(1, '#33507a');
    ctx.fillStyle = gl;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    // The moon behind rain.
    ctx.fillStyle = rgba('#dfe9ff', 0.5);
    ctx.beginPath();
    ctx.arc(x0 + 8 + r() * 14, y0 + 10, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba('#b9d2ff', 0.35);
    ctx.lineWidth = 0.6;
    for (let k = 0; k < 14; k++) {
      const x = x0 + r() * (x1 - x0);
      const y = y0 + r() * (y1 - y0 - 8);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 1, y + 5 + r() * 5);
      ctx.stroke();
    }
    ctx.fillStyle = timber;
    ctx.fillRect((x0 + x1) / 2 - 1.2, y0, 2.4, y1 - y0);
    ctx.fillRect(x0, (y0 + y1) / 2 - 1.2, x1 - x0, 2.4);
    ctx.fillStyle = shade(timber, 0.15);
    ctx.fillRect(x0 - 5, y1 + 2, x1 - x0 + 10, 3.5);
  } else if (r() < 0.45) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(5, 7, 59, wTop - 11);
    ctx.clip();
    ctx.strokeStyle = timber;
    ctx.lineWidth = 5;
    ctx.beginPath();
    const flip = r() < 0.5;
    ctx.moveTo(flip ? 64 : 5, wTop - 4);
    ctx.lineTo(flip ? 5 : 64, 7);
    ctx.stroke();
    ctx.restore();
  }
}

function stoneWall(ctx: Ctx, p: Params, r: () => number, h: number): void {
  const base = str(p, 'base', '#8a857c');
  const dark = str(p, 'dark', '#57524b');
  const light = str(p, 'light', '#a8a297');
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, 64, h);
  let row = 0;
  for (let v = 0; v < h; row++) {
    const rh = 9 + r() * 5;
    let u = row % 2 ? -7 : 0;
    while (u < 64) {
      const w = 12 + r() * 12;
      const g = ctx.createLinearGradient(u, v, u, v + rh);
      const c = jitter(base, r, 0.12);
      g.addColorStop(0, mix(c, light, 0.3));
      g.addColorStop(1, shade(c, -0.1));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(u + 1, v + 1, w - 2, rh - 2, 3);
      ctx.fill();
      u += w;
    }
    v += rh;
  }
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, rgba('#000000', 0.25));
  g.addColorStop(1, rgba('#000000', 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, h);
}

export const WALLS: Record<string, WallPainter> = { wallTimber: timberWall, wallStone: stoneWall };

/** Transform that lays a flat 64 x 64 square onto the floor diamond whose center is (cx, cy). */
function floorPlane(cx: number, cy: number): [number, number, number, number, number, number] {
  return [0.5, 0.25, -0.5, 0.25, cx, cy - 16];
}

export interface BlockSpec {
  floor: FlatPainter;
  floorParams: Params;
  side?: SidePainter;
  sideParams: Params;
  level: number;
  edges: Edges;
  /** Draw the floor's thickness on its front sides, where the place ends (the cut-away edge). */
  edgeLeft: boolean;
  edgeRight: boolean;
  seed: number;
}

/** A floor tile: its top, and for raised tiles (or the place's front edge) its side faces. */
export function paintBlock(spec: BlockSpec): Painted {
  const top = spec.level * LEVEL_PX;
  const lip = 8;
  const h = 32 + top + lip + 2;
  const { ctx, out } = surface(66, h, 33, 17 + top);
  const cx = out.ox;
  const cy = out.oy - top;
  const r = rng(spec.seed);
  const sideL = top + (spec.edgeLeft ? lip : 0);
  const sideR = top + (spec.edgeRight ? lip : 0);
  const side = spec.side ?? SIDES.planksSide!;
  if (sideL > 0) {
    onPlane(ctx, [0.5, 0.25, 0, 1, cx - 32, cy], () => {
      ctx.beginPath();
      ctx.rect(0, 0, 64, sideL);
      ctx.clip();
      side(ctx, spec.sideParams, r, sideL);
      ctx.fillStyle = rgba('#000000', 0.22);
      ctx.fillRect(0, 0, 64, sideL);
    });
  }
  if (sideR > 0) {
    onPlane(ctx, [0.5, -0.25, 0, 1, cx, cy + 16], () => {
      ctx.beginPath();
      ctx.rect(0, 0, 64, sideR);
      ctx.clip();
      side(ctx, spec.sideParams, r, sideR);
      ctx.fillStyle = rgba('#000000', 0.42);
      ctx.fillRect(0, 0, 64, sideR);
    });
  }
  onPlane(ctx, floorPlane(cx, cy), () => {
    ctx.beginPath();
    ctx.rect(0, 0, 64, 64);
    ctx.clip();
    spec.floor(ctx, spec.floorParams, r, spec.edges);
  });
  if (top > 0) {
    poly(ctx, [
      [cx, cy - 16],
      [cx + 32, cy],
      [cx, cy + 16],
      [cx - 32, cy],
    ], undefined, rgba(INK, 0.55), 0.8);
    ctx.strokeStyle = rgba('#fff1d0', 0.25);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 32, cy);
    ctx.lineTo(cx, cy + 16);
    ctx.lineTo(cx + 32, cy);
    ctx.stroke();
  }
  return out;
}

/** A stair tile: three steps rising toward the high end. */
export function paintStairs(p: Params, level: number, down: string, seed: number): Painted {
  const top = (level + 0.5) * LEVEL_PX;
  const { ctx, out } = surface(66, 32 + top + 4, 33, 17 + top);
  const base = str(p, 'base', '#8f5f37');
  const dark = str(p, 'dark', '#5a381f');
  const light = str(p, 'light', '#b07c4e');
  const r = rng(seed);
  const lm = 0.4; // meters per level
  const low = (level - 0.5) * lm;
  const ox = out.ox;
  const oy = out.oy;
  // Solid part under the steps.
  if (low > 0) isoBox(ctx, ox, oy, -0.5, -0.5, 1, 1, 0, low, { top: shade(base, -0.1), left: shade(dark, 0.1), right: dark });
  const steps = 3;
  const along = (k: number) => {
    const a0 = -0.5 + k / steps;
    // Step k spans a third of the tile along the stair axis, rising toward the high end.
    switch (down) {
      case '-x':
        return { x0: a0, y0: -0.5, w: 1 / steps, d: 1 };
      case '+x':
        return { x0: 0.5 - (k + 1) / steps, y0: -0.5, w: 1 / steps, d: 1 };
      case '-y':
        return { x0: -0.5, y0: a0, w: 1, d: 1 / steps };
      default:
        return { x0: -0.5, y0: 0.5 - (k + 1) / steps, w: 1, d: 1 / steps };
    }
  };
  const order = [0, 1, 2].sort((a, b) => {
    const A = along(a);
    const B = along(b);
    return A.x0 + A.y0 - (B.x0 + B.y0);
  });
  for (const k of order) {
    const s = along(k);
    const h = lm * ((k + 1) / steps);
    isoBox(ctx, ox, oy, s.x0, s.y0, s.w, s.d, low, h, { top: jitter(light, r, 0.06), left: shade(base, -0.05), right: shade(dark, 0.05) });
  }
  return out;
}

/** A back wall segment, 1 m wide. `side` is which back wall: along the top row or the left column. */
export function paintWall(painter: WallPainter | null, p: Params, heightM: number, side: 'top' | 'left', seed: number, overlay?: WallPainter, overlayParams?: Params): Painted {
  const h = heightM * PX_PER_M;
  const w = 32 + 8;
  const { ctx, out } = surface(w, h + 16 + 8, side === 'top' ? 2 : w - 2, h + 6);
  const ox = out.ox;
  const oy = out.oy;
  const m: [number, number, number, number, number, number] = side === 'top' ? [0.5, 0.25, 0, 1, ox, oy - h] : [-0.5, 0.25, 0, 1, ox, oy - h];
  const r = rng(seed);
  onPlane(ctx, m, () => {
    ctx.beginPath();
    ctx.rect(0, 0, 64, h);
    ctx.clip();
    if (painter) painter(ctx, p, r, h);
    if (overlay) overlay(ctx, overlayParams ?? {}, r, h);
    if (side === 'left') {
      ctx.fillStyle = rgba('#000000', 0.1);
      ctx.fillRect(0, 0, 64, h);
    }
  });
  if (painter) {
    // Wall top: a little thickness going back.
    const t = 0.18;
    const back = side === 'top' ? [t * 32, -(t * 16)] : [-(t * 32), -(t * 16)];
    const a: [number, number] = [ox, oy - h];
    const b: [number, number] = side === 'top' ? [ox + 32, oy - h + 16] : [ox - 32, oy - h + 16];
    poly(ctx, [a, b, [b[0] + back[0]!, b[1] + back[1]!], [a[0] + back[0]!, a[1] + back[1]!]], shade(str(p, 'timber', str(p, 'dark', '#4a3020')), -0.1), rgba(INK, 0.6), 0.6);
  }
  return out;
}
