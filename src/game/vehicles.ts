import { z } from 'zod';
import vehiclesJson from '../../packs/fantasy/iso/vehicles.json';
import { PX_PER_M, TILE_H, TILE_W } from './iso';
import type { Painted } from './paint/util';
import { isoBox, rgba, shade, surface } from './paint/util';

/**
 * G7: mounts and vehicles on the iso map, and ships as moving maps. Data comes from the pack's vehicles.json
 * (open and mod-friendly). Bodies are painted as placeholder boxes until real sprites exist (docs/ASSETS.md).
 */

const cellF = z.tuple([z.number(), z.number()]);

export const vehicleDefSchema = z.object({
  name: z.string(),
  cls: z.enum(['mount', 'cart', 'boat', 'ship']),
  on: z.enum(['land', 'water']),
  draftM: z.number().min(0).default(0),
  lengthM: z.number().positive(),
  widthM: z.number().positive(),
  heightM: z.number().positive(),
  /** Where the rider sits or the deck is, above the ground or the water. */
  seatM: z.number().min(0),
  riders: z.number().int().min(1),
  carryKg: z.number().min(0),
  /** Speeds in m/s by gait name, slowest first. */
  gaits: z.record(z.string(), z.number().positive()),
  /** Mounts: fatigue gained per minute at each gait (negative recovers). */
  tire: z.record(z.string(), z.number()).default({}),
  jumpM: z.number().min(0).default(0),
  /** Pushed by the player on foot (a handcart) rather than ridden. */
  pushed: z.boolean().default(false),
  /** Ships: top speed under full sail with a good wind (m/s), and the crew it needs. */
  sailMax: z.number().min(0).default(0),
  crew: z.number().int().min(0).default(0),
  color: z.string().default('#7a5a34'),
  deck: z
    .object({
      rows: z.number().int().min(2),
      cols: z.number().int().min(4),
      /** Columns at the bow (high col end) that taper to a point. */
      bow: z.number().int().min(0),
      /** [row, col] in deck tiles. */
      stations: z.record(z.string(), cellF),
      cargo: z.array(cellF).default([]),
    })
    .optional(),
});
export type VehicleDef = z.infer<typeof vehicleDefSchema>;

export const VEHICLE_DEFS: Record<string, VehicleDef> = z.record(z.string(), vehicleDefSchema).parse((vehiclesJson as { vehicles: unknown }).vehicles);

export function vehicleDef(type: string): VehicleDef {
  return VEHICLE_DEFS[type] ?? VEHICLE_DEFS.horse!;
}

/** The gait for a push of the stick (0..1), slowest to fastest; `slow` holds the walk. */
export function gaitFor(def: VehicleDef, push: number, slow: boolean, sprint: boolean): string | null {
  const names = Object.keys(def.gaits);
  if (push < 0.05) return null;
  if (slow) return names[0]!;
  if (sprint) return names[names.length - 1]!;
  return push < 0.55 ? names[0]! : names[Math.min(1, names.length - 1)]!;
}

/* ---------------- placeholder art ---------------- */

/**
 * A placeholder body: a box the size of the vehicle (mounts get legs, a neck and a head; boats a pointed hull),
 * along x (facing down-right) or along y (facing down-left). Mirroring covers the other two facings.
 */
export function paintVehicle(def: VehicleDef, alongX: boolean, sign = 1): Painted {
  const L = def.lengthM;
  const W = def.widthM;
  const span = (L + W) * (TILE_W / 2) + 24;
  const up = def.heightM * PX_PER_M + (L + W) * (TILE_H / 2) + 16;
  const { ctx, out } = surface(span * 2, up + (L + W) * (TILE_H / 2) + 20, span, up);
  const { ox, oy } = out;
  const c = def.color;
  const lx = alongX ? L : W;
  const ly = alongX ? W : L;
  // Shadow on the ground.
  ctx.fillStyle = rgba('#000000', 0.25);
  ctx.beginPath();
  ctx.ellipse(ox, oy, ((lx + ly) * TILE_W) / 4 + 4, ((lx + ly) * TILE_H) / 4 + 2, 0, 0, Math.PI * 2);
  ctx.fill();
  const fwd = (a: number, side: number): [number, number] => (alongX ? [a * sign, side] : [side, a * sign]);
  if (def.cls === 'mount') {
    const legH = def.heightM * 0.5;
    const bodyH = def.heightM * 0.28;
    for (const [a, s] of [
      [-L * 0.32, -W * 0.25],
      [-L * 0.32, W * 0.25],
      [L * 0.28, -W * 0.25],
      [L * 0.28, W * 0.25],
    ] as const) {
      const [x, y] = fwd(a, s);
      isoBox(ctx, ox, oy, x - 0.06, y - 0.06, 0.12, 0.12, 0, legH, { top: shade(c, -0.25) });
    }
    const [bx, by] = fwd(-L * 0.42, -W * 0.36);
    isoBox(ctx, ox, oy, bx, by, alongX ? L * 0.84 : W * 0.72, alongX ? W * 0.72 : L * 0.84, legH, bodyH, { top: c });
    // Neck and head toward the front.
    const [nx, ny] = fwd(sign > 0 ? L * 0.32 : L * 0.32 + 0.22, -0.1);
    isoBox(ctx, ox, oy, nx, ny, 0.22, 0.2, legH + bodyH * 0.6, def.heightM * 0.32, { top: shade(c, 0.05) });
    const [hx, hy] = fwd(sign > 0 ? L * 0.4 : L * 0.4 + 0.36, -0.09);
    isoBox(ctx, ox, oy, hx, hy, alongX ? 0.36 : 0.18, alongX ? 0.18 : 0.36, def.heightM * 0.78, 0.18, { top: shade(c, 0.1) });
    // Saddle.
    const [sx, sy] = fwd(-0.25, -W * 0.3);
    isoBox(ctx, ox, oy, sx, sy, alongX ? 0.5 : W * 0.6, alongX ? W * 0.6 : 0.5, legH + bodyH, 0.05, { top: '#3a2418' });
    return out;
  }
  if (def.cls === 'cart') {
    const deckZ = def.heightM * 0.45;
    isoBox(ctx, ox, oy, -lx / 2, -ly / 2, lx, ly, deckZ, def.heightM * 0.25, { top: c });
    // Wheels as dark discs on the near side.
    ctx.fillStyle = '#2a1a10';
    for (const a of [-L * 0.3, L * 0.3]) {
      const [x, y] = fwd(a, W / 2 + 0.02);
      const px = ox + ((x - y) * TILE_W) / 2;
      const py = oy + ((x + y) * TILE_H) / 2 - deckZ * 0.55 * PX_PER_M;
      ctx.beginPath();
      ctx.ellipse(px, py, 7, 11, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    return out;
  }
  // Boats and ships: a hull box with a lighter deck.
  isoBox(ctx, ox, oy, -lx / 2, -ly / 2, lx, ly, 0, def.heightM * 0.5, { top: shade(c, 0.25), left: c, right: shade(c, -0.25) });
  if (def.cls === 'ship') {
    const [mx, my] = fwd(0, 0);
    isoBox(ctx, ox, oy, mx - 0.1, my - 0.1, 0.2, 0.2, def.heightM * 0.5, def.heightM * 2.5, { top: '#5a3a22' });
  }
  return out;
}

/** A plain painted block for deck fittings and other placeholders (helm, mast, anchor, gangplank). */
export function paintBlock(p: Record<string, unknown>): Painted {
  const w = typeof p.w === 'number' ? p.w : 0.6;
  const d = typeof p.d === 'number' ? p.d : 0.6;
  const h = typeof p.h === 'number' ? p.h : 0.6;
  const color = typeof p.color === 'string' ? p.color : '#8a6a48';
  const span = (w + d) * (TILE_W / 2) + 12;
  const up = h * PX_PER_M + (w + d) * (TILE_H / 2) + 10;
  const { ctx, out } = surface(span * 2, up + 30, span, up);
  isoBox(ctx, out.ox, out.oy, -w / 2, -d / 2, w, d, 0, h, { top: color });
  return out;
}

/* ---------------- ships: the deck as a moving place ---------------- */

/** Water around the hull, in tiles, so the sea shows on every side. */
const MARGIN = 3;

/**
 * The deck and the hold of a ship or barge as places (the same format as a building's storeys). The deck is
 * planks shaped like a hull, the sea around it, and the stations: helm, mast, anchor, gangplank, a hatch down.
 */
export function deckPlaces(def: VehicleDef, placeId: string, name: string): { deck: unknown; hold: unknown } {
  const d = def.deck!;
  const rows = d.rows + MARGIN * 2;
  const cols = d.cols + MARGIN * 2;
  const floor: string[] = [];
  const heights: string[] = [];
  const onDeck = (r: number, c: number) => {
    const dr = r - MARGIN;
    const dc = c - MARGIN;
    if (dr < 0 || dc < 0 || dr >= d.rows || dc >= d.cols) return false;
    const fromBow = d.cols - 1 - dc;
    if (fromBow < d.bow) {
      // Taper: the bow narrows to a point.
      const keep = ((fromBow + 1) / (d.bow + 1)) * d.rows;
      const mid = (d.rows - 1) / 2;
      return Math.abs(dr - mid) <= keep / 2;
    }
    return true;
  };
  for (let r = 0; r < rows; r++) {
    let row = '';
    for (let c = 0; c < cols; c++) row += onDeck(r, c) ? 'p' : 'W';
    floor.push(row);
    heights.push('0'.repeat(cols));
  }
  const at = (rc: [number, number]): [number, number] => [Math.floor(rc[0]) + MARGIN, Math.floor(rc[1]) + MARGIN];
  const props: unknown[] = [];
  const st = d.stations;
  const station = (key: string, id: string) => {
    if (st[key]) props.push({ id, at: at(st[key]!) });
  };
  station('helm', 'helm');
  station('mast', 'mast');
  station('anchor', 'anchor');
  station('gangplank', 'gangplank');
  const hatchIndex = props.length;
  station('hatch', 'trapdoor');
  for (const cg of d.cargo) props.push({ id: (cg[0] + cg[1]) % 2 ? 'barrel' : 'crate', at: at(cg) });
  const hatch = st.hatch ? at(st.hatch) : null;
  const spawnTile: [number, number] = st.gangplank ? at(st.gangplank) : [MARGIN + 1, MARGIN + 2];
  // Spawn one tile in from the gangplank, on the deck.
  const spawn: [number, number] = [spawnTile[1] + 0.5, Math.max(MARGIN, spawnTile[0] - 1) + 0.5];
  const deck = {
    id: placeId,
    name,
    pack: 'fantasy-iso',
    legend: { p: 'planks', W: 'water-deep' },
    floor,
    heights,
    stairs: [],
    walls: { top: new Array(cols).fill('-'), left: new Array(rows).fill('-'), inner: [] },
    props,
    spawn,
    rooms: [],
    exits: hatch ? [{ at: hatch, to: `${placeId}~hold`, arrive: [d.cols / 2 + 0.5, d.rows / 2 + 0.5], label: 'below deck', via: hatchIndex }] : [],
    secrets: [],
    maxStep: 1,
    vibe: { ambient: '#c8d4e0', background: '#0e1a24' },
    actors: [],
  };
  // The hold: the hull's inside, crates and barrels, a ladder back up.
  const hFloor: string[] = [];
  const hHeights: string[] = [];
  for (let r = 0; r < d.rows; r++) {
    hFloor.push('p'.repeat(d.cols));
    hHeights.push('0'.repeat(d.cols));
  }
  const hProps: unknown[] = [];
  for (let c = 1; c < d.cols - 1; c += 2) {
    hProps.push({ id: c % 4 === 1 ? 'barrel' : 'crate', at: [0, c] });
    if (d.rows > 3) hProps.push({ id: c % 4 === 1 ? 'crate' : 'barrel', at: [d.rows - 1, c] });
  }
  const up: [number, number] = [Math.floor(d.rows / 2), Math.floor(d.cols / 2)];
  const hold = {
    id: `${placeId}~hold`,
    name: `${name}, the hold`,
    pack: 'fantasy-iso',
    legend: { p: 'planks-dark' },
    floor: hFloor,
    heights: hHeights,
    stairs: [],
    walls: { top: new Array(d.cols).fill('wall-timber'), left: new Array(d.rows).fill('wall-timber'), inner: [] },
    props: hProps,
    spawn: [up[1] + 0.5, up[0] + 0.5],
    rooms: [],
    exits: [{ at: up, to: placeId, arrive: hatch ? [hatch[1] + 0.5, hatch[0] + 1.5] : null, label: 'up on deck' }],
    secrets: [],
    maxStep: 1,
    vibe: { ambient: '#6a5a48', background: '#0a0806' },
    actors: [],
  };
  return { deck, hold };
}

/* ---------------- sailing ---------------- */

export interface Wind {
  /** 0 still, 1 breeze, 2 wind, 3 gale. */
  strength: number;
  /** Where it blows from, degrees (270 = from the west). */
  fromDeg: number;
}

/** The smallest angle between two compass bearings. */
export function angleBetween(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

/**
 * Speed through the water (m/s) for a sailing ship: sail set, the point of sail (running before the wind, a
 * reach across it, close-hauled, or into it where nothing moves), and the wind's strength. Oars or poles move
 * a barge slowly when the sail is down; an anchored ship does not move.
 */
export function sailSpeed(def: VehicleDef, s: { heading: number; sail: number; anchored: boolean }, wind: Wind): number {
  if (s.anchored) return 0;
  const windTo = (wind.fromDeg + 180) % 360;
  const off = angleBetween(s.heading, windTo);
  const point = off <= 50 ? 0.8 : off <= 120 ? 1 : off <= 140 ? 0.55 : off <= 155 ? 0.2 : 0.02;
  const force = [0.12, 0.55, 0.9, 1.1][Math.max(0, Math.min(3, Math.round(wind.strength)))]!;
  const sail = def.sailMax * s.sail * point * force;
  const oars = s.sail < 0.05 && def.crew > 0 ? (Object.values(def.gaits)[0] ?? 0) * 0.6 : 0;
  return Math.max(sail, oars);
}

export function pointOfSail(heading: number, wind: Wind): string {
  const off = angleBetween(heading, (wind.fromDeg + 180) % 360);
  if (off <= 50) return 'running before the wind';
  if (off <= 120) return 'on a reach';
  if (off <= 155) return 'close-hauled';
  return 'into the wind';
}

/** Ship speed in words (knots: 1 m/s is about 2 knots). */
export function speedWords(ms: number): string {
  const kn = ms * 1.944;
  if (kn < 0.3) return 'not moving';
  if (kn < 2) return 'barely making way';
  return `about ${Math.round(kn)} knots`;
}

/** Compass headings for the helm, as screen chips. */
export const HEADINGS: { deg: number; label: string }[] = [
  { deg: 0, label: 'N' },
  { deg: 45, label: 'NE' },
  { deg: 90, label: 'E' },
  { deg: 135, label: 'SE' },
  { deg: 180, label: 'S' },
  { deg: 225, label: 'SW' },
  { deg: 270, label: 'W' },
  { deg: 315, label: 'NW' },
];

/** A compass heading as a step on the map in meters (x east, y south: the map's row grows southward). */
export function headingStep(deg: number, meters: number): { dx: number; dy: number } {
  const a = (deg * Math.PI) / 180;
  return { dx: Math.sin(a) * meters, dy: -Math.cos(a) * meters };
}
