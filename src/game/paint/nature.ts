import { PX_PER_M } from '../iso';
import type { Params } from './tiles';
import type { Ctx, Painted } from './util';
import { INK, P, cylinder, groundEllipse, jitter, rgba, rng, shade, str, surface } from './util';

/**
 * Wild things: broadleaf trees with a real crown (branches, clumped leaves lit from the upper left), birches,
 * willows by the water, palms, dead trees, and the small life of open ground (grass tufts, ferns, fallen logs,
 * stumps, mushrooms). Same conventions as props.ts.
 */

type PropPainter = (p: Params, seed: number) => Painted;

function standing(w: number, up: number, down = 26) {
  return surface(w, up + down, w / 2, up);
}

function shadow(ctx: Ctx, ox: number, oy: number, r: number, a = 0.28) {
  groundEllipse(ctx, ox, oy, 0, 0, 0, r);
  ctx.fillStyle = rgba('#000000', a);
  ctx.fill();
}

/** A clumped crown: dark underside, mid clumps, lit clumps toward the upper left, a few sky holes. */
function crown(ctx: Ctx, cx: number, cy: number, rx: number, ry: number, leaf: string, r: () => number, n = 26): void {
  const blobs: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 0.78;
    blobs.push([cx + Math.cos(a) * rx * d, cy + Math.sin(a) * ry * d, Math.min(rx, ry) * (0.3 + r() * 0.2)]);
  }
  // Underside and outline.
  ctx.fillStyle = shade(leaf, -0.38);
  for (const [x, y, s] of blobs) {
    ctx.beginPath();
    ctx.arc(x + 2, y + 3, s * 1.05, 0, Math.PI * 2);
    ctx.fill();
  }
  // Clumps from the back (top) to the front, lit by how far up and left they sit.
  blobs.sort((a, b) => a[1] - b[1]);
  for (const [x, y, s] of blobs) {
    const lit = (cx - x) / rx * 0.5 + (cy - y) / ry * 0.7;
    ctx.fillStyle = jitter(shade(leaf, lit * 0.2 - 0.04), r, 0.05);
    ctx.beginPath();
    ctx.arc(x, y, s, 0, Math.PI * 2);
    ctx.fill();
    // Each clump's own highlight.
    ctx.fillStyle = rgba(shade(leaf, 0.35), 0.35 + Math.max(0, lit) * 0.3);
    ctx.beginPath();
    ctx.arc(x - s * 0.3, y - s * 0.35, s * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }
  // Leaf speckle.
  for (let i = 0; i < n * 6; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 0.9;
    ctx.fillStyle = rgba(r() < 0.5 ? shade(leaf, 0.3) : shade(leaf, -0.3), 0.5);
    ctx.fillRect(cx + Math.cos(a) * rx * d, cy + Math.sin(a) * ry * d, 1.4, 1.4);
  }
}

function branch(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, w: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo((x0 + x1) / 2 + (y1 - y0) * 0.15, (y0 + y1) / 2, x1, y1);
  ctx.stroke();
}

const treeOak: PropPainter = (p, seed) => {
  const r = rng(seed);
  const h = 4.4 + r() * 1.6;
  const { ctx, out } = standing(170, h * PX_PER_M + 24, 34);
  const { ox, oy } = out;
  const bark = str(p, 'bark', '#5a4030');
  const leaf = jitter(str(p, 'leaf', '#4f7a3a'), r, 0.08);
  shadow(ctx, ox, oy, 1.1, 0.3);
  // Roots flare, a short trunk, and boughs into the crown.
  cylinder(ctx, ox, oy, 0, 0, 0.2, 0, h * 0.42, bark, 0.15);
  const [tx, ty] = P(ox, oy, 0, 0, h * 0.42);
  const [cx, cy] = P(ox, oy, 0, 0, h * 0.7);
  branch(ctx, tx, ty, cx - 30, cy + 4, 4, shade(bark, -0.05));
  branch(ctx, tx, ty, cx + 26, cy + 10, 4, shade(bark, -0.12));
  branch(ctx, tx, ty + 4, cx + 4, cy - 14, 3.5, bark);
  crown(ctx, cx, cy - 4, 62 + r() * 12, 50 + r() * 10, leaf, r, 30);
  // Bark lines.
  ctx.strokeStyle = rgba(INK, 0.3);
  ctx.lineWidth = 0.6;
  for (let i = 0; i < 4; i++) {
    const x = ox - 6 + r() * 12;
    ctx.beginPath();
    ctx.moveTo(x, oy - 4);
    ctx.lineTo(x + (r() - 0.5) * 3, ty + 8);
    ctx.stroke();
  }
  return out;
};

const treeBirch: PropPainter = (p, seed) => {
  const r = rng(seed);
  const h = 5 + r() * 1.5;
  const { ctx, out } = standing(110, h * PX_PER_M + 16, 26);
  const { ox, oy } = out;
  const leaf = jitter(str(p, 'leaf', '#7aa04a'), r, 0.08);
  shadow(ctx, ox, oy, 0.6, 0.25);
  cylinder(ctx, ox, oy, 0, 0, 0.09, 0, h * 0.75, '#e8e4da');
  // Black marks on the white bark.
  ctx.fillStyle = '#2a2826';
  for (let i = 0; i < 10; i++) {
    const [, y] = P(ox, oy, 0, 0, r() * h * 0.7);
    ctx.fillRect(ox - 4 + r() * 5, y, 2 + r() * 3, 1.2);
  }
  const [cx, cy] = P(ox, oy, 0, 0, h * 0.75);
  crown(ctx, cx, cy, 30 + r() * 6, 46 + r() * 8, leaf, r, 18);
  return out;
};

const treeWillow: PropPainter = (p, seed) => {
  const r = rng(seed);
  const h = 4.5 + r();
  const { ctx, out } = standing(170, h * PX_PER_M + 16, 30);
  const { ox, oy } = out;
  const leaf = jitter(str(p, 'leaf', '#8aa84e'), r, 0.06);
  shadow(ctx, ox, oy, 1.1, 0.28);
  cylinder(ctx, ox, oy, 0, 0, 0.2, 0, h * 0.5, '#5a4a36', 0.2);
  const [cx, cy] = P(ox, oy, 0, 0, h * 0.85);
  crown(ctx, cx, cy, 60, 30, leaf, r, 18);
  // Hanging curtains of leaves.
  for (let i = 0; i < 60; i++) {
    const a = (r() - 0.5) * Math.PI * 1.1;
    const x = cx + Math.sin(a) * 66 * (0.4 + r() * 0.6);
    const y0 = cy - 6 + Math.abs(Math.sin(a)) * 10;
    const len = 50 + r() * 60;
    ctx.strokeStyle = rgba(r() < 0.5 ? shade(leaf, 0.15) : shade(leaf, -0.2), 0.8);
    ctx.lineWidth = 2 + r() * 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.quadraticCurveTo(x + (r() - 0.5) * 8, y0 + len * 0.5, x + (r() - 0.5) * 6, y0 + len);
    ctx.stroke();
  }
  return out;
};

const treeDead: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const h = 3.5 + r() * 1.5;
  const { ctx, out } = standing(120, h * PX_PER_M + 10, 24);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.4, 0.2);
  const bark = '#5e544a';
  cylinder(ctx, ox, oy, 0, 0, 0.13, 0, h * 0.6, bark);
  const grow = (x: number, y: number, a: number, len: number, w: number, depth: number) => {
    const x1 = x + Math.cos(a) * len;
    const y1 = y + Math.sin(a) * len;
    branch(ctx, x, y, x1, y1, w, shade(bark, -depth * 0.05));
    if (depth < 3) for (const da of [-0.5, 0.45]) grow(x1, y1, a + da + (r() - 0.5) * 0.3, len * 0.65, w * 0.6, depth + 1);
  };
  const [tx, ty] = P(ox, oy, 0, 0, h * 0.6);
  grow(tx, ty, -Math.PI / 2 - 0.4, 34, 4, 0);
  grow(tx, ty + 6, -Math.PI / 2 + 0.5, 30, 3.5, 0);
  return out;
};

const treePalm: PropPainter = (p, seed) => {
  const r = rng(seed);
  const h = 5.5 + r() * 1.5;
  const { ctx, out } = standing(150, h * PX_PER_M + 20, 26);
  const { ox, oy } = out;
  const leaf = jitter(str(p, 'leaf', '#4f8a3a'), r, 0.06);
  shadow(ctx, ox, oy, 0.9, 0.22);
  // A leaning, ringed trunk.
  const lean = (r() - 0.5) * 30;
  const [, top] = P(ox, oy, 0, 0, h);
  ctx.strokeStyle = '#8a7050';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(ox, oy - 2);
  ctx.quadraticCurveTo(ox + lean * 0.2, (oy + top) / 2, ox + lean, top);
  ctx.stroke();
  ctx.strokeStyle = rgba('#4a3a28', 0.6);
  ctx.lineWidth = 1;
  for (let t = 0.05; t < 1; t += 0.07) {
    const x = ox + lean * t * t;
    const y = oy - 2 + (top - oy + 2) * t;
    ctx.beginPath();
    ctx.moveTo(x - 3.5, y);
    ctx.lineTo(x + 3.5, y + 1);
    ctx.stroke();
  }
  // Fronds.
  const fx = ox + lean;
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + r() * 0.3;
    const len = 50 + r() * 16;
    const ex = fx + Math.cos(a) * len;
    const ey = top + Math.sin(a) * len * 0.45 + 18;
    ctx.strokeStyle = shade(leaf, Math.sin(a) < 0 ? 0.1 : -0.15);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(fx, top);
    ctx.quadraticCurveTo((fx + ex) / 2, top - 16, ex, ey);
    ctx.stroke();
    for (let k = 0.2; k < 1; k += 0.1) {
      const x = fx + (ex - fx) * k;
      const y = top + (ey - top) * k - 16 * 4 * k * (1 - k);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a + 1.2) * 8, y + 7);
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a - 1.2) * 8, y + 7);
      ctx.stroke();
    }
  }
  return out;
};

const grassTuft: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(44, 22, 14);
  const { ox, oy } = out;
  const g = jitter(str(p, 'grass', '#6a9a3e'), r, 0.1);
  for (let k = 0; k < 2 + Math.floor(r() * 2); k++) {
    const [bx, by] = P(ox, oy, (r() - 0.5) * 0.6, (r() - 0.5) * 0.6, 0);
    for (let i = 0; i < 11; i++) {
      const a = (r() - 0.5) * 1.6;
      const len = 7 + r() * 10;
      ctx.strokeStyle = r() < 0.5 ? shade(g, 0.18) : shade(g, -0.15);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bx + (r() - 0.5) * 4, by);
      ctx.quadraticCurveTo(bx + a * len * 0.3, by - len * 0.6, bx + a * len * 0.7, by - len);
      ctx.stroke();
    }
  }
  return out;
};

const fern: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(60, 30, 16);
  const { ox, oy } = out;
  const g = jitter('#4e7a32', r, 0.1);
  for (let i = 0; i < 7; i++) {
    const a = Math.PI + (i / 6) * Math.PI + (r() - 0.5) * 0.2;
    const len = 18 + r() * 8;
    const ex = ox + Math.cos(a) * len;
    const ey = oy - 4 + Math.sin(a) * len * 0.6;
    ctx.strokeStyle = shade(g, -0.1);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(ox, oy - 2);
    ctx.quadraticCurveTo((ox + ex) / 2, ey - 8, ex, ey);
    ctx.stroke();
    for (let k = 0.15; k < 1; k += 0.12) {
      const x = ox + (ex - ox) * k;
      const y = oy - 2 + (ey - oy + 2) * k - 8 * 4 * k * (1 - k) * 0.5;
      ctx.strokeStyle = shade(g, 0.12 - k * 0.2);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 3, y + 3);
      ctx.moveTo(x, y);
      ctx.lineTo(x + 3, y + 3);
      ctx.stroke();
    }
  }
  return out;
};

const log: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(110, 30, 30);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.6, 0.22);
  const flip = r() < 0.5;
  const a = P(ox, oy, flip ? -0.8 : 0, flip ? 0 : -0.8, 0.18);
  const b = P(ox, oy, flip ? 0.8 : 0, flip ? 0 : 0.8, 0.18);
  ctx.strokeStyle = '#4a3a2a';
  ctx.lineWidth = 13;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();
  ctx.strokeStyle = '#6a5440';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(a[0], a[1] - 2);
  ctx.lineTo(b[0], b[1] - 2);
  ctx.stroke();
  ctx.fillStyle = '#b08a5a';
  ctx.beginPath();
  ctx.ellipse(b[0], b[1], 5, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = rgba(INK, 0.5);
  ctx.lineWidth = 0.6;
  ctx.stroke();
  // Moss.
  ctx.fillStyle = rgba('#5a7a32', 0.8);
  for (let i = 0; i < 8; i++) {
    const t = r();
    ctx.beginPath();
    ctx.arc(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - 5, 1.5 + r() * 2, 0, Math.PI * 2);
    ctx.fill();
  }
  return out;
};

const stump: PropPainter = () => {
  const { ctx, out } = standing(50, 26, 20);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.3, 0.22);
  cylinder(ctx, ox, oy, 0, 0, 0.2, 0, 0.35, '#5a4030', 0.2);
  const [cx, cy] = P(ox, oy, 0, 0, 0.35);
  ctx.strokeStyle = rgba('#7a5a3a', 0.8);
  ctx.lineWidth = 0.6;
  for (const k of [4, 8]) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, k, k / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  return out;
};

const mushrooms: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(36, 14, 12);
  const { ox, oy } = out;
  const cap = r() < 0.3 ? '#c83a2a' : '#b89a6a';
  for (let i = 0; i < 4; i++) {
    const x = ox + (r() - 0.5) * 18;
    const y = oy + (r() - 0.5) * 8;
    ctx.fillStyle = '#e8dcc0';
    ctx.fillRect(x - 0.8, y - 4, 1.6, 4);
    ctx.fillStyle = cap;
    ctx.beginPath();
    ctx.ellipse(x, y - 4, 3, 1.8, 0, Math.PI, 0);
    ctx.fill();
    if (cap === '#c83a2a') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - 1, y - 5, 0.8, 0.8);
    }
  }
  return out;
};

export const NATURE_PROPS: Record<string, PropPainter> = { treeOak, treeBirch, treeWillow, treeDead, treePalm, grassTuft, fern, log, stump, mushrooms };
