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

/** A bridge's side: the deck beam, then posts down into the water with open space between. */
function bridgeSide(ctx: Ctx, p: Params, r: () => number, h: number): void {
  const base = str(p, 'base', '#5e3e24');
  const dark = str(p, 'dark', '#36200f');
  // The river seen under the deck: darker in the shade near the beam, glints lower down.
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#16303f');
  g.addColorStop(1, '#3a6a86');
  ctx.fillStyle = g;
  ctx.fillRect(0, 9, 64, h - 9);
  for (let k = 0; k < h / 6; k++) {
    ctx.fillStyle = rgba('#cfe6f2', 0.12 + r() * 0.12);
    ctx.fillRect(r() * 60, 14 + r() * Math.max(1, h - 16), 3 + r() * 6, 0.8);
  }
  // Posts on the river bed, lit on one side, with a tide line of green near the water.
  for (const u of [6 + r() * 4, 38 + r() * 4]) {
    ctx.fillStyle = jitter(base, r, 0.08);
    ctx.fillRect(u, 9, 7, h - 9);
    ctx.fillStyle = rgba('#ffffff', 0.14);
    ctx.fillRect(u, 9, 1.6, h - 9);
    ctx.fillStyle = rgba('#000000', 0.35);
    ctx.fillRect(u + 5, 9, 2, h - 9);
    ctx.fillStyle = rgba('#4e6a2e', 0.5);
    ctx.fillRect(u, h - Math.min(h - 9, 8), 7, Math.min(h - 9, 8));
  }
  // Cross braces between the posts.
  ctx.strokeStyle = shade(base, -0.15);
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(13, 11);
  ctx.lineTo(40, Math.min(h - 2, 30));
  ctx.moveTo(40, 11);
  ctx.lineTo(13, Math.min(h - 2, 30));
  ctx.stroke();
  // The deck beam with plank ends.
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 64, 9);
  ctx.fillStyle = rgba('#ffffff', 0.12);
  ctx.fillRect(0, 0, 64, 1.2);
  for (let u = 2; u < 64; u += 6) {
    ctx.fillStyle = rgba(dark, 0.6);
    ctx.fillRect(u, 1.5, 0.8, 5.5);
  }
  ctx.fillStyle = rgba(dark, 0.9);
  ctx.fillRect(0, 8, 64, 1.5);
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


/** A dry-stone retaining wall under a terrace: unmortared stones of all sizes, a turf cap. */
function terraceSide(ctx: Ctx, p: Params, r: () => number, h: number): void {
  const base = str(p, 'base', '#8a8378');
  const top = str(p, 'top', '#5f8a3a');
  ctx.fillStyle = shade(base, -0.55);
  ctx.fillRect(0, 0, 64, h);
  for (let v = 3; v < h; ) {
    const rh = 5 + r() * 4;
    let u = -r() * 8;
    while (u < 64) {
      const w = 6 + r() * 12;
      ctx.fillStyle = jitter(base, r, 0.16);
      ctx.beginPath();
      ctx.roundRect(u + 0.7, v + 0.6, w - 1.4, rh - 1.2, 2.2);
      ctx.fill();
      ctx.fillStyle = rgba('#ffffff', 0.12);
      ctx.fillRect(u + 1.5, v + 0.8, w - 3, 1.1);
      u += w;
    }
    v += rh;
  }
  // Moss in the joints near the bottom, the turf cap hanging over the top.
  for (let k = 0; k < h / 6; k++) {
    ctx.fillStyle = rgba('#4e6a2e', 0.35);
    ctx.fillRect(r() * 62, h - r() * Math.min(h, 14), 2 + r() * 3, 1.4);
  }
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, 64, Math.min(4, h));
  for (let x = 0; x < 64; x += 3 + r() * 4) {
    ctx.fillRect(x, 3, 1.4, 1.5 + r() * 3);
  }
}

/** A tall earth bank: a turf lip with roots, then layered rock with cracks and clinging tufts. */
function cliffSide(ctx: Ctx, p: Params, r: () => number, h: number): void {
  const soil = str(p, 'base', '#6e5034');
  const rock = str(p, 'rock', '#7d776e');
  const top = str(p, 'top', '#5f8a3a');
  const lip = Math.min(h, 9 + r() * 5);
  speckle(ctx, r, soil, shade(soil, 0.15), shade(soil, -0.25), Math.ceil(lip * 3), 2);
  for (let v = lip; v < h; ) {
    const band = 6 + r() * 9;
    ctx.fillStyle = jitter(rock, r, 0.1);
    ctx.fillRect(0, v, 64, band);
    ctx.fillStyle = rgba('#ffffff', 0.1);
    ctx.fillRect(0, v, 64, 1.2);
    ctx.fillStyle = rgba(INK, 0.3);
    ctx.fillRect(0, v + band - 1.2, 64, 1.2);
    v += band;
  }
  ctx.strokeStyle = rgba(INK, 0.35);
  ctx.lineWidth = 1;
  for (let k = 0; k < 2 + h / 30; k++) {
    let x = r() * 64;
    let y = lip + r() * Math.max(1, h - lip - 8);
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 3; s++) ctx.lineTo((x += (r() - 0.5) * 6), (y += 3 + r() * 4));
    ctx.stroke();
  }
  // Roots under the turf and tufts in the ledges.
  ctx.strokeStyle = rgba(shade(soil, -0.4), 0.8);
  for (let k = 0; k < 4; k++) {
    const x = r() * 64;
    ctx.beginPath();
    ctx.moveTo(x, lip - 2);
    ctx.quadraticCurveTo(x + 3, lip + 3, x + (r() - 0.5) * 6, lip + 5 + r() * 6);
    ctx.stroke();
  }
  for (let k = 0; k < h / 18; k++) {
    ctx.fillStyle = jitter('#5a7a34', r, 0.15);
    const x = r() * 60;
    const y = lip + r() * Math.max(1, h - lip);
    ctx.beginPath();
    ctx.ellipse(x, y, 2.5 + r() * 2, 1.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, 64, Math.min(4, h));
}

/** Water pouring over a step in a river: streaks of white over blue, foam where it lands. */
function fallsSide(ctx: Ctx, _p: Params, r: () => number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#5a8aa6');
  g.addColorStop(1, '#a8cadc');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, h);
  for (let k = 0; k < 22; k++) {
    const x = r() * 64;
    ctx.fillStyle = rgba('#ffffff', 0.25 + r() * 0.4);
    ctx.fillRect(x, r() * 3, 0.8 + r() * 1.4, h * (0.5 + r() * 0.5));
  }
  ctx.fillStyle = rgba('#ffffff', 0.55);
  ctx.fillRect(0, 0, 64, 1.6);
  for (let k = 0; k < 14; k++) {
    ctx.fillStyle = rgba('#ffffff', 0.5 + r() * 0.4);
    ctx.beginPath();
    ctx.ellipse(r() * 64, h - 1 - r() * 3, 2 + r() * 3, 1.2 + r(), 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** The side of a stone bridge over water: coursed stone with an arch, the river seen under it. */
function archSide(ctx: Ctx, p: Params, r: () => number, h: number): void {
  stoneSide(ctx, p, r, h);
  const ry = Math.max(4, Math.min(h - 8, 30));
  const g = ctx.createLinearGradient(0, h - ry, 0, h);
  g.addColorStop(0, '#0e1a22');
  g.addColorStop(1, '#2e5a74');
  // The voussoir ring, then the dark under the arch.
  ctx.fillStyle = shade(str(p, 'base', '#6a6660'), 0.12);
  ctx.beginPath();
  ctx.ellipse(32, h, 27, ry + 3, 0, Math.PI, 0);
  ctx.fill();
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(32, h, 23, ry, 0, Math.PI, 0);
  ctx.fill();
  ctx.strokeStyle = rgba(INK, 0.5);
  ctx.lineWidth = 0.8;
  for (let k = 1; k < 9; k++) {
    const a = Math.PI + (k / 9) * Math.PI;
    ctx.beginPath();
    ctx.moveTo(32 + Math.cos(a) * 23, h + Math.sin(a) * ry);
    ctx.lineTo(32 + Math.cos(a) * 27, h + Math.sin(a) * (ry + 3));
    ctx.stroke();
  }
  ctx.fillStyle = rgba('#cfe6f2', 0.25);
  for (let k = 0; k < 4; k++) ctx.fillRect(14 + r() * 30, h - 2 - r() * 6, 4 + r() * 5, 0.8);
}

export const SIDES: Record<string, SidePainter> = { planksSide, bridgeSide, stoneSide, earthSide, rockSide, plasterSide, terraceSide, cliffSide, fallsSide, archSide };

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

/* ---------- outdoors (G5) ---------- */

/** Speckles of a few shades over a base: grass, sand, snow and dirt all start like this. */
function speckle(ctx: Ctx, r: () => number, base: string, light: string, dark: string, n: number, size = 1.6): void {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 64, 64);
  for (let k = 0; k < n; k++) {
    ctx.fillStyle = rgba(r() < 0.5 ? light : dark, 0.25 + r() * 0.3);
    ctx.fillRect(r() * 64, r() * 64, size * (0.6 + r()), size * (0.6 + r()));
  }
}

function grass(ctx: Ctx, p: Params, r: () => number): void {
  const base = str(p, 'base', '#5f8a3a');
  const light = str(p, 'light', '#86b04e');
  const dark = str(p, 'dark', '#3e6526');
  speckle(ctx, r, base, light, dark, 160);
  ctx.strokeStyle = rgba(light, 0.6);
  ctx.lineWidth = 0.8;
  for (let k = 0; k < 26; k++) {
    const x = r() * 64;
    const y = r() * 64;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (r() - 0.5) * 3, y - 2 - r() * 3);
    ctx.stroke();
  }
  if (r() < 0.3) {
    ctx.fillStyle = pick2(r, ['#f2e27a', '#ffffff', '#d98ad0']);
    for (let k = 0; k < 3; k++) ctx.fillRect(r() * 60, r() * 60, 2, 2);
  }
}

function pick2(r: () => number, xs: string[]): string {
  return xs[Math.floor(r() * xs.length)]!;
}

function dirt(ctx: Ctx, p: Params, r: () => number): void {
  const base = str(p, 'base', '#8a6a44');
  speckle(ctx, r, base, shade(base, 0.18), shade(base, -0.25), 140, 1.4);
  // Trodden patches, darker and lighter, that run on across tiles without lines.
  for (let k = 0; k < 5; k++) {
    ctx.fillStyle = rgba(r() < 0.5 ? shade(base, -0.22) : shade(base, 0.14), 0.18 + r() * 0.12);
    ctx.beginPath();
    ctx.ellipse(r() * 64, r() * 64, 8 + r() * 14, 5 + r() * 8, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let k = 0; k < 6; k++) {
    ctx.fillStyle = rgba('#b8b0a0', 0.8);
    ctx.beginPath();
    ctx.ellipse(r() * 64, r() * 64, 1.4, 1, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function cobble(ctx: Ctx, p: Params, r: () => number): void {
  const base = str(p, 'base', '#8b867c');
  const dark = str(p, 'dark', '#4d4a45');
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 10) {
    for (let x = (y / 10) % 2 ? -5 : 0; x < 64; x += 10) {
      ctx.fillStyle = jitter(base, r, 0.12);
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, 8.4, 8.4, 3);
      ctx.fill();
    }
  }
}

function sand(ctx: Ctx, p: Params, r: () => number): void {
  const base = str(p, 'base', '#d8c08a');
  speckle(ctx, r, base, shade(base, 0.15), shade(base, -0.15), 120, 1.2);
  ctx.strokeStyle = rgba(shade(base, -0.2), 0.3);
  ctx.lineWidth = 0.8;
  for (let k = 0; k < 4; k++) {
    const y = 8 + k * 15 + r() * 4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(20, y - 3, 40, y + 3, 64, y);
    ctx.stroke();
  }
}

function snow(ctx: Ctx, p: Params, r: () => number): void {
  const base = str(p, 'base', '#e8eef4');
  speckle(ctx, r, base, '#ffffff', '#b8c4d4', 90, 2);
}

function mud(ctx: Ctx, p: Params, r: () => number): void {
  const base = str(p, 'base', '#5a4630');
  speckle(ctx, r, base, shade(base, 0.2), shade(base, -0.3), 120, 2);
  ctx.fillStyle = rgba('#7a8a9a', 0.3);
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    ctx.ellipse(r() * 64, r() * 64, 6 + r() * 5, 3 + r() * 2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function field(ctx: Ctx, p: Params, r: () => number): void {
  const soil = str(p, 'soil', '#6e5034');
  const crop = str(p, 'crop', '#b8a040');
  if (str(p, 'kind', 'rows') === 'fallow') {
    // Ploughed and resting: furrows of turned earth, a few weeds.
    ctx.fillStyle = soil;
    ctx.fillRect(0, 0, 64, 64);
    for (let x = 0; x < 64; x += 6) {
      ctx.fillStyle = shade(soil, -0.18);
      ctx.fillRect(x, 0, 2, 64);
      ctx.fillStyle = shade(soil, 0.1);
      ctx.fillRect(x + 3, 0, 1.5, 64);
    }
    ctx.fillStyle = rgba('#5a7a34', 0.8);
    for (let k = 0; k < 6; k++) ctx.fillRect(r() * 62, r() * 62, 2, 2);
    return;
  }
  if (str(p, 'kind', 'rows') === 'heads') {
    // Cabbages and greens: rows of round heads on dark soil.
    ctx.fillStyle = soil;
    ctx.fillRect(0, 0, 64, 64);
    for (let x = 5; x < 64; x += 10) {
      for (let y = 4; y < 64; y += 9) {
        ctx.fillStyle = jitter(crop, r, 0.12);
        ctx.beginPath();
        ctx.arc(x + (r() - 0.5) * 2, y, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rgba(shade(crop, 0.3), 0.8);
        ctx.fillRect(x - 1, y - 2, 2, 2);
      }
    }
    return;
  }
  ctx.fillStyle = soil;
  ctx.fillRect(0, 0, 64, 64);
  for (let x = 4; x < 64; x += 8) {
    ctx.strokeStyle = jitter(crop, r, 0.1);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 64);
    ctx.stroke();
    ctx.fillStyle = rgba(shade(crop, 0.25), 0.7);
    for (let y = 2; y < 64; y += 5) ctx.fillRect(x - 1 + (r() - 0.5) * 2, y, 2, 2);
  }
}

function water(ctx: Ctx, p: Params, r: () => number): void {
  const base = str(p, 'base', '#2f5f86');
  const light = str(p, 'light', '#7fb0d0');
  const g = ctx.createLinearGradient(0, 0, 64, 64);
  g.addColorStop(0, shade(base, 0.08));
  g.addColorStop(1, shade(base, -0.1));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = rgba(light, 0.55);
  ctx.lineWidth = 1;
  for (let k = 0; k < 5; k++) {
    const x = r() * 54;
    const y = r() * 60;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 5, y - 2, x + 10, y);
    ctx.stroke();
  }
  if (p.shallow) {
    ctx.fillStyle = rgba('#b8a070', 0.35);
    for (let k = 0; k < 8; k++) ctx.fillRect(r() * 64, r() * 64, 3, 2);
  }
}

function roof(ctx: Ctx, p: Params, r: () => number): void {
  const base = str(p, 'base', '#a8884a');
  const dark = str(p, 'dark', '#6e5428');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = rgba(dark, 0.6);
  ctx.lineWidth = 0.8;
  for (let k = 0; k < 60; k++) {
    const x = r() * 64;
    const y = r() * 64;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 1, y + 6);
    ctx.stroke();
  }
  for (const y of [16, 32, 48]) {
    ctx.fillStyle = rgba(dark, 0.5);
    ctx.fillRect(0, y, 64, 1.4);
  }
}

function earthSide(ctx: Ctx, p: Params, r: () => number, h: number): void {
  const base = str(p, 'base', '#6e5034');
  const top = str(p, 'top', '#5f8a3a');
  speckle(ctx, r, base, shade(base, 0.15), shade(base, -0.25), Math.ceil(h * 2), 2);
  // The turf hangs over the bank in a ragged fringe, with a shadow under it.
  const fringe = Math.min(h, 4);
  ctx.fillStyle = rgba(INK, 0.22);
  ctx.fillRect(0, fringe, 64, Math.min(3, h - fringe));
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, 64, fringe);
  for (let x = 0; x < 64; x += 1.5 + r() * 2.5) {
    const len = Math.min(h, fringe + 1 + r() * (h > 12 ? 7 : 3));
    ctx.fillStyle = jitter(top, r, 0.12);
    ctx.beginPath();
    ctx.moveTo(x - 1.2, 0);
    ctx.lineTo(x + 1.2, 0);
    ctx.lineTo(x + (r() - 0.5) * 1.5, len);
    ctx.fill();
  }
}

function rockSide(ctx: Ctx, p: Params, r: () => number, h: number): void {
  stoneWall(ctx, { base: str(p, 'base', '#7d7a74'), dark: str(p, 'dark', '#4f4b47'), light: '#a09a90' }, r, h);
}

/** A house wall seen from outside: plaster in timber framing, and a small window now and then. */
function plasterSide(ctx: Ctx, p: Params, r: () => number, h: number): void {
  const plaster = str(p, 'plaster', '#dccba6');
  const timber = str(p, 'timber', '#5b3a22');
  ctx.fillStyle = plaster;
  ctx.fillRect(0, 0, 64, h);
  ctx.fillStyle = timber;
  ctx.fillRect(0, 0, 64, 4);
  ctx.fillRect(0, h - 6, 64, 6);
  ctx.fillRect(0, 0, 3, h);
  if (h > 60 && r() < 0.5) {
    const wy = h * 0.35;
    ctx.fillStyle = '#2a3346';
    ctx.fillRect(22, wy, 20, 18);
    ctx.fillStyle = timber;
    ctx.fillRect(21, wy - 2, 22, 2);
    ctx.fillRect(21, wy + 18, 22, 3);
    ctx.fillRect(31, wy, 2, 18);
  } else {
    ctx.strokeStyle = timber;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(6, h - 6);
    ctx.lineTo(60, 6);
    ctx.stroke();
  }
}

/** A kitchen garden: dark soil in rows of cabbages, leeks and beans. */
function garden(ctx: Ctx, p: Params, r: () => number): void {
  const soil = str(p, 'soil', '#5a4028');
  speckle(ctx, r, soil, shade(soil, 0.18), shade(soil, -0.25), 90, 1.6);
  const greens = ['#4e7a32', '#6a9a3e', '#3e6a3a', '#7aa04a'];
  for (let y = 6; y < 64; y += 13) {
    const g = greens[Math.floor(r() * greens.length)]!;
    for (let x = 5; x < 64; x += 9) {
      ctx.fillStyle = jitter(g, r, 0.1);
      ctx.beginPath();
      ctx.arc(x + (r() - 0.5) * 2, y + (r() - 0.5) * 2, 3.2 + r() * 1.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgba('#ffffff', 0.15);
      ctx.beginPath();
      ctx.arc(x - 1, y - 1, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Nothing: a building's footprint (the building is painted over it). */
function none(): void {}

export const FLOORS: Record<string, FlatPainter> = { planks, flagstone, rug, doormat, stairHole, grass, dirt, cobble, sand, snow, mud, field, water, roof, garden, none };
/** Floors that draw their own borders from the edge mask (others get one painting per variant). */
export const EDGE_FLOORS = new Set(['rug', 'doormat']);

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
