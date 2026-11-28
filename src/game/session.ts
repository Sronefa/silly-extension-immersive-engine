import type { Grid } from './grid';
import { compileGrid, levelOf, surfaceAt, tileOf } from './grid';
import type { Vec2 } from './iso';
import { facingOf, screenDirToWorld } from './iso';
import { canStand, findPath, moveWithCollision, nearestWalkable } from './nav';
import { ITEM_TEMPLATES } from '../systems/inventory/packs';
import type { ChibiSpec, Pose } from './chibi/spec';
import { actorLookSchema, specFromActorLook } from './chibi/spec';
import type { ActorDef, Pack, PlaceDef } from './pack';

/** Speeds in meters per second. */
export const SPEED = { walk: 1.4, stroll: 2.4, jog: 3.2 } as const;
/** Half size of a person's footprint, in meters, at 1.7 m tall. */
export const BODY_RADIUS = 0.2;

/**
 * Pace for a body size: a 10 cm person covers ground far slower than a 1.7 m one, a 5 m giant faster
 * (roughly with the square root of leg length, like walking speed in nature).
 */
export function paceFor(heightM: number): number {
  return Math.max(0.2, Math.min(2, Math.sqrt(heightM / 1.7)));
}

/** Camera zoom for the player's size: closer for a tiny person, farther out for a giant. */
export function sizeZoom(heightM: number): number {
  return Math.max(0.35, Math.min(6, (1.7 / heightM) ** 0.75));
}

export interface Actor {
  id: string;
  name: string;
  /** What the chibi looks like (painted again when it changes). */
  spec: ChibiSpec;
  heightM: number;
  /** stand, sit, kneel or lie. Moving stands them up. */
  pose: Pose;
  x: number;
  y: number;
  /** Height in levels (eases toward the ground under the feet, so stairs and steps look smooth). */
  z: number;
  /** Facing: back art (looking up the screen) and mirrored. */
  back: boolean;
  flip: boolean;
  moving: boolean;
  /** Meters walked, drives the walk cycle. */
  stride: number;
  behavior: ActorDef['behavior'];
  path: Vec2[] | null;
  route: Vec2[];
  routeIndex: number;
  waitLeft: number;
  wait: number;
  /** Where the player was when a follower last planned its path. */
  planFrom: Vec2 | null;
}

export interface MoveInput {
  /** Direction on screen, x right and y down, length 0..1 (joystick push or keys). */
  dx: number;
  dy: number;
  /** Slow walk modifier (Shift on a keyboard). */
  slow?: boolean;
}

function radiusOf(a: Pick<Actor, 'heightM'>): number {
  return Math.max(0.03, BODY_RADIUS * Math.min(2.5, a.heightM / 1.7));
}

type MakeDef = Omit<ActorDef, 'look'> & { spec: ChibiSpec };

function makeActor(def: MakeDef, grid: Grid): Actor {
  const [x, y] = def.at;
  const [r, c] = tileOf(x, y);
  return {
    id: def.id,
    name: def.name,
    spec: def.spec,
    heightM: def.heightM,
    pose: def.pose,
    x,
    y,
    z: levelOf(grid, r, c),
    back: false,
    flip: false,
    moving: false,
    stride: 0,
    behavior: def.behavior,
    path: null,
    route: def.route.map(([rx, ry]) => ({ x: rx, y: ry })),
    routeIndex: 0,
    waitLeft: def.wait * Math.random(),
    wait: def.wait,
    planFrom: null,
  };
}

/** The player's look until the tracker gives one (no character made yet). */
export const PLAYER_SPEC: ChibiSpec = specFromActorLook(
  actorLookSchema.parse({ hair: 'black', eyes: 'violet', hairLength: 20, wears: ['linen-shirt:sea green', 'breeches', 'leather-boots', 'wool-cloak:teal'] }),
  1.7,
  ITEM_TEMPLATES,
);

/**
 * The live state of one place: the grid, the player and the people in it, moving in real time. Pure logic,
 * no drawing, so it runs in tests. The renderer reads it every frame.
 */
export class PlaceSession {
  readonly grid: Grid;
  readonly player: Actor;
  readonly actors: Actor[];
  paused = false;
  /** Where a tap asked the player to go, for the marker on the floor. */
  target: Vec2 | null = null;

  constructor(
    readonly place: PlaceDef,
    readonly pack: Pack,
    player: { name: string; spec?: ChibiSpec; heightM?: number } = { name: 'You' },
  ) {
    this.grid = compileGrid(place, pack);
    const heightM = player.heightM ?? player.spec?.heightM ?? 1.7;
    this.player = makeActor(
      { id: 'player', name: player.name, spec: player.spec ?? PLAYER_SPEC, at: place.spawn, heightM, pose: 'stand', behavior: 'stand', route: [], wait: 0 },
      this.grid,
    );
    this.actors = place.actors.map((a) => makeActor({ ...a, spec: specFromActorLook(a.look, a.heightM, ITEM_TEMPLATES) }, this.grid));
  }

  /** The tracker changed the player (clothes, wounds, mood, size): the renderer paints it again. */
  setPlayer(spec: ChibiSpec): void {
    this.player.spec = spec;
    this.player.heightM = spec.heightM;
  }

  /** Sit, kneel, lie down or stand up where the player is. */
  setPose(pose: Pose): void {
    this.player.pose = pose;
    if (pose !== 'stand') this.stop();
  }

  get everyone(): Actor[] {
    return [this.player, ...this.actors];
  }

  /** Walk the player to a ground point (from a tap). Returns false when there is no way there. */
  walkTo(x: number, y: number): boolean {
    const r = radiusOf(this.player);
    let goal: Vec2 | null = { x, y };
    const [gr, gc] = tileOf(x, y);
    if (!canStand(this.grid, x, y, r, levelOf(this.grid, gr, gc))) goal = nearestWalkable(this.grid, x, y, r);
    if (!goal) return false;
    const path = findPath(this.grid, this.player, goal, r);
    if (!path) return false;
    this.player.path = path;
    this.target = goal;
    return true;
  }

  stop(): void {
    this.player.path = null;
    this.target = null;
  }

  update(dt: number, input: MoveInput): void {
    if (this.paused || dt <= 0) return;
    dt = Math.min(dt, 0.1);
    const p = this.player;
    const push = Math.min(1, Math.hypot(input.dx, input.dy));
    if (push > 0.05) {
      // Manual control cancels a tap path.
      this.stop();
      const base = input.slow ? SPEED.walk : SPEED.walk + (SPEED.jog - SPEED.walk) * Math.min(1, Math.max(0, (push - 0.2) / 0.6));
      const speed = base * paceFor(p.heightM);
      const dir = screenDirToWorld(input.dx / push, input.dy / push);
      this.step(p, dir.x * speed * dt, dir.y * speed * dt, dt);
    } else if (p.path) {
      this.followPath(p, SPEED.stroll * paceFor(p.heightM), dt);
      if (!p.path) this.target = null;
    } else {
      p.moving = false;
    }
    for (const a of this.actors) this.think(a, dt);
    for (const a of this.everyone) this.settle(a, dt);
  }

  private think(a: Actor, dt: number): void {
    if (a.behavior === 'routine' && a.route.length) {
      if (a.path) return this.followPath(a, SPEED.walk * paceFor(a.heightM), dt);
      a.moving = false;
      a.waitLeft -= dt;
      if (a.waitLeft > 0) return;
      a.routeIndex = (a.routeIndex + 1) % a.route.length;
      const next = a.route[a.routeIndex]!;
      a.path = findPath(this.grid, a, next, radiusOf(a));
      a.waitLeft = a.wait * (0.6 + Math.random() * 0.8);
      return;
    }
    if (a.behavior === 'follow') {
      const p = this.player;
      const dist = Math.hypot(p.x - a.x, p.y - a.y);
      const replan = !a.planFrom || Math.hypot(p.x - a.planFrom.x, p.y - a.planFrom.y) > 0.8;
      if (dist > 2 && (!a.path || replan)) {
        // Aim for a spot just behind the player, on the side the follower comes from.
        const k = 1.1 / Math.max(dist, 0.001);
        const spot = nearestWalkable(this.grid, p.x + (a.x - p.x) * k, p.y + (a.y - p.y) * k, radiusOf(a), 2);
        a.path = spot ? findPath(this.grid, a, spot, radiusOf(a)) : null;
        a.planFrom = { x: p.x, y: p.y };
      }
      if (a.path) {
        if (dist < 1.2) a.path = null;
        else return this.followPath(a, (dist > 4 ? SPEED.jog : SPEED.stroll) * paceFor(a.heightM), dt);
      }
      a.moving = false;
      this.lookAt(a, p);
      return;
    }
    a.moving = false;
    const p = this.player;
    if (Math.hypot(p.x - a.x, p.y - a.y) < 3) this.lookAt(a, p);
  }

  private lookAt(a: Actor, b: Vec2): void {
    const f = facingOf(b.x - a.x, b.y - a.y);
    if (f) {
      a.back = f.back;
      a.flip = f.flip;
    }
  }

  private followPath(a: Actor, speed: number, dt: number): void {
    let budget = speed * dt;
    while (a.path && a.path.length && budget > 1e-6) {
      const next = a.path[0]!;
      const dx = next.x - a.x;
      const dy = next.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d <= budget) {
        const before = { x: a.x, y: a.y };
        this.step(a, dx, dy, dt);
        budget -= d;
        if (Math.hypot(a.x - next.x, a.y - next.y) > 0.05 && Math.hypot(a.x - before.x, a.y - before.y) < 1e-4) {
          a.path = null; // blocked
          break;
        }
        a.path.shift();
      } else {
        this.step(a, (dx / d) * budget, (dy / d) * budget, dt);
        budget = 0;
      }
    }
    if (a.path && !a.path.length) a.path = null;
  }

  private step(a: Actor, dx: number, dy: number, _dt: number): void {
    const next = moveWithCollision(this.grid, a, dx, dy, radiusOf(a));
    const moved = Math.hypot(next.x - a.x, next.y - a.y);
    const f = facingOf(dx, dy);
    if (f) {
      a.back = f.back;
      a.flip = f.flip;
    }
    a.x = next.x;
    a.y = next.y;
    a.stride += moved;
    a.moving = moved > 1e-4;
    if (a.moving) a.pose = 'stand';
  }

  private settle(a: Actor, dt: number): void {
    const ground = surfaceAt(this.grid, a.x, a.y);
    const k = Math.min(1, dt * 14);
    a.z += (ground - a.z) * k;
    if (Math.abs(ground - a.z) < 0.01) a.z = ground;
  }
}
