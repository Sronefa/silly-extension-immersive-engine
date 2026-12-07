import type { Critter } from './critters';
import { ITEM_TEMPLATES } from '../systems/inventory/packs';
import type { ChibiSpec, Pose } from './chibi/spec';
import { actorLookSchema, specFromActorLook } from './chibi/spec';
import type { Grid, PlacedProp } from './grid';
import { blocks, compileGrid, doorBetween, inside, isInner, levelOf, moveProp, propOn, roomAt, surfaceAt, tileOf, topLevels } from './grid';
import type { Vec2 } from './iso';
import { LEVEL_M, facingOf, screenDirToWorld } from './iso';
import { canStand, findPath, moveWithCollision, nearestWalkable } from './nav';
import type { ActorDef, Pack, PlaceDef } from './pack';
import type { VehicleDef } from './vehicles';
import { gaitFor } from './vehicles';
import { microKindOf, microVerb, TINY_M } from './micro';
import { GIANT_M, GRAVITY, bodyHeight, canOccupy, climbReach, fallHarm, jumpHeight, moveBody, passesUnder, supportAt } from './physics';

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
  return Math.max(0.2, Math.min(6, (1.7 / heightM) ** 0.75));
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
  /** What the feet rest on, in levels (floor, a table top, a seat). */
  ground: number;
  /** In the air (jumping or falling), with vertical speed in levels per second. */
  air: boolean;
  vz: number;
  /** Highest point of the current jump or fall, in levels. */
  peak: number;
  /** Ground speed carried through a jump, in meters per second. */
  vel: Vec2;
  /** Crawling low (under tables, hiding). */
  crouch: boolean;
  /** Sitting or lying on a prop: which one and where to stand up again. */
  seat: { prop: number; back: Vec2 } | null;
  /** Under a table or behind cover where it is hard to see them. */
  hidden: boolean;
  /** A short scripted move (onto a seat, up onto a table, under it), eased along an arc. */
  tween: { from: Vec3; to: Vec3; t: number; dur: number; arc: number } | null;
  /** A scripted walk along `path` at this speed (m/s), as in a fight; 0 when none. */
  drive: number;
  /** Seconds left of a hit flash. */
  flash: number;
  /** In a fight: who they face while standing still. */
  faceId: string | null;
}

/** A mark left on the floor (blood for now); saved with the place, washed away later by rain and cleaning. */
export interface Decal {
  kind: 'blood' | 'debris';
  x: number;
  y: number;
  size: number;
}

/** A mount, cart or boat standing on the map (ships are their own places: see vehicles.ts). */
export interface VehicleBody {
  id: string;
  name: string;
  type: string;
  def: VehicleDef;
  x: number;
  y: number;
  z: number;
  /** Facing as a unit step on the map. */
  dir: Vec2;
  moving: boolean;
  stride: number;
  /** Mounts: 0 fresh .. 100 blown; how easily it spooks. */
  fatigue: number;
  nerves: number;
  gait: string;
}

/** A short-lived line on screen: a shot, a thrown thing. */
export interface Streak {
  from: Vec3;
  to: Vec3;
  life: number;
  max: number;
  /** Pixels above the ground it is drawn (a shot flies at chest height; foam lies on the water). */
  lift?: number;
  color?: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface MoveInput {
  /** Direction on screen, x right and y down, length 0..1 (joystick push or keys). */
  dx: number;
  dy: number;
  /** Slow walk modifier (Shift on a keyboard). */
  slow?: boolean;
}

/** An item lying in the place (from the tracker: items at the player's location). */
export interface FloorItem {
  id: string;
  name: string;
  kind: string;
  template: string;
  x: number;
  y: number;
}

/** What can be tapped. */
export type Target = { kind: 'vehicle'; id: string } | { kind: 'prop'; index: number } | { kind: 'actor'; id: string } | { kind: 'item'; id: string } | { kind: 'self' } | { kind: 'floor'; x: number; y: number };

/** A verb on the ring: `id` is what the engine does, `label` what the button says. */
export interface Verb {
  id: string;
  label: string;
}

/** Things the session tells the screen and the tracker about. */
export type GameEvent =
  | { type: 'say'; text: string }
  | { type: 'story'; text: string }
  | { type: 'talk'; id: string; name: string }
  /** The player attacks someone on the map: a fight starts. */
  | { type: 'fight'; id: string }
  | { type: 'pickUp'; id: string }
  /** Eat or drink a held item (engine only, no AI call). */
  | { type: 'use'; id: string }
  /** Something done on the map, for the beat log (`big`: worth a beat at once). */
  | { type: 'did'; text: string; big?: boolean }
  /** A verb the game added (`x:` verbs: add a log, ask for work, dice...), done once the player is beside it. */
  | { type: 'extra'; verb: string; target: Target }
  | { type: 'putDown'; id: string; x: number; y: number }
  | { type: 'fall'; meters: number; harm: { type: string; severity: number; part: string } | null }
  | { type: 'layout' }
  /** Stepped onto stairs or through a trapdoor: go to another storey (`to`), or outside (null). */
  | { type: 'exit'; to: string | null; arrive: [number, number] | null; label: string }
  /** Walked into another room (index into the place's rooms). */
  | { type: 'room'; index: number }
  /** Outdoors: the player walked near the edge of the land on screen, so the map should move on. */
  | { type: 'edge'; x: number; y: number }
  /** Got on or off a mount or vehicle, or was thrown (`at`: where it stands now, in place meters). */
  | { type: 'board'; id: string }
  | { type: 'unboard'; id: string; x: number; y: number; thrown: boolean }
  /** A ship's station was used: the helm, the sails, the anchor, the gangplank. */
  | { type: 'ship'; verb: string }
  /** G8: a tiny player goes into the small world of a piece of furniture (a table top, a drawer, under the bed). */
  | { type: 'micro'; index: number; kind: string }
  /** G8: a giant's foot came down on something (a prop broken) or someone (`id`, when they did not get away). */
  | { type: 'crush'; name: string }
  | { type: 'stomp'; id: string; name: string; dodged: boolean }
  /** Searching: the hidden things near enough to be found, each with how hard it is. */
  | { type: 'search'; secrets: { id: string; kind: string; difficulty: string }[] };

/** Where things in a place are now, saved per world so pushed furniture and dropped items stay put. */
export interface PlaceLayout {
  props: Record<string, [number, number]>;
  open: number[];
  items: Record<string, [number, number]>;
  /** Secrets found here (by id). */
  found?: string[];
  /** Rooms seen (by index): unseen rooms stay dark. */
  seen?: number[];
  /** Blood and other marks on the floor. */
  stains?: [number, number, number][];
  /** Props broken underfoot (by index). */
  broken?: number[];
}

function radiusOf(a: Pick<Actor, 'heightM'>): number {
  return Math.max(0.03, BODY_RADIUS * Math.min(2.5, a.heightM / 1.7));
}

type MakeDef = Omit<ActorDef, 'look'> & { spec: ChibiSpec };

function makeActor(def: MakeDef, grid: Grid): Actor {
  const [x, y] = def.at;
  const [r, c] = tileOf(x, y);
  const z = levelOf(grid, r, c);
  return {
    id: def.id,
    name: def.name,
    spec: def.spec,
    heightM: def.heightM,
    pose: def.pose,
    x,
    y,
    z,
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
    ground: z,
    air: false,
    vz: 0,
    peak: z,
    vel: { x: 0, y: 0 },
    crouch: false,
    seat: null,
    hidden: false,
    tween: null,
    drive: 0,
    flash: 0,
    faceId: null,
  };
}

export type { MakeDef };

/** The player's look until the tracker gives one (no character made yet). */
export const PLAYER_SPEC: ChibiSpec = specFromActorLook(actorLookSchema.parse({ hair: 'black', eyes: 'violet', hairLength: 20, wears: ['linen-shirt:sea green', 'breeches', 'leather-boots', 'wool-cloak:teal'] }), 1.7, ITEM_TEMPLATES);

/** Engine verbs and the pack words that mean them ("sit at" a table is sitting on a chair next to it). */
const VERB_WORDS: [RegExp, string][] = [
  [/^sit$/, 'sit'],
  [/^lie down$/, 'lie'],
  [/^(push|roll)$/, 'push'],
  [/^hide (under|behind)$/, 'hide'],
  [/^climb( over| on| onto)?$/, 'climb'],
  [/^(open|close)$/, 'door'],
  [/^(go in|go inside|enter)$/, 'enter'],
  [/^(go out|go outside|leave)$/, 'leave'],
  [/^steer$/, 'helm'],
  [/^set sail$/, 'sail:set'],
  [/^furl sail$/, 'sail:furl'],
  [/^drop anchor$/, 'anchor:drop'],
  [/^weigh anchor$/, 'anchor:weigh'],
  [/^go ashore$/, 'ashore'],
];

/** How much a body of this size can shove, in kg (an average adult moves about 80 kg of furniture). */
export function pushCapacity(heightM: number, strength = 1): number {
  return 80 * (heightM / 1.7) ** 2 * Math.max(0.4, Math.min(1.8, strength));
}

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
  /** Items lying here; the renderer redraws them when `itemsVersion` changes. */
  items: FloorItem[] = [];
  itemsVersion = 0;
  /** Bumped when a prop moves or opens, so the renderer updates it. */
  propsVersion = 0;
  /** Jump and push strength from the tracker's attributes and skills (1 is average). */
  athletic = 1;
  strength = 1;
  /** Called with everything that happens that the screen or the tracker should hear about. */
  onEvent: (e: GameEvent) => void = () => {};
  /** An action waiting for the player to get there. */
  private pending: { target: Target; verb: string } | null = null;
  /** The room the player is in (-1 in a place without rooms), the rooms seen, and what is in view now. */
  room = -1;
  readonly seen = new Set<number>();
  visible = new Set<number>();
  /** Bumped when what is in view changes, so the renderer updates the dark rooms. */
  roomsVersion = 0;
  readonly found = new Set<string>();
  /** The tile the player was on, to notice stepping onto an exit. */
  private tileKey = -1;
  private lockedSaid = 0;
  /** In a fight the player moves only by fight actions: no joystick, no tap-to-walk. */
  locked = false;
  /** Bumped when people join or leave the place (a fight brings strangers in), so the renderer follows. */
  actorsVersion = 0;
  /** Marks on the floor, redrawn when `decalsVersion` changes. */
  decals: Decal[] = [];
  decalsVersion = 0;
  /** Animals about the place (a town's dogs, cats and hens), moved by the screen's herd; drawn by the renderer. */
  critters: Critter[] = [];
  crittersVersion = 0;
  /** Mounts, carts and boats on the map, and the one the player is on. */
  vehicles: VehicleBody[] = [];
  vehiclesVersion = 0;
  riding: VehicleBody | null = null;
  /** Aboard a moving ship: how the sea goes by (m/s on the map), for the foam and the swell. */
  drift: { dx: number; dy: number } | null = null;
  /** Ask for the fastest gait (a gallop) while the key or button is held. */
  sprint = false;
  /** Shots and throws in flight, drawn as fading streaks. */
  streaks: Streak[] = [];
  /** Outdoors: how near the edge of the land (m) the player may walk before an 'edge' event; 0 = never. */
  edgeMargin = 0;
  private edgeSaid = false;
  /** Real meters per tile: 1 on ordinary maps, less on a micro map (where the player is drawn at their own scale). */
  unitM = 1;
  /** Props a giant broke underfoot (by index). */
  readonly broken = new Set<number>();
  /** People under a giant's foot just now, so one step counts once. */
  private underfoot = new Set<string>();
  /** Chance source for dodging a giant's foot (tests replace it). */
  rand: () => number = Math.random;

  constructor(
    readonly place: PlaceDef,
    readonly pack: Pack,
    player: { name: string; spec?: ChibiSpec; heightM?: number; unitM?: number } = { name: 'You' },
  ) {
    this.grid = compileGrid(place, pack);
    this.unitM = player.unitM ?? 1;
    const heightM = (player.heightM ?? player.spec?.heightM ?? 1.7) / this.unitM;
    if (player.spec && this.unitM !== 1) player = { ...player, spec: { ...player.spec, heightM } };
    this.player = makeActor({ id: 'player', name: player.name, spec: player.spec ?? PLAYER_SPEC, at: place.spawn, heightM, pose: 'stand', behavior: 'stand', route: [], wait: 0 }, this.grid);
    this.actors = place.actors.map((a) => makeActor({ ...a, spec: specFromActorLook(a.look, a.heightM, ITEM_TEMPLATES) }, this.grid));
    this.tileKey = this.tileIndex(this.player);
    this.refreshSight();
  }

  /** Put the player somewhere (arriving by the stairs). */
  placePlayer(x: number, y: number): void {
    const p = this.player;
    p.x = x;
    p.y = y;
    p.z = surfaceAt(this.grid, x, y);
    p.ground = p.z;
    p.path = null;
    this.edgeSaid = false;
    this.tileKey = this.tileIndex(p);
    // Only what is seen from where the player arrives counts as seen (not the storey's default spawn).
    this.seen.clear();
    this.visible = new Set();
    this.room = -1;
    this.refreshSight();
  }

  private tileIndex(a: Vec2): number {
    const [r, c] = tileOf(a.x, a.y);
    return inside(this.grid, r, c) ? r * this.grid.cols + c : -1;
  }

  /** Which rooms are in view: the player's own and those seen through an open door. Seen rooms are remembered. */
  refreshSight(): void {
    if (!this.place.rooms.length) return;
    const g = this.grid;
    const here = roomAt(g, this.player.x, this.player.y);
    const vis = new Set<number>(here >= 0 ? [here] : []);
    for (const pr of g.props) {
      if (!pr.wall || !pr.open || pr.hidden || !isInner(g, pr)) continue;
      const i = pr.r * g.cols + pr.c;
      const other = pr.wall === 'top' ? i - g.cols : i - 1;
      const a = g.room[i]!;
      const b = g.room[other]!;
      if (a === here) vis.add(b);
      if (b === here) vis.add(a);
    }
    const changed = vis.size !== this.visible.size || [...vis].some((v) => !this.visible.has(v)) || here !== this.room;
    for (const v of vis) this.seen.add(v);
    this.visible = vis;
    if (here !== this.room) {
      this.room = here;
      if (here >= 0) this.onEvent({ type: 'room', index: here });
    }
    if (changed) this.roomsVersion++;
  }

  /** A secret is found: it shows, and a hidden door works as a door. Returns what was found, in words. */
  reveal(id: string): string | null {
    const sec = this.place.secrets.find((s) => s.id === id);
    if (!sec || this.found.has(id)) return null;
    this.found.add(id);
    for (const pr of this.grid.props) if (pr.secret === id) pr.hidden = false;
    this.propsVersion++;
    this.refreshSight();
    this.onEvent({ type: 'layout' });
    const room = this.place.rooms[this.grid.room[sec.at[0] * this.grid.cols + sec.at[1]] ?? -1]?.name ?? 'room';
    if (sec.kind === 'door' || sec.kind === 'passage') return `A hidden door in the wall of the ${room}.`;
    if (sec.kind === 'trapdoor') return `A trapdoor under the floor of the ${room}.`;
    if (sec.kind === 'peephole') return `A peephole in the wall of the ${room}.`;
    return `A loose board in the floor of the ${room}${sec.holds ? `. Under it: ${sec.holds}` : ''}.`;
  }

  /** Secrets close enough to find by searching here (the player's room, or a few meters around). */
  private searchable(): { id: string; kind: string; difficulty: string }[] {
    const g = this.grid;
    const p = this.player;
    return this.place.secrets
      .filter((s) => !this.found.has(s.id))
      .filter((s) => {
        const [r, c] = s.at;
        const rm = g.room[r * g.cols + c] ?? -1;
        // A hidden door belongs to both rooms it joins.
        const pr = g.props.find((x) => x.secret === s.id && x.wall);
        const other = pr ? g.room[pr.wall === 'top' ? (r - 1) * g.cols + c : r * g.cols + c - 1] : -1;
        if (this.room >= 0) return rm === this.room || other === this.room;
        return Math.hypot(c + 0.5 - p.x, r + 0.5 - p.y) < 4;
      })
      .map((s) => ({ id: s.id, kind: s.kind, difficulty: s.difficulty }));
  }

  /** Walking into a closed door opens it (a locked one says so). */
  private openDoorAhead(a: Actor, dx: number, dy: number): void {
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) return;
    const [r0, c0] = tileOf(a.x, a.y);
    const look = radiusOf(a) + 0.15;
    for (const [lx, ly] of [
      [(dx / d) * look, (dy / d) * look],
      [Math.sign(dx) * look, 0],
      [0, Math.sign(dy) * look],
    ] as const) {
      const [r1, c1] = tileOf(a.x + lx, a.y + ly);
      const door = doorBetween(this.grid, r0, c0, r1, c1);
      if (!door || door.open || door.hidden) continue;
      if (door.locked) {
        if (a === this.player && performance.now() - this.lockedSaid > 3000) {
          this.lockedSaid = performance.now();
          this.onEvent({ type: 'say', text: 'The door is locked.' });
        }
        continue;
      }
      door.open = true;
      this.propsVersion++;
      this.refreshSight();
      this.onEvent({ type: 'layout' });
      return;
    }
  }

  /** After the player moved: a new room, or an exit underfoot. */
  private afterMove(): void {
    const p = this.player;
    const k = this.tileIndex(p);
    if (k === this.tileKey) return;
    this.tileKey = k;
    this.refreshSight();
    const m = this.edgeMargin;
    if (m > 0 && !this.edgeSaid && !p.air && (p.x < m || p.y < m || p.x > this.grid.cols - m || p.y > this.grid.rows - m)) {
      this.edgeSaid = true;
      this.onEvent({ type: 'edge', x: p.x, y: p.y });
    }
    if (p.air || p.tween || k < 0) return;
    const r = Math.floor(k / this.grid.cols);
    const c = k % this.grid.cols;
    const exit = this.place.exits.find((e) => e.at[0] === r && e.at[1] === c);
    if (!exit) return;
    if (exit.via !== undefined) {
      const via = this.grid.props[exit.via];
      if (!via || !via.open || via.hidden) return;
    }
    this.stop();
    this.pending = null;
    this.onEvent({ type: 'exit', to: exit.to, arrive: exit.arrive, label: exit.label });
  }

  /** The tracker changed the player (clothes, wounds, mood, size): the renderer paints it again. */
  setPlayer(spec: ChibiSpec): void {
    const heightM = spec.heightM / this.unitM;
    this.player.spec = this.unitM === 1 ? spec : { ...spec, heightM };
    this.player.heightM = heightM;
  }

  /** Sit, kneel, lie down or stand up where the player is. */
  setPose(pose: Pose): void {
    const p = this.player;
    if (pose === 'stand' && p.seat) return this.standUp();
    p.pose = pose;
    if (pose !== 'stand') this.stop();
    if (pose === 'stand') p.crouch = false;
  }

  get everyone(): Actor[] {
    return [this.player, ...this.actors];
  }

  /** Someone new walks into the place (a fighter the story brought, a passenger, a crew member). */
  addActor(def: MakeDef): Actor {
    const old = this.actors.findIndex((a) => a.id === def.id);
    if (old >= 0) this.actors.splice(old, 1);
    const a = makeActor(def, this.grid);
    this.actors.push(a);
    this.actorsVersion++;
    return a;
  }

  removeActor(id: string): void {
    const i = this.actors.findIndex((a) => a.id === id);
    if (i < 0) return;
    this.actors.splice(i, 1);
    this.actorsVersion++;
  }

  /** Walk someone (or the player) along a path at a set speed, as a fight or a script tells them to. */
  drive(a: Actor, to: Vec2, speed: number): boolean {
    if (a.seat && a === this.player) this.standUp();
    const r = radiusOf(a);
    let goal: Vec2 | null = to;
    const [gr, gc] = tileOf(to.x, to.y);
    if (!canStand(this.grid, to.x, to.y, r, levelOf(this.grid, gr, gc))) goal = nearestWalkable(this.grid, to.x, to.y, r, 2);
    if (!goal) return false;
    const path = Math.hypot(goal.x - a.x, goal.y - a.y) < 0.05 ? [] : findPath(this.grid, a, goal, r);
    if (!path) return false;
    a.path = path.length ? path : null;
    a.drive = path.length ? speed : 0;
    return true;
  }

  /** A path's length in meters, or null when there is no way (for fight moves and their warnings). */
  pathLength(a: Actor, to: Vec2): { len: number; path: Vec2[] } | null {
    const path = findPath(this.grid, a, to, radiusOf(a));
    if (!path) return null;
    let len = 0;
    let at: Vec2 = a;
    for (const p of path) {
      len += Math.hypot(p.x - at.x, p.y - at.y);
      at = p;
    }
    return { len, path };
  }

  /** Is this a spot someone of that size could stand on? */
  standable(a: Actor, x: number, y: number): boolean {
    const [r, c] = tileOf(x, y);
    return inside(this.grid, r, c) && canStand(this.grid, x, y, radiusOf(a), levelOf(this.grid, r, c));
  }

  nearestFree(a: Actor, x: number, y: number, within = 3): Vec2 | null {
    return nearestWalkable(this.grid, x, y, radiusOf(a), within);
  }

  /** A mark on the floor where someone bled. */
  stain(x: number, y: number, size: number): void {
    const near = this.decals.find((d) => Math.hypot(d.x - x, d.y - y) < 0.3);
    if (near) near.size = Math.min(1.4, near.size + size * 0.4);
    else this.decals.push({ kind: 'blood', x, y, size });
    if (this.decals.length > 80) this.decals.shift();
    this.decalsVersion++;
    this.onEvent({ type: 'layout' });
  }

  /** Knocked off a ledge or thrown: a short arc down onto `to` (no fall event; the fight counts the harm). */
  knock(a: Actor, to: Vec2): void {
    a.path = null;
    a.drive = 0;
    a.seat = null;
    a.air = false;
    a.vz = 0;
    this.tweenTo(a, { x: to.x, y: to.y, z: surfaceAt(this.grid, to.x, to.y) }, 0.45, 0.25);
    a.pose = 'lie';
  }

  streak(from: Vec3, to: Vec3, life = 0.45, look: { lift?: number; color?: number } = {}): void {
    this.streaks.push({ from, to, life, max: life, ...look });
  }

  /* ---------------- moving ---------------- */

  /** Walk the player to a ground point (from a tap). Returns false when there is no way there. */
  walkTo(x: number, y: number): boolean {
    if (this.locked) return false;
    this.pending = null;
    return this.goTo(x, y);
  }

  private goTo(x: number, y: number): boolean {
    const p = this.player;
    if (p.seat) this.standUp();
    const r = radiusOf(p);
    let goal: Vec2 | null = { x, y };
    const [gr, gc] = tileOf(x, y);
    if (!canStand(this.grid, x, y, r, levelOf(this.grid, gr, gc))) goal = nearestWalkable(this.grid, x, y, r);
    if (!goal) return false;
    const path = findPath(this.grid, p, goal, r);
    if (!path) return false;
    p.path = path;
    this.target = goal;
    return true;
  }

  stop(): void {
    this.player.path = null;
    this.target = null;
  }

  /** Jump where the player stands (or onward, with the speed it has). Returns false when it can't. */
  jump(): boolean {
    const p = this.player;
    if (p.air || p.tween || p.seat || p.pose === 'lie') return false;
    p.crouch = false;
    p.pose = 'stand';
    p.air = true;
    p.vz = Math.sqrt(2 * GRAVITY * jumpHeight(p, this.athletic));
    p.peak = p.z;
    return true;
  }

  /** Crawl low or stand back up (stays low while something is above). */
  toggleCrouch(): void {
    const p = this.player;
    if (p.air || p.seat) return;
    if (p.crouch) {
      const s = supportAt(this.grid, { ...p, crouch: false }, p.x, p.y, p.ground + 0.2);
      if (s.blocked || s.under) return this.onEvent({ type: 'say', text: 'No room to stand up here.' });
      p.crouch = false;
      p.pose = 'stand';
      p.hidden = false;
    } else {
      p.crouch = true;
      p.pose = 'kneel';
    }
  }

  /** Advance the place by `dt` seconds. A slow frame runs in steps of at most 0.1 s, so time keeps its pace on slow phones. */
  update(dt: number, input: MoveInput): void {
    if (this.paused || dt <= 0) return;
    let left = Math.min(dt, 0.5);
    while (left > 1e-6) {
      const step = Math.min(left, 0.1);
      this.tick(step, input);
      left -= step;
    }
  }

  private tick(dt: number, input: MoveInput): void {
    const p = this.player;
    const push = Math.min(1, Math.hypot(input.dx, input.dy));
    if (this.riding && !p.tween) {
      this.ride(this.riding, input, dt);
    } else if (p.tween) {
      this.runTween(p, dt);
    } else if (p.air) {
      if (push > 0.05) {
        // A little steering in the air.
        const dir = screenDirToWorld(input.dx / push, input.dy / push);
        p.vel.x += (dir.x * SPEED.walk * paceFor(p.heightM) - p.vel.x) * Math.min(1, dt * 5);
        p.vel.y += (dir.y * SPEED.walk * paceFor(p.heightM) - p.vel.y) * Math.min(1, dt * 5);
      }
      this.fly(p, dt);
    } else if (push > 0.05 && !this.locked) {
      // Manual control cancels a tap path and gets up from a seat.
      this.stop();
      this.pending = null;
      if (p.seat) this.standUp();
      else {
        const base = input.slow ? SPEED.walk : SPEED.walk + (SPEED.jog - SPEED.walk) * Math.min(1, Math.max(0, (push - 0.2) / 0.6));
        const speed = base * paceFor(p.heightM) * (p.crouch ? 0.35 : 1);
        const dir = screenDirToWorld(input.dx / push, input.dy / push);
        this.step(p, dir.x * speed * dt, dir.y * speed * dt, dt);
      }
    } else if (p.path) {
      this.followPath(p, p.drive || SPEED.stroll * paceFor(p.heightM) * (p.crouch ? 0.35 : 1), dt);
      if (!p.path) {
        p.drive = 0;
        this.target = null;
        this.arrive();
      }
    } else {
      p.moving = false;
      p.vel = { x: 0, y: 0 };
    }
    for (const a of this.actors) {
      if (a.tween) this.runTween(a, dt); // knocked over an edge, vaulting...: the move plays out first
      else this.think(a, dt);
    }
    for (const v of this.vehicles) if (v !== this.riding) this.rest(v, dt);
    for (const a of this.everyone) {
      if (a === p && this.riding) continue;
      this.settle(a, dt);
      if (a.flash > 0) a.flash = Math.max(0, a.flash - dt);
    }
    if (this.streaks.length) {
      for (const st of this.streaks) st.life -= dt;
      this.streaks = this.streaks.filter((st) => st.life > 0);
    }
    if (p.heightM > GIANT_M && !p.air && !p.crouch && !this.riding) this.trample();
    this.afterMove();
  }

  /**
   * A giant's feet (G8): small things underfoot break, small people scramble clear or are stepped on. Walking
   * crouched means careful steps: nothing breaks.
   */
  private trample(): void {
    const p = this.player;
    const foot = radiusOf(p) * 1.1;
    if (p.moving) {
      const r0 = Math.floor(p.y - foot);
      const c0 = Math.floor(p.x - foot);
      for (let r = r0; r <= Math.floor(p.y + foot); r++)
        for (let c = c0; c <= Math.floor(p.x + foot); c++) {
          if (!inside(this.grid, r, c)) continue;
          for (const pr of this.grid.props) {
            if (pr.r !== r || pr.c !== c || pr.hidden || pr.wall || this.broken.has(pr.index)) continue;
            if (/door/.test(pr.id) || pr.def.heightM * 6 > p.heightM) continue;
            this.breakProp(pr);
            this.onEvent({ type: 'crush', name: pr.def.name });
          }
        }
    }
    for (const a of this.actors) {
      if (a.heightM * 3.5 > p.heightM || a.tween) continue;
      const d = Math.hypot(a.x - p.x, a.y - p.y);
      if (d > foot + radiusOf(a)) {
        this.underfoot.delete(a.id);
        continue;
      }
      if (!p.moving || this.underfoot.has(a.id)) continue;
      this.underfoot.add(a.id);
      // Most see the foot coming and throw themselves clear; the unlucky one does not.
      const dodged = this.rand() < 0.7;
      if (dodged) {
        const ux = d > 0.01 ? (a.x - p.x) / d : 1;
        const uy = d > 0.01 ? (a.y - p.y) / d : 0;
        const to = this.nearestFree(a, a.x + ux * (foot + 0.6), a.y + uy * (foot + 0.6), 3);
        if (to) this.knock(a, to);
      } else {
        a.pose = 'lie';
        a.flash = 0.5;
        a.behavior = 'stand';
        a.path = null;
        this.stain(a.x, a.y, 0.9);
      }
      this.onEvent({ type: 'stomp', id: a.id, name: a.name, dodged });
    }
  }

  /** Something small broken underfoot: gone from the map, splinters left on the floor. */
  breakProp(pr: PlacedProp, quiet = false): void {
    this.broken.add(pr.index);
    pr.hidden = true;
    const k = pr.r * this.grid.cols + pr.c;
    if (this.grid.propAt[k] === pr.index) {
      this.grid.propAt[k] = -1;
      this.grid.walk[k] = this.grid.floorWalk[k]!;
    }
    this.decals.push({ kind: 'debris', x: pr.c + 0.5 + pr.offset[0], y: pr.r + 0.5 + pr.offset[1], size: Math.min(1.4, 0.5 + pr.def.heightM * 0.5) });
    this.decalsVersion++;
    this.propsVersion++;
    if (!quiet) this.onEvent({ type: 'layout' });
  }

  private fly(p: Actor, dt: number): void {
    const next = moveBody(this.grid, p, p, p.vel.x * dt, p.vel.y * dt, radiusOf(p), p.z, true);
    const moved = Math.hypot(next.x - p.x, next.y - p.y);
    p.x = next.x;
    p.y = next.y;
    p.stride += moved;
    p.z += p.vz * dt;
    p.vz -= GRAVITY * dt;
    p.peak = Math.max(p.peak, p.z);
    const s = supportAt(this.grid, p, p.x, p.y, p.z + 0.2);
    if (p.vz <= 0 && p.z <= s.h) {
      p.z = s.h;
      p.ground = s.h;
      p.air = false;
      p.vz = 0;
      // In real meters: on a micro map the table edge is a long way down for the eye, not for the body.
      const meters = (p.peak - s.h) * LEVEL_M * this.unitM;
      const harm = fallHarm(meters, p.heightM * this.unitM);
      if (harm) {
        const parts = harm.type === 'bruise' ? ['left knee', 'right knee', 'left hip', 'right ankle'] : ['left ankle', 'right ankle', 'left wrist', 'right shin'];
        const part = parts[Math.floor((p.x * 7 + p.y * 13) % parts.length)] ?? parts[0]!;
        this.onEvent({ type: 'fall', meters, harm: { ...harm, part } });
      } else if (meters > 1.2) this.onEvent({ type: 'fall', meters, harm: null });
    }
  }

  private runTween(a: Actor, dt: number): void {
    const tw = a.tween!;
    tw.t = Math.min(1, tw.t + dt / tw.dur);
    const k = tw.t < 0.5 ? 2 * tw.t * tw.t : 1 - (-2 * tw.t + 2) ** 2 / 2;
    a.x = tw.from.x + (tw.to.x - tw.from.x) * k;
    a.y = tw.from.y + (tw.to.y - tw.from.y) * k;
    a.z = tw.from.z + (tw.to.z - tw.from.z) * k + Math.sin(tw.t * Math.PI) * tw.arc;
    a.moving = false;
    if (tw.t >= 1) {
      a.tween = null;
      a.z = tw.to.z;
      a.ground = tw.to.z;
    }
  }

  private tweenTo(a: Actor, to: Vec3, dur: number, arc = 0): void {
    a.path = null;
    a.tween = { from: { x: a.x, y: a.y, z: a.z }, to, t: 0, dur, arc };
  }

  /* ---------------- acting ---------------- */

  /** The name a target goes by. */
  nameOf(t: Target): string {
    if (t.kind === 'prop') {
      const pr = this.grid.props[t.index];
      return typeof pr?.params.label === 'string' ? pr.params.label : (pr?.def.name ?? 'thing');
    }
    if (t.kind === 'actor') return this.actors.find((a) => a.id === t.id)?.name ?? 'someone';
    if (t.kind === 'item') return this.items.find((i) => i.id === t.id)?.name ?? 'thing';
    if (t.kind === 'self') return this.player.name;
    if (t.kind === 'vehicle') return this.vehicles.find((v) => v.id === t.id)?.name ?? 'mount';
    return 'the floor';
  }

  /** Verbs the game adds to people and things (ids start with `x:`); one with the same label as a story verb replaces it. */
  extraVerbs: ((t: Target) => Verb[]) | null = null;

  /** The verbs that fit a target, for the ring. Engine verbs act on the map; the rest go to the story. */
  verbsFor(t: Target, held: { id: string; name: string; use?: 'eat' | 'drink' }[] = []): Verb[] {
    const base = this.baseVerbs(t, held);
    const more = t.kind === 'actor' || t.kind === 'prop' ? (this.extraVerbs?.(t) ?? []) : [];
    if (!more.length || !base.length) return base;
    const labels = new Set(more.map((v) => v.label.toLowerCase()));
    return [...base.filter((v) => !labels.has(v.label.toLowerCase())), ...more];
  }

  private baseVerbs(t: Target, held: { id: string; name: string; use?: 'eat' | 'drink' }[]): Verb[] {
    const p = this.player;
    if (t.kind === 'self' && this.riding) {
      const v = this.riding;
      return [{ id: 'unboard', label: v.def.cls === 'mount' ? 'Dismount' : v.def.cls === 'boat' ? 'Get out' : v.def.pushed ? 'Let go' : 'Climb down' }];
    }
    if (t.kind === 'self') {
      const out: Verb[] = [];
      if (p.pose !== 'stand' || p.seat) out.push({ id: 'stand', label: 'Stand up' });
      if (p.pose !== 'sit') out.push({ id: 'pose:sit', label: 'Sit down' });
      if (p.pose !== 'kneel') out.push({ id: 'pose:kneel', label: 'Kneel' });
      if (p.pose !== 'lie') out.push({ id: 'pose:lie', label: 'Lie down' });
      out.push({ id: 'crouch', label: p.crouch ? 'Get up' : 'Crawl' });
      if (!p.seat && p.pose !== 'lie') out.push({ id: 'jump', label: 'Jump' });
      out.push({ id: 'search', label: this.room >= 0 ? 'Search the room' : 'Search around' });
      for (const h of held) {
        if (h.use) out.push({ id: `use:${h.id}`, label: `${h.use === 'eat' ? 'Eat' : 'Drink'} ${h.name}` });
        out.push({ id: `drop:${h.id}`, label: `Put down ${h.name}` });
      }
      return out;
    }
    if (t.kind === 'actor')
      return [
        { id: 'talk', label: 'Talk' },
        { id: 'look', label: 'Look' },
        { id: 'goto', label: 'Go to' },
        { id: 'attack', label: 'Attack' },
      ];
    if (t.kind === 'item')
      return [
        { id: 'pickup', label: 'Pick up' },
        { id: 'look', label: 'Look' },
      ];
    if (t.kind === 'floor') return [{ id: 'goto', label: 'Go here' }];
    if (t.kind === 'vehicle') {
      const v = this.vehicles.find((x) => x.id === t.id);
      if (!v) return [];
      const on = v.def.cls === 'mount' ? 'Mount' : v.def.cls === 'boat' ? 'Get in' : v.def.pushed ? 'Take the handles' : 'Climb on';
      return [
        { id: 'board', label: on },
        { id: 'look', label: 'Look' },
      ];
    }
    const prop = this.grid.props[t.index];
    if (!prop || prop.hidden) return [];
    const out: Verb[] = [];
    for (const word of prop.def.verbs) {
      const id = VERB_WORDS.find(([re]) => re.test(word))?.[1];
      if (id === 'door') out.push({ id, label: prop.open ? 'Close' : 'Open' });
      else if (id === 'hide' && !(prop.def.clearM > 0) && !/behind/.test(word)) continue;
      else if (id) out.push({ id: id === 'hide' && /behind/.test(word) ? 'hideBehind' : id, label: cap(word) });
      else out.push({ id: `story:${word}`, label: cap(word) });
    }
    if (prop.def.seatM && !out.some((v) => v.id === 'sit')) out.unshift({ id: 'sit', label: 'Sit' });
    if (prop.def.climb && !out.some((v) => v.id === 'climb')) out.push({ id: 'climb', label: 'Climb on' });
    const micro = microKindOf(prop.id);
    if (micro && this.canGoMicro(prop)) out.unshift({ id: 'micro', label: microVerb(micro) });
    out.push({ id: 'look', label: 'Look' });
    return out;
  }

  /** Small enough for the micro world of this furniture (G8): tiny, on an ordinary map. */
  canGoMicro(pr: PlacedProp): boolean {
    const h = this.player.heightM * this.unitM;
    return this.unitM === 1 && h < TINY_M && h < pr.def.heightM * 0.6;
  }

  /** Do a verb on a target: walk there first when it is out of reach. */
  act(t: Target, verb: string): void {
    const p = this.player;
    if (t.kind === 'self') return this.actSelf(verb);
    if (verb === 'look') return this.onEvent({ type: 'say', text: this.describe(t) });
    if (verb.startsWith('story:')) return this.onEvent({ type: 'story', text: `${p.name} will ${verb.slice(6)} the ${this.nameOf(t)}.` });
    if (verb === 'talk' && t.kind === 'actor') return this.onEvent({ type: 'talk', id: t.id, name: this.nameOf(t) });
    if (verb === 'attack' && t.kind === 'actor') return this.onEvent({ type: 'fight', id: t.id });
    if (t.kind === 'floor') {
      this.walkTo(t.x, t.y);
      return;
    }
    const at = this.pointOf(t);
    if (!at) return;
    if (verb === 'goto') {
      this.walkTo(at.x, at.y);
      return;
    }
    if (Math.hypot(at.x - p.x, at.y - p.y) <= this.reachFor(t, verb) && !p.air) return this.perform(t, verb);
    const spot = this.approach(t);
    if ((!spot || !this.goTo(spot.x, spot.y)) && !(t.kind === 'actor' && this.goAcross(at, this.reachFor(t, verb)))) return this.onEvent({ type: 'say', text: `You can't get to the ${this.nameOf(t)} from here.` });
    this.pending = { target: t, verb };
  }

  private actSelf(verb: string): void {
    const p = this.player;
    if (verb === 'unboard') {
      this.dismount(false);
      return;
    }
    if (verb === 'stand') return this.setPose('stand');
    if (verb === 'jump') {
      this.jump();
      return;
    }
    if (verb === 'crouch') return this.toggleCrouch();
    if (verb === 'search') return this.onEvent({ type: 'search', secrets: this.searchable() });
    if (verb.startsWith('pose:')) return this.setPose(verb.slice(5) as Pose);
    if (verb.startsWith('use:')) return this.onEvent({ type: 'use', id: verb.slice(4) });
    if (verb.startsWith('drop:')) {
      const id = verb.slice(5);
      const { x, y } = this.dropSpot();
      return this.onEvent({ type: 'putDown', id, x, y });
    }
    void p;
  }

  /** A free spot at the player's feet, a little in front, to put an item down. */
  private dropSpot(): Vec2 {
    const p = this.player;
    const ahead = p.back ? -0.3 : 0.3;
    const dx = p.flip ? -ahead : ahead;
    const x = p.x + (p.back ? 0 : dx) * 0.7;
    const y = p.y + (p.back ? ahead : dx * 0.3) * 0.7;
    const [r, c] = tileOf(x, y);
    return inside(this.grid, r, c) && this.grid.floorWalk[r * this.grid.cols + c] ? { x, y } : { x: p.x, y: p.y };
  }

  /** Put an item on the floor (after the tracker moved it to this place). */
  placeItem(item: FloorItem): void {
    this.items = [...this.items.filter((i) => i.id !== item.id), item];
    this.itemsVersion++;
  }

  /** Items lying here, from the tracker; new ones without a saved spot land near the door (spawn). */
  setFloorItems(items: Omit<FloorItem, 'x' | 'y'>[], spots: Record<string, [number, number]>): void {
    const old = new Map(this.items.map((i) => [i.id, i]));
    let k = 0;
    this.items = items.map((it) => {
      const prev = old.get(it.id);
      const s = spots[it.id];
      if (prev) return { ...it, x: prev.x, y: prev.y };
      if (s) return { ...it, x: s[0], y: s[1] };
      // Scatter around the spawn on free floor.
      const a = k++ * 2.4;
      const spot = nearestWalkable(this.grid, this.place.spawn[0] + Math.cos(a) * 0.6, this.place.spawn[1] - 0.8 + Math.sin(a) * 0.4, 0.1, 3) ?? { x: this.place.spawn[0], y: this.place.spawn[1] };
      return { ...it, x: spot.x, y: spot.y };
    });
    this.itemsVersion++;
  }

  private describe(t: Target): string {
    if (t.kind === 'prop') {
      const d = this.grid.props[t.index]!.def;
      const size = d.heightM >= 1.5 ? 'tall' : d.heightM >= 0.8 ? 'waist high' : 'low';
      const weight = d.weightKg === undefined ? '' : d.weightKg >= 200 ? ', far too heavy to move' : d.weightKg >= 60 ? ', heavy' : d.weightKg <= 6 ? ', light' : '';
      return `${cap(d.name)}: ${d.material}, ${size}${weight}.`;
    }
    if (t.kind === 'item') return `${cap(this.nameOf(t))}, lying on the floor.`;
    if (t.kind === 'vehicle') {
      const v = this.vehicles.find((x) => x.id === t.id);
      if (!v) return 'Gone.';
      const tired = v.def.cls === 'mount' ? (v.fatigue < 20 ? ', fresh' : v.fatigue < 70 ? ', warm from work' : ', worn out') : '';
      return `${cap(v.name)}: a ${v.def.name}${tired}.`;
    }
    return cap(this.nameOf(t));
  }

  /** Where a target is, as a ground point. */
  pointOf(t: Target): Vec2 | null {
    if (t.kind === 'prop') {
      const pr = this.grid.props[t.index];
      if (!pr) return null;
      if (pr.wall) return this.wallFront(pr);
      return { x: pr.c + 0.5 + pr.offset[0], y: pr.r + 0.5 + pr.offset[1] };
    }
    if (t.kind === 'actor') {
      const a = this.actors.find((x) => x.id === t.id);
      return a ? { x: a.x, y: a.y } : null;
    }
    if (t.kind === 'item') {
      const i = this.items.find((x) => x.id === t.id);
      return i ? { x: i.x, y: i.y } : null;
    }
    if (t.kind === 'vehicle') {
      const v = this.vehicles.find((x) => x.id === t.id);
      return v ? { x: v.x, y: v.y } : null;
    }
    return null;
  }

  /** The floor point in front of something on a wall (a door); for a wall between rooms, on the player's side. */
  private wallFront(p: PlacedProp): Vec2 {
    const pl = this.player;
    if (p.wall === 'top') return isInner(this.grid, p) && pl.y < p.r ? { x: p.c + 0.5, y: p.r - 0.35 } : { x: p.c + 0.5, y: p.r + 0.35 };
    return isInner(this.grid, p) && pl.x < p.c ? { x: p.c - 0.35, y: p.r + 0.5 } : { x: p.c + 0.35, y: p.r + 0.5 };
  }

  /** How close the player must be to act on a target, in meters. */
  /** How near you must be to do it: words carry across a counter or a rail, hands do not. */
  private reachFor(t: Target, verb: string): number {
    if (t.kind === 'actor' && (verb === 'talk' || verb.startsWith('x:') || verb.startsWith('m:'))) return Math.max(this.reach(t), 2.4);
    return this.reach(t);
  }

  private reach(t: Target): number {
    const arm = Math.max(0.25, this.player.heightM * 0.55);
    if (t.kind === 'prop') return 0.5 + arm;
    if (t.kind === 'actor') return 0.6 + arm;
    if (t.kind === 'vehicle') {
      const v = this.vehicles.find((x) => x.id === t.id);
      return (v ? Math.max(v.def.lengthM, v.def.widthM) / 2 : 0.5) + arm;
    }
    return arm * 0.8;
  }

  /** A free floor point next to a target to walk to before acting on it. */
  /**
   * Someone out of reach where they stand (behind a counter, across a rail): walk to the nearest spot the player
   * can get to within arm's length of them, so they can be spoken to across it. False when there is none.
   */
  private goAcross(at: Vec2, reach: number): boolean {
    const p = this.player;
    const r = radiusOf(p);
    const max = reach + 0.5;
    const [r0, c0] = tileOf(at.x, at.y);
    const spots: { x: number; y: number; d: number }[] = [];
    for (let dr = -3; dr <= 3; dr++)
      for (let dc = -3; dc <= 3; dc++) {
        // The point of that tile nearest them, kept off its edges.
        const c = c0 + dc;
        const rr = r0 + dr;
        const x = Math.min(Math.max(at.x, c + r + 0.01), c + 1 - r - 0.01);
        const y = Math.min(Math.max(at.y, rr + r + 0.01), rr + 1 - r - 0.01);
        const d = Math.hypot(x - at.x, y - at.y);
        if (d > max || !canStand(this.grid, x, y, r, levelOf(this.grid, r0 + dr, c0 + dc))) continue;
        spots.push({ x, y, d });
      }
    spots.sort((a, b) => a.d - b.d);
    for (const s of spots) {
      const path = findPath(this.grid, p, s, r);
      if (!path) continue;
      if (p.seat) this.standUp();
      p.path = path;
      this.target = { x: s.x, y: s.y };
      return true;
    }
    return false;
  }

  private approach(t: Target): Vec2 | null {
    const at = this.pointOf(t);
    if (!at) return null;
    if (t.kind !== 'prop') return nearestWalkable(this.grid, at.x, at.y, radiusOf(this.player), 2);
    const pr = this.grid.props[t.index]!;
    if (pr.wall) return nearestWalkable(this.grid, at.x, at.y, radiusOf(this.player), 1);
    // The neighbor tile nearest the player, so the player doesn't walk around the table to sit.
    const p = this.player;
    let best: Vec2 | null = null;
    let bestD = Infinity;
    for (const [dr, dc] of [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ] as const) {
      const r = pr.r + dr;
      const c = pr.c + dc;
      const x = c + 0.5 - dc * 0.25;
      const y = r + 0.5 - dr * 0.25;
      if (!canStand(this.grid, x, y, radiusOf(p), levelOf(this.grid, r, c))) continue;
      const d = Math.hypot(x - p.x, y - p.y) + (dr !== 0 && dc !== 0 ? 0.3 : 0);
      if (d < bestD) {
        bestD = d;
        best = { x, y };
      }
    }
    return best;
  }

  private arrive(): void {
    const job = this.pending;
    this.pending = null;
    if (!job) return;
    const at = this.pointOf(job.target);
    if (!at) return;
    if (Math.hypot(at.x - this.player.x, at.y - this.player.y) > this.reachFor(job.target, job.verb) + 0.6) {
      this.onEvent({ type: 'say', text: `You can't reach the ${this.nameOf(job.target)}.` });
      return;
    }
    this.perform(job.target, job.verb);
  }

  private perform(t: Target, verb: string): void {
    const p = this.player;
    const at = this.pointOf(t)!;
    this.lookAt(p, at);
    if (verb.startsWith('x:')) return this.onEvent({ type: 'extra', verb, target: t });
    if (t.kind === 'vehicle') {
      if (verb === 'board') this.mount(t.id);
      return;
    }
    if (/^(helm|ashore|sail:|anchor:)/.test(verb)) return this.onEvent({ type: 'ship', verb });
    if (verb === 'micro' && t.kind === 'prop') {
      const pr = this.grid.props[t.index];
      const kind = pr && microKindOf(pr.id);
      if (pr && kind && this.canGoMicro(pr)) return this.onEvent({ type: 'micro', index: t.index, kind });
      return this.onEvent({ type: 'say', text: 'You are far too big for that.' });
    }
    if (t.kind === 'item') {
      if (verb === 'pickup') this.onEvent({ type: 'pickUp', id: t.id });
      return;
    }
    if (t.kind !== 'prop') return;
    const pr = this.grid.props[t.index]!;
    const lvl = levelOf(this.grid, pr.r, pr.c);
    const back = { x: p.x, y: p.y };
    switch (verb) {
      case 'door':
        if (pr.locked && !pr.open) return this.onEvent({ type: 'say', text: `The ${pr.def.name} is locked.` });
        pr.open = !pr.open;
        this.propsVersion++;
        this.refreshSight();
        this.onEvent({ type: 'layout' });
        this.onEvent({ type: 'did', text: `${pr.open ? 'opened' : 'closed'} the ${pr.def.name}` });
        return;
      case 'enter': {
        // A house door outdoors: the story's buildings open onto their own floor plans.
        if (pr.locked || typeof pr.params.building !== 'string') return this.onEvent({ type: 'say', text: `The ${pr.def.name} is shut fast. Nobody answers.` });
        this.stop();
        return this.onEvent({ type: 'exit', to: `building:${pr.params.building}`, arrive: null, label: 'inside' });
      }
      case 'leave':
        this.stop();
        return this.onEvent({ type: 'exit', to: null, arrive: null, label: 'outside' });
      case 'sit':
      case 'lie': {
        const seat = pr.def.seatM ?? (pr.def.climb ? pr.def.heightM : null);
        if (seat === null) return this.onEvent({ type: 'say', text: `There's nowhere to ${verb} on the ${pr.def.name}.` });
        if (p.heightM > seat * 6) return this.onEvent({ type: 'say', text: `The ${pr.def.name} is far too small for you.` });
        if (seat > p.heightM * 0.9) return this.onEvent({ type: 'say', text: `The ${pr.def.name} is too high for you to ${verb} on.` });
        const z = lvl + seat / LEVEL_M;
        this.tweenTo(p, { x: at.x, y: at.y, z }, 0.35, 0.2);
        p.seat = { prop: pr.index, back };
        p.pose = verb === 'sit' ? 'sit' : 'lie';
        this.onEvent({ type: 'did', text: `${verb === 'sit' ? 'sat down on' : 'lay down on'} the ${pr.def.name}` });
        const face = pr.params.face ?? (pr.def.art as { params?: Record<string, unknown> }).params?.face;
        if (typeof face === 'string') {
          const v = { '+x': { x: 1, y: 0 }, '-x': { x: -1, y: 0 }, '+y': { x: 0, y: 1 }, '-y': { x: 0, y: -1 } }[face];
          if (v) this.lookAt(p, { x: p.x + v.x, y: p.y + v.y });
        }
        return;
      }
      case 'hide': {
        const low = { ...p, crouch: true };
        if (!passesUnder(low, pr)) return this.onEvent({ type: 'say', text: `You don't fit under the ${pr.def.name}.` });
        p.crouch = true;
        p.pose = 'kneel';
        p.hidden = true;
        this.tweenTo(p, { x: at.x, y: at.y, z: lvl }, 0.6, 0);
        return;
      }
      case 'hideBehind': {
        // Duck down on the far side, away from the room's middle.
        const away = { x: at.x + Math.sign(at.x - 7) * 0.55, y: at.y + Math.sign(at.y - 7) * 0.55 };
        const spot = nearestWalkable(this.grid, away.x, away.y, radiusOf(p), 1);
        if (!spot) return this.onEvent({ type: 'say', text: `There's no room behind the ${pr.def.name}.` });
        p.crouch = true;
        p.pose = 'kneel';
        p.hidden = true;
        this.tweenTo(p, { x: spot.x, y: spot.y, z: surfaceAt(this.grid, spot.x, spot.y) }, 0.5, 0);
        return;
      }
      case 'climb': {
        if (!pr.def.climb) return;
        const top = lvl + topLevels(pr);
        if (top - p.ground > climbReach(p)) return this.onEvent({ type: 'say', text: `The ${pr.def.name} is too high for you to climb.` });
        p.crouch = false;
        p.pose = 'stand';
        p.hidden = false;
        this.tweenTo(p, { x: at.x, y: at.y, z: top }, 0.55, 0.6);
        return;
      }
      case 'push':
        return this.push(pr, at);
    }
  }

  private push(pr: PlacedProp, at: Vec2): void {
    const p = this.player;
    if (!blocks(pr)) return;
    const w = pr.def.weightKg ?? 1000;
    if (w > pushCapacity(p.heightM, this.strength)) return this.onEvent({ type: 'say', text: `The ${pr.def.name} won't budge.` });
    const dx = at.x - p.x;
    const dy = at.y - p.y;
    const [dr, dc] = Math.abs(dx) >= Math.abs(dy) ? [0, Math.sign(dx)] : [Math.sign(dy), 0];
    const r = pr.r + dr;
    const c = pr.c + dc;
    const g = this.grid;
    const free =
      inside(g, r, c) &&
      g.floorWalk[r * g.cols + c] &&
      g.propAt[r * g.cols + c] === -1 &&
      Math.abs(levelOf(g, r, c) - levelOf(g, pr.r, pr.c)) < 0.01 &&
      !this.everyone.some((a) => a !== p && tileOf(a.x, a.y)[0] === r && tileOf(a.x, a.y)[1] === c) &&
      !this.items.some((i) => tileOf(i.x, i.y)[0] === r && tileOf(i.x, i.y)[1] === c);
    if (!free) return this.onEvent({ type: 'say', text: `Something is in the way of the ${pr.def.name}.` });
    moveProp(g, pr, r, c);
    this.propsVersion++;
    // Follow it by the same meter.
    const to = { x: p.x + dc, y: p.y + dr };
    if (canStand(g, to.x, to.y, radiusOf(p), levelOf(g, ...tileOf(to.x, to.y)))) this.tweenTo(p, { ...to, z: surfaceAt(g, to.x, to.y) }, 0.45, 0);
    this.onEvent({ type: 'layout' });
  }

  /** The nearest thing to act on, preferring what the player faces (the interact key). */
  nearestTarget(): Target | null {
    const p = this.player;
    // Front art looks down-right (+x), mirrored down-left (+y); back art up-left (-x), mirrored up-right (-y).
    const facing = p.back ? (p.flip ? { x: 0, y: -1 } : { x: -1, y: 0 }) : p.flip ? { x: 0, y: 1 } : { x: 1, y: 0 };
    let best: { t: Target; score: number } | null = null;
    const consider = (t: Target, at: Vec2 | null) => {
      if (!at) return;
      const dx = at.x - p.x;
      const dy = at.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > 1.8) return;
      const ahead = d > 0.01 ? (dx * facing.x + dy * facing.y) / d : 1;
      const score = d - ahead * 0.5;
      if (!best || score < best.score) best = { t, score };
    };
    for (const it of this.items) consider({ kind: 'item', id: it.id }, it);
    for (const a of this.actors) consider({ kind: 'actor', id: a.id }, a);
    for (const v of this.vehicles) if (v !== this.riding) consider({ kind: 'vehicle', id: v.id }, v);
    for (const pr of this.grid.props) if (pr.def.verbs.length && !pr.hidden) consider({ kind: 'prop', index: pr.index }, this.pointOf({ kind: 'prop', index: pr.index }));
    return (best as { t: Target } | null)?.t ?? null;
  }

  /* ---------------- mounts and vehicles ---------------- */

  /** Mounts, carts and boats standing here (from the tracker). */
  setVehicles(list: Omit<VehicleBody, 'z' | 'dir' | 'moving' | 'stride'>[]): void {
    const old = new Map(this.vehicles.map((v) => [v.id, v]));
    this.vehicles = list.map((v) => {
      const prev = old.get(v.id);
      if (prev) return Object.assign(prev, { name: v.name, fatigue: prev === this.riding ? prev.fatigue : v.fatigue, nerves: v.nerves });
      return { ...v, z: surfaceAt(this.grid, v.x, v.y), dir: { x: 1, y: 0 }, moving: false, stride: 0 };
    });
    if (this.riding && !this.vehicles.includes(this.riding)) this.vehicles.push(this.riding);
    this.vehiclesVersion++;
  }

  /** Get on: the player sits on the mount or the cart, or in the boat, and steers it. */
  mount(id: string): boolean {
    const v = this.vehicles.find((x) => x.id === id);
    const p = this.player;
    if (!v || this.riding) return false;
    if (p.heightM > Math.max(v.def.heightM, v.def.lengthM * 0.6) * 2.2) {
      this.onEvent({ type: 'say', text: `You are far too big for the ${v.def.name}.` });
      return false;
    }
    if (p.heightM < v.def.seatM * 0.5 && v.def.cls !== 'boat' && !v.def.pushed) {
      this.onEvent({ type: 'say', text: `The ${v.def.name} is far too tall for you to get on.` });
      return false;
    }
    this.stop();
    this.pending = null;
    p.crouch = false;
    p.hidden = false;
    this.riding = v;
    p.pose = v.def.pushed ? 'stand' : 'sit';
    this.place2(v);
    this.onEvent({ type: 'board', id });
    return true;
  }

  /** Get off beside it (or be thrown: then the fall is counted from the seat). */
  dismount(thrown: boolean): void {
    const v = this.riding;
    const p = this.player;
    if (!v) return;
    this.riding = null;
    v.moving = false;
    v.gait = 'still';
    const side = { x: -v.dir.y, y: v.dir.x };
    const want = { x: v.x + side.x * (v.def.widthM / 2 + 0.4), y: v.y + side.y * (v.def.widthM / 2 + 0.4) };
    const spot = nearestWalkable(this.grid, want.x, want.y, radiusOf(p), 3) ?? { x: v.x, y: v.y };
    p.pose = 'stand';
    p.x = spot.x;
    p.y = spot.y;
    const ground = surfaceAt(this.grid, spot.x, spot.y);
    if (thrown) {
      // Off the saddle and onto the ground: physics counts the fall from the seat's height.
      p.z = ground + (v.def.seatM + 0.3) / LEVEL_M;
      p.ground = ground;
      p.air = true;
      p.vz = 0;
      p.peak = p.z;
    } else {
      p.z = ground;
      p.ground = ground;
    }
    this.tileKey = -2;
    this.onEvent({ type: 'unboard', id: v.id, x: v.x, y: v.y, thrown });
  }

  /**
   * Something frightening (a fight breaking out, thunder, a snake): a mount may spook. A calm one or a good rider
   * holds it; otherwise the rider is thrown.
   */
  spook(strength = 1): boolean {
    const v = this.riding;
    if (!v || v.def.cls !== 'mount') return false;
    const chance = Math.max(0, Math.min(0.95, v.nerves * strength * (1.3 - (this.athletic - 1) * 1.2) - 0.05));
    if (Math.random() >= chance) {
      this.onEvent({ type: 'say', text: `The ${v.def.name} shies, but you keep your seat.` });
      return false;
    }
    this.onEvent({ type: 'say', text: `The ${v.def.name} rears and throws you!` });
    this.dismount(true);
    return true;
  }

  /** The rider's seat on the vehicle. */
  private place2(v: VehicleBody): void {
    const p = this.player;
    if (v.def.pushed) {
      // Pushing a handcart: walk behind its handles.
      p.x = v.x - v.dir.x * (v.def.lengthM / 2 + 0.35);
      p.y = v.y - v.dir.y * (v.def.lengthM / 2 + 0.35);
      p.z = surfaceAt(this.grid, p.x, p.y);
    } else {
      p.x = v.x - v.dir.x * 0.15;
      p.y = v.y - v.dir.y * 0.15;
      p.z = v.z + v.def.seatM / LEVEL_M;
    }
    p.ground = p.z;
    const f = facingOf(v.dir.x, v.dir.y);
    if (f) {
      p.back = f.back;
      p.flip = f.flip;
    }
  }

  /** Can this vehicle be here: firm ground for land ones, water deep enough for boats, nothing in the way. */
  canVehicleBe(v: VehicleBody, x: number, y: number): boolean {
    const g = this.grid;
    const r = Math.max(0.2, v.def.widthM / 2);
    const half = v.def.lengthM / 2;
    const pts: Vec2[] = [
      { x, y },
      { x: x + v.dir.x * half * 0.8, y: y + v.dir.y * half * 0.8 },
      { x: x - v.dir.x * half * 0.8, y: y - v.dir.y * half * 0.8 },
      { x: x - v.dir.y * r, y: y + v.dir.x * r },
      { x: x + v.dir.y * r, y: y - v.dir.x * r },
    ];
    const lvl = levelOf(g, ...tileOf(v.x, v.y));
    for (const pt of pts) {
      const [tr, tc] = tileOf(pt.x, pt.y);
      if (!inside(g, tr, tc)) return false;
      const i = tr * g.cols + tc;
      const id = g.floor[i] ?? '';
      if (v.def.on === 'water') {
        if (!id.startsWith('water')) return false;
        if (id === 'water-shallow' && v.def.draftM > 0.4) return false;
        continue;
      }
      if (!g.floorWalk[i] || g.propAt[i] !== -1) return false;
      if (Math.abs(levelOf(g, tr, tc) - lvl) > (v.def.cls === 'mount' ? 1 : 0.5)) return false;
    }
    return !this.actors.some((a) => Math.hypot(a.x - x, a.y - y) < r + radiusOf(a));
  }

  /** Steer what the player rides: the stick turns it and sets the gait; the rider moves with it. */
  private ride(v: VehicleBody, input: MoveInput, dt: number): void {
    const p = this.player;
    const push = Math.min(1, Math.hypot(input.dx, input.dy));
    const gait = this.locked ? null : gaitFor(v.def, push, !!input.slow, this.sprint);
    let speed = gait ? (v.def.gaits[gait] ?? 1) : 0;
    // A blown mount will not gallop or trot; it walks.
    if (v.def.cls === 'mount' && v.fatigue >= 88) speed = Math.min(speed, Object.values(v.def.gaits)[0] ?? 1);
    v.gait = gait ?? 'still';
    if (gait && v.def.cls === 'mount') v.fatigue = Math.max(0, Math.min(100, v.fatigue + ((v.def.tire[gait] ?? 0) * dt) / 60));
    else if (v.def.cls === 'mount') this.rest(v, dt);
    if (speed > 0 && push > 0.05) {
      const dir = screenDirToWorld(input.dx / push, input.dy / push);
      // Turn toward the stick, a little at a time (a cart cannot spin on the spot).
      const k = Math.min(1, dt * (v.def.cls === 'mount' ? 8 : 3));
      const nx = v.dir.x + (dir.x - v.dir.x) * k;
      const ny = v.dir.y + (dir.y - v.dir.y) * k;
      const n = Math.hypot(nx, ny) || 1;
      v.dir = { x: nx / n, y: ny / n };
      const step = speed * dt;
      let moved = false;
      for (const [dx, dy] of [
        [v.dir.x * step, v.dir.y * step],
        [v.dir.x * step, 0],
        [0, v.dir.y * step],
      ] as const) {
        if (this.canVehicleBe(v, v.x + dx, v.y + dy)) {
          v.x += dx;
          v.y += dy;
          moved = true;
          v.stride += Math.hypot(dx, dy);
          break;
        }
      }
      v.moving = moved;
      p.moving = moved && !!v.def.pushed;
      if (moved) p.stride += step;
    } else {
      v.moving = false;
      p.moving = false;
    }
    if (v.def.on === 'land') {
      const ground = surfaceAt(this.grid, v.x, v.y);
      v.z += (ground - v.z) * Math.min(1, dt * 10);
    }
    this.place2(v);
  }

  /** A mount at rest gets its breath back. */
  private rest(v: VehicleBody, dt: number): void {
    if (v.def.cls !== 'mount' || v.fatigue <= 0) return;
    v.fatigue = Math.max(0, v.fatigue + ((v.def.tire.walk ?? -2) * 1.5 * dt) / 60);
  }

  /** Get up from a seat or a bed and step back to where the player came from. */
  standUp(): void {
    const p = this.player;
    if (!p.seat) return;
    const back = p.seat.back;
    p.seat = null;
    p.pose = 'stand';
    this.tweenTo(p, { x: back.x, y: back.y, z: surfaceAt(this.grid, back.x, back.y) }, 0.3, 0.15);
  }

  /* ---------------- saving where things are ---------------- */

  layout(): PlaceLayout {
    const props: PlaceLayout['props'] = {};
    this.grid.props.forEach((pr) => {
      const d = this.place.props[pr.index]!;
      if (pr.r !== d.at[0] || pr.c !== d.at[1]) props[pr.index] = [pr.r, pr.c];
    });
    const items: PlaceLayout['items'] = {};
    for (const i of this.items) items[i.id] = [Math.round(i.x * 100) / 100, Math.round(i.y * 100) / 100];
    const stains = this.decals.filter((d) => d.kind === 'blood').map((d) => [Math.round(d.x * 100) / 100, Math.round(d.y * 100) / 100, Math.round(d.size * 100) / 100] as [number, number, number]);
    return { props, open: this.grid.props.filter((pr) => pr.open).map((pr) => pr.index), items, found: [...this.found], seen: [...this.seen], ...(stains.length ? { stains } : {}), ...(this.broken.size ? { broken: [...this.broken] } : {}) };
  }

  applyLayout(l: Partial<PlaceLayout>): void {
    for (const [k, [r, c]] of Object.entries(l.props ?? {})) {
      const pr = this.grid.props[Number(k)];
      if (pr && inside(this.grid, r, c) && this.grid.propAt[r * this.grid.cols + c] === -1) moveProp(this.grid, pr, r, c);
    }
    for (const i of l.open ?? []) {
      const pr = this.grid.props[i];
      if (pr) pr.open = true;
    }
    for (const id of l.found ?? []) {
      this.found.add(id);
      for (const pr of this.grid.props) if (pr.secret === id) pr.hidden = false;
    }
    for (const i of l.seen ?? []) this.seen.add(i);
    if (l.stains?.length) {
      this.decals = l.stains.map(([x, y, size]) => ({ kind: 'blood' as const, x, y, size }));
      this.decalsVersion++;
    }
    for (const i of l.broken ?? []) {
      const pr = this.grid.props[i];
      if (pr && !this.broken.has(i)) this.breakProp(pr, true);
    }
    this.propsVersion++;
    this.roomsVersion++;
    this.refreshSight();
  }

  /* ---------------- people ---------------- */

  private think(a: Actor, dt: number): void {
    if (a.drive > 0) {
      if (a.path) return this.followPath(a, a.drive, dt);
      a.drive = 0;
    }
    if (a.faceId) {
      a.moving = false;
      const o = a.faceId === 'player' ? this.player : this.actors.find((x) => x.id === a.faceId);
      if (o) this.lookAt(a, o);
      return;
    }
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

  lookAt(a: Actor, b: Vec2): void {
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

  private step(a: Actor, dx: number, dy: number, dt: number): void {
    const player = a === this.player;
    if (this.grid.props.length && (dx || dy)) this.openDoorAhead(a, dx, dy);
    const next = player ? moveBody(this.grid, a, a, dx, dy, radiusOf(a), this.stepLevel(a), false) : moveWithCollision(this.grid, a, dx, dy, radiusOf(a));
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
    if (player) {
      a.vel = { x: dx / Math.max(dt, 1e-3), y: dy / Math.max(dt, 1e-3) };
      a.ground = supportAt(this.grid, a, a.x, a.y, a.ground + 0.45).h;
      if (a.moving) {
        a.hidden = a.hidden && a.crouch;
        if (!a.crouch) a.pose = 'stand';
      }
    } else if (a.moving) a.pose = 'stand';
  }

  private settle(a: Actor, dt: number): void {
    if (a.air || a.tween || a.seat) return;
    const ground = a === this.player ? a.ground : surfaceAt(this.grid, a.x, a.y);
    // A player who steps off a table drops rather than floats down.
    if (a === this.player && a.z - ground > 0.6) {
      a.air = true;
      a.vz = 0;
      a.peak = a.z;
      return;
    }
    const k = Math.min(1, dt * 14);
    a.z += (ground - a.z) * k;
    if (Math.abs(ground - a.z) < 0.01) a.z = ground;
  }

  /** Is the player under something (drawn beneath it)? */
  underProp(a: Actor): PlacedProp | null {
    const [r, c] = tileOf(a.x, a.y);
    const pr = propOn(this.grid, r, c);
    return pr && passesUnder(a, pr) && a.z < levelOf(this.grid, r, c) + 0.5 ? pr : null;
  }

  /** Can the player stand at a point right now (for tests and taps). */
  canPlayerBe(x: number, y: number): boolean {
    return canOccupy(this.grid, this.player, x, y, radiusOf(this.player), this.stepLevel(this.player), false);
  }

  /** The step height under a body (tile level, or the top of the furniture it stands on). */
  private stepLevel(a: Actor): number {
    return supportAt(this.grid, a, a.x, a.y, a.ground + 0.45).step;
  }

  /** Effective height while crawling or standing. */
  get playerHeight(): number {
    return bodyHeight(this.player);
  }
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
