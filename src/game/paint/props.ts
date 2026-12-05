import { paintBlock } from '../vehicles';
import { YARD_PROPS } from './yard';
import { NATURE_PROPS } from './nature';
import { PX_PER_M } from '../iso';
import type { Params, WallPainter } from './tiles';
import type { Ctx, Painted } from './util';
import { INK, P, cylinder, glow, groundEllipse, isoBox, jitter, poly, rgba, rng, shade, str, surface } from './util';

/**
 * Prop painters. Standing props paint in screen space around their ground point with iso boxes and
 * cylinders. Wall props paint flat on a back wall, like the wall painters.
 */

export type PropPainter = (p: Params, seed: number) => Painted;

/** A canvas for a standing prop: `w` wide, `up` pixels above the ground point and `down` below. */
function standing(w: number, up: number, down = 26) {
  return surface(w, up + down, w / 2, up);
}

function legs(ctx: Ctx, ox: number, oy: number, pts: [number, number][], z: number, color: string, t = 0.05) {
  // Back legs first.
  for (const [x, y] of [...pts].sort((a, b) => a[0] + a[1] - (b[0] + b[1]))) isoBox(ctx, ox, oy, x - t / 2, y - t / 2, t, t, 0, z, { top: color }, true);
}

function shadow(ctx: Ctx, ox: number, oy: number, r: number, a = 0.28) {
  groundEllipse(ctx, ox, oy, 0, 0, 0, r);
  ctx.fillStyle = rgba('#000000', a);
  ctx.fill();
}

const tableRound: PropPainter = (p) => {
  const { ctx, out } = standing(96, 70);
  const { ox, oy } = out;
  const top = str(p, 'top', '#9a6638');
  const leg = str(p, 'leg', '#5e3c22');
  shadow(ctx, ox, oy, 0.45);
  isoBox(ctx, ox, oy, -0.06, -0.06, 0.12, 0.12, 0, 0.7, { top: leg });
  cylinder(ctx, ox, oy, 0, 0, 0.22, 0, 0.05, shade(leg, -0.1));
  cylinder(ctx, ox, oy, 0, 0, 0.46, 0.7, 0.05, top);
  // Wood rings on the top.
  const [cx, cy] = P(ox, oy, 0, 0, 0.75);
  ctx.strokeStyle = rgba(INK, 0.2);
  ctx.lineWidth = 0.6;
  for (const k of [0.6, 0.35]) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, 0.46 * 45.25 * k, 0.46 * 22.6 * k, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (p.candle) {
    cylinder(ctx, ox, oy, 0.05, -0.05, 0.035, 0.75, 0.12, '#efe4c8');
    const [fx, fy] = P(ox, oy, 0.05, -0.05, 0.92);
    glow(ctx, fx, fy, 7, '#ffcf7a', 0.6);
    ctx.fillStyle = '#fff3c0';
    ctx.beginPath();
    ctx.ellipse(fx, fy, 1.3, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
    out.anchors = { light: { x: fx - ox, y: fy - oy } };
  }
  // A mug.
  cylinder(ctx, ox, oy, -0.18, 0.12, 0.05, 0.75, 0.1, '#8b6b4a');
  return out;
};

const tableLong: PropPainter = (p) => {
  const { ctx, out } = standing(100, 64);
  const { ox, oy } = out;
  const top = str(p, 'top', '#8d5c33');
  const leg = str(p, 'leg', '#563720');
  legs(
    ctx,
    ox,
    oy,
    [
      [-0.42, -0.32],
      [0.42, -0.32],
      [-0.42, 0.32],
      [0.42, 0.32],
    ],
    0.7,
    leg,
  );
  isoBox(ctx, ox, oy, -0.5, -0.4, 1, 0.8, 0.7, 0.06, { top });
  const [a, b] = [P(ox, oy, -0.5, 0, 0.76), P(ox, oy, 0.5, 0, 0.76)];
  ctx.strokeStyle = rgba(INK, 0.35);
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.moveTo(...a);
  ctx.lineTo(...b);
  ctx.stroke();
  cylinder(ctx, ox, oy, 0.15, -0.1, 0.05, 0.76, 0.1, '#7a5a3c');
  return out;
};

const chair: PropPainter = (p) => {
  const { ctx, out } = standing(70, 64);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#7c4f2c');
  const face = str(p, 'face', '+x');
  shadow(ctx, ox, oy, 0.26, 0.22);
  const back = () => {
    const t = 0.05;
    const b = face === '+x' ? { x0: -0.22, y0: -0.2, w: t, d: 0.4 } : face === '-x' ? { x0: 0.17, y0: -0.2, w: t, d: 0.4 } : face === '+y' ? { x0: -0.2, y0: -0.22, w: 0.4, d: t } : { x0: -0.2, y0: 0.17, w: 0.4, d: t };
    isoBox(ctx, ox, oy, b.x0, b.y0, b.w, b.d, 0.45, 0.5, { top: shade(wood, 0.1), left: shade(wood, 0.02), right: shade(wood, -0.12) });
    // A cut-out in the back rest so it reads as a chair, not a slab.
    const [hx, hy] = P(ox, oy, b.x0 + b.w / 2, b.y0 + b.d / 2, 0.8);
    ctx.fillStyle = rgba(INK, 0.55);
    ctx.beginPath();
    ctx.ellipse(hx, hy, 4, 2.2, face === '+x' || face === '-x' ? -0.46 : 0.46, 0, Math.PI * 2);
    ctx.fill();
  };
  const backBehind = face === '+x' || face === '+y';
  legs(
    ctx,
    ox,
    oy,
    [
      [-0.17, -0.17],
      [0.17, -0.17],
      [-0.17, 0.17],
      [0.17, 0.17],
    ],
    0.42,
    shade(wood, -0.15),
    0.04,
  );
  if (backBehind) back();
  isoBox(ctx, ox, oy, -0.2, -0.2, 0.4, 0.4, 0.42, 0.04, { top: wood });
  if (!backBehind) back();
  return out;
};

const stool: PropPainter = (p) => {
  const { ctx, out } = standing(56, 40);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#86562f');
  shadow(ctx, ox, oy, 0.2, 0.22);
  legs(
    ctx,
    ox,
    oy,
    [
      [-0.1, -0.1],
      [0.12, -0.02],
      [-0.02, 0.12],
    ],
    0.66,
    shade(wood, -0.2),
    0.035,
  );
  cylinder(ctx, ox, oy, 0, 0, 0.17, 0.64, 0.05, wood);
  return out;
};

const bench: PropPainter = (p) => {
  const { ctx, out } = standing(96, 40);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#7c4f2c');
  legs(
    ctx,
    ox,
    oy,
    [
      [-0.4, -0.1],
      [0.4, -0.1],
      [-0.4, 0.1],
      [0.4, 0.1],
    ],
    0.42,
    shade(wood, -0.2),
    0.05,
  );
  isoBox(ctx, ox, oy, -0.5, -0.15, 1, 0.3, 0.42, 0.05, { top: wood });
  return out;
};

const barrel: PropPainter = (p, seed) => {
  const { ctx, out } = standing(64, 64);
  const { ox, oy } = out;
  const wood = jitter(str(p, 'wood', '#8a5a30'), rng(seed), 0.06);
  const hoop = str(p, 'hoop', '#3c3b3a');
  shadow(ctx, ox, oy, 0.36, 0.3);
  cylinder(ctx, ox, oy, 0, 0, 0.3, 0, 0.92, wood, 0.12);
  ctx.strokeStyle = hoop;
  ctx.lineWidth = 1.6;
  for (const z of [0.12, 0.8]) {
    const [cx, cy] = P(ox, oy, 0, 0, z);
    ctx.beginPath();
    ctx.ellipse(cx, cy, 0.31 * 45.25 * 1.04, 0.31 * 22.6 * 1.04, 0, 0, Math.PI);
    ctx.stroke();
  }
  // Staves.
  const [cx, cyTop] = P(ox, oy, 0, 0, 0.92);
  ctx.strokeStyle = rgba(INK, 0.3);
  ctx.lineWidth = 0.6;
  for (const k of [-0.6, -0.2, 0.2, 0.6]) {
    ctx.beginPath();
    ctx.moveTo(cx + k * 13.5, cyTop + 6);
    ctx.lineTo(cx + k * 14.5, cyTop + 34);
    ctx.stroke();
  }
  // Tap.
  isoBox(ctx, ox, oy, 0.28, -0.03, 0.08, 0.06, 0.25, 0.05, { top: '#a08040' });
  return out;
};

const crate: PropPainter = (p, seed) => {
  const { ctx, out } = standing(72, 56);
  const { ox, oy } = out;
  const wood = jitter(str(p, 'wood', '#a07444'), rng(seed), 0.08);
  const dark = str(p, 'dark', '#5f4024');
  shadow(ctx, ox, oy, 0.4, 0.25);
  isoBox(ctx, ox, oy, -0.3, -0.3, 0.6, 0.6, 0, 0.6, { top: shade(wood, 0.1), left: wood, right: shade(wood, -0.25) });
  ctx.strokeStyle = rgba(dark, 0.9);
  ctx.lineWidth = 1.4;
  const line = (a: [number, number], b: [number, number]) => {
    ctx.beginPath();
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    ctx.stroke();
  };
  line(P(ox, oy, -0.3, 0.3, 0.02), P(ox, oy, 0.3, 0.3, 0.58));
  line(P(ox, oy, 0.3, 0.3, 0.02), P(ox, oy, 0.3, -0.3, 0.58));
  return out;
};

const counter: PropPainter = (p) => {
  const { ctx, out } = standing(100, 80);
  const { ox, oy } = out;
  const top = str(p, 'top', '#7a4a28');
  const front = str(p, 'front', '#5c3820');
  const panel = str(p, 'panel', '#6b4224');
  isoBox(ctx, ox, oy, -0.5, -0.32, 1, 0.64, 0, 1.02, { top: front, left: front, right: shade(front, -0.3) });
  // Raised panels on the front (the +y face).
  ctx.save();
  for (const u of [-0.4, 0.05]) {
    const a = P(ox, oy, u, 0.32, 0.85);
    const b = P(ox, oy, u + 0.35, 0.32, 0.85);
    const c = P(ox, oy, u + 0.35, 0.32, 0.15);
    const d = P(ox, oy, u, 0.32, 0.15);
    poly(ctx, [a, b, c, d], panel, rgba(INK, 0.5), 0.6);
    ctx.strokeStyle = rgba('#ffffff', 0.12);
    ctx.beginPath();
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    ctx.stroke();
  }
  ctx.restore();
  isoBox(ctx, ox, oy, -0.5, -0.38, 1, 0.76, 1.02, 0.08, { top });
  if (p.mugs) {
    cylinder(ctx, ox, oy, -0.2, 0.05, 0.05, 1.1, 0.11, '#8b6b4a');
    cylinder(ctx, ox, oy, 0.05, -0.12, 0.05, 1.1, 0.11, '#9c7a52');
    cylinder(ctx, ox, oy, 0.25, 0.1, 0.04, 1.1, 0.2, '#3f6b3a');
  }
  return out;
};

/** A market stall: a trestle board under a striped awning on four poles, goods heaped on top. */
const stall: PropPainter = (p, seed) => {
  const { ctx, out } = standing(130, 2.3 * PX_PER_M + 20, 30);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#7a5230');
  const cloth = str(p, 'cloth', '#b8402c');
  const goods = str(p, 'goods', 'bread');
  shadow(ctx, ox, oy, 0.75, 0.24);
  const W = 0.7;
  const D = 0.45;
  // Poles at the corners, back ones first.
  legs(ctx, ox, oy, [[-W, -D], [W, -D], [-W, D], [W, D]], 2.05, shade(wood, -0.15), 0.06);
  // The board on trestles.
  isoBox(ctx, ox, oy, -W + 0.08, -D + 0.08, (W - 0.08) * 2, (D - 0.08) * 2, 0.78, 0.06, { top: wood });
  isoBox(ctx, ox, oy, -W + 0.12, -D + 0.12, 0.06, (D - 0.12) * 2, 0, 0.78, { top: shade(wood, -0.25) });
  isoBox(ctx, ox, oy, W - 0.18, -D + 0.12, 0.06, (D - 0.12) * 2, 0, 0.78, { top: shade(wood, -0.25) });
  // Goods heaped on the board.
  const r = rng(seed + 7);
  const colors: Record<string, string[]> = {
    bread: ['#c8904a', '#b07838', '#d8a860'],
    produce: ['#c83a2a', '#e0a030', '#5a8a2a', '#8a4a9a'],
    wares: ['#8a8a90', '#6a5a4a', '#b0a070', '#5a6a8a'],
    cloth: ['#3a5a9a', '#9a3a3a', '#d8c8a0', '#4a7a4a'],
  };
  const pal = colors[goods] ?? colors.wares!;
  // A bare stall in a shortage: a couple of things left on the board.
  const heaped = p.bare === true ? 2 : 9;
  for (let i = 0; i < heaped; i++) {
    const x = -W + 0.2 + r() * (W - 0.2) * 2;
    const y = -D + 0.15 + r() * (D - 0.15) * 2;
    const c = pal[Math.floor(r() * pal.length)]!;
    if (goods === 'bread' || goods === 'produce') cylinder(ctx, ox, oy, x, y, goods === 'bread' ? 0.09 : 0.06, 0.84, goods === 'bread' ? 0.07 : 0.06, c);
    else isoBox(ctx, ox, oy, x - 0.07, y - 0.06, 0.14, 0.12, 0.84, 0.08 + r() * 0.1, { top: c });
  }
  // Striped awning, sloping toward the front.
  const stripes = 6;
  for (let i = 0; i < stripes; i++) {
    const x0 = -W - 0.08 + ((W + 0.08) * 2 * i) / stripes;
    const x1 = -W - 0.08 + ((W + 0.08) * 2 * (i + 1)) / stripes;
    const a = P(ox, oy, x0, -D - 0.1, 2.25);
    const b = P(ox, oy, x1, -D - 0.1, 2.25);
    const c = P(ox, oy, x1, D + 0.25, 1.9);
    const d = P(ox, oy, x0, D + 0.25, 1.9);
    poly(ctx, [a, b, c, d], i % 2 ? cloth : '#efe6d2', rgba(INK, 0.45), 0.6);
  }
  return out;
};

const pillar: PropPainter = (p) => {
  const h = 3.4;
  const { ctx, out } = standing(50, h * PX_PER_M + 18, 22);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#6a4226');
  shadow(ctx, ox, oy, 0.3, 0.3);
  isoBox(ctx, ox, oy, -0.2, -0.2, 0.4, 0.4, 0, 0.25, { top: shade(wood, -0.1) });
  isoBox(ctx, ox, oy, -0.15, -0.15, 0.3, 0.3, 0.25, h - 0.25, { top: wood, left: shade(wood, 0.05), right: shade(wood, -0.3) });
  return out;
};

const railing: PropPainter = (p) => {
  const { ctx, out } = standing(80, 60, 30);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#6e4527');
  const side = str(p, 'side', '+y');
  const along = side === '+y' || side === '-y';
  const fixed = side === '+y' ? 0.44 : side === '-y' ? -0.44 : side === '+x' ? 0.44 : -0.44;
  const pt = (a: number): [number, number] => (along ? [a, fixed] : [fixed, a]);
  for (const a of [-0.45, -0.15, 0.15, 0.45]) {
    const [x, y] = pt(a);
    isoBox(ctx, ox, oy, x - 0.03, y - 0.03, 0.06, 0.06, 0, 0.95, { top: shade(wood, -0.1) });
  }
  const [x0, y0] = pt(-0.5);
  isoBox(ctx, ox, oy, along ? x0 : x0 - 0.04, along ? y0 - 0.04 : y0, along ? 1 : 0.08, along ? 0.08 : 1, 0.95, 0.06, { top: wood });
  isoBox(ctx, ox, oy, along ? x0 : x0 - 0.025, along ? y0 - 0.025 : y0, along ? 1 : 0.05, along ? 0.05 : 1, 0.45, 0.04, { top: shade(wood, -0.08) });
  return out;
};

/** The hearth stands out from the left wall into the room; its fire is a separate animated sprite. */
const hearth: PropPainter = (p) => {
  const { ctx, out } = surface(120, 190, 50, 150);
  const { ox, oy } = out;
  const stone = str(p, 'stone', '#8f887d');
  const dark = str(p, 'dark', '#4b463f');
  const r = rng(7);
  // Chimney breast up the wall.
  isoBox(ctx, ox, oy, -0.5, -0.55, 0.3, 1.1, 0, 3.0, { top: shade(stone, -0.2), left: shade(stone, -0.05), right: shade(stone, -0.3) });
  // Firebox.
  isoBox(ctx, ox, oy, -0.5, -0.75, 0.75, 1.5, 0, 1.05, { top: stone, left: shade(stone, -0.1), right: shade(stone, -0.32) });
  // Stones drawn on the front face (the +x face).
  ctx.strokeStyle = rgba(dark, 0.7);
  ctx.lineWidth = 0.7;
  for (let z = 0.15; z < 1.05; z += 0.17) {
    ctx.beginPath();
    ctx.moveTo(...P(ox, oy, 0.25, 0.75, z));
    ctx.lineTo(...P(ox, oy, 0.25, -0.75, z));
    ctx.stroke();
    for (let y = -0.75 + r() * 0.25; y < 0.75; y += 0.3) {
      ctx.beginPath();
      ctx.moveTo(...P(ox, oy, 0.25, y, z));
      ctx.lineTo(...P(ox, oy, 0.25, y, z - 0.17));
      ctx.stroke();
    }
  }
  // Mantel shelf.
  isoBox(ctx, ox, oy, -0.5, -0.85, 0.85, 1.7, 1.05, 0.1, { top: '#6a4428', left: '#55361f', right: '#40281a' });
  // The opening: an arch on the +x face.
  const a = P(ox, oy, 0.25, 0.42, 0.04);
  const b = P(ox, oy, 0.25, -0.42, 0.04);
  const c = P(ox, oy, 0.25, -0.42, 0.62);
  const d = P(ox, oy, 0.25, 0.42, 0.62);
  const top = P(ox, oy, 0.25, 0, 0.86);
  ctx.beginPath();
  ctx.moveTo(...a);
  ctx.lineTo(...b);
  ctx.lineTo(...c);
  ctx.quadraticCurveTo(top[0] + 8, top[1] - 4, d[0], d[1]);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, top[1], 0, a[1]);
  g.addColorStop(0, '#120806');
  g.addColorStop(1, '#3a1608');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = rgba(INK, 0.9);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // Logs.
  isoBox(ctx, ox, oy, -0.05, -0.3, 0.12, 0.6, 0.04, 0.08, { top: '#4a2c18' }, false);
  const fire = P(ox, oy, 0.12, 0, 0.1);
  out.anchors = { fire: { x: fire[0] - ox, y: fire[1] - oy }, light: { x: fire[0] - ox, y: fire[1] - oy - 10 } };
  return out;
};

const bed: PropPainter = (p) => {
  const { ctx, out } = standing(100, 50);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#7c4f2c');
  const sheet = str(p, 'sheet', '#e8dcc0');
  const blanket = str(p, 'blanket', '#6a3a3a');
  shadow(ctx, ox, oy, 0.5, 0.25);
  legs(
    ctx,
    ox,
    oy,
    [
      [-0.42, -0.32],
      [0.42, -0.32],
      [-0.42, 0.32],
      [0.42, 0.32],
    ],
    0.32,
    shade(wood, -0.15),
    0.06,
  );
  isoBox(ctx, ox, oy, -0.46, -0.36, 0.92, 0.72, 0.26, 0.08, { top: wood });
  isoBox(ctx, ox, oy, -0.44, -0.34, 0.88, 0.68, 0.34, 0.1, { top: sheet });
  // Pillow at the head (back), blanket over the foot.
  isoBox(ctx, ox, oy, -0.42, -0.28, 0.22, 0.56, 0.44, 0.06, { top: shade(sheet, 0.05) });
  isoBox(ctx, ox, oy, -0.12, -0.36, 0.58, 0.72, 0.4, 0.06, { top: blanket });
  isoBox(ctx, ox, oy, -0.5, -0.36, 0.06, 0.72, 0.26, 0.5, { top: shade(wood, 0.08) });
  return out;
};

const chest: PropPainter = (p) => {
  const { ctx, out } = standing(76, 52);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#7a4a26');
  const iron = str(p, 'iron', '#3a3836');
  shadow(ctx, ox, oy, 0.36, 0.25);
  isoBox(ctx, ox, oy, -0.32, -0.22, 0.64, 0.44, 0, 0.4, { top: wood });
  if (p.open === true) {
    isoBox(ctx, ox, oy, -0.3, -0.2, 0.6, 0.4, 0.4, 0.01, { top: '#1c120a' }, false);
    isoBox(ctx, ox, oy, -0.34, -0.24, 0.04, 0.48, 0.4, 0.4, { top: shade(wood, 0.1) });
  } else {
    isoBox(ctx, ox, oy, -0.33, -0.23, 0.66, 0.46, 0.4, 0.12, { top: shade(wood, 0.12) });
  }
  ctx.strokeStyle = iron;
  ctx.lineWidth = 1.6;
  for (const x of [-0.2, 0.2]) {
    ctx.beginPath();
    ctx.moveTo(...P(ox, oy, x, 0.22, 0));
    ctx.lineTo(...P(ox, oy, x, 0.22, p.open === true ? 0.4 : 0.52));
    ctx.stroke();
  }
  ctx.fillStyle = '#c8a040';
  const [lx, ly] = P(ox, oy, 0, 0.23, 0.36);
  ctx.fillRect(lx - 1.5, ly - 2, 3, 4);
  return out;
};

const cupboard: PropPainter = (p) => {
  const { ctx, out } = standing(84, 96);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#6e4426');
  const dark = str(p, 'dark', '#43281a');
  shadow(ctx, ox, oy, 0.42, 0.25);
  isoBox(ctx, ox, oy, -0.36, -0.24, 0.72, 0.48, 0, 1.9, { top: shade(wood, 0.1), left: wood, right: shade(wood, -0.25) });
  ctx.strokeStyle = rgba(dark, 0.9);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(...P(ox, oy, 0, 0.24, 0.1));
  ctx.lineTo(...P(ox, oy, 0, 0.24, 1.8));
  ctx.stroke();
  ctx.fillStyle = '#c8a040';
  for (const x of [-0.05, 0.05]) {
    const [hx, hy] = P(ox, oy, x, 0.24, 1);
    ctx.fillRect(hx - 1, hy - 1, 2, 2);
  }
  return out;
};

const desk: PropPainter = (p) => {
  const { ctx, out } = standing(90, 60);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#5a3a22');
  const paper = str(p, 'paper', '#efe4c8');
  shadow(ctx, ox, oy, 0.4, 0.25);
  legs(
    ctx,
    ox,
    oy,
    [
      [-0.36, -0.22],
      [0.36, -0.22],
      [-0.36, 0.22],
      [0.36, 0.22],
    ],
    0.72,
    shade(wood, -0.15),
    0.05,
  );
  isoBox(ctx, ox, oy, -0.4, -0.27, 0.8, 0.54, 0.72, 0.05, { top: wood });
  isoBox(ctx, ox, oy, 0.05, -0.25, 0.32, 0.5, 0.52, 0.18, { top: shade(wood, -0.05) });
  isoBox(ctx, ox, oy, -0.25, -0.12, 0.22, 0.28, 0.77, 0.004, { top: paper }, false);
  cylinder(ctx, ox, oy, 0.18, -0.12, 0.04, 0.77, 0.06, '#1c1c24');
  return out;
};

const trapdoor: PropPainter = (p) => {
  const { ctx, out } = standing(80, 50, 30);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#6a4426');
  const iron = str(p, 'iron', '#2f2e2c');
  if (p.open === true) {
    isoBox(ctx, ox, oy, -0.4, -0.4, 0.8, 0.8, 0, 0.001, { top: '#120a06' }, true);
    // The lid stands up against the back edge.
    isoBox(ctx, ox, oy, -0.42, -0.4, 0.05, 0.8, 0, 0.75, { top: shade(wood, 0.1), left: wood, right: shade(wood, -0.2) });
    return out;
  }
  isoBox(ctx, ox, oy, -0.4, -0.4, 0.8, 0.8, 0, 0.03, { top: wood });
  ctx.strokeStyle = rgba(INK, 0.45);
  ctx.lineWidth = 0.7;
  for (const y of [-0.13, 0.13]) {
    ctx.beginPath();
    ctx.moveTo(...P(ox, oy, -0.4, y, 0.03));
    ctx.lineTo(...P(ox, oy, 0.4, y, 0.03));
    ctx.stroke();
  }
  ctx.strokeStyle = iron;
  ctx.lineWidth = 1.4;
  const [rx, ry] = P(ox, oy, 0.22, 0, 0.03);
  ctx.beginPath();
  ctx.ellipse(rx, ry, 3.2, 1.8, 0, 0, Math.PI * 2);
  ctx.stroke();
  return out;
};

const looseBoard: PropPainter = (p) => {
  const { ctx, out } = standing(70, 30, 24);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#8a5a34');
  const dark = str(p, 'dark', '#2a1a10');
  isoBox(ctx, ox, oy, -0.42, -0.1, 0.84, 0.16, 0, 0.001, { top: dark }, false);
  ctx.save();
  ctx.translate(0, -2);
  isoBox(ctx, ox, oy, -0.42, -0.08, 0.84, 0.14, 0, 0.03, { top: shade(wood, 0.08) });
  ctx.restore();
  return out;
};

/* ---------- outdoors ---------- */

/** A ball of leaves: a dark base and lighter clumps toward the sun (up and left). */
function foliage(ctx: Ctx, cx: number, cy: number, rx: number, ry: number, base: string, r: () => number, clumps = 14): void {
  ctx.fillStyle = shade(base, -0.25);
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < clumps; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 0.75;
    const x = cx + Math.cos(a) * rx * d;
    const y = cy + Math.sin(a) * ry * d;
    const lit = (cx - x) / rx + (cy - y) / ry;
    ctx.fillStyle = jitter(shade(base, lit * 0.12), r, 0.06);
    ctx.beginPath();
    ctx.arc(x, y, rx * (0.28 + r() * 0.18), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = rgba(INK, 0.35);
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
}

const treeOak: PropPainter = (p, seed) => {
  const r = rng(seed);
  const h = 4.2 + r() * 1.2;
  const { ctx, out } = standing(150, h * PX_PER_M + 20, 30);
  const { ox, oy } = out;
  const bark = str(p, 'bark', '#5a4030');
  const leaf = jitter(str(p, 'leaf', '#4f7a3a'), r, 0.08);
  shadow(ctx, ox, oy, 0.9, 0.3);
  cylinder(ctx, ox, oy, 0, 0, 0.16, 0, h * 0.5, bark);
  const [cx, cy] = P(ox, oy, 0, 0, h * 0.68);
  foliage(ctx, cx, cy, 58 + r() * 10, 50 + r() * 8, leaf, r, 18);
  return out;
};

/** A fruit tree in an orchard: a short crooked trunk, a low round crown with apples (or blossom) in it. */
const treeApple: PropPainter = (p, seed) => {
  const r = rng(seed);
  const h = 2.6 + r() * 0.6;
  const { ctx, out } = standing(110, h * PX_PER_M + 16, 26);
  const { ox, oy } = out;
  const bark = str(p, 'bark', '#5e4434');
  const leaf = jitter(str(p, 'leaf', '#5a8a3c'), r, 0.08);
  shadow(ctx, ox, oy, 0.75, 0.28);
  cylinder(ctx, ox, oy, 0, 0, 0.1, 0, h * 0.45, bark);
  const [cx, cy] = P(ox, oy, 0, 0, h * 0.66);
  foliage(ctx, cx, cy, 40 + r() * 6, 32 + r() * 5, leaf, r, 14);
  const fruit = r() < 0.75 ? ['#c8322a', '#d8502a', '#b02a2a'] : ['#d8c040', '#c8b030'];
  for (let k = 0; k < 14; k++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r());
    ctx.fillStyle = fruit[Math.floor(r() * fruit.length)]!;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * d * 32, cy + Math.sin(a) * d * 22, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba('#ffffff', 0.4);
    ctx.fillRect(cx + Math.cos(a) * d * 32 - 1, cy + Math.sin(a) * d * 22 - 1.2, 0.9, 0.9);
  }
  return out;
};

const treePine: PropPainter = (p, seed) => {
  const r = rng(seed);
  const h = 5 + r() * 1.5;
  const { ctx, out } = standing(110, h * PX_PER_M + 12, 26);
  const { ox, oy } = out;
  const bark = str(p, 'bark', '#4e3628');
  const leaf = jitter(str(p, 'leaf', '#2f5a3c'), r, 0.06);
  shadow(ctx, ox, oy, 0.6, 0.3);
  cylinder(ctx, ox, oy, 0, 0, 0.1, 0, h * 0.3, bark);
  const [cx, base] = P(ox, oy, 0, 0, h * 0.2);
  const [, tip] = P(ox, oy, 0, 0, h);
  const tiers = 4;
  for (let i = 0; i < tiers; i++) {
    const t0 = i / tiers;
    const y0 = base + (tip - base) * t0 * 0.85;
    const y1 = base + (tip - base) * Math.min(1, t0 * 0.85 + 0.42);
    const w = 44 * (1 - t0 * 0.7);
    poly(
      ctx,
      [
        [cx - w, y0],
        [cx, y1],
        [cx + w, y0],
        [cx, y0 + 8],
      ],
      shade(leaf, -0.08 + i * 0.05),
      rgba(INK, 0.35),
      0.8,
    );
    poly(
      ctx,
      [
        [cx - w * 0.9, y0 - 1],
        [cx, y1 + 2],
        [cx - w * 0.1, y0 + 6],
      ],
      rgba('#ffffff', 0.08),
    );
  }
  return out;
};

const bush: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(80, 50, 24);
  const { ox, oy } = out;
  shadow(ctx, ox, oy, 0.45, 0.25);
  const [cx, cy] = P(ox, oy, 0, 0, 0.45);
  foliage(ctx, cx, cy, 28, 20, jitter(str(p, 'leaf', '#5a7f3c'), r, 0.08), r, 9);
  return out;
};

const rock: PropPainter = (p, seed) => {
  const r = rng(seed);
  const { ctx, out } = standing(80, 46, 24);
  const { ox, oy } = out;
  const base = jitter(str(p, 'base', '#8a867c'), r, 0.08);
  shadow(ctx, ox, oy, 0.42, 0.28);
  const pts: [number, number][] = [];
  for (let i = 0; i < 7; i++) {
    const a = Math.PI + (i / 6) * Math.PI;
    const k = 0.75 + r() * 0.3;
    pts.push([ox + Math.cos(a) * 26 * k, oy + 4 + Math.sin(a) * 30 * k]);
  }
  poly(ctx, pts, base, rgba(INK, 0.5), 0.9);
  poly(ctx, [pts[1]!, pts[2]!, pts[3]!, [ox, oy - 4]], shade(base, 0.12));
  poly(ctx, [pts[4]!, pts[5]!, pts[6]!, [ox + 6, oy + 2]], shade(base, -0.18));
  return out;
};

const well: PropPainter = (p) => {
  const { ctx, out } = standing(96, 120, 30);
  const { ox, oy } = out;
  const stone = str(p, 'stone', '#8f887d');
  const wood = str(p, 'wood', '#6a4226');
  shadow(ctx, ox, oy, 0.6, 0.3);
  cylinder(ctx, ox, oy, 0, 0, 0.5, 0, 0.8, stone);
  const [cx, cy] = P(ox, oy, 0, 0, 0.8);
  ctx.fillStyle = '#141820';
  ctx.beginPath();
  ctx.ellipse(cx, cy, 26, 13, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const x of [-0.42, 0.42]) isoBox(ctx, ox, oy, x - 0.04, -0.04, 0.08, 0.08, 0.8, 1.3, { top: wood });
  isoBox(ctx, ox, oy, -0.5, -0.04, 1, 0.08, 1.95, 0.08, { top: shade(wood, 0.08) });
  // A little roof.
  const a = P(ox, oy, -0.6, 0, 2.05);
  const b = P(ox, oy, 0.6, 0, 2.05);
  const t = P(ox, oy, 0, 0, 2.5);
  poly(
    ctx,
    [
      [a[0], a[1] + 10],
      [t[0] - 2, t[1]],
      [t[0] + 2, t[1]],
      [b[0], b[1] + 10],
      [b[0], b[1]],
      [a[0], a[1]],
    ],
    '#6b3b2a',
    rgba(INK, 0.5),
    0.8,
  );
  return out;
};

/** A town fountain: a wide stone basin of water, a column with a small bowl spilling into it. */
const fountain: PropPainter = (p) => {
  const { ctx, out } = standing(150, 120, 50);
  const { ox, oy } = out;
  const stone = str(p, 'stone', '#a8a090');
  shadow(ctx, ox, oy, 1.05, 0.3);
  cylinder(ctx, ox, oy, 0, 0, 0.98, 0, 0.5, stone);
  const water = (r: number, z: number) => {
    const [cx, cy] = P(ox, oy, 0, 0, z);
    const rx = (r * 64) / Math.SQRT2;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rx);
    g.addColorStop(0, '#5f94b0');
    g.addColorStop(1, '#2f5a74');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, rx / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    // Rings where the water falls.
    ctx.strokeStyle = rgba('#e8f4fa', 0.45);
    ctx.lineWidth = 0.8;
    for (const k of [0.35, 0.6]) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * k, (rx * k) / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  };
  water(0.86, 0.48);
  cylinder(ctx, ox, oy, 0, 0, 0.16, 0.48, 0.85, shade(stone, -0.05));
  cylinder(ctx, ox, oy, 0, 0, 0.42, 1.3, 0.14, stone);
  water(0.34, 1.43);
  cylinder(ctx, ox, oy, 0, 0, 0.07, 1.43, 0.35, shade(stone, 0.05));
  // The spout and the water spilling over the bowl's rim on every side.
  const [sx, sy] = P(ox, oy, 0, 0, 1.8);
  ctx.fillStyle = rgba('#e8f4fa', 0.9);
  ctx.beginPath();
  ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = rgba('#dceef6', 0.7);
  ctx.lineWidth = 1.2;
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2;
    const [x0, y0] = P(ox, oy, Math.cos(a) * 0.4, Math.sin(a) * 0.4, 1.42);
    const [x1, y1] = P(ox, oy, Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0.5);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(x0 + (x1 - x0) * 0.6, y0, x1, y1);
    ctx.stroke();
  }
  return out;
};

const signpost: PropPainter = (p) => {
  const { ctx, out } = standing(80, 96, 24);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#7a5530');
  shadow(ctx, ox, oy, 0.2, 0.3);
  isoBox(ctx, ox, oy, -0.05, -0.05, 0.1, 0.1, 0, 2.1, { top: wood });
  isoBox(ctx, ox, oy, -0.45, -0.03, 0.9, 0.04, 1.75, 0.22, { top: shade(wood, 0.12) });
  isoBox(ctx, ox, oy, -0.03, -0.4, 0.04, 0.8, 1.45, 0.2, { top: shade(wood, 0.05) });
  return out;
};

/** A house door on the street side of a house: on the tile's back edge, facing the camera. */
const houseDoor: PropPainter = (p) => {
  const { ctx, out } = standing(70, 100, 26);
  const { ox, oy } = out;
  const wood = str(p, 'wood', '#5e3a22');
  const side = str(p, 'side', '-y');
  const q = (u: number, z: number): [number, number] => (side === '-x' ? P(ox, oy, -0.5, u, z) : P(ox, oy, u, -0.5, z));
  const open = p.open === true;
  poly(ctx, [q(-0.42, 0), q(-0.42, 2.1), q(0.42, 2.1), q(0.42, 0)], '#3a2c22', rgba(INK, 0.6), 1);
  if (!open) {
    poly(ctx, [q(-0.36, 0), q(-0.36, 1.95), q(0.36, 1.95), q(0.36, 0)], wood, rgba(INK, 0.5), 0.8);
    ctx.strokeStyle = rgba(INK, 0.3);
    ctx.lineWidth = 0.7;
    for (const u of [-0.12, 0.12]) {
      const [a, b] = [q(u, 0.05), q(u, 1.9)];
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    const [hx, hy] = q(0.24, 1);
    ctx.fillStyle = '#c9a55a';
    ctx.beginPath();
    ctx.arc(hx, hy, 1.6, 0, Math.PI * 2);
    ctx.fill();
  } else {
    poly(ctx, [q(-0.36, 0), q(-0.36, 1.95), q(0.36, 1.95), q(0.36, 0)], '#120d0a');
  }
  // The doorstep.
  const st = side === '-x' ? [-0.5, -0.45, 0.25, 0.9] : [-0.45, -0.5, 0.9, 0.25];
  isoBox(ctx, ox, oy, st[0]!, st[1]!, st[2]!, st[3]!, 0, 0.08, { top: '#8a857c' });
  return out;
};

/** A plain box: placeholder art for deck fittings until the pack has sprites. */
const block: PropPainter = (p) => paintBlock(p);

/** Nothing to see: the other tiles of a big thing on a micro map (it is drawn once, from its first tile). */
const none: PropPainter = () => surface(2, 2, 1, 1).out;

export const PROPS: Record<string, PropPainter> = {
  block,
  none,
  tableRound,
  tableLong,
  chair,
  stool,
  bench,
  barrel,
  crate,
  counter,
  stall,
  pillar,
  railing,
  hearth,
  bed,
  chest,
  cupboard,
  desk,
  trapdoor,
  looseBoard,
  treeOak,
  treeApple,
  treePine,
  bush,
  rock,
  well,
  fountain,
  signpost,
  houseDoor,
  ...YARD_PROPS,
  ...NATURE_PROPS,
};

/* ---------- wall props (flat on the wall, 64 wide, v down from the wall top) ---------- */

const shelf: WallPainter = (ctx, p, r, h) => {
  const wood = str(p, 'wood', '#6b4326');
  const bottles = ['#3f6b3a', '#6a2a2a', '#c49a3a', '#2f4a6a', '#5a3a6a', '#8a8a7a'];
  for (const v of [h - 1.9 * PX_PER_M, h - 1.35 * PX_PER_M]) {
    let u = 9;
    while (u < 56) {
      const bw = 4 + r() * 3;
      const bh = 10 + r() * 9;
      const c = bottles[Math.floor(r() * bottles.length)]!;
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.roundRect(u, v - bh, bw, bh, [2, 2, 0.5, 0.5]);
      ctx.fill();
      ctx.fillRect(u + bw / 2 - 1, v - bh - 4, 2, 4);
      ctx.fillStyle = rgba('#ffffff', 0.4);
      ctx.fillRect(u + 1, v - bh + 2, 1, bh - 4);
      u += bw + 1.5 + r() * 3;
    }
    ctx.fillStyle = wood;
    ctx.fillRect(6, v, 54, 3.5);
    ctx.fillStyle = rgba('#000000', 0.35);
    ctx.fillRect(6, v + 3.5, 54, 3);
  }
};

const lampWall: WallPainter = (ctx, p, _r, h) => {
  const metal = str(p, 'metal', '#b48a3c');
  const v = h - 2.0 * PX_PER_M;
  glow(ctx, 32, v, 30, '#ffc77a', 0.35);
  ctx.strokeStyle = shade(metal, -0.4);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(32, v + 16);
  ctx.lineTo(32, v + 8);
  ctx.stroke();
  ctx.fillStyle = metal;
  ctx.fillRect(28, v + 7, 8, 2.5);
  ctx.fillStyle = rgba('#fff0c0', 0.9);
  ctx.beginPath();
  ctx.roundRect(28.5, v - 6, 7, 13, 2.5);
  ctx.fill();
  glow(ctx, 32, v, 9, '#fff0b0', 0.9);
  ctx.fillStyle = metal;
  ctx.beginPath();
  ctx.moveTo(26.5, v - 6);
  ctx.lineTo(32, v - 11);
  ctx.lineTo(37.5, v - 6);
  ctx.closePath();
  ctx.fill();
};

const painting: WallPainter = (ctx, p, _r, h) => {
  const frame = str(p, 'frame', '#a07a32');
  const v = h - 2.3 * PX_PER_M;
  ctx.fillStyle = frame;
  ctx.fillRect(10, v, 44, 32);
  const g = ctx.createLinearGradient(0, v + 3, 0, v + 29);
  g.addColorStop(0, '#d8a56a');
  g.addColorStop(0.55, '#7a8aa0');
  g.addColorStop(1, '#2a4a6a');
  ctx.fillStyle = g;
  ctx.fillRect(13, v + 3, 38, 26);
  ctx.fillStyle = '#3a2a1a';
  ctx.beginPath();
  ctx.moveTo(22, v + 21);
  ctx.lineTo(42, v + 21);
  ctx.lineTo(39, v + 25);
  ctx.lineTo(25, v + 25);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#efe6d2';
  ctx.beginPath();
  ctx.moveTo(31, v + 7);
  ctx.lineTo(31, v + 20);
  ctx.lineTo(24, v + 20);
  ctx.closePath();
  ctx.moveTo(33, v + 9);
  ctx.lineTo(33, v + 20);
  ctx.lineTo(40, v + 20);
  ctx.closePath();
  ctx.fill();
};

const door: WallPainter = (ctx, p, _r, h) => {
  const wood = str(p, 'wood', '#5e3a20');
  const iron = str(p, 'iron', '#2f2e2c');
  const top = h - 2.1 * PX_PER_M;
  ctx.fillStyle = '#1c120a';
  ctx.beginPath();
  ctx.moveTo(10, h);
  ctx.lineTo(10, top + 12);
  ctx.quadraticCurveTo(32, top - 8, 54, top + 12);
  ctx.lineTo(54, h);
  ctx.closePath();
  ctx.fill();
  ctx.save();
  ctx.clip();
  if (p.open === true) {
    // Open: the night street through the doorway, and the leaf swung in against the hinge side.
    const g = ctx.createLinearGradient(0, top, 0, h);
    g.addColorStop(0, '#1b2440');
    g.addColorStop(0.7, '#2c3550');
    g.addColorStop(1, '#3a3a40');
    ctx.fillStyle = g;
    ctx.fillRect(10, top - 10, 44, h - top + 10);
    ctx.fillStyle = rgba('#d8e0ff', 0.5);
    ctx.beginPath();
    ctx.arc(40, top + 14, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = shade(wood, -0.2);
    ctx.fillRect(10, top - 10, 9, h - top + 10);
    ctx.fillStyle = iron;
    ctx.fillRect(10, top + 18, 9, 3);
    ctx.fillRect(10, h - 22, 9, 3);
    ctx.restore();
    return;
  }
  for (let u = 12; u < 54; u += 7) {
    ctx.fillStyle = shade(wood, (u % 14) / 140 - 0.03);
    ctx.fillRect(u, top - 10, 6.4, h - top + 10);
  }
  ctx.fillStyle = iron;
  ctx.fillRect(10, top + 18, 44, 3);
  ctx.fillRect(10, h - 22, 44, 3);
  ctx.restore();
  ctx.strokeStyle = iron;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(46, h - 40, 3, 0, Math.PI * 2);
  ctx.stroke();
};

/** The arch of a door between rooms, in the wall's flat space. */
function arch(ctx: Parameters<WallPainter>[0], h: number): void {
  const top = h - 2.1 * PX_PER_M;
  ctx.beginPath();
  ctx.moveTo(12, h);
  ctx.lineTo(12, top + 10);
  ctx.quadraticCurveTo(32, top - 6, 52, top + 10);
  ctx.lineTo(52, h);
  ctx.closePath();
}

/** Cuts the doorway out of a wall between rooms (drawn over the wall painting, so you see through when open). */
export const doorway: WallPainter = (ctx, _p, _r, h) => {
  ctx.save();
  arch(ctx, h);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fill();
  ctx.restore();
  arch(ctx, h);
  ctx.strokeStyle = rgba(INK, 0.8);
  ctx.lineWidth = 2;
  ctx.stroke();
};

/** A plank door between rooms: shut in the arch, or swung back against the hinge side. */
const doorInner: WallPainter = (ctx, p, _r, h) => {
  const wood = str(p, 'wood', '#7a4e2c');
  const iron = str(p, 'iron', '#2f2e2c');
  const top = h - 2.1 * PX_PER_M;
  if (p.open === true) {
    ctx.fillStyle = shade(wood, -0.2);
    ctx.fillRect(12, top - 4, 7, h - top + 4);
    ctx.fillStyle = iron;
    ctx.fillRect(12, top + 16, 7, 2.5);
    ctx.fillRect(12, h - 20, 7, 2.5);
    return;
  }
  ctx.save();
  arch(ctx, h);
  ctx.clip();
  for (let u = 12; u < 52; u += 8) {
    ctx.fillStyle = shade(wood, (u % 16) / 160 - 0.03);
    ctx.fillRect(u, top - 10, 7.4, h - top + 10);
  }
  ctx.fillStyle = iron;
  ctx.fillRect(12, top + 16, 40, 2.5);
  ctx.fillRect(12, h - 20, 40, 2.5);
  ctx.restore();
  ctx.fillStyle = iron;
  ctx.beginPath();
  ctx.arc(45, h - 38, 2.2, 0, Math.PI * 2);
  ctx.fill();
};

export const WALL_PROPS: Record<string, WallPainter> = { shelf, lampWall, painting, door, doorInner };

/** Fire frames for the hearth: tongues of flame that the renderer cycles. */
export function paintFire(frame: number, frames: number): Painted {
  const { ctx, out } = surface(40, 40, 20, 34);
  const { ox, oy } = out;
  const r = rng(1000 + frame);
  const t = frame / frames;
  const tongue = (x: number, h: number, w: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(ox + x - w, oy);
    ctx.quadraticCurveTo(ox + x - w * 0.8, oy - h * 0.6, ox + x + Math.sin(t * 6.28 + x) * 2, oy - h);
    ctx.quadraticCurveTo(ox + x + w * 0.8, oy - h * 0.6, ox + x + w, oy);
    ctx.closePath();
    ctx.fill();
  };
  glow(ctx, ox, oy - 8, 18, '#ff7a20', 0.55);
  for (let k = 0; k < 5; k++) tongue((k - 2) * 4 + (r() - 0.5) * 2, 14 + r() * 12 + Math.sin(t * 6.28 + k) * 3, 4 + r() * 2, '#e2461a');
  for (let k = 0; k < 4; k++) tongue((k - 1.5) * 3.5 + (r() - 0.5) * 2, 10 + r() * 8, 3, '#ff9a2a');
  for (let k = 0; k < 3; k++) tongue((k - 1) * 3 + (r() - 0.5), 5 + r() * 5, 2.2, '#ffe27a');
  return out;
}

/** Soft white blob used to paint lights into the light map (tinted per light). */
export function paintLightBlob(): Painted {
  const { ctx, out } = surface(128, 128, 64, 64);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return out;
}

/** A tap marker for the floor. */
export function paintMarker(): Painted {
  const { ctx, out } = surface(40, 24, 20, 12);
  ctx.strokeStyle = 'rgba(255,236,190,0.9)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.ellipse(20, 12, 13, 6.5, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,236,190,0.25)';
  ctx.fill();
  return out;
}
