import { PX_PER_M } from '../iso';
import type { Params } from './tiles';
import type { Ctx, Painted } from './util';
import { INK, P, cylinder, glow, groundEllipse, isoBox, jitter, poly, rgba, rng, shade, str, surface } from './util';

/**
 * Outdoor life around houses and in squares: fences, woodpiles, haystacks, a cart, a trough, an anvil, flower
 * clumps, small stones, a market stall and a street lamp. Same conventions as props.ts.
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

/** A low fence of posts and two rails across the tile, along x ('x') or y ('y'). */
function fence(axis: 'x' | 'y'): PropPainter {
  return (p, seed) => {
    const r = rng(seed);
    const { ctx, out } = standing(76, 50, 28);
    const { ox, oy } = out;
    const wood = jitter(str(p, 'wood', '#7a5a3a'), r, 0.08);
    const at = (u: number, z: number) => (axis === 'x' ? P(ox, oy, u, 0, z) : P(ox, oy, 0, u, z));
    // Rails first (behind the front post), then posts.
    for (const z of [0.38, 0.72]) {
      const a = at(-0.5, z);
      const b = at(0.5, z);
      ctx.strokeStyle = shade(wood, -0.1);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1] + (r() - 0.5));
      ctx.lineTo(b[0], b[1] + (r() - 0.5));
      ctx.stroke();
      ctx.strokeStyle = rgba(INK, 0.4);
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1] + 1.5);
      ctx.lineTo(b[0], b[1] + 1.5);
      ctx.stroke();
    }
    for (const u of [-0.5, 0]) {
      const x = axis === 'x' ? u - 0.04 : -0.04;
      const y = axis === 'x' ? -0.04 : u - 0.04;
      isoBox(ctx, ox, oy, x, y, 0.08, 0.08, 0, 0.85 + r() * 0.08, { top: jitter(wood, r, 0.06) });
    }
    return out;
  };
}

/** A picket fence: pointed white (or bare) palings on one rail, along x or y. Lower than the split-rail fence. */
function picket(axis: 'x' | 'y'): PropPainter {
  return (p, seed) => {
    const r = rng(seed);
    const { ctx, out } = standing(76, 46, 28);
    const { ox, oy } = out;
    const paint = jitter(str(p, 'paint', '#e6e0cf'), r, 0.05);
    const at = (u: number, z: number) => (axis === 'x' ? P(ox, oy, u, 0, z) : P(ox, oy, 0, u, z));
    // The rail.
    const a = at(-0.5, 0.42);
    const b = at(0.5, 0.42);
    ctx.strokeStyle = shade(paint, -0.25);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    // Palings with pointed tops.
    for (let i = 0; i < 6; i++) {
      const u = -0.46 + i * 0.185;
      const top = 0.68 + (r() - 0.5) * 0.04;
      const l0 = at(u - 0.06, 0);
      const r0 = at(u + 0.06, 0);
      const l1 = at(u - 0.06, top - 0.06);
      const r1 = at(u + 0.06, top - 0.06);
      const tip = at(u, top + 0.02);
      poly(ctx, [l0, r0, r1, tip, l1]);
      ctx.fillStyle = shade(paint, (i % 2 ? -0.04 : 0.03) + (axis === 'y' ? -0.08 : 0));
      ctx.fill();
      ctx.strokeStyle = rgba(INK, 0.35);
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
    return out;
  };
}

/** Vegetable rows: low green heads (cabbage, leeks) on tilled earth. */
const veg: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(70, 24, 26);
  const { ox, oy } = out;
  const green = r() < 0.5 ? '#5f8a3e' : '#7a9a4a';
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const x = -0.32 + i * 0.32 + (r() - 0.5) * 0.05;
      const y = -0.32 + j * 0.32 + (r() - 0.5) * 0.05;
      const [cx, cy] = P(ox, oy, x, y, 0.08);
      const rad = 4 + r() * 2.5;
      ctx.fillStyle = rgba('#000000', 0.18);
      ctx.beginPath();
      ctx.ellipse(cx + 1, cy + 3, rad, rad * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = jitter(green, r, 0.08);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rad, rad * 0.75, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgba('#ffffff', 0.15);
      ctx.beginPath();
      ctx.ellipse(cx - rad * 0.3, cy - rad * 0.3, rad * 0.4, rad * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return out;
};

/** A dry-stone field wall across the tile: a battered body of fieldstones with a row of capstones on end. */
function drystone(axis: 'x' | 'y'): PropPainter {
  return (p, seed) => {
    const r = rng(seed);
    const { ctx, out } = standing(80, 44, 30);
    const { ox, oy } = out;
    const base = jitter(str(p, 'stone', '#9a958a'), r, 0.05);
    const L = 1.02;
    const T = 0.42;
    const H = 0.62;
    const [x0, y0, w, d] = axis === 'x' ? [-L / 2, -T / 2, L, T] : [-T / 2, -L / 2, T, L];
    isoBox(ctx, ox, oy, x0, y0, w, d, 0, H, { top: shade(base, 0.05), left: shade(base, -0.12), right: shade(base, -0.3) }, false);
    // Fieldstones on the two faces we see: irregular courses, clipped to each face.
    for (const face of ['front', 'side'] as const) {
      const quad = face === 'front'
        ? [P(ox, oy, x0, y0 + d, 0), P(ox, oy, x0 + w, y0 + d, 0), P(ox, oy, x0 + w, y0 + d, H), P(ox, oy, x0, y0 + d, H)]
        : [P(ox, oy, x0 + w, y0 + d, 0), P(ox, oy, x0 + w, y0, 0), P(ox, oy, x0 + w, y0, H), P(ox, oy, x0 + w, y0 + d, H)];
      ctx.save();
      ctx.beginPath();
      quad.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.clip();
      const span = face === 'front' ? w : d;
      for (let z = 0.07; z < H; z += 0.12 + r() * 0.03) {
        for (let u = (r() * 0.1); u < span; u += 0.13 + r() * 0.08) {
          const pt = face === 'front' ? P(ox, oy, x0 + u, y0 + d, z) : P(ox, oy, x0 + w, y0 + d - u, z);
          const rx = 3 + r() * 2.5;
          ctx.fillStyle = rgba(r() < 0.5 ? '#ffffff' : '#000000', 0.06 + r() * 0.1);
          ctx.beginPath();
          ctx.ellipse(pt[0], pt[1], rx, 2.4, face === 'front' ? 0.46 : -0.46, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = rgba(INK, 0.28);
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    // Capstones set on edge along the top.
    for (let u = 0.03; u < L - 0.05; u += 0.09 + r() * 0.03) {
      const a = axis === 'x' ? P(ox, oy, x0 + u, 0, H) : P(ox, oy, 0, y0 + u, H);
      ctx.fillStyle = jitter(shade(base, 0.02), r, 0.08);
      ctx.fillRect(a[0] - 2, a[1] - 5 - r() * 1.5, 4, 6);
      ctx.strokeStyle = rgba(INK, 0.45);
      ctx.lineWidth = 0.5;
      ctx.strokeRect(a[0] - 2, a[1] - 5, 4, 6);
    }
    // Moss along the foot.
    ctx.fillStyle = rgba('#4a6a2a', 0.35);
    for (let i = 0; i < 6; i++) {
      const u = r();
      const pt = axis === 'x' ? P(ox, oy, x0 + u * w, y0 + d, 0.04) : P(ox, oy, x0 + w, y0 + u * d, 0.04);
      ctx.beginPath();
      ctx.ellipse(pt[0], pt[1], 4 + r() * 4, 2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    return out;
  };
}

/** A laid hedgerow across the tile: a dense green bank, rounded leafy top, a few flowers or berries. */
function hedge(axis: 'x' | 'y'): PropPainter {
  return (p, seed) => {
    const r = rng(seed);
    const { ctx, out } = standing(84, 62, 30);
    const { ox, oy } = out;
    const leaf = jitter(str(p, 'leaf', '#4f7434'), r, 0.06);
    const L = 1.04;
    const T = 0.62;
    const H = 1.05;
    const [x0, y0, w, d] = axis === 'x' ? [-L / 2, -T / 2, L, T] : [-T / 2, -L / 2, T, L];
    // Shadow on the ground behind (the sun is to the south and west).
    ctx.fillStyle = rgba('#000000', 0.2);
    poly(ctx, [P(ox, oy, x0, y0 + d - 0.1, 0), P(ox, oy, x0 + w, y0 + d - 0.1, 0), P(ox, oy, x0 + w + 0.1, y0 + d + 0.12, 0), P(ox, oy, x0 + 0.1, y0 + d + 0.12, 0)], rgba('#000000', 0.2));
    isoBox(ctx, ox, oy, x0 + 0.06, y0 + 0.06, w - 0.12, d - 0.12, 0, H * 0.7, { top: shade(leaf, -0.05), left: shade(leaf, -0.18), right: shade(leaf, -0.34) }, false);
    // Leaf clumps: the body back to front, so nearer clumps overlap; lighter on top, darker low and in the shade.
    const clumps: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < 56; i++) {
      const z = H * (0.06 + Math.sqrt(r()) * 0.84);
      const k = r();
      // On the face toward the viewer on each side, or anywhere over the top.
      if (k < 0.4) clumps.push({ x: x0 + 0.06 + r() * (w - 0.12), y: y0 + d - 0.06 - r() * 0.1, z });
      else if (k < 0.75) clumps.push({ x: x0 + w - 0.06 - r() * 0.1, y: y0 + 0.06 + r() * (d - 0.12), z });
      else clumps.push({ x: x0 + 0.06 + r() * (w - 0.12), y: y0 + 0.06 + r() * (d - 0.12), z: H * (0.75 + r() * 0.2) });
    }
    clumps.sort((a, b) => a.x + a.y - (b.x + b.y) || a.z - b.z);
    for (const c of clumps) {
      const pt = P(ox, oy, c.x, c.y, c.z);
      const lift = (c.z / H - 0.5) * 0.24 - (c.x > x0 + w - 0.2 && c.z < H * 0.75 ? 0.14 : 0);
      ctx.fillStyle = jitter(shade(leaf, lift), r, 0.06);
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], 5 + r() * 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 7; i++) {
      const pt = P(ox, oy, x0 + 0.1 + r() * (w - 0.2), y0 + 0.1 + r() * (d - 0.2), H * 0.92);
      ctx.fillStyle = rgba('#e8f0b0', 0.16);
      ctx.beginPath();
      ctx.arc(pt[0] - 1, pt[1] - 1, 2 + r() * 2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (r() < 0.5) {
      const berry = r() < 0.5 ? '#f4f0e6' : '#9a2a3a';
      for (let i = 0; i < 6; i++) {
        const pt = P(ox, oy, x0 + r() * w, y0 + d, H * (0.3 + r() * 0.5));
        ctx.fillStyle = berry;
        ctx.fillRect(pt[0], pt[1], 1.6, 1.6);
      }
    }
    return out;
  };
}

/** A sheep grazing: a woolly fleece of puffs, a dark face down in the grass or looking up, thin dark legs. */
const sheep: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(70, 40, 24);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.26, 0.22);
  const flip = r() < 0.5 ? -1 : 1;
  const wool = jitter(r() < 0.12 ? '#4a3a30' : str(p, 'wool', '#ece6d6'), r, 0.04);
  const face = '#2e2620';
  const [cx, cy] = P(ox, oy, 0, 0, 0.3);
  // Legs.
  ctx.strokeStyle = face;
  ctx.lineWidth = 1.6;
  for (const [dx, dy] of [[-8, 2], [-4, 5], [6, 2], [9, 5]] as const) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * flip, cy + dy);
    ctx.lineTo(cx + dx * flip, cy + dy + 6);
    ctx.stroke();
  }
  // The fleece: overlapping puffs, lighter on top.
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    const x = cx + Math.cos(a) * 9 + (r() - 0.5) * 2;
    const y = cy + Math.sin(a) * 5 - 2 + (r() - 0.5) * 2;
    ctx.fillStyle = shade(wool, Math.sin(a) > 0 ? -0.12 : 0.02);
    ctx.beginPath();
    ctx.arc(x, y, 4.5 + r() * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = shade(wool, 0.05);
  ctx.beginPath();
  ctx.ellipse(cx, cy - 3, 10, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = shade(wool, 0.08);
    ctx.beginPath();
    ctx.arc(cx + (r() - 0.5) * 14, cy - 4 + (r() - 0.5) * 6, 3 + r() * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  // Head: down grazing or up looking about.
  const down = r() < 0.6;
  const hx = cx + 13 * flip;
  const hy = cy + (down ? 4 : -4);
  ctx.fillStyle = face;
  ctx.beginPath();
  ctx.ellipse(hx, hy, 4, 3, flip * (down ? 0.8 : -0.3), 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(hx - 3 * flip, hy - 2.5, 2.2, 1.2, flip * -0.6, 0, Math.PI * 2);
  ctx.fill();
  return out;
};

/** A milestone by the road: a squat rounded stone with a carved mark and lichen. */
const milestone: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(60, 44, 24);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.24, 0.25);
  const base = jitter(str(p, 'stone', '#a8a294'), r, 0.05);
  const w = 0.32;
  isoBox(ctx, ox, oy, -w / 2, -w / 2, w, w, 0, 0.6, { top: shade(base, 0.08), left: base, right: shade(base, -0.22) }, false);
  // A rounded head.
  const [hx, hy] = P(ox, oy, 0, 0, 0.6);
  ctx.fillStyle = shade(base, 0.06);
  ctx.beginPath();
  ctx.ellipse(hx, hy + 1, 9, 6, 0, Math.PI, 0);
  ctx.fill();
  // The carved mark: a band near the top and a few strokes for the miles.
  ctx.strokeStyle = rgba(INK, 0.55);
  ctx.lineWidth = 1;
  ctx.beginPath();
  const a = P(ox, oy, -w / 2 + 0.03, w / 2, 0.52);
  const b2 = P(ox, oy, w / 2 - 0.03, w / 2, 0.52);
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b2[0], b2[1]);
  const miles = 1 + Math.floor(r() * 4);
  for (let i = 0; i < miles; i++) {
    const u = (i - (miles - 1) / 2) * 0.06;
    const c = P(ox, oy, u, w / 2, 0.44);
    const d = P(ox, oy, u, w / 2, 0.3);
    ctx.moveTo(c[0], c[1]);
    ctx.lineTo(d[0], d[1]);
  }
  ctx.stroke();
  ctx.fillStyle = rgba('#c8c060', 0.45);
  for (let i = 0; i < 4; i++) {
    const q = P(ox, oy, (r() - 0.5) * w, w / 2, 0.1 + r() * 0.4);
    ctx.beginPath();
    ctx.arc(q[0], q[1], 1.5 + r() * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  return out;
};

/** A wayside shrine: a post with a little gabled box, a carved figure inside, a candle stub and wild flowers. */
const shrine: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(64, 96, 24);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.25, 0.25);
  const wood = jitter(str(p, 'wood', '#6a4a2e'), r, 0.06);
  isoBox(ctx, ox, oy, -0.06, -0.06, 0.12, 0.12, 0, 1.3, { top: wood }, true);
  // The box.
  isoBox(ctx, ox, oy, -0.2, -0.16, 0.4, 0.32, 1.3, 0.45, { top: shade(wood, 0.05), left: shade(wood, -0.05), right: shade(wood, -0.25) }, true);
  // The niche on the south face, with the figure and a warm glow.
  const n0 = P(ox, oy, -0.12, 0.161, 1.36);
  const n1 = P(ox, oy, 0.12, 0.161, 1.36);
  const n2 = P(ox, oy, 0.12, 0.161, 1.7);
  const n3 = P(ox, oy, -0.12, 0.161, 1.7);
  poly(ctx, [n0, n1, n2, n3], '#2a2018');
  const [fx, fy] = P(ox, oy, 0, 0.161, 1.4);
  ctx.fillStyle = '#d8c8a0';
  ctx.fillRect(fx - 1.5, fy - 10, 3, 9);
  ctx.beginPath();
  ctx.arc(fx, fy - 11.5, 2, 0, Math.PI * 2);
  ctx.fill();
  glow(ctx, fx + 4, fy - 2, 5, '#ffcc66', 0.5);
  // The little roof.
  const roof = shade(wood, -0.15);
  const rA = P(ox, oy, -0.26, -0.22, 1.75);
  const rB = P(ox, oy, -0.26, 0.22, 1.75);
  const rC = P(ox, oy, 0.26, 0.22, 1.75);
  const rD = P(ox, oy, 0.26, -0.22, 1.75);
  const ridgeS = P(ox, oy, 0, 0.22, 1.98);
  const ridgeN = P(ox, oy, 0, -0.22, 1.98);
  poly(ctx, [rC, rD, ridgeN, ridgeS], shade(roof, -0.15), rgba(INK, 0.6), 0.7);
  poly(ctx, [rA, rB, ridgeS, ridgeN], roof, rgba(INK, 0.6), 0.7);
  poly(ctx, [rB, rC, ridgeS], shade(wood, 0.05), rgba(INK, 0.6), 0.7);
  // Flowers left at its foot.
  for (let i = 0; i < 5; i++) {
    const q = P(ox, oy, (r() - 0.3) * 0.4, 0.15 + r() * 0.15, 0.05);
    ctx.fillStyle = r() < 0.5 ? '#f4e9a0' : '#e08aa8';
    ctx.beginPath();
    ctx.arc(q[0], q[1], 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  return out;
};

/** Battlements on a wall walk: two square merlons of dressed stone with a gap between. */
const merlons: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(70, 36, 26);
  const { ox, oy } = out;
  const base = jitter(str(p, 'stone', '#77736c'), r, 0.04);
  for (const [x, y] of [[-0.45, -0.45], [0.05, 0.05]] as const) {
    isoBox(ctx, ox, oy, x, y, 0.4, 0.4, 0, 0.55, { top: shade(base, 0.1), left: base, right: shade(base, -0.25) }, true);
  }
  return out;
};

/** A mooring bollard on a pier: a short thick post with a rope round it. */
const bollard: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(50, 34, 22);
  const { ox, oy } = out;
  const wood = jitter(str(p, 'wood', '#4e3a2a'), r, 0.06);
  cylinder(ctx, ox, oy, 0, 0, 0.12, 0, 0.5, wood);
  const [cx, cy] = P(ox, oy, 0, 0, 0.32);
  ctx.strokeStyle = '#c8b48a';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 5.5, 2.6, 0, 0, Math.PI * 2);
  ctx.stroke();
  return out;
};

/** A rowing boat moored on the water: a planked hull, thwarts, oars shipped, a rope to the pier. */
const boat: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(150, 50, 44);
  const { ox, oy } = out;
  const hull = jitter(str(p, 'hull', r() < 0.5 ? '#6a4a30' : '#3e5a6a'), r, 0.06);
  const along = r() < 0.5;
  const L = 1.25;
  const B = 0.5;
  // Outline points round the hull at gunwale height, bow pointed.
  const pts: [number, number][] = [];
  const pt = (u: number, v: number, z: number) => (along ? P(ox, oy, u, v, z) : P(ox, oy, v, u, z));
  for (let i = 0; i <= 12; i++) {
    const u = -L + (2 * L * i) / 12;
    const w = B * Math.sqrt(Math.max(0, 1 - (u / L) ** 2)) * (u > 0 ? 1 - (u / L) * 0.3 : 1);
    pts.push(pt(u, w, 0.25));
  }
  for (let i = 12; i >= 0; i--) {
    const u = -L + (2 * L * i) / 12;
    const w = B * Math.sqrt(Math.max(0, 1 - (u / L) ** 2)) * (u > 0 ? 1 - (u / L) * 0.3 : 1);
    pts.push(pt(u, -w, 0.25));
  }
  // Ripples and the hull's reflection.
  ctx.fillStyle = rgba('#ffffff', 0.12);
  ctx.beginPath();
  const [cx, cy] = P(ox, oy, 0, 0, 0);
  ctx.ellipse(cx, cy + 2, 46, 16, 0, 0, Math.PI * 2);
  ctx.fill();
  // The hull side (lower, darker), then the inside.
  const low = pts.map(([x, y]) => [x, y + 7] as [number, number]);
  poly(ctx, [...pts.slice(0, 13), ...low.slice(0, 13).reverse()], shade(hull, -0.25), rgba(INK, 0.6), 0.8);
  poly(ctx, pts, shade(hull, 0.1), rgba(INK, 0.7), 0.9);
  const inner = pts.map(([x, y]) => [cx + (x - cx) * 0.82, cy - 10 + (y - cy + 10) * 0.82 + 1] as [number, number]);
  poly(ctx, inner, shade(hull, -0.35));
  // Thwarts.
  for (const u of [-0.5, 0.25]) {
    const a = pt(u, -B * 0.8, 0.22);
    const b = pt(u, B * 0.8, 0.22);
    ctx.strokeStyle = shade(hull, 0.2);
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  // An oar shipped along the side.
  const o0 = pt(-1.1, B * 0.5, 0.3);
  const o1 = pt(1.0, B * 0.7, 0.3);
  ctx.strokeStyle = '#b8945a';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(o0[0], o0[1]);
  ctx.lineTo(o1[0], o1[1]);
  ctx.stroke();
  return out;
};

/** A standing stone: a tall weathered slab leaning a little, lichen on it, grass worn at its foot. */
const standingStone: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(70, 110, 26);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.4, 0.3);
  const base = jitter(str(p, 'stone', '#8e8a80'), r, 0.06);
  const H = 1.9 + r() * 0.8;
  const lean = (r() - 0.5) * 0.25;
  const w = 0.32 + r() * 0.12;
  const t = 0.22;
  const pt = (x: number, y: number, z: number) => P(ox, oy, x + lean * z, y, z);
  // Front (south) face, east face, a rounded top.
  const fs: [number, number][] = [pt(-w, t, 0), pt(w, t, 0), pt(w * 0.8, t * 0.8, H * 0.95), pt(0, t * 0.7, H), pt(-w * 0.85, t * 0.8, H * 0.9)];
  poly(ctx, fs, base, rgba(INK, 0.6), 0.9);
  const es: [number, number][] = [pt(w, t, 0), pt(w, -t, 0), pt(w * 0.8, -t * 0.8, H * 0.92), pt(w * 0.8, t * 0.8, H * 0.95)];
  poly(ctx, es, shade(base, -0.25), rgba(INK, 0.6), 0.9);
  poly(ctx, [pt(-w * 0.85, t * 0.8, H * 0.9), pt(0, t * 0.7, H), pt(w * 0.8, t * 0.8, H * 0.95), pt(w * 0.8, -t * 0.8, H * 0.92), pt(0, -t * 0.7, H * 0.98)], shade(base, 0.12), rgba(INK, 0.5), 0.8);
  // Weathering streaks and lichen.
  for (let i = 0; i < 5; i++) {
    const a = pt(-w + r() * w * 1.6, t, H * (0.2 + r() * 0.7));
    ctx.strokeStyle = rgba('#000000', 0.12);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(a[0] + (r() - 0.5) * 2, a[1] + 8 + r() * 10);
    ctx.stroke();
  }
  for (let i = 0; i < 7; i++) {
    const a = pt(-w + r() * w * 1.7, t, H * r() * 0.9);
    ctx.fillStyle = rgba(r() < 0.6 ? '#b8b860' : '#d8d0a0', 0.45);
    ctx.beginPath();
    ctx.arc(a[0], a[1], 1.5 + r() * 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  return out;
};

/** An old fire ring: a circle of blackened stones, ash and a few charred ends. */
const campfire: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(70, 26, 26);
  const { ox, oy } = out;
  const [cx, cy] = P(ox, oy, 0, 0, 0);
  ctx.fillStyle = rgba('#2a2420', 0.7);
  ctx.beginPath();
  ctx.ellipse(cx, cy, 16, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = rgba('#9a948a', 0.5);
  ctx.beginPath();
  ctx.ellipse(cx + 1, cy, 9, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#2a1a10';
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 3; i++) {
    const a = r() * Math.PI;
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(a) * 8, cy - Math.sin(a) * 3);
    ctx.lineTo(cx + Math.cos(a) * 8, cy + Math.sin(a) * 3);
    ctx.stroke();
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const x = cx + Math.cos(a) * 17;
    const y = cy + Math.sin(a) * 8.5;
    ctx.fillStyle = jitter('#6a6660', r, 0.1);
    ctx.beginPath();
    ctx.ellipse(x, y - 1.5, 3.6, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(INK, 0.4);
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
  return out;
};

/** A few hens scratching about: plump bodies, red combs, one pecking. */
const chickens: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(76, 26, 26);
  const { ox, oy } = out;
  const n = 2 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const [x, y] = P(ox, oy, (r() - 0.5) * 0.7, (r() - 0.5) * 0.7, 0);
    const flip = r() < 0.5 ? -1 : 1;
    const body = r() < 0.6 ? '#e8dcc4' : r() < 0.5 ? '#8a4a2a' : '#3a3030';
    ctx.fillStyle = rgba('#000000', 0.2);
    ctx.beginPath();
    ctx.ellipse(x, y + 1, 5, 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#c89a3a';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(x - 1, y - 3);
    ctx.lineTo(x - 1, y);
    ctx.moveTo(x + 1, y - 3);
    ctx.lineTo(x + 1, y);
    ctx.stroke();
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(x, y - 5, 5, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    // Tail up at the back, head at the front (down when pecking).
    ctx.beginPath();
    ctx.moveTo(x - 4 * flip, y - 6);
    ctx.lineTo(x - 7 * flip, y - 10);
    ctx.lineTo(x - 2 * flip, y - 7);
    ctx.fill();
    const peck = r() < 0.4;
    const hx = x + 5 * flip;
    const hy = y - (peck ? 2 : 9);
    ctx.beginPath();
    ctx.arc(hx, hy, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c8302a';
    ctx.fillRect(hx - 1, hy - 3.5, 2, 1.6);
    ctx.fillStyle = '#d8a030';
    ctx.fillRect(hx + 1.6 * flip - (flip < 0 ? 1.5 : 0), hy - 0.4, 1.5, 1);
  }
  return out;
};

/** A washing line between two posts with clothes hung out to dry. */
function laundry(axis: 'x' | 'y'): PropPainter {
  return (p, seed) => {
    const r = rng(seed);
    const { ctx, out } = standing(76, 84, 26);
    const { ox, oy } = out;
    const at = (u: number, z: number) => (axis === 'x' ? P(ox, oy, u, 0, z) : P(ox, oy, 0, u, z));
    for (const u of [-0.45, 0.45]) {
      const x = axis === 'x' ? u - 0.03 : -0.03;
      const y = axis === 'x' ? -0.03 : u - 0.03;
      isoBox(ctx, ox, oy, x, y, 0.06, 0.06, 0, 1.75, { top: '#7a5a3a' }, true);
    }
    const a = at(-0.45, 1.7);
    const b = at(0.45, 1.7);
    const sag = 5;
    ctx.strokeStyle = rgba('#e8e0c8', 0.9);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.quadraticCurveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + sag * 2, b[0], b[1]);
    ctx.stroke();
    const cloths = ['#f0ece0', '#c8d8e8', '#d8b8a0', '#e8e0b0', '#a8b890', '#e0c8d0'];
    for (let i = 0; i < 3; i++) {
      const t = 0.2 + i * 0.3 + (r() - 0.5) * 0.05;
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t + sag * 2 * 2 * t * (1 - t);
      const w = 7 + r() * 5;
      const h = 9 + r() * 8;
      const c = cloths[Math.floor(r() * cloths.length)]!;
      const dy = (axis === 'x' ? 0.5 : -0.5) * w;
      poly(ctx, [[x - w / 2, y - dy / 2], [x + w / 2, y + dy / 2], [x + w / 2 + 1, y + dy / 2 + h], [x - w / 2 + 1, y - dy / 2 + h]], c, rgba(INK, 0.35), 0.6);
      ctx.fillStyle = rgba('#000000', 0.08);
      ctx.fillRect(x - 1, y, 2, h);
    }
    return out;
  };
}

const woodpile: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(84, 50, 28);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.5, 0.25);
  const bark = str(p, 'bark', '#6a4a30');
  const cut = str(p, 'cut', '#c8a070');
  // Stacked logs seen end on, toward +x, in rows.
  for (let row = 0; row < 3; row++) {
    for (let k = 0; k < 4 - row; k++) {
      const y = -0.35 + k * 0.2 + row * 0.1;
      const z = 0.1 + row * 0.18;
      const [cx, cy] = P(ox, oy, 0.3, y, z);
      const [bx, by] = P(ox, oy, -0.35, y, z);
      ctx.strokeStyle = jitter(bark, r, 0.08);
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.fillStyle = jitter(cut, r, 0.08);
      ctx.beginPath();
      ctx.ellipse(cx, cy, 3.2, 3.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = rgba(INK, 0.4);
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }
  }
  // A chopping block with an axe.
  cylinder(ctx, ox, oy, -0.3, 0.32, 0.14, 0, 0.35, '#7a5a3a');
  const [ax, ay] = P(ox, oy, -0.3, 0.32, 0.35);
  ctx.strokeStyle = '#5a3a22';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(ax, ay - 1);
  ctx.lineTo(ax + 7, ay - 12);
  ctx.stroke();
  ctx.fillStyle = '#8a8a90';
  ctx.fillRect(ax - 2, ay - 3, 5, 3);
  return out;
};

const haystack: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(90, 80, 28);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.6, 0.3);
  const hay = jitter(str(p, 'hay', '#c8a850'), r, 0.06);
  const [cx, base] = P(ox, oy, 0, 0, 0);
  const [, tip] = P(ox, oy, 0, 0, 1.7);
  ctx.beginPath();
  ctx.moveTo(cx - 34, base - 4);
  ctx.bezierCurveTo(cx - 36, base - 40, cx - 14, tip, cx, tip);
  ctx.bezierCurveTo(cx + 14, tip, cx + 36, base - 40, cx + 34, base - 4);
  ctx.quadraticCurveTo(cx, base + 12, cx - 34, base - 4);
  const g = ctx.createLinearGradient(cx - 34, 0, cx + 34, 0);
  g.addColorStop(0, shade(hay, 0.1));
  g.addColorStop(0.45, shade(hay, 0.18));
  g.addColorStop(1, shade(hay, -0.3));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = rgba(INK, 0.5);
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.strokeStyle = rgba(shade(hay, -0.35), 0.5);
  ctx.lineWidth = 0.6;
  for (let i = 0; i < 40; i++) {
    const x = cx + (r() - 0.5) * 56;
    const y = base - 6 - r() * (base - tip - 10);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (r() - 0.5) * 3, y + 5);
    ctx.stroke();
  }
  // The pole through the top.
  ctx.strokeStyle = '#5a3a22';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx, tip + 4);
  ctx.lineTo(cx, tip - 8);
  ctx.stroke();
  return out;
};

const cart: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(110, 56, 34);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.8, 0.25);
  const wood = jitter(str(p, 'wood', '#8a6038'), r, 0.06);
  // Shafts resting on the ground toward -x.
  for (const y of [-0.3, 0.3]) {
    const a = P(ox, oy, -1, y, 0.05);
    const b = P(ox, oy, -0.2, y, 0.55);
    ctx.strokeStyle = shade(wood, -0.15);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  // The far wheel, the bed, the near wheel.
  const wheel = (y: number) => {
    const [cx, cy] = P(ox, oy, 0.2, y, 0.42);
    ctx.strokeStyle = '#3a2818';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 10, 15, -0.45, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1;
    for (let k = 0; k < 4; k++) {
      const t = (k * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(t) * 9, cy - Math.sin(t) * 14);
      ctx.lineTo(cx + Math.cos(t) * 9, cy + Math.sin(t) * 14);
      ctx.stroke();
    }
  };
  wheel(-0.42);
  isoBox(ctx, ox, oy, -0.4, -0.4, 1.1, 0.8, 0.5, 0.12, { top: wood });
  isoBox(ctx, ox, oy, -0.4, 0.35, 1.1, 0.05, 0.62, 0.25, { top: shade(wood, 0.05) });
  isoBox(ctx, ox, oy, 0.65, -0.4, 0.05, 0.8, 0.62, 0.25, { top: shade(wood, -0.05) });
  // A sack or two in the bed.
  if (r() < 0.7) {
    const [sx, sy] = P(ox, oy, 0.1, -0.1, 0.75);
    ctx.fillStyle = '#c8b48a';
    ctx.beginPath();
    ctx.ellipse(sx, sy, 9, 6, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(INK, 0.5);
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
  wheel(0.42);
  return out;
};

const trough: PropPainter = (p) => {
  const { ctx, out } = standing(90, 40, 30);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.6, 0.22);
  const wood = str(p, 'wood', '#6e5034');
  isoBox(ctx, ox, oy, -0.6, -0.2, 1.2, 0.4, 0, 0.45, { top: wood });
  poly(ctx, [P(ox, oy, -0.52, -0.12, 0.45), P(ox, oy, 0.52, -0.12, 0.45), P(ox, oy, 0.52, 0.12, 0.45), P(ox, oy, -0.52, 0.12, 0.45)], '#3a5a70');
  return out;
};

const anvil: PropPainter = () => {
  const { ctx, out } = standing(70, 50, 26);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.35, 0.3);
  cylinder(ctx, ox, oy, 0, 0, 0.2, 0, 0.5, '#6a4a30');
  isoBox(ctx, ox, oy, -0.3, -0.1, 0.55, 0.2, 0.5, 0.18, { top: '#4a4c52' });
  const [hx, hy] = P(ox, oy, 0.25, 0, 0.62);
  poly(ctx, [[hx, hy - 4], [hx + 10, hy - 1], [hx, hy + 2]], '#3a3c42');
  return out;
};

const flowers: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(60, 24, 20);
  const { ox, oy } = out;
  const cols = ['#d84a4a', '#f2d24a', '#e88ad0', '#ffffff', '#8a6ae8', '#f29a3a'];
  const c = cols[Math.floor(r() * cols.length)]!;
  for (let i = 0; i < 14; i++) {
    const [x, y] = P(ox, oy, (r() - 0.5) * 0.7, (r() - 0.5) * 0.7, 0);
    ctx.strokeStyle = '#3e6a2e';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const h = 5 + r() * 6;
    ctx.lineTo(x + (r() - 0.5) * 2, y - h);
    ctx.stroke();
    ctx.fillStyle = r() < 0.8 ? c : '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y - h, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  return out;
};

const stoneSmall: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(40, 16, 14);
  const { ox, oy } = out;
  for (let i = 0; i < 3; i++) {
    const [x, y] = P(ox, oy, (r() - 0.5) * 0.6, (r() - 0.5) * 0.6, 0);
    ctx.fillStyle = jitter('#8a867c', r, 0.12);
    ctx.beginPath();
    ctx.ellipse(x, y - 1.5, 3 + r() * 2, 2 + r(), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(INK, 0.35);
    ctx.lineWidth = 0.5;
    ctx.stroke();
  }
  return out;
};

const marketStall: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(120, 120, 34);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.9, 0.25);
  const wood = '#7a5432';
  const cloth = str(p, 'cloth', ['#a8483a', '#c49a3a', '#3a6a8a', '#5a8a4a'][Math.floor(r() * 4)]!);
  for (const [x, y] of [[-0.7, -0.4], [0.7, -0.4], [-0.7, 0.4], [0.7, 0.4]] as const) isoBox(ctx, ox, oy, x - 0.04, y - 0.04, 0.08, 0.08, 0, 2.1, { top: wood });
  // The counter with goods.
  isoBox(ctx, ox, oy, -0.7, -0.2, 1.4, 0.6, 0, 0.85, { top: shade(wood, 0.1) });
  const goods = ['#d84a3a', '#e8b83a', '#6a9a3a', '#c88a4a', '#e8dcc0'];
  for (let i = 0; i < 9; i++) {
    const [x, y] = P(ox, oy, -0.55 + (i % 5) * 0.27, -0.05 + Math.floor(i / 5) * 0.25, 0.85);
    ctx.fillStyle = goods[Math.floor(r() * goods.length)]!;
    ctx.beginPath();
    ctx.ellipse(x, y - 2, 4, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(INK, 0.4);
    ctx.lineWidth = 0.5;
    ctx.stroke();
  }
  // A striped awning.
  const a = P(ox, oy, -0.8, -0.5, 2.25);
  const b = P(ox, oy, 0.8, -0.5, 2.25);
  const c = P(ox, oy, 0.8, 0.55, 1.9);
  const d = P(ox, oy, -0.8, 0.55, 1.9);
  poly(ctx, [a, b, c, d], cloth, rgba(INK, 0.6), 0.8);
  for (let k = 1; k < 6; k += 2) {
    const t0 = k / 6;
    const t1 = (k + 1) / 6;
    const lerp = (p0: [number, number], p1: [number, number], t: number): [number, number] => [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t];
    poly(ctx, [lerp(a, b, t0), lerp(a, b, t1), lerp(d, c, t1), lerp(d, c, t0)], rgba('#f4ead4', 0.85));
  }
  return out;
};

const lampPost: PropPainter = (p) => {
  const { ctx, out } = standing(50, 3.2 * PX_PER_M + 10, 22);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.2, 0.3);
  const iron = str(p, 'iron', '#2e2c2a');
  isoBox(ctx, ox, oy, -0.08, -0.08, 0.16, 0.16, 0, 0.3, { top: '#6a6660' });
  isoBox(ctx, ox, oy, -0.035, -0.035, 0.07, 0.07, 0.3, 2.5, { top: iron });
  const [lx, ly] = P(ox, oy, 0, 0, 2.95);
  ctx.fillStyle = iron;
  ctx.fillRect(lx - 6, ly - 16, 12, 3);
  ctx.fillStyle = '#f0d088';
  ctx.fillRect(lx - 4.5, ly - 13, 9, 11);
  glow(ctx, lx, ly - 8, 9, '#ffd080', 0.25);
  ctx.strokeStyle = iron;
  ctx.lineWidth = 1;
  ctx.strokeRect(lx - 4.5, ly - 13, 9, 11);
  ctx.beginPath();
  ctx.moveTo(lx, ly - 13);
  ctx.lineTo(lx, ly - 2);
  ctx.stroke();
  ctx.fillRect(lx - 5, ly - 2, 10, 2);
  out.anchors = { light: { x: 0, y: ly - 8 - oy } };
  return out;
};

/** A headstone: weathered stone, rounded or a cross, leaning a little, moss at the foot. */
const gravestone: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(40, 50, 16);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.3, 0.2);
  const stone = jitter('#9a968c', r, 0.1);
  const lean = (r() - 0.5) * 0.25;
  const cross = r() < 0.3;
  ctx.save();
  const [bx, by] = P(ox, oy, 0, 0, 0);
  ctx.translate(bx, by);
  ctx.rotate(lean);
  if (cross) {
    ctx.fillStyle = stone;
    ctx.fillRect(-2.5, -36, 5, 36);
    ctx.fillRect(-10, -28, 20, 5);
    ctx.fillStyle = rgba('#000000', 0.25);
    ctx.fillRect(1.5, -36, 1, 36);
  } else {
    const w = 13 + r() * 4;
    const h = 21 + r() * 8;
    ctx.fillStyle = shade(stone, -0.28);
    ctx.beginPath();
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2 + 3, -2);
    ctx.lineTo(w / 2 + 3, -h - 1);
    ctx.lineTo(w / 2, -h + 1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = stone;
    ctx.beginPath();
    ctx.moveTo(-w / 2, 0);
    ctx.lineTo(-w / 2, -h + w / 2);
    ctx.arc(0, -h + w / 2, w / 2, Math.PI, 0);
    ctx.lineTo(w / 2, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgba(INK, 0.5);
    ctx.lineWidth = 0.6;
    ctx.stroke();
    ctx.strokeStyle = rgba(INK, 0.3);
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.moveTo(-w / 2 + 2.5, -h + w / 2 + 3 + k * 3);
      ctx.lineTo(w / 2 - 2.5, -h + w / 2 + 3 + k * 3);
      ctx.stroke();
    }
  }
  ctx.fillStyle = rgba('#4e6e30', 0.7);
  ctx.fillRect(-7, -2, 14, 2);
  ctx.restore();
  return out;
};

/** A scarecrow on a pole in a field: straw hat, patched coat, arms out. */
const scarecrow: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(50, 80, 16);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.25, 0.2);
  const [x, y] = P(ox, oy, 0, 0, 0);
  ctx.strokeStyle = '#5a3c22';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - 66);
  ctx.moveTo(x - 18, y - 50);
  ctx.lineTo(x + 18, y - 50);
  ctx.stroke();
  const coat = ['#6a4a3a', '#4a5a3a', '#5a4a6a'][Math.floor(r() * 3)]!;
  poly(ctx, [[x - 16, y - 52], [x + 16, y - 52], [x + 8, y - 30], [x + 9, y - 22], [x - 9, y - 22], [x - 8, y - 30]], coat, rgba(INK, 0.6), 0.6);
  ctx.fillStyle = shade(coat, 0.25);
  ctx.fillRect(x - 4, y - 40, 6, 5);
  ctx.fillStyle = '#d8b860';
  for (const sx of [-17, 15]) ctx.fillRect(x + sx, y - 51, 3, 5);
  ctx.fillStyle = '#e0cfa0';
  ctx.beginPath();
  ctx.arc(x, y - 58, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#c8a050';
  ctx.beginPath();
  ctx.ellipse(x, y - 62, 11, 3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(x - 5, y - 70, 10, 8);
  ctx.fillStyle = INK;
  ctx.fillRect(x - 3, y - 59, 1.5, 1.5);
  ctx.fillRect(x + 1.5, y - 59, 1.5, 1.5);
  return out;
};

/** Lily pads floating in still shallows, a white flower or two among them. */
const lilies: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(72, 12, 26);
  const { ox, oy } = out;
  const n = 3 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const [cx, cy] = P(ox, oy, (r() - 0.5) * 0.8, (r() - 0.5) * 0.8, 0.02);
    const rad = 3.5 + r() * 3;
    const cut = r() * Math.PI * 2;
    ctx.fillStyle = rgba('#000000', 0.15);
    ctx.beginPath();
    ctx.ellipse(cx + 1, cy + 1.5, rad, rad * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = jitter('#4e8a3a', r, 0.1);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.ellipse(cx, cy, rad, rad * 0.5, 0, cut + 0.5, cut + Math.PI * 2 - 0.1);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgba('#ffffff', 0.18);
    ctx.lineWidth = 0.6;
    ctx.stroke();
    if (r() < 0.3) {
      ctx.fillStyle = r() < 0.7 ? '#f4f0e6' : '#f0a0c0';
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(cx + Math.cos(a) * 1.6, cy - 1.5 + Math.sin(a) * 0.8, 1.4, 0.8, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#e8c840';
      ctx.beginPath();
      ctx.arc(cx, cy - 1.5, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return out;
};

/** A clump of rushes: tall thin blades leaning every way, bulrush heads on stiff stems. */
const reeds: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(72, 70, 26);
  const { ox, oy } = out;
  const roots: [number, number][] = [];
  for (let i = 0; i < 3; i++) roots.push([(r() - 0.5) * 0.6, (r() - 0.5) * 0.6]);
  ctx.fillStyle = rgba('#000000', 0.18);
  for (const [x, y] of roots) {
    const [cx, cy] = P(ox, oy, x, y, 0);
    ctx.beginPath();
    ctx.ellipse(cx, cy, 9, 4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const greens = ['#6a8a3a', '#8a9a4a', '#5a7a32', '#a0a858'];
  const blades: { x: number; y: number; lean: number; h: number; c: string; head: boolean }[] = [];
  for (const [x, y] of roots) {
    const [cx, cy] = P(ox, oy, x, y, 0);
    for (let k = 0; k < 11; k++) blades.push({ x: cx + (r() - 0.5) * 10, y: cy + (r() - 0.5) * 3, lean: (r() - 0.5) * 22, h: 26 + r() * 30, c: greens[Math.floor(r() * greens.length)]!, head: r() < 0.14 });
  }
  blades.sort((a, b) => a.y - b.y);
  for (const b of blades) {
    const tx = b.x + b.lean;
    const ty = b.y - b.h;
    ctx.strokeStyle = shade(b.c, -0.25);
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.quadraticCurveTo(b.x + b.lean * 0.2, b.y - b.h * 0.6, tx, ty);
    ctx.stroke();
    ctx.strokeStyle = b.c;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    if (b.head) {
      // A bulrush: a straight stem with a brown head near its top.
      const hx = b.x + b.lean * 0.25;
      const hy = b.y - b.h - 6;
      ctx.strokeStyle = '#6a7a3a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(hx, hy - 6);
      ctx.stroke();
      ctx.fillStyle = '#6a4224';
      ctx.beginPath();
      ctx.roundRect(hx - 2, hy, 4, 10, 2);
      ctx.fill();
      ctx.fillStyle = rgba('#ffffff', 0.15);
      ctx.fillRect(hx - 1.2, hy + 1, 1, 7);
    }
  }
  return out;
};

/** A few ducks paddling: white and brown bodies, green heads on the drakes, a ripple behind each. */
const ducks: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(70, 20, 26);
  const { ox, oy } = out;
  const n = 1 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const [cx, cy] = P(ox, oy, (r() - 0.5) * 0.7, (r() - 0.5) * 0.7, 0.02);
    const dir = r() < 0.5 ? -1 : 1;
    const white = r() < 0.4;
    ctx.strokeStyle = rgba('#e8f4fa', 0.4);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(cx - dir * 5, cy + 1, 7, 2.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = white ? '#f0ece0' : '#8a6a48';
    ctx.beginPath();
    ctx.ellipse(cx, cy - 2, 5.5, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = white ? '#f4f0e6' : r() < 0.5 ? '#2e6a3e' : '#7a5a3a';
    ctx.beginPath();
    ctx.arc(cx + dir * 4, cy - 6, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e8a030';
    ctx.fillRect(dir > 0 ? cx + 6 : cx - 8.5, cy - 6.5, 2.5, 1.2);
  }
  return out;
};

/** A horse standing at rest: a bay, chestnut, grey or black body on long legs, mane and tail, head low. */
const horse: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(110, 90, 26);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.6, 0.25);
  const coats = ['#6a3e22', '#8a4a24', '#4a2e1c', '#a8a29a', '#2a2420', '#7a5232'];
  const coat = jitter(coats[Math.floor(r() * coats.length)]!, r, 0.05);
  const mane = shade(coat, -0.45);
  const flip = r() < 0.5 ? -1 : 1;
  const [cx, cy] = P(ox, oy, 0, 0, 0.9);
  const X = (dx: number) => cx + dx * flip;
  // Legs (far pair darker), hooves.
  for (const [dx, far] of [[-16, true], [12, true], [-12, false], [16, false]] as const) {
    ctx.strokeStyle = far ? shade(coat, -0.3) : coat;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(X(dx), cy + 4);
    ctx.lineTo(X(dx + (far ? 1 : -1)), cy + 33);
    ctx.stroke();
    ctx.fillStyle = '#1a1410';
    ctx.fillRect(X(dx) - 2, cy + 33, 4, 3);
  }
  // Body and neck, head held low and forward.
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 23, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(X(14), cy - 6);
  ctx.lineTo(X(26), cy - 22);
  ctx.lineTo(X(33), cy - 20);
  ctx.lineTo(X(24), cy + 2);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(X(33), cy - 16, 7, 3.8, flip * 0.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = rgba('#ffffff', 0.12);
  ctx.beginPath();
  ctx.ellipse(cx - 2 * flip, cy - 5, 16, 3, 0, 0, Math.PI * 2);
  ctx.fill();
  // Mane, ear, eye, tail.
  ctx.strokeStyle = mane;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(X(15), cy - 8);
  ctx.lineTo(X(27), cy - 23);
  ctx.stroke();
  ctx.fillStyle = mane;
  ctx.beginPath();
  ctx.moveTo(X(28), cy - 24);
  ctx.lineTo(X(27), cy - 29);
  ctx.lineTo(X(31), cy - 23);
  ctx.fill();
  ctx.fillStyle = '#100c08';
  ctx.fillRect(X(32) - 0.8, cy - 19, 1.6, 1.6);
  ctx.strokeStyle = mane;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(X(-21), cy - 3);
  ctx.quadraticCurveTo(X(-27), cy + 6, X(-25), cy + 20);
  ctx.stroke();
  if (r() < 0.4) {
    // A blaze down the face.
    ctx.fillStyle = '#f0ece0';
    ctx.beginPath();
    ctx.ellipse(X(35), cy - 15, 2.5, 1, flip * 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
  return out;
};

/** A maypole on the village green: a tall striped pole, a garland crown and ribbons pegged out round it. */
const maypole: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(140, 250, 50);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.2, 0.3);
  const H = 5.6;
  const [bx, by] = P(ox, oy, 0, 0, 0);
  const [tx, ty] = P(ox, oy, 0, 0, H);
  const ribbons = ['#c83a3a', '#e8c040', '#3a6ac8', '#f0ece0', '#4a9a4a', '#d870a8'];
  // Ribbons from the crown down to pegs in a ring on the grass (the back half first).
  const pegs = Array.from({ length: 8 }, (_, k) => {
    const a = (k / 8) * Math.PI * 2 + r() * 0.2;
    return { a, p: P(ox, oy, Math.cos(a) * 0.9, Math.sin(a) * 0.9, 0), c: ribbons[k % ribbons.length]! };
  });
  const drawRibbon = (q: (typeof pegs)[number]) => {
    ctx.strokeStyle = q.c;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(tx, ty + 6);
    ctx.quadraticCurveTo((tx + q.p[0]) / 2 + 4, (ty + q.p[1]) / 2 + 10, q.p[0], q.p[1]);
    ctx.stroke();
    ctx.fillStyle = '#5a4030';
    ctx.fillRect(q.p[0] - 1, q.p[1] - 3, 2, 4);
  };
  for (const q of pegs) if (Math.sin(q.a) + Math.cos(q.a) < 0) drawRibbon(q);
  // The pole: white with a spiral of red.
  ctx.fillStyle = '#f0ebe0';
  ctx.fillRect(bx - 2.5, ty, 5, by - ty);
  ctx.strokeStyle = '#c83a3a';
  ctx.lineWidth = 1.6;
  for (let y = ty + 4; y < by - 2; y += 9) {
    ctx.beginPath();
    ctx.moveTo(bx - 2.5, y);
    ctx.lineTo(bx + 2.5, y + 5);
    ctx.stroke();
  }
  ctx.fillStyle = rgba('#000000', 0.2);
  ctx.fillRect(bx + 1, ty, 1.5, by - ty);
  // The crown: a hoop of green garland with flowers.
  ctx.strokeStyle = '#3e7a34';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(tx, ty + 6, 9, 4, 0, 0, Math.PI * 2);
  ctx.stroke();
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    ctx.fillStyle = ribbons[k % ribbons.length]!;
    ctx.beginPath();
    ctx.arc(tx + Math.cos(a) * 9, ty + 6 + Math.sin(a) * 4, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#e8c040';
  ctx.beginPath();
  ctx.arc(tx, ty - 2, 2.5, 0, Math.PI * 2);
  ctx.fill();
  for (const q of pegs) if (Math.sin(q.a) + Math.cos(q.a) >= 0) drawRibbon(q);
  return out;
};

/** Straw bee skeps on a low wooden stand, a few bees about them. */
const beehive: PropPainter = (_p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(80, 50, 26);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.45, 0.25);
  isoBox(ctx, ox, oy, -0.4, -0.15, 0.8, 0.3, 0.3, 0.06, { top: '#7a5634' });
  for (const x of [-0.36, 0.3]) isoBox(ctx, ox, oy, x, -0.1, 0.06, 0.06, 0, 0.3, { top: '#5e4028' });
  const n = 1 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const [cx, cy] = P(ox, oy, n === 1 ? 0 : i === 0 ? -0.2 : 0.2, 0, 0.36);
    const w = 11;
    const h = 16;
    // Coiled straw: a dome in bands.
    for (let b = 0; b < 5; b++) {
      const y = cy - (b * h) / 5;
      const ww = w * Math.cos((b / 5) * Math.PI * 0.45);
      ctx.fillStyle = shade('#c8a050', b % 2 ? -0.08 : 0.04);
      ctx.beginPath();
      ctx.ellipse(cx, y - 2, ww, 3.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#d8b462';
    ctx.beginPath();
    ctx.ellipse(cx, cy - h + 1, 4.5, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a1c10';
    ctx.beginPath();
    ctx.ellipse(cx + 2, cy - 1, 2.2, 1.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#2a2010';
  for (let k = 0; k < 5; k++) ctx.fillRect(ox + (r() - 0.5) * 50, oy - 20 - r() * 24, 1.6, 1.2);
  return out;
};

export const YARD_PROPS: Record<string, PropPainter> = {
  beehive,
  maypole,
  horse,
  ducks,
  reeds,
  lilies,
  fenceX: fence('x'),
  fenceY: fence('y'),
  picketX: picket('x'),
  picketY: picket('y'),
  veg,
  chickens,
  laundryX: laundry('x'),
  laundryY: laundry('y'),
  standingStone,
  campfire,
  bollard,
  boat,
  merlons,
  milestone,
  shrine,
  sheep,
  drystoneX: drystone('x'),
  drystoneY: drystone('y'),
  hedgeX: hedge('x'),
  hedgeY: hedge('y'),
  woodpile,
  haystack,
  cart,
  trough,
  anvil,
  flowers,
  stoneSmall,
  marketStall,
  lampPost,
  gravestone,
  scarecrow,
};
