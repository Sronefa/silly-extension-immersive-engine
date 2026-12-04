import type { Grid, PlacedProp } from './grid';
import { crossOk, inside, levelOf, propOn, surfaceAt, tileOf, topLevels } from './grid';
import type { Vec2 } from './iso';
import { LEVEL_M } from './iso';

/**
 * Body physics for the player: standing on furniture, crawling under it, stepping down ledges, jumping
 * and falling. Everything scales with body size: a 10 cm person walks under tables and can't climb onto
 * them, a giant steps over what a person would have to climb. Heights are in levels (0.4 m) like the grid.
 */

/** Gravity in levels per second squared. */
export const GRAVITY = 9.81 / LEVEL_M;

/** What physics needs to know about a body. */
export interface BodyLike {
  heightM: number;
  /** Crawling (hiding under a table, sneaking low). */
  crouch: boolean;
}

/** Height of the body as it moves now: crawling takes about 38% of standing height. */
export function bodyHeight(b: BodyLike): number {
  return b.crouch ? b.heightM * 0.38 : b.heightM;
}

/** Can this body go under the prop (a table for a crawling person, or anything high enough for a tiny one). */
export function passesUnder(b: BodyLike, p: PlacedProp): boolean {
  return p.def.clearM > 0 && bodyHeight(b) < p.def.clearM - 0.02;
}

/** How far up a body steps without climbing, in levels (a person takes a 0.4 m step; size scales it). */
export function stepUp(g: Grid, b: BodyLike): number {
  const base = Math.max(0.15, g.maxStep * Math.min(3, b.heightM / 1.7));
  // A giant lifts a foot onto what reaches its thigh: a cottage roof is a step for someone 7 m tall.
  const giant = b.heightM > GIANT_M ? (b.heightM * 0.45) / LEVEL_M : 0;
  return Math.max(base, giant) + 0.01;
}

/** From this height (m) a body is a giant on the ordinary map: it steps over carts and fences, onto roofs. */
export const GIANT_M = 2.5;

/** Can this body simply step over the prop (a giant over a fence, a cart, a barrel)? */
export function stepsOver(b: BodyLike, p: PlacedProp): boolean {
  return b.heightM > GIANT_M && p.def.heightM * 3 <= b.heightM;
}

/** How far down a body steps or hops without jumping, in levels (about three quarters of its height). */
export function hopDown(b: BodyLike): number {
  return Math.max(0.25, (b.heightM * 0.75) / LEVEL_M) + 0.01;
}

/** How high a body can reach to climb onto something, in levels. */
export function climbReach(b: BodyLike): number {
  return (b.heightM * 1.25) / LEVEL_M;
}

/** Jump height in levels for a size and a strength factor (1 is an average adult, 0.5 m at 1.7 m tall). */
export function jumpHeight(b: BodyLike, athletic = 1): number {
  return (0.5 * (b.heightM / 1.7) * Math.max(0.5, Math.min(1.6, athletic))) / LEVEL_M;
}

/**
 * Where a body would stand at a point: the floor (stairs as ramps), the top of a climbable prop when it
 * is already up at that height, or the floor under a prop it passes under. `blocked` when it can't be there.
 */
export function supportAt(g: Grid, b: BodyLike, x: number, y: number, refZ: number): Support {
  const [r, c] = tileOf(x, y);
  if (!inside(g, r, c) || !g.floorWalk[r * g.cols + c]) return { h: 0, step: 0, blocked: true, prop: null, under: false };
  const floor = surfaceAt(g, x, y);
  const lvl = levelOf(g, r, c);
  const p = propOn(g, r, c);
  if (!p) return { h: floor, step: lvl, blocked: false, prop: null, under: false };
  if (passesUnder(b, p)) return { h: floor, step: lvl, blocked: false, prop: p, under: true };
  if (stepsOver(b, p)) return { h: floor, step: lvl, blocked: false, prop: p, under: false };
  if (p.def.climb) {
    const top = lvl + topLevels(p);
    return { h: top, step: top, blocked: refZ < top - 0.2, prop: p, under: false };
  }
  return { h: floor, step: lvl, blocked: true, prop: p, under: false };
}

export interface Support {
  /** Exact height of the surface at the point (stairs are ramps). */
  h: number;
  /** Height for step rules: the tile's level (or the prop top), as walking between tiles counts it. */
  step: number;
  blocked: boolean;
  prop: PlacedProp | null;
  under: boolean;
}

/** The four corners of a body's footprint and its center. */
function footprint(x: number, y: number, radius: number): [number, number][] {
  return [
    [x, y],
    [x - radius, y - radius],
    [x + radius, y - radius],
    [x - radius, y + radius],
    [x + radius, y + radius],
  ];
}

/**
 * Can the body be at (x, y): on the ground it may step up `stepUp` and down `hopDown` from `fromZ` (the step
 * height under it, see Support.step); in the air it may pass over anything lower than its feet (`fromZ` is z).
 */
export function canOccupy(g: Grid, b: BodyLike, x: number, y: number, radius: number, fromZ: number, air: boolean): boolean {
  const [cr, cc] = tileOf(x, y);
  for (const [px, py] of footprint(x, y, radius)) {
    const [pr, pc] = tileOf(px, py);
    if ((pr !== cr || pc !== cc) && !crossOk(g, cr, cc, pr, pc)) return false;
    // In the air a prop top counts as reachable when the feet are above it; on the ground only from its height.
    const s = supportAt(g, b, px, py, air ? fromZ + 0.2 : fromZ + stepUp(g, b));
    if (s.blocked) return false;
    if (air) {
      if (s.h > fromZ + 0.15) return false;
    } else {
      if (s.step - fromZ > stepUp(g, b)) return false;
      if (fromZ - s.step > hopDown(b)) return false;
    }
  }
  return true;
}

/** Move with sliding collision (like nav.moveWithCollision, with furniture, ledges and the air). */
export function moveBody(g: Grid, b: BodyLike, pos: Vec2, dx: number, dy: number, radius: number, fromZ: number, air: boolean): Vec2 {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.1));
  let x = pos.x;
  let y = pos.y;
  let z = fromZ;
  // Already overlapping something higher (just dropped off a table edge): let the center lead it out.
  if (!canOccupy(g, b, x, y, radius, z, air)) radius = 0;
  const sx = dx / steps;
  const sy = dy / steps;
  const through = (nx: number, ny: number) => {
    const [r0, c0] = tileOf(x, y);
    const [r1, c1] = tileOf(nx, ny);
    return crossOk(g, r0, c0, r1, c1);
  };
  const ok = (nx: number, ny: number) => through(nx, ny) && canOccupy(g, b, nx, ny, radius, z, air);
  for (let i = 0; i < steps; i++) {
    if (ok(x + sx, y + sy)) {
      x += sx;
      y += sy;
    } else if (sx !== 0 && ok(x + sx, y)) {
      x += sx;
    } else if (sy !== 0 && ok(x, y + sy)) {
      y += sy;
    } else {
      break;
    }
    // On the ground the reference height follows the surface, so a walk along a table top stays up there.
    if (!air) z = supportAt(g, b, x, y, z + stepUp(g, b)).step;
  }
  return { x, y };
}

/** What a fall from `meters` does to a body of this size: nothing, a bruise, or worse. */
export function fallHarm(meters: number, heightM: number): { type: 'bruise' | 'fracture' | 'crush'; severity: number } | null {
  // About 2.2 m is safe for an adult. Small bodies take falls far better (square-cube: little weight, much
  // drag), so a 10 cm person walks away from a 9 m drop; a giant is a little sturdier in absolute terms.
  const safe = 2.2 * Math.sqrt(heightM < 1.7 ? 1.7 / heightM : heightM / 1.7);
  if (meters <= safe) return null;
  const k = meters / safe;
  if (k < 1.6) return { type: 'bruise', severity: k < 1.25 ? 1 : 2 };
  if (k < 2.6) return { type: 'fracture', severity: k < 2 ? 2 : 3 };
  return { type: 'crush', severity: Math.min(5, Math.round(k)) };
}
