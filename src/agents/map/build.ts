import type { Plan, Purpose, RoomPlan } from './plan';
import { purposeOf } from './plan';

/**
 * Procedural floor plans: a plan (rooms, purposes, links, secrets) becomes one place per storey in the iso
 * pack format, with back walls, walls between rooms, doors, stairs, furniture by purpose, lamps and secrets.
 * It is deterministic for a seed, so a building rebuilt from the same plan comes out the same.
 *
 * Layout: the storey's footprint is split into rooms by area (a recursive split along the longer side),
 * the entrance room in the back corner so its street door sits on a back wall. Doors join the rooms the plan
 * links, then any room still cut off. Stairs run along the back wall in a corner, the same corner on every
 * storey, so the stair hole upstairs sits over the stairs.
 */

type Cell = [number, number];

/**
 * One storey in the iso place format (game/pack.ts, placeSchema). Agents do not import the game module, so the
 * shape is written out here; the game parses and checks it when it loads the building.
 */
export interface PlaceInput {
  id: string;
  name: string;
  pack: string;
  legend: Record<string, string>;
  floor: string[];
  heights: string[];
  stairs: { at: Cell; down: '+x' | '-x' | '+y' | '-y' }[];
  walls: { top: string[]; left: string[]; inner: { at: Cell; side: 'top' | 'left'; id: string }[] };
  props: { id: string; at: Cell; wall?: 'top' | 'left'; params?: Record<string, unknown>; secret?: string; locked?: boolean }[];
  spawn: [number, number];
  rooms: { id: string; name: string; purpose: string; rects: [number, number, number, number][]; placeId: string | null }[];
  exits: { at: Cell; to: string | null; arrive: [number, number] | null; label: string; via?: number }[];
  secrets: { id: string; kind: 'door' | 'trapdoor' | 'stash' | 'peephole' | 'passage'; at: Cell; note: string; difficulty: 'easy' | 'normal' | 'hard' | 'extreme'; holds: string }[];
  maxStep: number;
  vibe: { ambient: string; background: string };
  actors: never[];
  /** Outdoors: sloped ground, one hex digit per tile (see game/pack.ts). */
  slopes?: string[];
  /** Outdoors: buildings seen from outside (see game/pack.ts, buildingSchema). */
  buildings?: BuildingInput[];
}

/** A building's outside, in the shape of game/pack.ts buildingSchema. */
export interface BuildingInput {
  at: Cell;
  size: Cell;
  base: number;
  low: number;
  storeys: number;
  roof: 'gable-x' | 'gable-y' | 'hip' | 'flat';
  roofMat: string;
  walls: string;
  use: string;
  door: { side: '+y' | '+x'; u: number } | null;
  seed: number;
}
type Rng = () => number;

export interface BuiltRoom {
  id: string;
  name: string;
  purpose: Purpose;
  storey: number;
}

export interface Built {
  /** One place per storey: ground floor first, then up, then the cellar (if any). */
  storeys: PlaceInput[];
  rooms: BuiltRoom[];
  /** What was built, in words, for the lorebook's Built section. */
  summary: string;
  /** The secrets that were placed, for the narrator. */
  secrets: string[];
}

export interface BuildOptions {
  id: string;
  name: string;
  seed: number;
  /** Tracker places (rooms) of this building, by name, so a room can say which place it is. */
  places?: { id: string; name: string }[];
}

const AREA: Record<RoomPlan['size'], number> = { small: 12, medium: 22, large: 45 };
const WEALTH: Record<Plan['wealth'], number> = { poor: 0.8, modest: 1, comfortable: 1.15, rich: 1.35 };

function mulberry(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function pick<T>(r: Rng, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

interface Rect {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

/** Split a rectangle among rooms by area. The first room always gets the back (low row, low column) corner. */
function partition(rect: Rect, rooms: { idx: number; area: number }[], out: (idx: number, r: Rect) => void): void {
  if (rooms.length === 0) return;
  if (rooms.length === 1) return out(rooms[0]!.idx, rect);
  const total = rooms.reduce((s, x) => s + x.area, 0);
  let best = 1;
  let bestD = Infinity;
  let acc = 0;
  for (let k = 1; k < rooms.length; k++) {
    acc += rooms[k - 1]!.area;
    const d = Math.abs(acc - total / 2);
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  const a = rooms.slice(0, best);
  const b = rooms.slice(best);
  const fa = a.reduce((s, x) => s + x.area, 0) / total;
  const h = rect.r1 - rect.r0 + 1;
  const w = rect.c1 - rect.c0 + 1;
  const cols = w >= h;
  const len = cols ? w : h;
  if (len < 4) {
    // Too small to split: the first room takes it all (the rest are left out).
    return out(a[0]!.idx, rect);
  }
  const cut = Math.max(2, Math.min(len - 2, Math.round(len * fa)));
  if (cols) {
    partition({ ...rect, c1: rect.c0 + cut - 1 }, a, out);
    partition({ ...rect, c0: rect.c0 + cut }, b, out);
  } else {
    partition({ ...rect, r1: rect.r0 + cut - 1 }, a, out);
    partition({ ...rect, r0: rect.r0 + cut }, b, out);
  }
}

/** Furniture by purpose: [prop, where, how many]. */
type Spot = 'wall' | 'center' | 'corner' | 'hearth';
const FURNISH: Record<Purpose, [string, Spot, number][]> = {
  'common room': [['hearth', 'hearth', 1], ['counter', 'wall', 2], ['counter-mugs', 'wall', 1], ['barrel', 'corner', 2], ['table-round-candle', 'center', 1], ['table-round', 'center', 2], ['bench', 'wall', 1]],
  kitchen: [['hearth', 'hearth', 1], ['table-long', 'center', 1], ['barrel', 'corner', 1], ['crate', 'corner', 2], ['stool', 'wall', 1]],
  storeroom: [['crate', 'corner', 3], ['barrel', 'wall', 3], ['crate', 'wall', 2]],
  cellar: [['barrel', 'wall', 4], ['crate', 'corner', 2], ['barrel', 'corner', 2]],
  bedroom: [['bed', 'corner', 1], ['chest', 'wall', 1], ['cupboard', 'wall', 1], ['chair', 'wall', 1]],
  'guest room': [['bed', 'corner', 1], ['chest', 'wall', 1], ['stool', 'wall', 1]],
  dormitory: [['bed', 'wall', 4], ['chest', 'wall', 2]],
  hall: [['bench', 'wall', 1], ['chest', 'corner', 1]],
  corridor: [['bench', 'wall', 1]],
  'dining room': [['table-long', 'center', 2], ['bench', 'wall', 2], ['cupboard', 'wall', 1]],
  shop: [['counter', 'wall', 2], ['crate', 'corner', 2], ['barrel', 'corner', 1], ['chest', 'wall', 1]],
  workshop: [['table-long', 'center', 1], ['crate', 'corner', 2], ['barrel', 'wall', 1], ['stool', 'wall', 1]],
  forge: [['hearth', 'hearth', 1], ['table-long', 'center', 1], ['barrel', 'corner', 1], ['crate', 'corner', 2]],
  office: [['desk', 'wall', 1], ['chair', 'wall', 1], ['cupboard', 'wall', 1], ['chest', 'corner', 1]],
  study: [['desk', 'wall', 1], ['chair', 'wall', 1], ['cupboard', 'wall', 2]],
  chapel: [['table-round-candle', 'wall', 1], ['bench', 'center', 3]],
  bath: [['barrel', 'corner', 2], ['stool', 'wall', 1]],
  armory: [['chest', 'wall', 2], ['crate', 'corner', 2], ['table-long', 'center', 1]],
  vault: [['chest', 'wall', 3], ['crate', 'corner', 1]],
  other: [['table-round', 'center', 1], ['crate', 'corner', 1], ['chair', 'wall', 1]],
};
const STONE_FLOOR = new Set<Purpose>(['kitchen', 'forge', 'cellar', 'chapel', 'bath', 'vault', 'armory']);
const RUG_ROOMS = new Set<Purpose>(['bedroom', 'study', 'dining room', 'hall']);

interface StoreyWork {
  id: string;
  name: string;
  rows: number;
  cols: number;
  room: number[];
  rooms: { idx: number; plan: RoomPlan; purpose: Purpose; id: string }[];
  level: number[];
  floor: string[];
  stairs: { at: Cell; down: '+x' | '-x' }[];
  wallTop: boolean[];
  wallLeft: boolean[];
  /** Cells kept free of furniture (stairs, door sides, the spawn). */
  keep: Set<number>;
  props: PlaceInput['props'];
  exits: PlaceInput['exits'];
  secrets: PlaceInput['secrets'];
  /** Edges taken by a wall prop: "top:i" / "left:i". */
  edges: Set<string>;
  blocked: Set<number>;
  dark: boolean;
  spawn: [number, number];
}

const ROOM_ID = (s: number, k: number) => `s${s}r${k}`;

/** Build every storey of a building from its plan. */
export function buildPlace(planIn: Plan, opts: BuildOptions): Built {
  const r = mulberry(opts.seed);
  const plan = structuredClone(planIn);
  const k = WEALTH[plan.wealth];
  const area = (rp: RoomPlan) => Math.round(AREA[rp.size] * k * (purposeOf(rp.purpose) === 'corridor' ? 0.6 : 1));
  const ground = plan.storeys[0]!;
  // The entrance room goes first (it takes the back corner, where the street door is).
  const ent = ground.rooms.findIndex((x) => x.name.toLowerCase() === (plan.entrance ?? '').toLowerCase());
  if (ent > 0) ground.rooms.unshift(...ground.rooms.splice(ent, 1));
  const need = Math.max(...plan.storeys.map((s) => s.rooms.reduce((t, x) => t + area(x), 0)));
  let cols = Math.max(7, Math.min(22, Math.round(Math.sqrt(need * 1.2))));
  let rows = Math.max(6, Math.min(22, Math.ceil(need / cols)));
  if (rows > cols) [rows, cols] = [cols, rows];
  const work: StoreyWork[] = plan.storeys.map((s, i) => layoutStorey(i, s.name || (i === 0 ? 'Ground floor' : i === 1 ? 'Upper floor' : 'Top floor'), s.rooms, rows, cols, area, opts.id, false));
  let cellar: StoreyWork | null = null;
  if (plan.cellar.length > 0 || plan.secrets.some((s) => s.kind === 'trapdoor')) {
    const rooms = plan.cellar.length > 0 ? plan.cellar : [{ name: 'hidden cellar', purpose: 'vault', size: 'small' as const, light: 'dark' as const, users: '', storage: '' }];
    const ca = rooms.reduce((t, x) => t + area(x), 0);
    const cc = Math.max(6, Math.min(cols, Math.round(Math.sqrt(ca * 1.3))));
    const cr = Math.max(5, Math.min(rows, Math.ceil(ca / cc)));
    cellar = layoutStorey(work.length, 'Cellar', rooms, cr, cc, area, opts.id, true);
  }
  // Stairs: ground to first floor in the left back corner, first to second in the right back corner.
  for (let i = 0; i + 1 < work.length; i++) stairsBetween(work[i]!, work[i + 1]!, i % 2 === 0 ? 'left' : 'right');
  const all = cellar ? [...work, cellar] : work;
  const secretText: string[] = [];
  // Street door: on the entrance room's back wall.
  streetDoor(work[0]!);
  let trap: number | null = null;
  if (cellar) trap = cellarLink(work[0]!, cellar, r, plan.cellar.length === 0);
  // Doors between rooms: the plan's links first, then whatever is still cut off.
  for (const s of all) connect(s, plan, r);
  // Secrets.
  plan.secrets.forEach((sec, n) => {
    const text = placeSecret(all, sec, n, r, trap);
    if (text) secretText.push(text);
  });
  for (const s of all) furnish(s, plan, r);
  const rooms: BuiltRoom[] = [];
  for (const [si, s] of all.entries()) for (const rm of s.rooms) rooms.push({ id: rm.id, name: rm.plan.name, purpose: rm.purpose, storey: si });
  const places = opts.places ?? [];
  const storeys = all.map((s) => emit(s, opts.name, plan, places));
  const summary = [
    `${cap(plan.kind)}, ${plan.style === 'stone' ? 'stone' : 'timber and plaster'}, ${plan.wealth}. ${work.length} storey${work.length > 1 ? 's' : ''}${cellar ? ' and a cellar' : ''}.`,
    ...all.map((s) => `${s.name}: ${s.rooms.map((x) => x.plan.name).join(', ')}.`),
  ].join('\n');
  return { storeys, rooms, summary, secrets: secretText };
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function layoutStorey(si: number, name: string, rooms: RoomPlan[], rows: number, cols: number, area: (r: RoomPlan) => number, id: string, dark: boolean): StoreyWork {
  const n = rows * cols;
  const s: StoreyWork = {
    id: `${id}~${si}`,
    name,
    rows,
    cols,
    room: new Array(n).fill(-1),
    rooms: rooms.map((p, idx) => ({ idx, plan: p, purpose: purposeOf(p.purpose), id: ROOM_ID(si, idx) })),
    level: new Array(n).fill(0),
    floor: new Array(n).fill('p'),
    stairs: [],
    wallTop: new Array(n).fill(false),
    wallLeft: new Array(n).fill(false),
    keep: new Set(),
    props: [],
    exits: [],
    secrets: [],
    edges: new Set(),
    blocked: new Set(),
    dark,
    spawn: [1.5, 2.5],
  };
  partition(
    { r0: 0, c0: 0, r1: rows - 1, c1: cols - 1 },
    rooms.map((p, idx) => ({ idx, area: area(p) })),
    (idx, rc) => {
      for (let r = rc.r0; r <= rc.r1; r++) for (let c = rc.c0; c <= rc.c1; c++) s.room[r * cols + c] = idx;
    },
  );
  // Rooms that got no floor (too many for the footprint) are left out.
  const used = new Set(s.room);
  s.rooms = s.rooms.filter((x) => used.has(x.idx));
  for (let i = 0; i < n; i++) {
    const rm = s.rooms.find((x) => x.idx === s.room[i]);
    s.floor[i] = rm && STONE_FLOOR.has(rm.purpose) ? 'f' : 'p';
  }
  // A rug in the middle of rooms that would have one.
  for (const rm of s.rooms) {
    if (!RUG_ROOMS.has(rm.purpose)) continue;
    const cells = cellsOf(s, rm.idx);
    const box = bounds(cells, cols);
    if (box.r1 - box.r0 < 3 || box.c1 - box.c0 < 3) continue;
    for (let r = box.r0 + 1; r < box.r1; r++) for (let c = box.c0 + 1; c < box.c1; c++) if (s.room[r * cols + c] === rm.idx) s.floor[r * cols + c] = 'r';
  }
  walls(s);
  return s;
}

function walls(s: StoreyWork): void {
  const { rows, cols } = s;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      s.wallTop[i] = r > 0 && s.room[i] !== s.room[i - cols];
      s.wallLeft[i] = c > 0 && s.room[i] !== s.room[i - 1];
    }
}

function cellsOf(s: StoreyWork, idx: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.room.length; i++) if (s.room[i] === idx) out.push(i);
  return out;
}

function bounds(cells: number[], cols: number): Rect {
  let r0 = Infinity;
  let c0 = Infinity;
  let r1 = -Infinity;
  let c1 = -Infinity;
  for (const i of cells) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    r0 = Math.min(r0, r);
    r1 = Math.max(r1, r);
    c0 = Math.min(c0, c);
    c1 = Math.max(c1, c);
  }
  return { r0, c0, r1, c1 };
}

/** Give a corner block of the storey to one room (the stairs and their landing must be in one room). */
function claim(s: StoreyWork, r0: number, c0: number, r1: number, c1: number, owner: number): void {
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) s.room[r * s.cols + c] = owner;
  const used = new Set(s.room);
  s.rooms = s.rooms.filter((x) => used.has(x.idx));
  walls(s);
}

/** Stairs along the back wall from one storey to the next, and the stair hole above them. */
function stairsBetween(lo: StoreyWork, hi: StoreyWork, corner: 'left' | 'right'): void {
  const cols = Math.min(lo.cols, hi.cols);
  // Three stair tiles rising toward the corner, and a free tile in front of the low end.
  const run = corner === 'left' ? [0, 1, 2] : [cols - 1, cols - 2, cols - 3];
  const approach = corner === 'left' ? 3 : cols - 4;
  const [ca, cb] = corner === 'left' ? [0, 3] : [cols - 4, cols - 1];
  claim(lo, 0, ca, 1, cb, lo.room[corner === 'left' ? 0 : cols - 1]!);
  claim(hi, 0, ca, 1, cb, hi.room[corner === 'left' ? 0 : cols - 1]!);
  run.forEach((c, k) => {
    const i = c;
    lo.level[i] = 3 - k;
    lo.floor[i] = 's';
    lo.stairs.push({ at: [0, c], down: corner === 'left' ? '+x' : '-x' });
    lo.keep.add(i);
    hi.floor[i] = 'h';
    hi.keep.add(i);
    hi.exits.push({ at: [0, c], to: lo.id, arrive: [approach + 0.5, 0.5], label: `down to the ${lo.name.toLowerCase()}` });
  });
  for (const i of [approach, cols + approach, cols + run[2]!, cols + run[1]!]) {
    lo.keep.add(i);
    hi.keep.add(i);
  }
  lo.exits.push({ at: [0, run[0]!], to: hi.id, arrive: [approach + 0.5, 1.5], label: `up to the ${hi.name.toLowerCase()}` });
}

/** The street door on the back wall of the entrance room (the room in the back corner). */
function streetDoor(s: StoreyWork): void {
  const owner = s.room[0]!;
  const cands: { at: Cell; wall: 'left' | 'top' }[] = [];
  for (let r = 1; r < s.rows; r++) if (s.room[r * s.cols]! === owner && !s.keep.has(r * s.cols)) cands.push({ at: [r, 0], wall: 'left' });
  for (let c = 1; c < s.cols; c++) if (s.room[c]! === owner && !s.keep.has(c)) cands.push({ at: [0, c], wall: 'top' });
  const d = cands[Math.floor(cands.length / 2)] ?? { at: [s.rows - 1, 0] as Cell, wall: 'left' as const };
  s.props.push({ id: 'door', at: d.at, wall: d.wall });
  s.edges.add(`${d.wall}:${d.at[0] * s.cols + d.at[1]}`);
  const i = d.at[0] * s.cols + d.at[1];
  s.keep.add(i);
  // Stand just inside, a step from the door.
  s.spawn = d.wall === 'left' ? [1.5, d.at[0] + 0.5] : [d.at[1] + 0.5, 1.5];
  s.keep.add(Math.floor(s.spawn[1]) * s.cols + Math.floor(s.spawn[0]));
}

/** A trapdoor on the ground floor down to the cellar, and stairs up from the cellar to it. */
function cellarLink(g: StoreyWork, cel: StoreyWork, r: Rng, hidden: boolean): number {
  const prefer = ['storeroom', 'kitchen', 'cellar', 'common room'];
  const rooms = [...g.rooms].sort((a, b) => (prefer.indexOf(a.purpose) + 9) % 9 - ((prefer.indexOf(b.purpose) + 9) % 9));
  let at: number | null = null;
  for (const rm of rooms) {
    const cells = cellsOf(g, rm.idx).filter((i) => interior(g, i) && !g.keep.has(i));
    if (cells.length) {
      at = pick(r, cells);
      break;
    }
  }
  at ??= g.rows * g.cols - 1;
  const ar = Math.floor(at / g.cols);
  const ac = at % g.cols;
  claim(cel, 0, 0, 1, 3, cel.room[0]!);
  [0, 1, 2].forEach((c, k) => {
    cel.level[c] = 3 - k;
    cel.floor[c] = 's';
    cel.stairs.push({ at: [0, c], down: '+x' });
    cel.keep.add(c);
  });
  for (const i of [3, cel.cols + 3, cel.cols + 2]) cel.keep.add(i);
  const index = g.props.length;
  g.props.push({ id: 'trapdoor', at: [ar, ac], ...(hidden ? { secret: 'trapdoor' } : {}) });
  g.keep.add(at);
  for (const n of [at - 1, at + 1, at - g.cols, at + g.cols]) if (n >= 0 && n < g.room.length) g.keep.add(n);
  g.exits.push({ at: [ar, ac], to: cel.id, arrive: [3.5, 1.5], label: 'down to the cellar', via: index });
  // Coming up, you climb out next to the trapdoor.
  const side = [at + 1, at - 1, at + g.cols, at - g.cols].find((n) => n >= 0 && n < g.room.length && g.room[n] === g.room[at]) ?? at;
  cel.exits.push({ at: [0, 0], to: g.id, arrive: [(side % g.cols) + 0.5, Math.floor(side / g.cols) + 0.5], label: 'up through the trapdoor' });
  cel.spawn = [3.5, 1.5];
  return index;
}

/** Not on the outer rim of its room (furniture there would block doors less, but a trapdoor goes inside). */
function interior(s: StoreyWork, i: number): boolean {
  const r = Math.floor(i / s.cols);
  const c = i % s.cols;
  const same = (rr: number, cc: number) => rr >= 0 && cc >= 0 && rr < s.rows && cc < s.cols && s.room[rr * s.cols + cc] === s.room[i];
  return same(r - 1, c) && same(r + 1, c) && same(r, c - 1) && same(r, c + 1);
}

interface Edge {
  /** The tile whose top or left edge it is. */
  i: number;
  side: 'top' | 'left';
  a: number;
  b: number;
}

function sharedEdges(s: StoreyWork): Edge[] {
  const out: Edge[] = [];
  for (let i = 0; i < s.room.length; i++) {
    const r = Math.floor(i / s.cols);
    const c = i % s.cols;
    if (r > 0 && s.wallTop[i]) out.push({ i, side: 'top', a: s.room[i - s.cols]!, b: s.room[i]! });
    if (c > 0 && s.wallLeft[i]) out.push({ i, side: 'left', a: s.room[i - 1]!, b: s.room[i]! });
  }
  return out;
}

function addDoor(s: StoreyWork, e: Edge, secret?: string): void {
  s.props.push({ id: 'door-inner', at: [Math.floor(e.i / s.cols), e.i % s.cols], wall: e.side, ...(secret ? { secret } : {}) });
  s.edges.add(`${e.side}:${e.i}`);
  s.keep.add(e.i);
  s.keep.add(e.side === 'top' ? e.i - s.cols : e.i - 1);
}

/** The edge between two rooms nearest the middle of their shared wall, away from stairs. */
function doorEdge(s: StoreyWork, a: number, b: number): Edge | null {
  const es = sharedEdges(s).filter((e) => ((e.a === a && e.b === b) || (e.a === b && e.b === a)) && !s.edges.has(`${e.side}:${e.i}`));
  const ok = es.filter((e) => !s.keep.has(e.i) || s.floor[e.i] !== 's').filter((e) => s.floor[e.i] !== 's' && s.floor[e.i] !== 'h' && s.floor[e.side === 'top' ? e.i - s.cols : e.i - 1] !== 's' && s.floor[e.side === 'top' ? e.i - s.cols : e.i - 1] !== 'h');
  if (!ok.length) return null;
  return ok[Math.floor(ok.length / 2)]!;
}

function connect(s: StoreyWork, plan: Plan, r: Rng): void {
  const byName = (n: string) => s.rooms.find((x) => x.plan.name.toLowerCase() === n.toLowerCase())?.idx;
  const linked = new Set<string>();
  const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  for (const l of plan.links) {
    const a = byName(l.a);
    const b = byName(l.b);
    if (a === undefined || b === undefined || a === b || linked.has(key(a, b))) continue;
    const e = doorEdge(s, a, b);
    if (e) {
      addDoor(s, e);
      linked.add(key(a, b));
    }
  }
  // Join every room to the one with the street door (or the stairs), preferring halls and corridors.
  const start = s.room[0]!;
  for (let guard = 0; guard < 40; guard++) {
    const reach = new Set([start]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const k of linked) {
        const [a, b] = k.split('-').map(Number) as [number, number];
        if (reach.has(a) !== reach.has(b)) {
          reach.add(a);
          reach.add(b);
          grew = true;
        }
      }
    }
    const missing = s.rooms.filter((x) => !reach.has(x.idx));
    if (!missing.length) return;
    const hub = (idx: number) => ['hall', 'corridor', 'common room', 'dining room'].includes(s.rooms.find((x) => x.idx === idx)?.purpose ?? '');
    const options = sharedEdges(s).filter((e) => reach.has(e.a) !== reach.has(e.b));
    const pairs = [...new Set(options.map((e) => key(e.a, e.b)))];
    if (!pairs.length) return;
    pairs.sort((p, q) => {
      const [a, b] = p.split('-').map(Number) as [number, number];
      const [c, d] = q.split('-').map(Number) as [number, number];
      return Number(hub(c) || hub(d)) - Number(hub(a) || hub(b)) || (r() < 0.5 ? -1 : 1);
    });
    let done = false;
    for (const p of pairs) {
      const [a, b] = p.split('-').map(Number) as [number, number];
      const e = doorEdge(s, a, b);
      if (!e) continue;
      addDoor(s, e);
      linked.add(p);
      done = true;
      break;
    }
    if (!done) return;
  }
}

function placeSecret(all: StoreyWork[], sec: Plan['secrets'][number], n: number, r: Rng, trap: number | null): string | null {
  const id = `secret-${n}`;
  const find = () => {
    for (const s of all) {
      const rm = s.rooms.find((x) => x.plan.name.toLowerCase() === sec.room.toLowerCase());
      if (rm) return { s, rm };
    }
    const s = all[0]!;
    return { s, rm: s.rooms[s.rooms.length - 1]! };
  };
  const { s, rm } = find();
  const where = rm.plan.name;
  if (sec.kind === 'trapdoor' && trap !== null) {
    const g = all[0]!;
    const p = g.props[trap]!;
    p.secret = id;
    g.secrets.push({ id, kind: 'trapdoor', at: p.at as Cell, note: sec.note, difficulty: sec.difficulty, holds: '' });
    return `A hidden trapdoor in the ${roomNameAt(g, p.at as Cell)} leads down to the cellar. ${sec.note}`.trim();
  }
  if (sec.kind === 'hidden door') {
    // A second, hidden way between the room and a neighbor.
    const es = sharedEdges(s).filter((e) => (e.a === rm.idx || e.b === rm.idx) && !s.edges.has(`${e.side}:${e.i}`) && s.floor[e.i] === 'p');
    if (es.length) {
      const e = pick(r, es);
      addDoor(s, e, id);
      const other = s.rooms.find((x) => x.idx === (e.a === rm.idx ? e.b : e.a))!;
      s.secrets.push({ id, kind: 'door', at: [Math.floor(e.i / s.cols), e.i % s.cols], note: sec.note, difficulty: sec.difficulty, holds: '' });
      return `A hidden door joins the ${where} and the ${other.plan.name}. ${sec.note}`.trim();
    }
  }
  const cells = cellsOf(s, rm.idx).filter((i) => !s.keep.has(i));
  if (!cells.length) return null;
  const i = pick(r, cells);
  const at: Cell = [Math.floor(i / s.cols), i % s.cols];
  if (sec.kind === 'peephole') {
    s.secrets.push({ id, kind: 'peephole', at, note: sec.note, difficulty: sec.difficulty, holds: '' });
    return `A peephole in the ${where}. ${sec.note}`.trim();
  }
  s.props.push({ id: 'loose-board', at, secret: id });
  s.keep.add(i);
  s.secrets.push({ id, kind: 'stash', at, note: sec.note, difficulty: sec.difficulty, holds: sec.holds });
  return `A stash under a loose board in the ${where}${sec.holds ? `: ${sec.holds}` : ''}. ${sec.note}`.trim();
}

function roomNameAt(s: StoreyWork, at: Cell): string {
  return s.rooms.find((x) => x.idx === s.room[at[0] * s.cols + at[1]])?.plan.name ?? 'room';
}

/** Is a room still in one piece (every kept cell reachable) with these cells blocked. */
function stillOpen(s: StoreyWork, idx: number, blocked: Set<number>): boolean {
  const cells = cellsOf(s, idx).filter((i) => !blocked.has(i));
  if (!cells.length) return false;
  const must = cells.filter((i) => s.keep.has(i));
  const seen = new Set([must[0] ?? cells[0]!]);
  const queue = [...seen];
  while (queue.length) {
    const i = queue.pop()!;
    const r = Math.floor(i / s.cols);
    const c = i % s.cols;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= s.rows || cc >= s.cols) continue;
      const j = rr * s.cols + cc;
      if (seen.has(j) || blocked.has(j) || s.room[j] !== idx) continue;
      if (s.level[j] !== s.level[i] && Math.abs(s.level[j]! - s.level[i]!) > 1) continue;
      seen.add(j);
      queue.push(j);
    }
  }
  return cells.every((i) => seen.has(i));
}

/** Next to a wall of its room (a back wall or a wall between rooms). */
function wallSides(s: StoreyWork, i: number): ('top' | 'left' | 'bottom' | 'right')[] {
  const r = Math.floor(i / s.cols);
  const c = i % s.cols;
  const out: ('top' | 'left' | 'bottom' | 'right')[] = [];
  if (r === 0 || s.wallTop[i]) out.push('top');
  if (c === 0 || s.wallLeft[i]) out.push('left');
  if (r === s.rows - 1 || s.wallTop[i + s.cols]) out.push('bottom');
  if (c === s.cols - 1 || s.wallLeft[i + 1]) out.push('right');
  return out;
}

function furnish(s: StoreyWork, plan: Plan, r: Rng): void {
  const blocked = s.blocked;
  for (const rm of s.rooms) {
    const cells = cellsOf(s, rm.idx);
    const free = () => cells.filter((i) => !blocked.has(i) && !s.keep.has(i) && s.floor[i] !== 's' && s.floor[i] !== 'h');
    const budget = Math.floor(cells.length * 0.4);
    let used = 0;
    const put = (id: string, i: number, params?: Record<string, unknown>) => {
      blocked.add(i);
      if (!stillOpen(s, rm.idx, blocked)) {
        blocked.delete(i);
        return false;
      }
      s.props.push({ id, at: [Math.floor(i / s.cols), i % s.cols], ...(params ? { params } : {}) });
      used++;
      return true;
    };
    for (const [id, spot, count] of FURNISH[rm.purpose]) {
      for (let n = 0; n < count && used < budget; n++) {
        let cands = free();
        if (spot === 'hearth') cands = cands.filter((i) => i % s.cols === 0 && Math.floor(i / s.cols) > 1);
        else if (spot === 'wall') cands = cands.filter((i) => wallSides(s, i).length >= 1);
        else if (spot === 'corner') cands = cands.filter((i) => wallSides(s, i).length >= 2);
        else cands = cands.filter((i) => wallSides(s, i).length === 0);
        if (!cands.length) {
          if (spot === 'center' || spot === 'hearth') break;
          cands = free();
        }
        if (!cands.length) break;
        // A few tries, so a blocked pick does not end the room.
        for (let t = 0; t < 6 && cands.length; t++) {
          const i = pick(r, cands);
          cands = cands.filter((x) => x !== i);
          if (id === 'hearth') {
            if (put(id, i)) {
              s.props[s.props.length - 1]!.wall = 'left';
              s.edges.add(`left:${i}`);
              break;
            }
            continue;
          }
          if (!put(id, i)) continue;
          // Chairs around a round table.
          if (id.startsWith('table-round')) {
            const row = Math.floor(i / s.cols);
            const col = i % s.cols;
            for (const [dr, dc, face] of [[0, -1, '+x'], [0, 1, '-x'], [1, 0, '-y']] as const) {
              const rr = row + dr;
              const cc = col + dc;
              const j = rr * s.cols + cc;
              if (cc < 0 || cc >= s.cols || rr >= s.rows || s.room[j] !== rm.idx || blocked.has(j) || s.keep.has(j) || used >= budget) continue;
              put('chair', j, { face });
            }
          }
          break;
        }
      }
    }
    // Lamps and pictures on the walls, unless the room is meant to be dark.
    const lamps = rm.plan.light === 'dark' || s.dark ? 0 : rm.plan.light === 'bright' ? 2 : 1;
    const wallCells = cells.filter((i) => {
      const w = wallSides(s, i);
      return (w.includes('top') || w.includes('left')) && s.floor[i] !== 's' && s.floor[i] !== 'h';
    });
    const deco = [...Array.from({ length: lamps }, () => 'lamp-wall'), ...(plan.wealth === 'poor' ? [] : ['painting']), ...(rm.purpose === 'common room' || rm.purpose === 'shop' || rm.purpose === 'kitchen' ? ['shelf-bottles'] : [])];
    for (const id of deco) {
      const options = wallCells.flatMap((i) => wallSides(s, i).filter((w): w is 'top' | 'left' => (w === 'top' || w === 'left') && !s.edges.has(`${w}:${i}`)).map((w) => ({ i, w })));
      if (!options.length) break;
      const o = pick(r, options);
      s.edges.add(`${o.w}:${o.i}`);
      s.props.push({ id, at: [Math.floor(o.i / s.cols), o.i % s.cols], wall: o.w });
    }
  }
}

const LEVEL_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

function emit(s: StoreyWork, building: string, plan: Plan, places: { id: string; name: string }[]): PlaceInput {
  const { rows, cols } = s;
  const stone = plan.style === 'stone' || s.dark;
  const wall = stone ? 'wall-stone' : 'wall-timber';
  const legend = { p: 'planks', f: 'flagstone', r: 'rug', s: 'stairs-wood', h: 'stair-hole' } as Record<string, string>;
  const floor: string[] = [];
  const heights: string[] = [];
  for (let r = 0; r < rows; r++) {
    let f = '';
    let h = '';
    for (let c = 0; c < cols; c++) {
      f += s.floor[r * cols + c]!;
      h += LEVEL_CHARS[s.level[r * cols + c]!]!;
    }
    floor.push(f);
    heights.push(h);
  }
  const windows = !s.dark;
  const top = Array.from({ length: cols }, (_, c) => (windows && !stone && c % 4 === 2 && s.floor[c] !== 's' ? 'wall-window' : wall));
  const left = Array.from({ length: rows }, (_, r) => (windows && !stone && r % 4 === 2 ? 'wall-window' : wall));
  // Walls between rooms are plastered timber in a timber house and stone in a stone one.
  const inner: { at: Cell; side: 'top' | 'left'; id: string }[] = [];
  for (let i = 0; i < rows * cols; i++) {
    if (s.wallTop[i]) inner.push({ at: [Math.floor(i / cols), i % cols], side: 'top', id: wall });
    if (s.wallLeft[i]) inner.push({ at: [Math.floor(i / cols), i % cols], side: 'left', id: wall });
  }
  const norm = (t: string) => t.toLowerCase().replace(/^the\s+/, '').trim();
  const rooms = s.rooms.map((rm) => {
    const runs: [number, number, number, number][] = [];
    for (let r = 0; r < rows; r++) {
      let c = 0;
      while (c < cols) {
        if (s.room[r * cols + c] !== rm.idx) {
          c++;
          continue;
        }
        const c0 = c;
        while (c < cols && s.room[r * cols + c] === rm.idx) c++;
        runs.push([r, c0, r, c - 1]);
      }
    }
    const match = places.find((p) => norm(p.name) === norm(rm.plan.name)) ?? places.find((p) => norm(p.name).includes(norm(rm.plan.name)) || norm(rm.plan.name).includes(norm(p.name)));
    return { id: rm.id, name: rm.plan.name, purpose: rm.purpose, rects: runs, placeId: match?.id ?? null };
  });
  const bright = s.rooms.some((x) => x.plan.light === 'bright');
  return {
    id: s.id,
    name: `${building}, ${s.name.toLowerCase()}`,
    pack: 'fantasy-iso',
    legend,
    floor,
    heights,
    stairs: s.stairs,
    walls: { top, left, inner },
    props: s.props,
    spawn: s.spawn,
    rooms,
    exits: s.exits,
    secrets: s.secrets,
    maxStep: 1,
    vibe: { ambient: s.dark ? '#3c3848' : bright ? '#8a7f9c' : '#6e6484', background: '#120e16' },
    actors: [],
  };
}
