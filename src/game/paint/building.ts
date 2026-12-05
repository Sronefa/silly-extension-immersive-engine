import type { BuildingDef } from '../pack';
import type { Ctx, Painted } from './util';
import { INK, P, jitter, mix, rgba, rng, shade, surface } from './util';

/**
 * A whole building seen from outside, painted once: stone plinth, walls in the local way of building (half
 * timbering, stone, brick, logs, adobe, whitewash), windows with shutters and flower boxes, a door frame
 * around the street door (the door itself is the house-door prop), a pitched roof with overhang (thatch, slate,
 * clay tiles, shingles, stone slabs or turf; gabled or hipped) or a flat roof with a parapet, a chimney, and
 * signs of its use (an inn's sign and lantern, a smithy's forge chimney, a stable's barn doors, a temple's bell).
 *
 * Only the two faces toward the viewer show (south, +y, lower left; east, +x, lower right), so only those are
 * painted in detail. Everything is drawn in meters on the building's own planes. The origin is the footprint's
 * north corner on the ground; anchors give the chimney top (smoke), lit windows and lanterns.
 */

/** Canvas pixels per world pixel for buildings (they are big: a little softer than props, a lot less memory). */
export const BUILDING_SCALE = 1.25;
/** In a crowded town (many buildings in view) they are painted at 1:1, to keep texture memory low on phones. */
export const BUILDING_SCALE_CROWDED = 1;
const STOREY_M = 2.8;
const PLINTH_M = 0.35;

type Pt = [number, number];
type V3 = [number, number, number];

const PLASTER = ['#e8dcc0', '#e2d2ae', '#efe6d2', '#d9c49a', '#e6cfc0', '#d6dccb', '#ece4d4'];
const TIMBER = ['#4a2f1d', '#5b3a22', '#3b2a1e', '#6a4a2e'];
const STONE = ['#9a948a', '#8c857a', '#a49a88', '#8a8a84', '#a8a08e'];
const BRICK = ['#9a4a32', '#8a3e2a', '#a65a3a', '#93503a'];
const LOG = ['#7a5232', '#6e4a2c', '#86603c', '#73553a'];
const ADOBE = ['#c9a27a', '#d4ad84', '#bf9670', '#d8b890'];
const SHUTTER = ['#3f6b4a', '#3d5a7a', '#7a3a32', '#6b5a3a', '#2f4f5f', '#5a6a3a', '#8a6a2a'];
const ROOF: Record<string, { base: string; dark: string; pitch: number; over: number }> = {
  thatch: { base: '#b8944e', dark: '#7a5a2a', pitch: 50, over: 0.5 },
  slate: { base: '#56606e', dark: '#2e3540', pitch: 42, over: 0.3 },
  tile: { base: '#b45e3c', dark: '#6e3220', pitch: 33, over: 0.35 },
  shingle: { base: '#76604a', dark: '#40342a', pitch: 42, over: 0.35 },
  stone: { base: '#8a877e', dark: '#4e4c47', pitch: 30, over: 0.25 },
  turf: { base: '#66803e', dark: '#3a4a22', pitch: 28, over: 0.3 },
  flat: { base: '#b89a74', dark: '#7a6248', pitch: 0, over: 0 },
};

interface Opening {
  /** Face: S (+y) or E (+x); u along the face (m from its west / north end); z of the sill; size. */
  face: 'S' | 'E';
  u: number;
  z: number;
  w: number;
  h: number;
  kind: 'window' | 'door' | 'barn' | 'round';
}

/** Paint a building. The result's origin is the north corner of the footprint at the building's floor level. */
export function paintBuilding(b: BuildingDef, scale = BUILDING_SCALE): Painted {
  if (b.use === 'mill') return paintMill(b, scale);
  const wing = wingOf(b);
  if (wing) return paintL(b, wing, scale);
  return paintBlock(b, scale);
}

/**
 * Some houses are L-shaped: a lower back wing at the east end, its roof across the main one and its gable to the
 * east, leaving a nook in the back west corner (a yard behind, where the footprint has no house). Only where there is room for both, and the
 * street door stays on the front block.
 */
function wingOf(b: BuildingDef): { dn: number; w1: number } | null {
  const W = b.size[1];
  const D = b.size[0];
  if (b.roof === 'flat' || b.walls === 'adobe' || b.use === 'temple' || b.use === 'mill' || W < 5 || D < 5) return null;
  if (b.door?.side === '+x' && D < 6) return null;
  if (rng(b.seed * 13 + 3)() > 0.45) return null;
  const dn = D >= 7 ? 3 : 2;
  const w1 = Math.max(3, Math.min(W - 2, Math.round(W * 0.55)));
  return { dn, w1 };
}

function paintL(b: BuildingDef, wing: { dn: number; w1: number }, scale: number): Painted {
  const W = b.size[1];
  const D = b.size[0];
  const { dn, w1 } = wing;
  const door = b.door ? (b.door.side === '+x' ? { side: '+x' as const, u: b.door.u - dn } : b.door) : null;
  const main = paintBlock({ ...b, size: [D - dn, W], door }, scale, true);
  const wingRoof = b.roof === 'hip' ? 'hip' : b.roof === 'gable-x' ? 'gable-y' : 'gable-x';
  const wingStoreys = Math.max(1, b.storeys - (rng(b.seed * 17 + 1)() < 0.6 ? 1 : 0));
  // A lower wing's chimney would stand alone above the main roof, its foot hidden: it has none.
  const back = paintBlock({ ...b, size: [dn, w1], door: null, roof: wingRoof, storeys: wingStoreys, use: b.use === 'tavern' || b.use === 'shop' || b.use === 'hall' ? 'home' : b.use, seed: b.seed + 7919 }, scale, true, wingStoreys >= b.storeys);
  // The main block stands dn meters south of the origin, the wing (W - w1) meters east: their origins on screen.
  const mx = -dn * 32;
  const my = dn * 16;
  const wx = (W - w1) * 32;
  const wy = (W - w1) * 16;
  const sz = (q: Painted) => ({ w: q.canvas.width / scale, h: q.canvas.height / scale });
  const ms = sz(main);
  const bs = sz(back);
  const left = Math.ceil(Math.max(back.ox - wx, main.ox - mx) / 4) * 4;
  const up = Math.ceil(Math.max(back.oy - wy, main.oy - my) / 4) * 4;
  const right = Math.max(bs.w - back.ox + wx, ms.w - main.ox + mx);
  const down = Math.max(bs.h - back.oy + wy, ms.h - main.oy + my);
  const { ctx, out } = surface(left + right, up + down, left, up, scale);
  const ox = out.ox;
  const oy = out.oy;
  const p3 = (v: V3): Pt => P(ox, oy, v[0], v[1], v[2]);
  // The nook: yard ground in the back corner (mostly hidden behind the house).
  const r = rng(b.seed * 19 + 7);
  poly(ctx, [p3([0, 0, 0]), p3([W - w1, 0, 0]), p3([W - w1, dn, 0]), p3([0, dn, 0])], jitter('#6f7f45', r, 0.05));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(back.canvas, Math.round((ox + wx - back.ox) * scale), Math.round((oy + wy - back.oy) * scale));
  ctx.drawImage(main.canvas, Math.round((ox + mx - main.ox) * scale), Math.round((oy + my - main.oy) * scale));
  ctx.restore();
  // Anchors: the main block's (moved to our origin); of the wing only its east windows show.
  const anchors: Record<string, { x: number; y: number }> = {};
  for (const [k, v] of Object.entries(main.anchors ?? {})) anchors[k] = { x: v.x + mx, y: v.y + my };
  let n = 0;
  for (const [k, v] of Object.entries(back.anchors ?? {})) if (k.startsWith('win') && k.endsWith('E')) anchors[`win${90 + n++}E`] = { x: v.x + wx, y: v.y + wy };
  out.anchors = anchors;
  return finish(ctx, out, scale);
}

function paintBlock(b: BuildingDef, scale: number, part = false, chimneyOk = true): Painted {
  const r = rng(b.seed * 7 + 13);
  const W = b.size[1];
  const D = b.size[0];
  const E = b.storeys * STOREY_M;
  const roofKind = b.roof;
  const mat = ROOF[b.roofMat] ?? ROOF.thatch!;
  const flat = roofKind === 'flat' || b.walls === 'adobe';
  const pitch = flat ? 0 : (mat.pitch * Math.PI) / 180;
  const tanp = Math.tan(pitch);
  const o = flat ? 0 : mat.over;
  // Ridge height above the eave.
  const span = roofKind === 'gable-y' ? W : roofKind === 'hip' ? Math.min(W, D) : D;
  const rise = flat ? 0 : (span / 2) * tanp;
  // A church has a bell tower at its front corner (a square stone tower with a spire) instead of a chimney.
  const tower = b.use === 'temple' && !flat && Math.min(W, D) >= 4 ? Math.min(3, Math.max(2, Math.min(W, D) * 0.5)) : 0;
  const towerTop = E + rise + 2.6;
  const spire = tower * 1.7;
  const chimney = tower || !chimneyOk || b.walls === 'adobe' || (b.use === 'hall' && b.storeys >= 2 && b.roof !== 'flat') ? false : b.use !== 'stable' && b.use !== 'warehouse' && b.use !== 'farm' ? true : r() < 0.3;
  // Canvas: from the west corner (overhang) to the east corner, from the chimney top to the south corner.
  const hall = b.use === 'hall' && !flat && b.storeys >= 2;
  const top = Math.max(E + rise + (chimney ? 1.4 : 0.6) + 0.6, tower ? towerTop + spire + 0.8 : 0, hall ? E + rise + 2.6 : 0);
  const left = Math.ceil(((D + o + 0.6) * 32) / 4) * 4;
  const right = (W + o + 0.6) * 32;
  const up = Math.ceil((top * 40 + o * 16 + 8) / 4) * 4;
  const down = (W + D + o * 2) * 16 + 8;
  const { ctx, out } = surface(left + right, up + down, left, up, scale);
  const ox = out.ox;
  const oy = out.oy;
  const p3 = (v: V3): Pt => P(ox, oy, v[0], v[1], v[2]);
  const anchors: Record<string, { x: number; y: number }> = {};
  const anchor = (name: string, v: V3) => {
    const [x, y] = p3(v);
    anchors[name] = { x: x - ox, y: y - oy };
  };

  // Colors for this house.
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const timber = jitter(pick(TIMBER), r, 0.05);
  const plaster = jitter(pick(PLASTER), r, 0.03);
  const stone = jitter(pick(STONE), r, 0.05);
  const shutter = pick(SHUTTER);
  const wallBase = b.walls === 'stone' ? stone : b.walls === 'brick' ? jitter(pick(BRICK), r, 0.04) : b.walls === 'log' ? jitter(pick(LOG), r, 0.05) : b.walls === 'adobe' ? jitter(pick(ADOBE), r, 0.04) : plaster;
  const roofBase = jitter(mat.base, r, 0.06);
  const roofDark = mat.dark;

  // Openings: the door, windows on each storey, and what the house's use adds.
  const openings: Opening[] = [];
  const doorFace: 'S' | 'E' = b.door?.side === '+x' ? 'E' : 'S';
  const doorU = b.door?.u ?? -10;
  if (b.door) openings.push({ face: doorFace, u: doorU - 0.42, z: 0, w: 0.84, h: 2.1, kind: 'door' });
  if (b.use === 'stable' || b.use === 'farm' || b.use === 'warehouse') {
    // Wide barn doors on the other visible face (or beside the door when that face is short).
    const face: 'S' | 'E' = doorFace === 'S' ? 'E' : 'S';
    const len = face === 'S' ? W : D;
    if (len >= 4) openings.push({ face, u: len / 2 - 1.1, z: 0, w: 2.2, h: 2.4, kind: 'barn' });
  }
  for (const face of ['S', 'E'] as const) {
    const len = face === 'S' ? W : D;
    for (let s = 0; s < b.storeys; s++) {
      const n = Math.max(1, Math.floor((len - 0.6) / 1.7));
      const step = len / n;
      for (let k = 0; k < n; k++) {
        const u = step * (k + 0.5);
        const z = s * STOREY_M + (s === 0 ? 1.0 : 0.9);
        const w = s === 0 ? 0.66 : 0.58;
        const h = s === 0 ? 0.86 : 0.78;
        if (openings.some((q) => q.face === face && q.z < z + h && q.z + q.h > z && Math.abs(q.u + q.w / 2 - u) < q.w / 2 + w / 2 + 0.25)) continue;
        if (s === 0 && b.use === 'smithy' && face !== doorFace && (len < 3 ? k === 0 : Math.abs(u - len / 2) < 0.85 + w / 2 + 0.2)) continue;
        if (hall && s === 0) continue;
        if (hall && s === 1 && face === doorFace && Math.abs(u - doorU) < 1.2) continue;
        openings.push({ face, u: u - w / 2, z, w, h, kind: 'window' });
      }
    }
  }
  if (b.use === 'temple' && b.door) openings.push({ face: doorFace, u: doorU - 0.4, z: 2.6, w: 0.8, h: 0.8, kind: 'round' });
  if (tower) {
    // Nothing shows (or glows) where the tower stands in front of the walls.
    for (let i = openings.length - 1; i >= 0; i--) {
      const q = openings[i]!;
      const len = q.face === 'S' ? W : D;
      if (q.kind !== 'door' && q.u + q.w > len - tower - 0.1) openings.splice(i, 1);
    }
  }

  // Faces: the south face (+y) and the east face (+x), with the gable above one of them.
  const face = (f: 'S' | 'E') => {
    const A: V3 = f === 'S' ? [0, D, 0] : [W, 0, 0];
    const U: V3 = f === 'S' ? [1, 0, 0] : [0, 1, 0];
    return { A, U, len: f === 'S' ? W : D };
  };
  /** Draw in a face's own meters: a along the face, b up from the ground. */
  const onFace = (f: 'S' | 'E', fn: () => void) => {
    const { A, U } = face(f);
    plane(ctx, p3, A, U, [0, 0, 1], fn);
  };
  const gableOn: 'S' | 'E' | null = flat || roofKind === 'hip' ? null : roofKind === 'gable-x' ? 'E' : 'S';

  // Roof planes (in 3D), each an outline and its own frame for painting: from the eave up toward the ridge.
  const ze = E - o * tanp;
  const zr = E + rise;
  const x0 = -o;
  const x1 = W + o;
  const y0 = -o;
  const y1 = D + o;
  interface RoofPlane {
    pts: V3[];
    /** Eave start, unit along the eave, unit up the slope, and the slope length. */
    A: V3;
    U: V3;
    V: V3;
    len: number;
    up: number;
    shadeK: number;
  }
  const planes: { back: RoofPlane[]; front: RoofPlane[] } = { back: [], front: [] };
  const sp = Math.sin(pitch);
  const cp = Math.cos(pitch);
  if (!flat) {
    if (roofKind === 'gable-x') {
      const up = (D / 2 + o) / cp;
      planes.back.push({ pts: [[x0, y0, ze], [x1, y0, ze], [x1, D / 2, zr], [x0, D / 2, zr]], A: [x0, y0, ze], U: [1, 0, 0], V: [0, cp, sp], len: x1 - x0, up, shadeK: 0.1 });
      planes.front.push({ pts: [[x0, y1, ze], [x1, y1, ze], [x1, D / 2, zr], [x0, D / 2, zr]], A: [x0, y1, ze], U: [1, 0, 0], V: [0, -cp, sp], len: x1 - x0, up, shadeK: 0 });
    } else if (roofKind === 'gable-y') {
      const up = (W / 2 + o) / cp;
      planes.back.push({ pts: [[x0, y0, ze], [x0, y1, ze], [W / 2, y1, zr], [W / 2, y0, zr]], A: [x0, y0, ze], U: [0, 1, 0], V: [cp, 0, sp], len: y1 - y0, up, shadeK: 0.05 });
      planes.front.push({ pts: [[x1, y0, ze], [x1, y1, ze], [W / 2, y1, zr], [W / 2, y0, zr]], A: [x1, y0, ze], U: [0, 1, 0], V: [-cp, 0, sp], len: y1 - y0, up, shadeK: -0.22 });
    } else {
      // Hip: the ridge along the longer side.
      const h = Math.min(W, D) / 2;
      if (W >= D) {
        const up = (D / 2 + o) / cp;
        const ra: V3 = [h, D / 2, zr];
        const rb: V3 = [W - h, D / 2, zr];
        planes.back.push({ pts: [[x0, y0, ze], [x1, y0, ze], rb, ra], A: [x0, y0, ze], U: [1, 0, 0], V: [0, cp, sp], len: x1 - x0, up, shadeK: 0.1 });
        planes.back.push({ pts: [[x0, y0, ze], [x0, y1, ze], ra], A: [x0, y0, ze], U: [0, 1, 0], V: [cp, 0, sp], len: y1 - y0, up, shadeK: 0.05 });
        planes.front.push({ pts: [[x0, y1, ze], [x1, y1, ze], rb, ra], A: [x0, y1, ze], U: [1, 0, 0], V: [0, -cp, sp], len: x1 - x0, up, shadeK: 0 });
        planes.front.push({ pts: [[x1, y0, ze], [x1, y1, ze], rb], A: [x1, y0, ze], U: [0, 1, 0], V: [-cp, 0, sp], len: y1 - y0, up, shadeK: -0.22 });
      } else {
        const up = (W / 2 + o) / cp;
        const ra: V3 = [W / 2, h, zr];
        const rb: V3 = [W / 2, D - h, zr];
        planes.back.push({ pts: [[x0, y0, ze], [x0, y1, ze], rb, ra], A: [x0, y0, ze], U: [0, 1, 0], V: [cp, 0, sp], len: y1 - y0, up, shadeK: 0.05 });
        planes.back.push({ pts: [[x0, y0, ze], [x1, y0, ze], ra], A: [x0, y0, ze], U: [1, 0, 0], V: [0, cp, sp], len: x1 - x0, up, shadeK: 0.1 });
        planes.front.push({ pts: [[x1, y0, ze], [x1, y1, ze], rb, ra], A: [x1, y0, ze], U: [0, 1, 0], V: [-cp, 0, sp], len: y1 - y0, up, shadeK: -0.22 });
        planes.front.push({ pts: [[x0, y1, ze], [x1, y1, ze], rb], A: [x0, y1, ze], U: [1, 0, 0], V: [0, -cp, sp], len: x1 - x0, up, shadeK: 0 });
      }
    }
  }

  const drawRoof = (pl: RoofPlane) => {
    const outline = pl.pts.map(p3);
    ctx.save();
    pathOf(ctx, outline);
    ctx.clip();
    plane(ctx, p3, pl.A, pl.U, pl.V, () => roofTexture(ctx, b.roofMat, pl.len, pl.up, roofBase, roofDark, r));
    // Light: the south slopes take the light, the east ones are in shade (like the walls).
    if (pl.shadeK) {
      ctx.fillStyle = pl.shadeK > 0 ? rgba('#fff4dc', pl.shadeK) : rgba('#0a0c1a', -pl.shadeK);
      pathOf(ctx, outline);
      ctx.fill();
    }
    ctx.restore();
    // The eave edge: a dark line with the roof's thickness under it.
    ctx.strokeStyle = rgba(INK, 0.7);
    ctx.lineWidth = 0.9;
    pathOf(ctx, outline);
    ctx.stroke();
    const [a, c] = [p3(pl.pts[0]!), p3(pl.pts[1]!)];
    const thick = b.roofMat === 'thatch' ? 7 : b.roofMat === 'turf' ? 6 : 3;
    poly(ctx, [a, c, [c[0], c[1] + thick], [a[0], a[1] + thick]], shade(roofDark, -0.15));
    if (b.roofMat === 'thatch') {
      // The thatch's rounded, combed eave.
      ctx.strokeStyle = rgba(shade(roofBase, 0.18), 0.8);
      ctx.lineWidth = 0.7;
      const n = Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 3);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = a[0] + (c[0] - a[0]) * t;
        const y = a[1] + (c[1] - a[1]) * t;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (r() - 0.5), y + thick - 1);
        ctx.stroke();
      }
    }
  };

  const jetty = b.walls === 'timber' && b.storeys >= 2 && rng(b.seed * 11 + 5)() < 0.65;

  // 1. The back slopes (mostly hidden behind the front ones, but they show over low roofs).
  for (const pl of planes.back) drawRoof(pl);

  // 2. Walls: plinth, the material, openings, the gable, shading.
  for (const f of ['S', 'E'] as const) {
    const { len } = face(f);
    const gable = gableOn === f;
    const outline: Pt[] = [];
    const fp = (a: number, z: number): Pt => (f === 'S' ? p3([a, D, z]) : p3([W, a, z]));
    outline.push(fp(0, 0), fp(len, 0), fp(len, E));
    if (gable) outline.push(fp(len / 2, E + rise));
    outline.push(fp(0, E));
    if (flat) {
      // The parapet of a flat roof.
      outline[2] = fp(len, E + 0.55);
      outline[outline.length - 1] = fp(0, E + 0.55);
    }
    ctx.save();
    pathOf(ctx, outline);
    ctx.fillStyle = wallBase;
    ctx.fill();
    ctx.clip();
    onFace(f, () => {
      wallTexture(ctx, b.walls, len, flat ? E + 0.55 : E, gable ? rise : 0, b.storeys, { wall: wallBase, timber, plaster, stone }, r, openings.filter((q) => q.face === f));
      // Plinth.
      ctx.fillStyle = shade(stone, -0.1);
      ctx.fillRect(-0.1, 0, len + 0.2, PLINTH_M);
      ctx.fillStyle = rgba('#000000', 0.18);
      ctx.fillRect(-0.1, PLINTH_M - 0.04, len + 0.2, 0.04);
      for (let a = r() * 0.4; a < len; a += 0.35 + r() * 0.3) {
        ctx.fillStyle = rgba(INK, 0.25);
        ctx.fillRect(a, 0.02, 0.025, PLINTH_M - 0.05);
      }
      for (const q of openings.filter((o2) => o2.face === f)) opening(ctx, q, { timber, shutter, stone, wall: wallBase, walls: b.walls, use: b.use }, r);
      // A smithy's forge opens on its other visible side: a wide doorway, the hearth glowing inside, an anvil.
      if (b.use === 'smithy' && f !== doorFace && len >= 3) {
        const u0 = len / 2 - 0.85;
        const fw = 1.7;
        const fh = 2.0;
        const g = linear(ctx, 0, 0, 0, fh);
        g.addColorStop(0, '#3a1a0a');
        g.addColorStop(1, '#120c08');
        ctx.fillStyle = g;
        ctx.fillRect(u0, 0, fw, fh);
        const glow = ctx.createRadialGradient(u0 + fw * 0.35, 0.5, 0.05, u0 + fw * 0.35, 0.5, 1.1);
        glow.addColorStop(0, rgba('#ffc060', 0.95));
        glow.addColorStop(0.4, rgba('#e06a1a', 0.6));
        glow.addColorStop(1, rgba('#e06a1a', 0));
        ctx.fillStyle = glow;
        ctx.fillRect(u0, 0, fw, fh);
        // The hearth's coals and the anvil's dark shape in front of them.
        ctx.fillStyle = '#ffdd88';
        ctx.fillRect(u0 + fw * 0.2, 0.35, fw * 0.3, 0.06);
        ctx.fillStyle = '#1a1410';
        ctx.fillRect(u0 + fw * 0.55, 0.42, 0.42, 0.12);
        ctx.fillRect(u0 + fw * 0.66, 0.12, 0.16, 0.3);
        ctx.fillRect(u0 + fw * 0.6, 0.02, 0.3, 0.1);
        // A heavy timber lintel and posts.
        ctx.fillStyle = shade(timber, -0.05);
        ctx.fillRect(u0 - 0.12, fh, fw + 0.24, 0.2);
        ctx.fillRect(u0 - 0.12, 0, 0.12, fh);
        ctx.fillRect(u0 + fw, 0, 0.12, fh);
        // Soot above it.
        const soot = linear(ctx, 0, fh, 0, fh + 1.2);
        soot.addColorStop(0, rgba('#000000', 0.35));
        soot.addColorStop(1, rgba('#000000', 0));
        ctx.fillStyle = soot;
        ctx.fillRect(u0, fh + 0.2, fw, 1.2);
      }
      // A town hall: an open arcade on the ground floor where the market goes on in the rain, a clock over the door.
      if (hall) {
        const n = Math.max(1, Math.floor(len / 1.6));
        const step = len / n;
        const ashlar = shade(stone, 0.12);
        for (let k2 = 0; k2 < n; k2++) {
          const u = step * (k2 + 0.5);
          if (f === doorFace && Math.abs(u - doorU) < 0.9) continue;
          const hw = Math.min(0.62, step / 2 - 0.22);
          const spring = 1.75;
          ctx.fillStyle = ashlar;
          ctx.beginPath();
          ctx.rect(u - hw - 0.14, 0, hw * 2 + 0.28, spring);
          ctx.ellipse(u, spring, hw + 0.14, hw + 0.14, 0, 0, Math.PI);
          ctx.fill();
          const g = linear(ctx, 0, 0, 0, spring + hw);
          g.addColorStop(0, '#2a2018');
          g.addColorStop(1, '#120e0a');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.rect(u - hw, 0, hw * 2, spring);
          ctx.ellipse(u, spring, hw, hw, 0, 0, Math.PI);
          ctx.fill();
          // Voussoirs round the arch, the far pillars inside catching a little light.
          ctx.strokeStyle = rgba(INK, 0.45);
          ctx.lineWidth = 0.025;
          for (let v = 0; v <= 6; v++) {
            const a = (v / 6) * Math.PI;
            ctx.beginPath();
            ctx.moveTo(u + Math.cos(a) * hw, spring + Math.sin(a) * hw);
            ctx.lineTo(u + Math.cos(a) * (hw + 0.14), spring + Math.sin(a) * (hw + 0.14));
            ctx.stroke();
          }
          ctx.fillStyle = rgba('#d8c8a0', 0.12);
          ctx.fillRect(u - hw * 0.35, 0, hw * 0.25, spring * 0.9);
        }
        if (f === doorFace && b.door) {
          const cz = STOREY_M + 1.35;
          ctx.fillStyle = '#c9a24a';
          ctx.beginPath();
          ctx.ellipse(doorU, cz, 0.5, 0.5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#f2ead6';
          ctx.beginPath();
          ctx.ellipse(doorU, cz, 0.42, 0.42, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#2a2018';
          for (let t = 0; t < 12; t++) {
            const a = (t / 12) * Math.PI * 2;
            ctx.lineWidth = t % 3 ? 0.02 : 0.05;
            ctx.beginPath();
            ctx.moveTo(doorU + Math.cos(a) * 0.36, cz + Math.sin(a) * 0.36);
            ctx.lineTo(doorU + Math.cos(a) * 0.41, cz + Math.sin(a) * 0.41);
            ctx.stroke();
          }
          ctx.lineWidth = 0.05;
          ctx.beginPath();
          ctx.moveTo(doorU, cz);
          ctx.lineTo(doorU + 0.12, cz + 0.24);
          ctx.moveTo(doorU, cz);
          ctx.lineTo(doorU + 0.3, cz - 0.05);
          ctx.stroke();
        }
      }
      // A jettied upper storey: the bressumer beam stands proud on its joist ends, with a shadow under it.
      if (jetty) {
        for (let s = 1; s < b.storeys; s++) {
          const z = s * STOREY_M;
          const sh = linear(ctx, 0, z - 0.28, 0, z - 0.85);
          sh.addColorStop(0, rgba('#000000', 0.45));
          sh.addColorStop(1, rgba('#000000', 0));
          ctx.fillStyle = sh;
          ctx.fillRect(-0.1, z - 0.85, len + 0.2, 0.57);
          for (let a = 0.12; a < len - 0.1; a += 0.42) {
            ctx.fillStyle = shade(timber, 0.22);
            ctx.fillRect(a, z - 0.42, 0.14, 0.14);
            ctx.fillStyle = rgba('#000000', 0.45);
            ctx.fillRect(a, z - 0.42, 0.14, 0.035);
          }
          ctx.fillStyle = shade(timber, 0.14);
          ctx.fillRect(-0.1, z - 0.28, len + 0.2, 0.3);
          ctx.fillStyle = rgba('#ffffff', 0.12);
          ctx.fillRect(-0.1, z, len + 0.2, 0.03);
          ctx.fillStyle = rgba('#000000', 0.5);
          ctx.fillRect(-0.1, z - 0.28, len + 0.2, 0.04);
        }
      }
      // Grime near the ground and a darker band under the eaves.
      const g = linear(ctx, 0, 0, 0, 1.2);
      g.addColorStop(0, rgba('#2a2216', 0.28));
      g.addColorStop(1, rgba('#2a2216', 0));
      ctx.fillStyle = g;
      ctx.fillRect(-0.1, 0, len + 0.2, 1.2);
      if (!flat) {
        const ge = linear(ctx, 0, E, 0, E - 0.7);
        ge.addColorStop(0, rgba('#000000', 0.3));
        ge.addColorStop(1, rgba('#000000', 0));
        ctx.fillStyle = ge;
        ctx.fillRect(-0.1, E - 0.7, len + 0.2, 0.7 + rise);
      }
    });
    // The east face is in shade, the south face takes the light.
    ctx.fillStyle = f === 'E' ? rgba('#0a0c1a', 0.26) : rgba('#fff4dc', 0.04);
    ctx.fillRect(-500, -500, 3000, 3000);
    ctx.restore();
    // Corner and outline.
    ctx.strokeStyle = rgba(INK, 0.65);
    ctx.lineWidth = 0.8;
    pathOf(ctx, outline);
    ctx.stroke();
  }

  // 2b. A chalet balcony on an upper log storey: a plank deck on brackets, a railing of cut boards, flower boxes.
  if (b.walls === 'log' && b.storeys >= 2 && !flat && rng(b.seed * 17 + 9)() < 0.7) {
    const f: 'S' | 'E' = W >= D ? 'S' : 'E';
    const len = f === 'S' ? W : D;
    const at = (a: number, out: number, z: number): Pt => (f === 'S' ? p3([a, D + out, z]) : p3([W + out, a, z]));
    const a0 = Math.max(0.4, len * 0.18);
    const a1 = Math.min(len - 0.4, len * 0.82);
    const dp = 0.75;
    const rail = 0.95;
    const wood = shade(timber, 0.32);
    for (let s2 = 1; s2 < b.storeys; s2++) {
      const z = s2 * STOREY_M;
      // Brackets under the deck.
      ctx.strokeStyle = shade(timber, -0.2);
      ctx.lineWidth = 1.6;
      for (const a of [a0 + 0.15, (a0 + a1) / 2, a1 - 0.15]) {
        const [x0, y0] = at(a, 0, z - 0.7);
        const [x1, y1] = at(a, dp - 0.08, z - 0.08);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
      // Shadow on the wall under the deck, then the deck and its front edge.
      poly(ctx, [at(a0, 0, z - 0.05), at(a1, 0, z - 0.05), at(a1, 0, z - 0.75), at(a0, 0, z - 0.75)], rgba('#000000', 0.25));
      poly(ctx, [at(a0, 0, z), at(a1, 0, z), at(a1, dp, z), at(a0, dp, z)], shade(wood, 0.15), rgba(INK, 0.5), 0.6);
      poly(ctx, [at(a0, dp, z), at(a1, dp, z), at(a1, dp, z - 0.14), at(a0, dp, z - 0.14)], shade(wood, -0.15), rgba(INK, 0.6), 0.6);
      // The far end's railing, then the front railing of flat boards with a heart cut now and then.
      const board = (a: number, out: number, w: number, side: boolean) => {
        const q = side
          ? [at(a, out, z), at(a, out + w, z), at(a, out + w, z + rail - 0.1), at(a, out, z + rail - 0.1)]
          : [at(a, out, z), at(a + w, out, z), at(a + w, out, z + rail - 0.1), at(a, out, z + rail - 0.1)];
        poly(ctx, q, jitter(wood, r, 0.06), rgba(INK, 0.55), 0.5);
      };
      for (let o2 = 0.05; o2 < dp - 0.05; o2 += 0.16) board(a0, o2, 0.11, true);
      for (let a = a0 + 0.03; a < a1 - 0.08; a += 0.16) board(a, dp, 0.12, false);
      for (let o2 = 0.05; o2 < dp - 0.05; o2 += 0.16) board(a1, o2, 0.11, true);
      // Hand rail.
      poly(ctx, [at(a0, dp, z + rail - 0.12), at(a1, dp, z + rail - 0.12), at(a1, dp, z + rail), at(a0, dp, z + rail)], shade(wood, 0.2), rgba(INK, 0.6), 0.6);
      poly(ctx, [at(a1, 0, z + rail - 0.12), at(a1, dp, z + rail - 0.12), at(a1, dp, z + rail), at(a1, 0, z + rail)], shade(wood, 0.05), rgba(INK, 0.6), 0.6);
      // Flower boxes hung on the rail, spilling red and pink.
      const blooms = ['#d8343c', '#e86a9a', '#f0f0f0', '#e84a5a'];
      for (let a = a0 + 0.3; a < a1 - 0.7; a += 1.4) {
        poly(ctx, [at(a, dp + 0.02, z + rail - 0.3), at(a + 0.8, dp + 0.02, z + rail - 0.3), at(a + 0.8, dp + 0.02, z + rail - 0.05), at(a, dp + 0.02, z + rail - 0.05)], '#6a4226', rgba(INK, 0.6), 0.5);
        for (let k = 0; k < 14; k++) {
          const [x, y] = at(a + r() * 0.8, dp + 0.05, z + rail - 0.05 + r() * 0.22 - (k > 10 ? 0.35 : 0));
          ctx.fillStyle = k % 3 === 0 ? '#3e6a2a' : blooms[Math.floor(r() * blooms.length)]!;
          ctx.beginPath();
          ctx.arc(x, y, 1.8 + r() * 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  // 2c. Shops and bakeries: a striped canvas awning over each ground-floor window on the street side.
  if ((b.use === 'shop' || b.use === 'bakery') && !flat) {
    const f = doorFace;
    const at = (a: number, out: number, z: number): Pt => (f === 'S' ? p3([a, D + out, z]) : p3([W + out, a, z]));
    const pairs: [string, string][] = [['#b03a32', '#f2e8d6'], ['#3e6a3a', '#efe4c8'], ['#2f4e7a', '#f0ece0'], ['#c9902a', '#f4ecd8']];
    const [c1, c2] = pairs[Math.floor(rng(b.seed * 23 + 1)() * pairs.length)]!;
    for (const q of openings) {
      if (q.face !== f || q.kind !== 'window' || q.z > STOREY_M) continue;
      const a0 = q.u - 0.15;
      const a1 = q.u + q.w + 0.15;
      const zt = q.z + q.h + 0.3;
      const out = 0.75;
      const zb = zt - 0.5;
      const n = 6;
      for (let k = 0; k < n; k++) {
        const u0 = a0 + ((a1 - a0) * k) / n;
        const u1 = a0 + ((a1 - a0) * (k + 1)) / n;
        poly(ctx, [at(u0, 0, zt), at(u1, 0, zt), at(u1, out, zb), at(u0, out, zb)], k % 2 ? c2 : c1);
      }
      // The valance: a scalloped hem hanging from the front edge.
      for (let k = 0; k < n; k++) {
        const u0 = a0 + ((a1 - a0) * k) / n;
        const u1 = a0 + ((a1 - a0) * (k + 1)) / n;
        const [x0, y0] = at(u0, out, zb);
        const [x1, y1] = at(u1, out, zb);
        ctx.fillStyle = shade(k % 2 ? c2 : c1, -0.1);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + 7, x0, y0);
        ctx.fill();
      }
      ctx.strokeStyle = rgba(INK, 0.55);
      ctx.lineWidth = 0.6;
      pathOf(ctx, [at(a0, 0, zt), at(a1, 0, zt), at(a1, out, zb), at(a0, out, zb)]);
      ctx.closePath();
      ctx.stroke();
      // Its shadow on the wall under it.
      poly(ctx, [at(a0, 0, zt - 0.02), at(a1, 0, zt - 0.02), at(a1, 0, zt - 0.6), at(a0, 0, zt - 0.6)], rgba('#000000', 0.18));
    }
  }

  // 3. Flat roofs: the roof top inside the parapet, beam ends, a ladder or an awning.
  if (flat) {
    const t = E + 0.3;
    poly(ctx, [p3([0.2, 0.2, t]), p3([W - 0.2, 0.2, t]), p3([W - 0.2, D - 0.2, t]), p3([0.2, D - 0.2, t])], shade(wallBase, -0.12));
    // The parapet's top lip all round (the far sides too).
    ctx.strokeStyle = shade(wallBase, 0.12);
    ctx.lineWidth = 2;
    pathOf(ctx, [p3([0, 0, E + 0.55]), p3([W, 0, E + 0.55]), p3([W, D, E + 0.55]), p3([0, D, E + 0.55])]);
    ctx.stroke();
    ctx.strokeStyle = rgba(INK, 0.5);
    ctx.lineWidth = 0.6;
    pathOf(ctx, [p3([0, 0, E + 0.55]), p3([W, 0, E + 0.55]), p3([W, D, E + 0.55]), p3([0, D, E + 0.55])]);
    ctx.stroke();
    // Vigas: beam ends poking out under the parapet.
    for (const f of ['S', 'E'] as const) {
      const len = f === 'S' ? W : D;
      for (let a = 0.5; a < len - 0.2; a += 0.8) {
        const c = f === 'S' ? p3([a, D + 0.12, E - 0.25]) : p3([W + 0.12, a, E - 0.25]);
        ctx.fillStyle = '#5a3c22';
        ctx.beginPath();
        ctx.ellipse(c[0], c[1], 2.2, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#7a5634';
        ctx.beginPath();
        ctx.ellipse(c[0] - 0.4, c[1] - 0.4, 1.3, 1.3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Things on the roof: pots, a drying rug.
    if (r() < 0.6) {
      const [cx, cy] = p3([W * 0.6, D * 0.4, t]);
      ctx.fillStyle = '#b0623c';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 4, 4, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (b.door) {
      // A cloth awning over the door.
      const u = doorU;
      const pa = doorFace === 'S' ? (a: number, y: number, z: number) => p3([a, D + y, z]) : (a: number, y: number, z: number) => p3([W + y, a, z]);
      const cloth = pick(['#a8483a', '#c49a3a', '#3a6a8a', '#e8dcc0']);
      poly(ctx, [pa(u - 1, 0, 2.5), pa(u + 1, 0, 2.5), pa(u + 1, 0.9, 2.2), pa(u - 1, 0.9, 2.2)], cloth, rgba(INK, 0.6), 0.6);
      for (let k = -1; k <= 1; k += 0.5) {
        const [sx, sy] = pa(u + k, 0.9, 2.2);
        ctx.strokeStyle = shade(cloth, -0.3);
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(...pa(u + k, 0, 2.5));
        ctx.lineTo(sx, sy);
        ctx.stroke();
      }
      ctx.strokeStyle = '#5a3c22';
      ctx.lineWidth = 1;
      for (const k of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(...pa(u + k, 0.9, 2.2));
        ctx.lineTo(...pa(u + k, 0.9, 0));
        ctx.stroke();
      }
    }
  }

  // 3b. A little pitched hood over the street door of a plain house (inns and shops have their porch board).
  if (b.door && !flat && b.walls !== 'adobe' && !['tavern', 'shop', 'temple', 'hall', 'stable', 'warehouse', 'farm'].includes(b.use) && r() < 0.6) {
    const pa = doorFace === 'S' ? (a: number, y: number, z: number): Pt => p3([a, D + y, z]) : (a: number, y: number, z: number): Pt => p3([W + y, a, z]);
    const u = doorU;
    const hw = 0.7;
    const zt = 2.62;
    const zb = 2.32;
    const out = 0.55;
    // Two brackets, then the two slopes of the hood (the one toward the light lighter), then its gable.
    ctx.strokeStyle = timber;
    ctx.lineWidth = 1.2;
    for (const k of [-hw + 0.08, hw - 0.08]) {
      ctx.beginPath();
      ctx.moveTo(...pa(u + k, 0, zb - 0.45));
      ctx.lineTo(...pa(u + k, out - 0.08, zb));
      ctx.stroke();
    }
    const hood = jitter(roofBase, r, 0.04);
    poly(ctx, [pa(u - hw, 0, zb), pa(u - hw, out, zb), pa(u, out, zt), pa(u, 0, zt)], shade(hood, doorFace === 'S' ? 0.08 : -0.1), rgba(INK, 0.7), 0.6);
    poly(ctx, [pa(u + hw, 0, zb), pa(u + hw, out, zb), pa(u, out, zt), pa(u, 0, zt)], shade(hood, doorFace === 'S' ? -0.12 : -0.28), rgba(INK, 0.7), 0.6);
    poly(ctx, [pa(u - hw, out, zb), pa(u + hw, out, zb), pa(u, out, zt)], shade(timber, 0.15), rgba(INK, 0.7), 0.6);
  }

  // 3c. The front slopes.
  for (const pl of planes.front) drawRoof(pl);

  // 3d. Dormers: little gabled windows out of a steep attic roof, on the slope toward the street.
  const dormerWins: { v: V3; face: 'S' | 'E' }[] = [];
  if (!flat && (roofKind === 'gable-x' || roofKind === 'gable-y') && rise >= 1.7 && b.storeys <= 2 && ['home', 'tavern', 'shop', 'hall', 'bakery'].includes(b.use) && r() < 0.7) {
    const along = roofKind === 'gable-x' ? W : D;
    const half = roofKind === 'gable-x' ? D / 2 : W / 2;
    const L3 = (u: number, d: number, z: number): V3 => (roofKind === 'gable-x' ? [u, D / 2 + d, z] : [W / 2 + d, u, z]);
    const roofZ = (d: number) => zr - d * tanp;
    const dFace = half * 0.62;
    const z0 = roofZ(dFace);
    const hgt = 1.05;
    const n = Math.max(1, Math.min(3, Math.floor(along / 3.2)));
    const dw = 1.2;
    const fface: 'S' | 'E' = roofKind === 'gable-x' ? 'S' : 'E';
    const lit = fface === 'S' ? 0.04 : -0.24;
    for (let i = 0; i < n; i++) {
      const a = (along / n) * (i + 0.5) - dw / 2;
      if (chimney && Math.abs(a + dw / 2 - (roofKind === 'gable-x' ? W * 0.5 : D * 0.5)) < 0.1) continue;
      const zt = z0 + hgt;
      const zp = zt + dw * 0.55;
      if (zp > zr - 0.1) continue;
      const dBack = (zr - zt) / tanp;
      const dRidge = (zr - zp) / tanp;
      const pf = (u: number, z: number) => p3(L3(a + u, dFace, z));
      // Front wall with its window and gable, then the cheek toward the viewer, then the little roof.
      poly(ctx, [pf(0, z0 - 0.04), pf(dw, z0 - 0.04), pf(dw, zt), pf(dw / 2, zp), pf(0, zt)], shade(wallBase, lit), rgba(INK, 0.7), 0.6);
      poly(ctx, [p3(L3(a + dw, dFace, z0 - 0.04)), p3(L3(a + dw, dFace, zt)), p3(L3(a + dw, dBack, zt))], shade(wallBase, lit - 0.25), rgba(INK, 0.6), 0.5);
      poly(ctx, [pf(0.22, z0 + 0.12), pf(dw - 0.22, z0 + 0.12), pf(dw - 0.22, zt - 0.12), pf(0.22, zt - 0.12)], shade(timber, 0.1));
      poly(ctx, [pf(0.3, z0 + 0.2), pf(dw - 0.3, z0 + 0.2), pf(dw - 0.3, zt - 0.2), pf(0.3, zt - 0.2)], '#28324a');
      poly(ctx, [pf(dw / 2 - 0.02, z0 + 0.2), pf(dw / 2 + 0.02, z0 + 0.2), pf(dw / 2 + 0.02, zt - 0.2), pf(dw / 2 - 0.02, zt - 0.2)], shade(timber, 0.1));
      const ov = 0.12;
      const L4 = (u: number, d: number, z: number) => p3(L3(a + u, d, z));
      poly(ctx, [L4(dw + ov, dFace + ov, zt - ov * 0.6), L4(dw / 2, dFace + ov, zp + 0.05), L4(dw / 2, dRidge, zp + 0.05), L4(dw + ov, dBack, zt - ov * 0.6)], shade(roofBase, lit - 0.08), rgba(INK, 0.7), 0.6);
      poly(ctx, [L4(-ov, dFace + ov, zt - ov * 0.6), L4(dw / 2, dFace + ov, zp + 0.05), L4(dw / 2, dRidge, zp + 0.05), L4(-ov, dBack, zt - ov * 0.6)], shade(roofBase, lit + 0.06), rgba(INK, 0.7), 0.6);
      // The near slope again on top (it hides the far one where they cross).
      poly(ctx, [L4(dw + ov, dFace + ov, zt - ov * 0.6), L4(dw / 2, dFace + ov, zp + 0.05), L4(dw / 2, dRidge, zp + 0.05), L4(dw + ov, dBack, zt - ov * 0.6)], shade(roofBase, lit - 0.08), rgba(INK, 0.7), 0.6);
      dormerWins.push({ v: L3(a + dw / 2, dFace + 0.02, (z0 + zt) / 2), face: fface });
    }
  }

  // 4. The verge (the gable's edge) and the ridge.
  if (gableOn) {
    const a: V3 = gableOn === 'E' ? [x1, y0, ze] : [x0, y1, ze];
    const c: V3 = gableOn === 'E' ? [x1, y1, ze] : [x1, y1, ze];
    const peak: V3 = gableOn === 'E' ? [x1, D / 2, zr] : [W / 2, y1, zr];
    // The roof's thickness along the verge, and a barge board.
    const pa = p3(a);
    const pc = p3(c);
    const pk = p3(peak);
    const thick = b.roofMat === 'thatch' ? 6 : 3;
    ctx.strokeStyle = b.roofMat === 'thatch' ? shade(roofBase, -0.25) : shade(timber, 0.05);
    ctx.lineWidth = thick;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pa[0], pa[1] + 1);
    ctx.lineTo(pk[0], pk[1] + 1);
    ctx.lineTo(pc[0], pc[1] + 1);
    ctx.stroke();
    ctx.strokeStyle = rgba(INK, 0.6);
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(pa[0], pa[1] + 1 + thick / 2);
    ctx.lineTo(pk[0], pk[1] + 1 + thick / 2);
    ctx.lineTo(pc[0], pc[1] + 1 + thick / 2);
    ctx.stroke();
  }
  if (!flat) {
    // Ridge cap.
    const ridge = roofKind === 'gable-x' ? [p3([x0, D / 2, zr]), p3([x1, D / 2, zr])] : roofKind === 'gable-y' ? [p3([W / 2, y0, zr]), p3([W / 2, y1, zr])] : W >= D ? [p3([D / 2, D / 2, zr]), p3([W - D / 2, D / 2, zr])] : [p3([W / 2, W / 2, zr]), p3([W / 2, D - W / 2, zr])];
    ctx.strokeStyle = b.roofMat === 'thatch' ? shade(roofBase, -0.2) : b.roofMat === 'turf' ? '#4a5e2a' : shade(roofDark, 0.1);
    ctx.lineWidth = b.roofMat === 'thatch' ? 4 : 2.4;
    ctx.beginPath();
    ctx.moveTo(...ridge[0]!);
    ctx.lineTo(...ridge[1]!);
    ctx.stroke();
    if (roofKind === 'hip') {
      // Hip lines down to the front corners.
      const rb = ridge[1]!;
      const ra = ridge[0]!;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      if (W >= D) {
        ctx.moveTo(...rb);
        ctx.lineTo(...p3([x1, y1, ze]));
        ctx.moveTo(...rb);
        ctx.lineTo(...p3([x1, y0, ze]));
        ctx.moveTo(...ra);
        ctx.lineTo(...p3([x0, y1, ze]));
      } else {
        ctx.moveTo(...rb);
        ctx.lineTo(...p3([x1, y1, ze]));
        ctx.moveTo(...rb);
        ctx.lineTo(...p3([x0, y1, ze]));
        ctx.moveTo(...ra);
        ctx.lineTo(...p3([x1, y0, ze]));
      }
      ctx.stroke();
    }
  }

  // 5. Chimney on the front slope near the ridge (a big stone one on a smithy or a bakery).
  // A town hall's cupola on the ridge: an open lantern for the bell, a pyramid cap, a gilt ball and vane.
  if (hall) {
    const cw = 0.9;
    const x0 = W / 2 - cw / 2;
    const y0 = D / 2 - cw / 2;
    const z0 = zr - 0.2;
    const z1 = zr + 1.0;
    const wood = '#e8e0cc';
    poly(ctx, [p3([x0, y0 + cw, z0]), p3([x0 + cw, y0 + cw, z0]), p3([x0 + cw, y0 + cw, z1]), p3([x0, y0 + cw, z1])], wood, rgba(INK, 0.7), 0.7);
    poly(ctx, [p3([x0 + cw, y0, z0]), p3([x0 + cw, y0 + cw, z0]), p3([x0 + cw, y0 + cw, z1]), p3([x0 + cw, y0, z1])], shade(wood, -0.25), rgba(INK, 0.7), 0.7);
    // Its open sides.
    poly(ctx, [p3([x0 + 0.18, y0 + cw, z0 + 0.35]), p3([x0 + cw - 0.18, y0 + cw, z0 + 0.35]), p3([x0 + cw - 0.18, y0 + cw, z1 - 0.15]), p3([x0 + 0.18, y0 + cw, z1 - 0.15])], '#1a1410');
    poly(ctx, [p3([x0 + cw, y0 + 0.18, z0 + 0.35]), p3([x0 + cw, y0 + cw - 0.18, z0 + 0.35]), p3([x0 + cw, y0 + cw - 0.18, z1 - 0.15]), p3([x0 + cw, y0 + 0.18, z1 - 0.15])], '#120e0a');
    const bell = p3([x0 + cw / 2, y0 + cw, z1 - 0.3]);
    ctx.fillStyle = '#c9a55a';
    ctx.beginPath();
    ctx.arc(bell[0], bell[1], 2.4, Math.PI, 0);
    ctx.fill();
    const capTop = p3([W / 2, D / 2, z1 + 0.8]);
    const o2 = 0.12;
    poly(ctx, [p3([x0 - o2, y0 + cw + o2, z1]), p3([x0 + cw + o2, y0 + cw + o2, z1]), capTop], shade(roofBase, 0.05), rgba(INK, 0.7), 0.7);
    poly(ctx, [p3([x0 + cw + o2, y0 - o2, z1]), p3([x0 + cw + o2, y0 + cw + o2, z1]), capTop], shade(roofBase, -0.2), rgba(INK, 0.7), 0.7);
    ctx.strokeStyle = '#2a2018';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(capTop[0], capTop[1]);
    ctx.lineTo(capTop[0], capTop[1] - 12);
    ctx.moveTo(capTop[0], capTop[1] - 10);
    ctx.lineTo(capTop[0] + 6, capTop[1] - 9);
    ctx.stroke();
    ctx.fillStyle = '#d8b04a';
    ctx.beginPath();
    ctx.arc(capTop[0], capTop[1] - 2, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  if (chimney) {
    const big = b.use === 'smithy' || b.use === 'bakery' || b.use === 'tavern';
    const cw = big ? 0.8 : 0.55;
    let cx: number;
    let cy: number;
    let roofZ: (x: number, y: number) => number;
    if (flat) {
      cx = W * 0.25;
      cy = D * 0.3;
      roofZ = () => E + 0.3;
    } else if (roofKind === 'gable-y') {
      cx = W / 2 + 0.25;
      cy = D * (r() < 0.5 ? 0.25 : 0.7);
      roofZ = (x) => zr - (x - W / 2) * tanp;
    } else if (roofKind === 'hip' && D > W) {
      cx = W / 2 + 0.25;
      cy = D * 0.6;
      roofZ = (x) => zr - (x - W / 2) * tanp;
    } else {
      cx = W * (r() < 0.5 ? 0.25 : 0.72);
      if (roofKind === 'hip') cx = Math.max(D / 2 + 0.3, Math.min(W - D / 2 - 0.3 - cw, cx));
      cy = D / 2 + 0.25;
      roofZ = (_x, y) => zr - (y - D / 2) * tanp;
    }
    const topZ = (flat ? E + 0.3 : zr) + (big ? 1.1 : 0.8);
    const col = b.walls === 'adobe' ? shade(wallBase, -0.05) : b.walls === 'brick' ? shade(wallBase, -0.05) : big || b.walls === 'stone' ? shade(stone, -0.05) : jitter('#8a5a40', r, 0.05);
    const x0c = cx;
    const x1c = cx + cw;
    const y0c = cy;
    const y1c = cy + cw;
    // Front face (+y) and side face (+x), their bottoms on the roof.
    poly(ctx, [p3([x0c, y1c, roofZ(x0c, y1c)]), p3([x1c, y1c, roofZ(x1c, y1c)]), p3([x1c, y1c, topZ]), p3([x0c, y1c, topZ])], col, rgba(INK, 0.7), 0.7);
    poly(ctx, [p3([x1c, y0c, roofZ(x1c, y0c)]), p3([x1c, y1c, roofZ(x1c, y1c)]), p3([x1c, y1c, topZ]), p3([x1c, y0c, topZ])], shade(col, -0.3), rgba(INK, 0.7), 0.7);
    // Courses on the stone.
    ctx.strokeStyle = rgba(INK, 0.25);
    ctx.lineWidth = 0.5;
    for (let z = topZ - 0.2; z > roofZ(x0c, y1c); z -= 0.22) {
      ctx.beginPath();
      ctx.moveTo(...p3([x0c, y1c, z]));
      ctx.lineTo(...p3([x1c, y1c, z]));
      ctx.lineTo(...p3([x1c, y0c, z]));
      ctx.stroke();
    }
    // The cap and the dark flue.
    poly(ctx, [p3([x0c - 0.06, y0c - 0.06, topZ]), p3([x1c + 0.06, y0c - 0.06, topZ]), p3([x1c + 0.06, y1c + 0.06, topZ]), p3([x0c - 0.06, y1c + 0.06, topZ])], shade(col, 0.15), rgba(INK, 0.7), 0.7);
    poly(ctx, [p3([x0c + 0.12, y0c + 0.12, topZ]), p3([x1c - 0.12, y0c + 0.12, topZ]), p3([x1c - 0.12, y1c - 0.12, topZ]), p3([x0c + 0.12, y1c - 0.12, topZ])], '#1a1410');
    anchor('smoke', [cx + cw / 2, cy + cw / 2, topZ + 0.1]);
  }

  // 5b. A church's bell tower: square stone, flush with the front corner, belfry openings, a spire.
  if (tower) {
    const t = tower;
    const tx0 = W - t;
    const ty0 = D - t;
    const tStone = jitter(stone, r, 0.03);
    const tz = towerTop;
    poly(ctx, [p3([tx0, D, 0]), p3([W, D, 0]), p3([W, D, tz]), p3([tx0, D, tz])], shade(tStone, 0.04), rgba(INK, 0.7), 0.7);
    poly(ctx, [p3([W, ty0, 0]), p3([W, D, 0]), p3([W, D, tz]), p3([W, ty0, tz])], shade(tStone, -0.24), rgba(INK, 0.7), 0.7);
    // Courses, quoins, the string course under the belfry, and the belfry's arched openings.
    for (const f of ['S', 'E'] as const) {
      const A: V3 = f === 'S' ? [tx0, D, 0] : [W, ty0, 0];
      const U: V3 = f === 'S' ? [1, 0, 0] : [0, 1, 0];
      plane(ctx, p3, A, U, [0, 0, 1], () => {
        ctx.strokeStyle = rgba(INK, 0.16);
        ctx.lineWidth = 0.03;
        for (let z = 0.4; z < tz; z += 0.42) {
          ctx.beginPath();
          ctx.moveTo(0, z);
          ctx.lineTo(t, z);
          ctx.stroke();
          const off = (Math.round(z / 0.42) % 2) * 0.35;
          for (let a = off + 0.2; a < t; a += 0.7) {
            ctx.beginPath();
            ctx.moveTo(a, z);
            ctx.lineTo(a, z + 0.42);
            ctx.stroke();
          }
        }
        ctx.fillStyle = shade(tStone, 0.14);
        for (let z = 0; z < tz; z += 0.6) {
          ctx.fillRect(t - 0.32, z, 0.32, 0.3);
          ctx.fillRect(0, z + 0.3, 0.32, 0.3);
        }
        ctx.fillStyle = shade(tStone, 0.2);
        ctx.fillRect(-0.05, tz - 2.0, t + 0.1, 0.14);
        ctx.fillRect(-0.05, tz - 0.16, t + 0.1, 0.16);
        const ow = Math.min(0.7, t * 0.28);
        const n = t >= 2.6 ? 2 : 1;
        for (let k = 0; k < n; k++) {
          const cx = (t / (n + 1)) * (k + 1);
          ctx.fillStyle = '#16120e';
          ctx.beginPath();
          ctx.moveTo(cx - ow / 2, tz - 1.75);
          ctx.lineTo(cx - ow / 2, tz - 0.75);
          ctx.arc(cx, tz - 0.75, ow / 2, Math.PI, 0, true);
          ctx.lineTo(cx + ow / 2, tz - 1.75);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#b08a3a';
          ctx.beginPath();
          ctx.arc(cx, tz - 1.0, ow * 0.28, Math.PI, 0, true);
          ctx.fill();
        }
        // A narrow lancet lower down.
        ctx.fillStyle = '#28324a';
        ctx.fillRect(t / 2 - 0.13, tz - 4.0, 0.26, 0.9);
      });
    }
    // The spire: a pyramid in slate or shingle, a little overhang, a cross or a vane on top.
    const sm = b.roofMat === 'thatch' || b.roofMat === 'turf' ? ROOF.shingle! : mat;
    const ov = 0.18;
    const apex: V3 = [W - t / 2, D - t / 2, tz + spire];
    const c1: V3 = [tx0 - ov, D + ov, tz];
    const c2: V3 = [W + ov, D + ov, tz];
    const c3: V3 = [W + ov, ty0 - ov, tz];
    const sBase = jitter(sm.base, r, 0.05);
    poly(ctx, [p3(c1), p3(c2), p3(apex)], shade(sBase, 0.06), rgba(INK, 0.75), 0.7);
    poly(ctx, [p3(c2), p3(c3), p3(apex)], shade(sBase, -0.3), rgba(INK, 0.75), 0.7);
    ctx.strokeStyle = rgba(INK, 0.2);
    ctx.lineWidth = 0.5;
    for (let k = 1; k < 7; k++) {
      const f = k / 7;
      const m = (q: V3): Pt => p3([q[0] + (apex[0] - q[0]) * f, q[1] + (apex[1] - q[1]) * f, q[2] + (apex[2] - q[2]) * f]);
      ctx.beginPath();
      ctx.moveTo(...m(c1));
      ctx.lineTo(...m(c2));
      ctx.lineTo(...m(c3));
      ctx.stroke();
    }
    const [axp, ayp] = p3(apex);
    ctx.strokeStyle = '#3a3026';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(axp, ayp);
    ctx.lineTo(axp, ayp - 14);
    ctx.moveTo(axp - 4, ayp - 10);
    ctx.lineTo(axp + 4, ayp - 10);
    ctx.stroke();
  }

  // 6. Use: a sign, a lantern, a bell.
  if (b.door) {
    const pa = doorFace === 'S' ? (a: number, y: number, z: number): Pt => p3([a, D + y, z]) : (a: number, y: number, z: number): Pt => p3([W + y, a, z]);
    const signU = doorU + 0.95;
    if (['tavern', 'smithy', 'bakery', 'shop', 'stable', 'temple', 'hall'].includes(b.use) && b.use !== 'temple') {
      // A bracket out from the wall and a hanging board with the trade's picture.
      ctx.strokeStyle = '#2a2018';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(...pa(signU, 0, 2.75));
      ctx.lineTo(...pa(signU, 0.85, 2.75));
      ctx.stroke();
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(...pa(signU, 0, 2.45));
      ctx.lineTo(...pa(signU, 0.6, 2.75));
      ctx.stroke();
      const board = [pa(signU, 0.15, 2.7), pa(signU, 0.8, 2.7), pa(signU, 0.8, 2.15), pa(signU, 0.15, 2.15)];
      // A sign hangs across the street's view: painted flat toward the viewer between its two chains.
      const [bx0, by0] = board[0]!;
      const [bx1, by1] = board[1]!;
      ctx.strokeStyle = '#2a2018';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(bx0, by0 - 2);
      ctx.lineTo(bx0, by0 + 1);
      ctx.moveTo(bx1, by1 - 2);
      ctx.lineTo(bx1, by1 + 1);
      ctx.stroke();
      const bw = Math.hypot(bx1 - bx0, by1 - by0);
      const cx = (bx0 + bx1) / 2;
      const cy = (by0 + by1) / 2 + 9;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.atan2(by1 - by0, bx1 - bx0));
      ctx.fillStyle = '#6a4426';
      ctx.strokeStyle = rgba(INK, 0.8);
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.roundRect(-bw / 2, -8, bw, 16, 2);
      ctx.fill();
      ctx.stroke();
      ctx.rotate(-Math.atan2(by1 - by0, bx1 - bx0));
      signIcon(ctx, b.use);
      ctx.restore();
    }
    if (b.use === 'tavern' || b.use === 'shop' || b.use === 'hall' || b.use === 'temple' || r() < 0.25) {
      // A lantern on the wall beside the door (lit at night).
      const lu = doorU - 0.75;
      const [lx, ly] = pa(lu, 0.12, 2.25);
      ctx.strokeStyle = '#2a2018';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(...pa(lu, 0, 2.35));
      ctx.lineTo(lx, ly - 3);
      ctx.stroke();
      ctx.fillStyle = '#2a2018';
      ctx.fillRect(lx - 2.2, ly - 3, 4.4, 1.2);
      ctx.fillStyle = '#e8c070';
      ctx.fillRect(lx - 1.6, ly - 1.8, 3.2, 4);
      ctx.fillStyle = '#2a2018';
      ctx.fillRect(lx - 2.2, ly + 2.2, 4.4, 1);
      anchors.lamp = { x: lx - ox, y: ly - oy };
    }
    if (b.use === 'temple' && !flat && !tower) {
      // A little bell cote on the ridge.
      const at: V3 = roofKind === 'gable-y' ? [W / 2, D - 0.8, zr] : [W - 0.8, D / 2, zr];
      const base = p3(at);
      const tp = p3([at[0], at[1], at[2] + 1.2]);
      poly(ctx, [[base[0] - 5, base[1]], [base[0] + 5, base[1]], [tp[0] + 5, tp[1] + 4], [tp[0] - 5, tp[1] + 4]], shade(stone, 0.05), rgba(INK, 0.7), 0.7);
      ctx.fillStyle = '#1a1410';
      ctx.fillRect(base[0] - 2.5, tp[1] + 6, 5, 8);
      ctx.fillStyle = '#c9a55a';
      ctx.beginPath();
      ctx.arc(base[0], tp[1] + 11, 2, Math.PI, 0);
      ctx.fill();
      poly(ctx, [[tp[0] - 6.5, tp[1] + 4], [tp[0] + 6.5, tp[1] + 4], [tp[0], tp[1] - 5]], roofBase, rgba(INK, 0.7), 0.7);
    }
  }

  // Lit windows at night: their middles, for the renderer's glow.
  let k = 0;
  for (const q of openings) {
    if (q.kind !== 'window' && q.kind !== 'round') continue;
    const v: V3 = q.face === 'S' ? [q.u + q.w / 2, D + 0.02, q.z + q.h / 2] : [W + 0.02, q.u + q.w / 2, q.z + q.h / 2];
    anchor(`win${k++}${q.face}`, v);
  }
  for (const d of dormerWins) anchor(`win${k++}${d.face}`, d.v);
  if (b.use === 'smithy') {
    const ff: 'S' | 'E' = doorFace === 'S' ? 'E' : 'S';
    const fl = ff === 'S' ? W : D;
    if (fl >= 3) anchor(`win${k}${ff}`, ff === 'S' ? [fl / 2, D + 0.02, 0.8] : [W + 0.02, fl / 2, 0.8]);
  }
  out.anchors = anchors;
  return part ? out : finish(ctx, out, scale);
}

/** Where the paint starts in each upright strip (so a strip fades only where the building really is). */
function finish(ctx: Ctx, out: Painted, scale: number): Painted {
  const ox = out.ox;
  const oy = out.oy;
  const cv = out.canvas;
  const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
  const k0 = Math.floor(-ox / 32);
  const tops: number[] = [];
  for (let k = k0; (k * 32 + ox) * scale < cv.width; k++) {
    const x0 = Math.max(0, Math.round((ox + k * 32) * scale));
    const x1 = Math.min(cv.width, Math.round((ox + (k + 1) * 32) * scale));
    let top = cv.height;
    for (let y = 0; y < cv.height && top === cv.height; y += 2) for (let x = x0; x < x1; x += 2) if (data[(y * cv.width + x) * 4 + 3]! > 40) { top = y; break; }
    tops.push(top / scale - oy);
  }
  out.columns = { k0, tops };
  return out;
}


/** A tower windmill: a tapering whitewashed round tower, a thatched cap, four lattice sails toward the viewer. */
function paintMill(b: BuildingDef, scale: number): Painted {
  const r = rng(b.seed * 7 + 29);
  const W = b.size[1];
  const D = b.size[0];
  const cx = W / 2;
  const cy = D / 2;
  const rb = Math.min(W, D) / 2 - 0.3;
  const rt = rb * 0.66;
  const H = 6.2;
  const capH = 1.7;
  const sailL = 4.6;
  const hubZ = H - 0.1;
  const left = Math.ceil(((D + 0.6) * 32 + sailL * 46) / 4) * 4;
  const right = (W + 0.6) * 32 + sailL * 46;
  const up = Math.ceil((Math.max(H + capH, hubZ + sailL) * 40 + 24) / 4) * 4;
  const down = (W + D) * 16 + 8;
  const { ctx, out } = surface(left + right, up + down, left, up, scale);
  const ox = out.ox;
  const oy = out.oy;
  const p3 = (v: V3): Pt => P(ox, oy, v[0], v[1], v[2]);
  const ell = (z: number, rad: number) => {
    const [x, y] = p3([cx, cy, z]);
    return { x, y, ax: rad * 32 * Math.SQRT2, ay: rad * 16 * Math.SQRT2 };
  };
  const radAt = (z: number) => rb + (rt - rb) * (z / H);
  const wall = jitter(b.walls === 'stone' ? '#bdb5a4' : '#e6dfcf', r, 0.03);
  const capBase = jitter(ROOF[b.roofMat === 'thatch' ? 'thatch' : 'shingle']!.base, r, 0.05);
  const timber = jitter(TIMBER[Math.floor(r() * TIMBER.length)]!, r, 0.05);

  // The ground of its plot (the round tower leaves the corners open): trodden earth with grass at the rim.
  const plot = [p3([0, 0, 0]), p3([W, 0, 0]), p3([W, D, 0]), p3([0, D, 0])];
  poly(ctx, plot, '#7f6446');
  ctx.save();
  pathOf(ctx, plot);
  ctx.clip();
  for (let k = 0; k < 160; k++) {
    const x = r() * W;
    const y = r() * D;
    const edge = Math.min(x, y, W - x, D - y);
    const [sx, sy] = p3([x, y, 0]);
    ctx.fillStyle = edge < 0.6 ? jitter('#5f8a3a', r, 0.1) : rgba(r() < 0.5 ? '#5a4430' : '#9a7c58', 0.5);
    ctx.fillRect(sx, sy, 2 + r() * 3, 1 + r() * 2);
  }
  ctx.restore();
  // The stone footing ring, then the tower body with light from the left (south) and shade to the right (east).
  const e0 = ell(0, rb + 0.15);
  const eb = ell(0.4, rb + 0.15);
  ctx.beginPath();
  ctx.moveTo(eb.x - eb.ax, eb.y);
  ctx.lineTo(e0.x - e0.ax, e0.y);
  ctx.ellipse(e0.x, e0.y, e0.ax, e0.ay, 0, Math.PI, 0, true);
  ctx.lineTo(eb.x + eb.ax, eb.y);
  ctx.ellipse(eb.x, eb.y, eb.ax, eb.ay, 0, 0, Math.PI, false);
  ctx.closePath();
  ctx.fillStyle = '#7e786c';
  ctx.fill();
  ctx.strokeStyle = rgba(INK, 0.6);
  ctx.lineWidth = 0.7;
  ctx.stroke();
  const bot = ell(0.4, radAt(0.4));
  const tp = ell(H, rt);
  const body = () => {
    ctx.beginPath();
    ctx.moveTo(tp.x - tp.ax, tp.y);
    ctx.lineTo(bot.x - bot.ax, bot.y);
    ctx.ellipse(bot.x, bot.y, bot.ax, bot.ay, 0, Math.PI, 0, true);
    ctx.lineTo(tp.x + tp.ax, tp.y);
    ctx.ellipse(tp.x, tp.y, tp.ax, tp.ay, 0, 0, Math.PI, true);
    ctx.closePath();
  };
  const g = ctx.createLinearGradient(bot.x - bot.ax, 0, bot.x + bot.ax, 0);
  g.addColorStop(0, shade(wall, -0.08));
  g.addColorStop(0.3, shade(wall, 0.06));
  g.addColorStop(0.65, shade(wall, -0.12));
  g.addColorStop(1, shade(wall, -0.38));
  body();
  ctx.fillStyle = g;
  ctx.fill();
  ctx.save();
  body();
  ctx.clip();
  // Courses as curved bands, weathering streaks, grime at the foot.
  ctx.strokeStyle = rgba(INK, 0.1);
  ctx.lineWidth = 0.6;
  for (let z = 0.8; z < H; z += 0.45) {
    const e = ell(z, radAt(z));
    ctx.beginPath();
    ctx.ellipse(e.x, e.y, e.ax, e.ay, 0, Math.PI * 0.08, Math.PI * 0.92, false);
    ctx.stroke();
  }
  for (let k = 0; k < 9; k++) {
    const x = bot.x + (r() - 0.5) * bot.ax * 1.6;
    ctx.fillStyle = rgba('#5a4a34', 0.08 + r() * 0.08);
    ctx.fillRect(x, tp.y + r() * 40, 1 + r() * 1.5, 30 + r() * 80);
  }
  const gg = ctx.createLinearGradient(0, bot.y + bot.ay, 0, bot.y + bot.ay - 50);
  gg.addColorStop(0, rgba('#2a2216', 0.35));
  gg.addColorStop(1, rgba('#2a2216', 0));
  ctx.fillStyle = gg;
  ctx.fillRect(bot.x - bot.ax - 2, bot.y - 60, bot.ax * 2 + 4, bot.ay + 64);
  ctx.restore();
  body();
  ctx.strokeStyle = rgba(INK, 0.7);
  ctx.lineWidth = 0.8;
  ctx.stroke();

  // The door and two little windows on the side toward the viewer (a little to the lit side).
  const anchors: Record<string, { x: number; y: number }> = {};
  const onFront = (z: number, k: number): Pt => {
    const e = ell(z, radAt(z));
    return [e.x + Math.cos(Math.PI / 2 + k) * e.ax, e.y + Math.sin(Math.PI / 2 + k) * e.ay];
  };
  // The door on the side the street door is (its prop stands at the footprint's edge, just in front).
  const doorK = b.door?.side === '+x' ? -Math.PI / 4 : Math.PI / 4;
  const [dx, dy] = onFront(0.4, doorK);
  ctx.fillStyle = shade(timber, 0.15);
  ctx.beginPath();
  ctx.moveTo(dx - 15, dy + 2);
  ctx.lineTo(dx - 15, dy - 62);
  ctx.arc(dx, dy - 62, 15, Math.PI, 0, false);
  ctx.lineTo(dx + 15, dy + 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#2a2018';
  ctx.fillRect(dx - 11, dy - 62, 22, 63);
  ctx.beginPath();
  ctx.arc(dx, dy - 62, 11, Math.PI, 0, false);
  ctx.fill();
  ctx.strokeStyle = rgba('#5a4028', 0.8);
  ctx.lineWidth = 0.6;
  for (let x = dx - 7; x < dx + 11; x += 5.5) {
    ctx.beginPath();
    ctx.moveTo(x, dy);
    ctx.lineTo(x, dy - 66);
    ctx.stroke();
  }
  let wk = 0;
  for (const [z, k] of [[3.0, -doorK * 0.4], [4.7, doorK * 0.3]] as const) {
    const [wx, wy] = onFront(z, k);
    ctx.fillStyle = shade(timber, 0.1);
    ctx.fillRect(wx - 8, wy - 16, 16, 22);
    ctx.fillStyle = '#28324a';
    ctx.fillRect(wx - 6, wy - 14, 12, 18);
    ctx.fillStyle = shade(timber, 0.1);
    ctx.fillRect(wx - 0.7, wy - 14, 1.4, 18);
    anchors[`win${wk++}S`] = { x: wx - ox, y: wy - 5 - oy };
  }

  // The cap: a thatched cone with a beam round its foot.
  const capR = rt + 0.3;
  const ce = ell(H - 0.05, capR);
  const [apx, apy] = p3([cx, cy, H + capH]);
  const cap = () => {
    ctx.beginPath();
    ctx.moveTo(ce.x - ce.ax, ce.y);
    ctx.quadraticCurveTo(ce.x - ce.ax * 0.7, apy + (ce.y - apy) * 0.2, apx, apy);
    ctx.quadraticCurveTo(ce.x + ce.ax * 0.7, apy + (ce.y - apy) * 0.2, ce.x + ce.ax, ce.y);
    ctx.ellipse(ce.x, ce.y, ce.ax, ce.ay, 0, 0, Math.PI, false);
    ctx.closePath();
  };
  const cg = ctx.createLinearGradient(ce.x - ce.ax, 0, ce.x + ce.ax, 0);
  cg.addColorStop(0, shade(capBase, -0.05));
  cg.addColorStop(0.35, shade(capBase, 0.1));
  cg.addColorStop(1, shade(capBase, -0.4));
  cap();
  ctx.fillStyle = cg;
  ctx.fill();
  ctx.save();
  cap();
  ctx.clip();
  ctx.strokeStyle = rgba(shade(capBase, -0.4), 0.45);
  ctx.lineWidth = 0.6;
  for (let k = -10; k <= 10; k++) {
    const t = k / 10;
    const [bx, by] = [ce.x + t * ce.ax, ce.y + Math.sqrt(Math.max(0, 1 - t * t)) * ce.ay];
    ctx.beginPath();
    ctx.moveTo(apx, apy);
    ctx.lineTo(bx + (r() - 0.5) * 2, by);
    ctx.stroke();
  }
  ctx.restore();
  cap();
  ctx.strokeStyle = rgba(INK, 0.7);
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.strokeStyle = timber;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(ce.x, ce.y, ce.ax, ce.ay, 0, 0, Math.PI, false);
  ctx.stroke();

  // The sails: a stock through the hub, each arm with a lattice frame and some cloth spread on it.
  const off = (rt + 0.45) / Math.SQRT2;
  const [hx, hy] = p3([cx + off, cy + off, hubZ]);
  const th0 = Math.PI / 4 + (r() - 0.5) * 0.5;
  const toS = (a: number, along: number, side: number): Pt => {
    const c = Math.cos(a);
    const s2 = Math.sin(a);
    return [hx + (c * along - s2 * side) * 45, hy - (s2 * along + c * side) * 40];
  };
  for (let k = 0; k < 4; k++) {
    const a = th0 + (k * Math.PI) / 2;
    const w = 0.95;
    const frame = [toS(a, 0.7, 0), toS(a, sailL, 0), toS(a, sailL, w), toS(a, 0.7, w)];
    const cloth = r() < 0.75;
    if (cloth) poly(ctx, frame, rgba('#ece2c8', 0.92));
    ctx.strokeStyle = shade(timber, 0.1);
    ctx.lineWidth = 0.8;
    pathOf(ctx, frame);
    ctx.stroke();
    ctx.lineWidth = 0.5;
    for (let t = 0.7; t <= sailL; t += 0.4) {
      ctx.beginPath();
      ctx.moveTo(...toS(a, t, 0));
      ctx.lineTo(...toS(a, t, w));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(...toS(a, 0.7, w / 2));
    ctx.lineTo(...toS(a, sailL, w / 2));
    ctx.stroke();
    ctx.strokeStyle = shade(timber, -0.1);
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(...toS(a, sailL + 0.1, 0));
    ctx.stroke();
  }
  ctx.fillStyle = shade(timber, -0.2);
  ctx.beginPath();
  ctx.arc(hx, hy, 4, 0, Math.PI * 2);
  ctx.fill();
  out.anchors = anchors;
  return finish(ctx, out, scale);
}

/* ---------- helpers ---------- */

function pathOf(ctx: Ctx, pts: Pt[]): void {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function poly(ctx: Ctx, pts: Pt[], fill?: string, stroke?: string, lw = 1): void {
  pathOf(ctx, pts);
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

/** Run fn with a drawing space in meters on a 3D plane: a along U, b along V, from A. */
function plane(ctx: Ctx, p3: (v: V3) => Pt, A: V3, U: V3, V: V3, fn: () => void): void {
  const a = p3(A);
  const u = p3([A[0] + U[0], A[1] + U[1], A[2] + U[2]]);
  const v = p3([A[0] + V[0], A[1] + V[1], A[2] + V[2]]);
  ctx.save();
  ctx.transform(u[0] - a[0], u[1] - a[1], v[0] - a[0], v[1] - a[1], a[0], a[1]);
  fn();
  ctx.restore();
}

function linear(ctx: Ctx, x0: number, y0: number, x1: number, y1: number): CanvasGradient {
  return ctx.createLinearGradient(x0, y0, x1, y1);
}

interface WallColors {
  wall: string;
  timber: string;
  plaster: string;
  stone: string;
}

/** A wall's material over its face, in face meters (a along, b up), up to the eave and the gable's peak. */
function wallTexture(ctx: Ctx, kind: string, len: number, E: number, rise: number, storeys: number, c: WallColors, r: () => number, holes: Opening[]): void {
  const H = E + rise;
  const inHole = (a: number, z: number, pad = 0.08) => holes.some((q) => a > q.u - pad && a < q.u + q.w + pad && z > q.z - pad && z < q.z + q.h + pad);
  if (kind === 'timber' || kind === 'plaster') {
    // Mottled plaster.
    for (let i = 0; i < len * H * 3; i++) {
      ctx.fillStyle = rgba(r() < 0.5 ? '#ffffff' : '#6a5a40', 0.05 + r() * 0.06);
      const s = 0.15 + r() * 0.4;
      ctx.fillRect(r() * len, r() * H, s, s * 0.7);
    }
    if (kind === 'plaster') {
      // Whitewash over a stone footing; a little exposed stone where it has flaked.
      for (let i = 0; i < 3; i++) {
        const a = r() * (len - 0.6);
        const z = 0.5 + r() * (E - 1);
        if (inHole(a, z, 0.3)) continue;
        ctx.fillStyle = rgba(c.stone, 0.55);
        ctx.beginPath();
        ctx.ellipse(a + 0.3, z, 0.28, 0.16, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }
    // Half timbering: sill, top plate, storey beams, posts, braces.
    const beam = (x: number, y: number, w: number, h: number) => {
      ctx.fillStyle = c.timber;
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = rgba('#000000', 0.18);
      ctx.fillRect(x, y, w, Math.min(h, 0.035));
    };
    const t = 0.16;
    beam(0, 0.35, len, t);
    for (let s = 1; s <= storeys; s++) beam(0, s * 2.8 - t, len, t);
    // Posts at the corners and between openings, every 1-1.4 m.
    const posts: number[] = [0, len - t];
    for (let a = 1.1 + r() * 0.3; a < len - 0.6; a += 1.1 + r() * 0.3) if (!holes.some((q) => a + t > q.u - 0.05 && a < q.u + q.w + 0.05)) posts.push(a);
    for (const q of holes) {
      posts.push(q.u - t);
      posts.push(q.u + q.w);
    }
    for (let s = 0; s < storeys; s++) {
      const z0 = s * 2.8 + (s === 0 ? 0.35 + t : 0);
      const z1 = (s + 1) * 2.8 - t;
      for (const a of posts) {
        if (a < -0.01 || a > len) continue;
        // Posts stop at windows and doors (their frame does the work there).
        if (holes.some((q) => a > q.u - t - 0.01 && a < q.u + q.w + 0.01 && q.z + q.h > z0 && q.z < z1) && !holes.some((q) => Math.abs(a - (q.u - t)) < 0.01 || Math.abs(a - (q.u + q.w)) < 0.01)) continue;
        beam(a, z0, t, z1 - z0);
      }
      // Braces: diagonals in the panels that have room.
      const sorted = [...new Set(posts)].filter((a) => a >= 0 && a <= len).sort((x, y) => x - y);
      for (let i = 0; i + 1 < sorted.length; i++) {
        const a0 = sorted[i]! + t;
        const a1 = sorted[i + 1]!;
        if (a1 - a0 < 0.7 || r() < 0.4) continue;
        const mid = (a0 + a1) / 2;
        if (holes.some((q) => q.u < a1 && q.u + q.w > a0 && q.z < z1 && q.z + q.h > z0)) {
          // Under a window: a short pair of braces only in the sill zone.
          continue;
        }
        ctx.strokeStyle = c.timber;
        ctx.lineWidth = t * 0.85;
        ctx.lineCap = 'butt';
        ctx.beginPath();
        if (r() < 0.5) {
          ctx.moveTo(a0, z0);
          ctx.lineTo(a1, z1);
        } else {
          ctx.moveTo(a0, z0);
          ctx.lineTo(mid, z1);
          ctx.moveTo(a1, z0);
          ctx.lineTo(mid, z1);
        }
        ctx.stroke();
      }
    }
    if (rise > 0) {
      // The gable: weatherboards in timber, with a little vent.
      ctx.fillStyle = shade(c.timber, 0.22);
      ctx.beginPath();
      ctx.moveTo(0, E);
      ctx.lineTo(len, E);
      ctx.lineTo(len / 2, E + rise);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = rgba(INK, 0.35);
      ctx.lineWidth = 0.025;
      for (let a = 0.15; a < len; a += 0.18) {
        ctx.beginPath();
        ctx.moveTo(a, E);
        ctx.lineTo(a, E + rise);
        ctx.stroke();
      }
      gableVent(ctx, len, E, rise, c.timber);
    }
    return;
  }
  if (kind === 'stone' || kind === 'brick') {
    const course = kind === 'stone' ? 0.3 : 0.13;
    const unit = kind === 'stone' ? 0.45 : 0.3;
    ctx.lineWidth = kind === 'stone' ? 0.035 : 0.02;
    for (let z = 0, row = 0; z < H; z += course, row++) {
      let a = row % 2 ? -unit / 2 : 0;
      while (a < len) {
        const w = kind === 'stone' ? unit * (0.6 + r() * 0.9) : unit;
        ctx.fillStyle = jitter(c.wall, r, kind === 'stone' ? 0.1 : 0.07);
        ctx.fillRect(a + 0.015, z + 0.015, w - 0.03, course - 0.03);
        a += w;
      }
    }
    // Quoins: bigger, paler stones at the corners.
    for (let z = 0.35; z < E; z += 0.5) {
      for (const a of [0, len - 0.45]) {
        ctx.fillStyle = shade(c.stone, 0.12);
        ctx.fillRect(a, z, (z / 0.5) % 2 > 1 ? 0.45 : 0.3, 0.24);
      }
    }
    if (rise > 0 && kind === 'brick') gableVent(ctx, len, E, rise, c.timber);
    // Ivy on some stone walls.
    if (kind === 'stone' && r() < 0.35) {
      const a0 = r() * len;
      for (let i = 0; i < 60; i++) {
        const z = r() * Math.min(H, 2.6);
        const a = a0 + (r() - 0.5) * (1.6 - z * 0.3);
        if (inHole(a, z)) continue;
        ctx.fillStyle = rgba(r() < 0.5 ? '#3e6a2e' : '#5a8a3a', 0.85);
        ctx.beginPath();
        ctx.ellipse(a, z, 0.09, 0.07, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }
  if (kind === 'log') {
    const d = 0.26;
    for (let z = 0.35; z < H; z += d) {
      const g = ctx.createLinearGradient(0, z, 0, z + d);
      g.addColorStop(0, shade(c.wall, -0.25));
      g.addColorStop(0.35, shade(c.wall, 0.12));
      g.addColorStop(1, shade(c.wall, -0.2));
      ctx.fillStyle = g;
      ctx.fillRect(-0.3, z, len + 0.6, d);
      ctx.fillStyle = rgba('#2a1c10', 0.35);
      ctx.fillRect(-0.3, z, len + 0.6, 0.02);
      // Knots.
      if (r() < 0.6) {
        ctx.fillStyle = rgba('#3a2614', 0.5);
        ctx.beginPath();
        ctx.ellipse(r() * len, z + d / 2, 0.05, 0.035, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // Crossed log ends at the far corner.
      if (z < E) {
        ctx.fillStyle = shade(c.wall, 0.22);
        ctx.beginPath();
        ctx.ellipse(len - 0.02, z + d / 2, 0.13, d / 2 - 0.01, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = rgba('#3a2614', 0.5);
        ctx.lineWidth = 0.02;
        ctx.beginPath();
        ctx.ellipse(len - 0.02, z + d / 2, 0.06, d / 4, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (rise > 0) gableVent(ctx, len, E, rise, shade(c.wall, -0.3));
    return;
  }
  // Adobe: smooth, warm, softly patched.
  for (let i = 0; i < len * H * 2; i++) {
    ctx.fillStyle = rgba(r() < 0.5 ? '#fff2dc' : '#7a5a3a', 0.06 + r() * 0.06);
    ctx.beginPath();
    ctx.ellipse(r() * len, r() * H, 0.2 + r() * 0.4, 0.12 + r() * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function gableVent(ctx: Ctx, len: number, E: number, rise: number, color: string): void {
  if (rise < 1.1) return;
  const z = E + rise * 0.45;
  ctx.fillStyle = shade(color, -0.2);
  ctx.fillRect(len / 2 - 0.2, z, 0.4, 0.45);
  ctx.fillStyle = '#1a1410';
  ctx.fillRect(len / 2 - 0.14, z + 0.06, 0.28, 0.33);
}

/** A window, the door's frame, barn doors or a round window, in face meters. */
function opening(ctx: Ctx, q: Opening, c: { timber: string; shutter: string; stone: string; wall: string; walls: string; use: string }, r: () => number): void {
  const frame = c.walls === 'stone' || c.walls === 'brick' ? shade(c.stone, 0.12) : c.walls === 'adobe' ? shade(c.wall, -0.15) : c.timber;
  if (q.kind === 'door') {
    // A frame and lintel around the door (the door itself is drawn by its prop).
    ctx.fillStyle = frame;
    ctx.fillRect(q.u - 0.1, q.z, 0.1, q.h + 0.12);
    ctx.fillRect(q.u + q.w, q.z, 0.1, q.h + 0.12);
    ctx.fillRect(q.u - 0.18, q.z + q.h, q.w + 0.36, 0.16);
    ctx.fillStyle = '#2a2018';
    ctx.fillRect(q.u, q.z, q.w, q.h);
    if (c.use === 'tavern' || c.use === 'shop' || c.use === 'temple' || c.use === 'hall') {
      // A little porch roof over the door.
      ctx.fillStyle = shade(c.timber, 0.1);
      ctx.fillRect(q.u - 0.3, q.z + q.h + 0.3, q.w + 0.6, 0.14);
    }
    return;
  }
  if (q.kind === 'barn') {
    ctx.fillStyle = shade(c.timber, 0.25);
    ctx.fillRect(q.u, q.z, q.w, q.h);
    ctx.strokeStyle = rgba(INK, 0.45);
    ctx.lineWidth = 0.025;
    for (let a = q.u + 0.15; a < q.u + q.w; a += 0.15) {
      ctx.beginPath();
      ctx.moveTo(a, q.z);
      ctx.lineTo(a, q.z + q.h);
      ctx.stroke();
    }
    // The Z braces of two leaves.
    ctx.strokeStyle = c.timber;
    ctx.lineWidth = 0.1;
    for (const a0 of [q.u, q.u + q.w / 2]) {
      const a1 = a0 + q.w / 2;
      ctx.beginPath();
      ctx.moveTo(a0 + 0.05, q.z + 0.3);
      ctx.lineTo(a1 - 0.05, q.z + 0.3);
      ctx.lineTo(a0 + 0.05, q.z + q.h - 0.3);
      ctx.lineTo(a1 - 0.05, q.z + q.h - 0.3);
      ctx.stroke();
    }
    ctx.fillStyle = frame;
    ctx.fillRect(q.u - 0.1, q.z + q.h, q.w + 0.2, 0.14);
    return;
  }
  if (q.kind === 'round') {
    ctx.fillStyle = frame;
    ctx.beginPath();
    ctx.ellipse(q.u + q.w / 2, q.z + q.h / 2, q.w / 2 + 0.08, q.h / 2 + 0.08, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a3346';
    ctx.beginPath();
    ctx.ellipse(q.u + q.w / 2, q.z + q.h / 2, q.w / 2, q.h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = frame;
    ctx.lineWidth = 0.05;
    for (let k = 0; k < 4; k++) {
      const t = (k * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(q.u + q.w / 2 - Math.cos(t) * q.w * 0.5, q.z + q.h / 2 - Math.sin(t) * q.h * 0.5);
      ctx.lineTo(q.u + q.w / 2 + Math.cos(t) * q.w * 0.5, q.z + q.h / 2 + Math.sin(t) * q.h * 0.5);
      ctx.stroke();
    }
    return;
  }
  if (c.walls === 'adobe') {
    // A deep opening in the mud wall, round-headed, its reveal in shade; some screened by a wooden lattice.
    const arch = (inset: number) => {
      const w = q.w - inset * 2;
      const u = q.u + inset;
      const top = q.z + q.h - w / 2;
      ctx.beginPath();
      ctx.moveTo(u, q.z + inset);
      ctx.lineTo(u, top);
      ctx.ellipse(u + w / 2, top, w / 2, w / 2, 0, Math.PI, 0, true);
      ctx.lineTo(u + w, q.z + inset);
      ctx.closePath();
    };
    ctx.fillStyle = shade(c.wall, -0.28);
    arch(-0.06);
    ctx.fill();
    ctx.fillStyle = '#1c1612';
    arch(0.04);
    ctx.fill();
    if (r() < 0.45) {
      ctx.save();
      arch(0.04);
      ctx.clip();
      ctx.strokeStyle = '#7a5434';
      ctx.lineWidth = 0.035;
      for (let a = -q.h; a < q.w + q.h; a += 0.12) {
        ctx.beginPath();
        ctx.moveTo(q.u + a, q.z);
        ctx.lineTo(q.u + a + q.h, q.z + q.h);
        ctx.moveTo(q.u + a + q.h, q.z);
        ctx.lineTo(q.u + a, q.z + q.h);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.fillStyle = shade(c.wall, 0.12);
    ctx.fillRect(q.u - 0.06, q.z - 0.08, q.w + 0.12, 0.06);
    return;
  }
  // Window: shutters (open), frame, sill, glass with a glint, a cross bar; a flower box on some.
  const sh = c.walls !== 'adobe' && r() < 0.75;
  if (sh) {
    const sw = q.w / 2 + 0.02;
    for (const a of [q.u - sw - 0.06, q.u + q.w + 0.06]) {
      ctx.fillStyle = c.shutter;
      ctx.fillRect(a, q.z - 0.02, sw, q.h + 0.04);
      ctx.strokeStyle = rgba(INK, 0.4);
      ctx.lineWidth = 0.02;
      for (let k = 1; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(a + (sw * k) / 3, q.z);
        ctx.lineTo(a + (sw * k) / 3, q.z + q.h);
        ctx.stroke();
      }
      ctx.strokeStyle = shade(c.shutter, -0.35);
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.moveTo(a, q.z + q.h * 0.25);
      ctx.lineTo(a + sw, q.z + q.h * 0.25);
      ctx.moveTo(a, q.z + q.h * 0.75);
      ctx.lineTo(a + sw, q.z + q.h * 0.75);
      ctx.stroke();
    }
  }
  ctx.fillStyle = frame;
  ctx.fillRect(q.u - 0.07, q.z - 0.07, q.w + 0.14, q.h + 0.14);
  const g = ctx.createLinearGradient(q.u, q.z + q.h, q.u + q.w, q.z);
  g.addColorStop(0, '#1e2636');
  g.addColorStop(0.55, '#2c3a52');
  g.addColorStop(0.62, '#6c84a0');
  g.addColorStop(0.7, '#2c3a52');
  g.addColorStop(1, '#222c40');
  ctx.fillStyle = g;
  ctx.fillRect(q.u, q.z, q.w, q.h);
  ctx.fillStyle = frame;
  ctx.fillRect(q.u + q.w / 2 - 0.025, q.z, 0.05, q.h);
  ctx.fillRect(q.u, q.z + q.h * 0.55, q.w, 0.05);
  // Sill.
  ctx.fillStyle = shade(frame, 0.15);
  ctx.fillRect(q.u - 0.12, q.z - 0.12, q.w + 0.24, 0.08);
  if (q.z < 2 && c.walls !== 'adobe' && r() < 0.45) {
    // A flower box.
    ctx.fillStyle = shade(c.timber, 0.15);
    ctx.fillRect(q.u - 0.05, q.z - 0.3, q.w + 0.1, 0.2);
    const flowers = ['#d84a4a', '#f2d24a', '#e88ad0', '#ffffff', '#c45ad8'];
    const fc = flowers[Math.floor(r() * flowers.length)]!;
    for (let a = q.u; a < q.u + q.w; a += 0.07) {
      ctx.fillStyle = rgba('#3e6a2e', 0.95);
      ctx.beginPath();
      ctx.ellipse(a + 0.03, q.z - 0.08, 0.05, 0.05, 0, 0, Math.PI * 2);
      ctx.fill();
      if (r() < 0.6) {
        ctx.fillStyle = fc;
        ctx.beginPath();
        ctx.ellipse(a + 0.03, q.z - 0.05 + r() * 0.05, 0.03, 0.03, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

/** The texture of a roof slope, in meters: a along the eave, b up the slope from the eave (0) to the ridge. */
function roofTexture(ctx: Ctx, kind: string, len: number, up: number, base: string, dark: string, r: () => number): void {
  ctx.fillStyle = base;
  ctx.fillRect(-0.1, -0.1, len + 0.2, up + 0.2);
  // Lighter toward the ridge (the eaves are in their own shadow and weather more).
  const g = ctx.createLinearGradient(0, 0, 0, up);
  g.addColorStop(0, rgba('#000000', 0.18));
  g.addColorStop(1, rgba('#ffffff', 0.08));
  ctx.fillStyle = g;
  ctx.fillRect(-0.1, -0.1, len + 0.2, up + 0.2);
  if (kind === 'thatch') {
    ctx.lineWidth = 0.03;
    for (let i = 0; i < len * up * 30; i++) {
      const a = r() * len;
      const b = r() * up;
      ctx.strokeStyle = rgba(r() < 0.5 ? shade(base, 0.25) : dark, 0.35 + r() * 0.3);
      ctx.beginPath();
      ctx.moveTo(a, b);
      ctx.lineTo(a + (r() - 0.5) * 0.04, b + 0.18 + r() * 0.15);
      ctx.stroke();
    }
    // Courses: soft horizontal steps.
    for (let b = 0.5; b < up; b += 0.55) {
      ctx.fillStyle = rgba(dark, 0.18);
      ctx.fillRect(-0.1, b, len + 0.2, 0.06);
    }
    // Ridge band with a zigzag of hazel spars.
    ctx.fillStyle = shade(base, -0.12);
    ctx.fillRect(-0.1, up - 0.4, len + 0.2, 0.5);
    ctx.strokeStyle = rgba(shade(base, 0.3), 0.8);
    ctx.lineWidth = 0.035;
    ctx.beginPath();
    for (let a = 0, k = 0; a <= len; a += 0.25, k++) ctx.lineTo(a, up - (k % 2 ? 0.1 : 0.35));
    ctx.stroke();
    weather(ctx, len, up, r, '#5a6a32', 0.12);
    return;
  }
  if (kind === 'turf') {
    for (let i = 0; i < len * up * 40; i++) {
      ctx.fillStyle = rgba(r() < 0.5 ? '#86a050' : '#3e5a26', 0.5);
      ctx.fillRect(r() * len, r() * up, 0.05, 0.08);
    }
    for (let i = 0; i < len * up; i++) {
      ctx.fillStyle = r() < 0.5 ? '#f2e27a' : '#ffffff';
      ctx.fillRect(r() * len, r() * up, 0.05, 0.05);
    }
    // Birch bark showing at the eave.
    ctx.fillStyle = '#d8d0c0';
    ctx.fillRect(-0.1, 0, len + 0.2, 0.08);
    return;
  }
  const row = kind === 'slate' ? 0.2 : kind === 'tile' ? 0.24 : kind === 'stone' ? 0.38 : 0.18;
  const unit = kind === 'slate' ? 0.28 : kind === 'tile' ? 0.22 : kind === 'stone' ? 0.5 : 0.2;
  for (let b = 0, k = 0; b < up; b += row, k++) {
    let a = k % 2 ? -unit / 2 : 0;
    while (a < len) {
      const w = kind === 'stone' ? unit * (0.6 + r() * 0.8) : kind === 'shingle' ? unit * (0.7 + r() * 0.6) : unit;
      const col = jitter(base, r, kind === 'shingle' ? 0.12 : 0.07);
      if (kind === 'tile') {
        // Barrel tiles: a rounded stripe with a shadow on one side.
        const tg = ctx.createLinearGradient(a, 0, a + w, 0);
        tg.addColorStop(0, shade(col, -0.25));
        tg.addColorStop(0.4, shade(col, 0.15));
        tg.addColorStop(1, shade(col, -0.3));
        ctx.fillStyle = tg;
        ctx.fillRect(a, b, w - 0.015, row + 0.04);
      } else {
        ctx.fillStyle = col;
        ctx.fillRect(a + 0.01, b, w - 0.02, row);
      }
      a += w;
    }
    // Each course's lower edge casts a thin shadow.
    ctx.fillStyle = rgba(dark, 0.45);
    ctx.fillRect(-0.1, b, len + 0.2, 0.025);
  }
  if (kind === 'shingle') weather(ctx, len, up, r, '#8a8a80', 0.18);
  if (kind === 'stone' || kind === 'slate') weather(ctx, len, up, r, '#6a7a3a', 0.15);
}

/** Moss and lichen patches. */
function weather(ctx: Ctx, len: number, up: number, r: () => number, color: string, a: number): void {
  for (let i = 0; i < len * up * 0.3; i++) {
    ctx.fillStyle = rgba(mix(color, '#000000', r() * 0.2), a);
    ctx.beginPath();
    ctx.ellipse(r() * len, r() * up * 0.6, 0.2 + r() * 0.4, 0.12 + r() * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** The picture on a trade's sign (canvas px, centered). */
function signIcon(ctx: Ctx, use: string): void {
  ctx.fillStyle = '#e8d4a0';
  ctx.strokeStyle = '#e8d4a0';
  ctx.lineWidth = 1;
  if (use === 'tavern') {
    // A tankard.
    ctx.fillRect(-3.5, -4, 6, 8);
    ctx.beginPath();
    ctx.arc(3, 0, 2.2, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-4, -5.5, 7, 2);
  } else if (use === 'smithy') {
    // An anvil.
    ctx.beginPath();
    ctx.moveTo(-6, -3);
    ctx.lineTo(5, -3);
    ctx.lineTo(3, 0);
    ctx.lineTo(1.5, 0);
    ctx.lineTo(2.5, 4);
    ctx.lineTo(-3.5, 4);
    ctx.lineTo(-2.5, 0);
    ctx.lineTo(-4, 0);
    ctx.closePath();
    ctx.fill();
  } else if (use === 'bakery') {
    ctx.beginPath();
    ctx.ellipse(0, 0.5, 6, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6a4426';
    for (const x of [-3, 0, 3]) {
      ctx.beginPath();
      ctx.moveTo(x - 1, -1.5);
      ctx.lineTo(x + 1, 2);
      ctx.stroke();
    }
  } else if (use === 'stable') {
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 4, Math.PI * 0.15, Math.PI * 0.85, true);
    ctx.stroke();
  } else {
    // A purse of coins.
    ctx.beginPath();
    ctx.ellipse(0, 1, 4.5, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-1.5, -4, 3, 2.4);
  }
}

/** A window lit from inside, seen from the street: a warm pane and a soft halo (drawn added over the night). */
export function paintWindowGlow(): Painted {
  const { ctx, out } = surface(40, 44, 20, 22);
  const g = ctx.createRadialGradient(20, 22, 2, 20, 22, 20);
  g.addColorStop(0, 'rgba(255,190,110,0.55)');
  g.addColorStop(1, 'rgba(255,170,80,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 40, 44);
  ctx.fillStyle = 'rgba(255,205,130,0.95)';
  ctx.fillRect(15, 15, 10, 14);
  ctx.fillStyle = 'rgba(120,70,30,0.8)';
  ctx.fillRect(19.4, 15, 1.2, 14);
  ctx.fillRect(15, 22, 10, 1.2);
  return out;
}
