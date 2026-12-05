import { z } from 'zod';
import { POSES, actorLookSchema } from './chibi/spec';

/**
 * Iso asset packs: open, mod-friendly data. A pack lists tiles (floors, walls) and props, each with
 * material data that the game systems read (height, weight, sound, verbs, light) and its art. Art is
 * either a built-in painter with parameters (the painted vector look, drawn in code) or an image file
 * from the pack folder. Places (hand-made or later from the map agent) are separate files that use a
 * pack's ids.
 */

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a color like #a0522d');

/** Art for a tile or prop: a painter from game/paint (with its parameters), or an image. */
export const artSchema = z.union([
  z.object({ paint: z.string().min(1), params: z.record(z.string(), z.unknown()).default({}) }),
  z.object({
    src: z.string().min(1),
    /** Where the ground point sits in the image, as fractions of its size (default bottom center). */
    anchor: z.tuple([z.number(), z.number()]).default([0.5, 1]),
    /** Image pixels per world pixel (2 for images painted at double size). */
    scale: z.number().positive().default(2),
  }),
]);
export type Art = z.infer<typeof artSchema>;

export const lightSchema = z.object({
  /** Reach in meters. */
  radius: z.number().positive(),
  color,
  intensity: z.number().min(0).max(2).default(1),
  /** 0 = steady, 1 = a wild fire. */
  flicker: z.number().min(0).max(1).default(0),
  /** Height of the flame above the ground, in meters. */
  heightM: z.number().default(1),
});
export type LightDef = z.infer<typeof lightSchema>;

/** Material data that every tile and prop carries (round 8 of the iso brainstorm). */
const material = {
  material: z.string().min(1),
  /** What walking on it or knocking it sounds like (for later sound and stealth systems). */
  sound: z.string().optional(),
  verbs: z.array(z.string()).default([]),
};

export const tileSchema = z.object({
  kind: z.enum(['floor', 'wall']),
  ...material,
  art: artSchema,
  /** Side faces of raised floor tiles (blocks), when they differ from the top. */
  sideArt: artSchema.optional(),
  /** Floors: can people walk on it. */
  walk: z.boolean().default(true),
  /** Walls: height in meters. */
  heightM: z.number().positive().optional(),
});
export type TileDef = z.infer<typeof tileSchema>;

export const propSchema = z.object({
  ...material,
  name: z.string().min(1),
  art: artSchema,
  /** Does it block walking on its tile. */
  block: z.boolean().default(true),
  heightM: z.number().min(0),
  weightKg: z.number().min(0).optional(),
  /** Seat height in meters: people can sit on it. */
  seatM: z.number().min(0).optional(),
  /** Free height under it (a table): small people walk under it, others crawl under to hide. */
  clearM: z.number().min(0).default(0),
  /** Its top can be climbed onto and stood on. */
  climb: z.boolean().default(false),
  /** Fade it when it hides the player (tall things in front). */
  fade: z.boolean().default(false),
  light: lightSchema.optional(),
  /** Painted on a back wall instead of standing on the floor. */
  onWall: z.boolean().default(false),
});
export type PropDef = z.infer<typeof propSchema>;

export const packSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  version: z.number().int().positive(),
  tiles: z.record(z.string(), tileSchema),
  props: z.record(z.string(), propSchema),
});
export type Pack = z.infer<typeof packSchema>;

const cell = z.tuple([z.number(), z.number()]);

export const actorSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** How they look, in the character creator's words (see chibi/spec.ts). */
  look: actorLookSchema.prefault({}),
  /** stand, sit, kneel or lie. */
  pose: z.enum(POSES).default('stand'),
  /** Ground position [x, y] in meters. */
  at: cell,
  heightM: z.number().min(0.05).max(10).default(1.7),
  /** stand: idle in place; routine: walk the waypoints; follow: keep near the player. */
  behavior: z.enum(['stand', 'routine', 'follow']).default('stand'),
  route: z.array(cell).default([]),
  /** Seconds to wait at each waypoint. */
  wait: z.number().min(0).default(4),
});
export type ActorDef = z.infer<typeof actorSchema>;

/** A building's outside (G5+ outdoors): where it stands and how it is built. Painted by game/paint/building.ts. */
export const buildingSchema = z.object({
  /** Top-left footprint tile [row, col] and size [rows, cols] (rows run along y, cols along x). */
  at: cell,
  size: cell,
  /** Ground level of its floor (levels). */
  base: z.number().int(),
  /** Lowest ground around its visible (south and east) sides, for the foundation (levels). */
  low: z.number().int().default(0),
  storeys: z.number().int().min(1).max(4).default(1),
  /** gable-x: ridge along x; gable-y: ridge along y; hip; flat (with a parapet); dome. */
  roof: z.enum(['gable-x', 'gable-y', 'hip', 'flat']).default('gable-x'),
  /** thatch, slate, tile (clay), shingle (wood), stone, turf, flat. */
  roofMat: z.string().default('thatch'),
  /** timber (half-timbered plaster), stone, brick, log, adobe, plaster. */
  walls: z.string().default('timber'),
  /** What it is used for (home, tavern, smithy, bakery, shop, temple, stable, farm, workshop, warehouse). */
  use: z.string().default('home'),
  /** The street door: which face it is in and where along it (meters from the face's west / north end). */
  door: z.object({ side: z.enum(['+y', '+x']), u: z.number() }).nullable().default(null),
  seed: z.number().int().default(0),
});
export type BuildingDef = z.infer<typeof buildingSchema>;

export const placeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    pack: z.string(),
    /** One character per tile; the legend maps it to a floor tile id. `#` or space = nothing (void). */
    legend: z.record(z.string().length(1), z.string()),
    floor: z.array(z.string()).min(1),
    /** Height level per tile: 0-9, then a-z for 10-35, then A-Z for 36-61. */
    heights: z.array(z.string()).min(1),
    /**
     * Sloped ground (outdoors): per tile one hex digit of corners raised one level above the tile's own level:
     * 1 = north corner (x, y), 2 = east (x + 1, y), 4 = south (x + 1, y + 1), 8 = west (x, y + 1). 0 is flat.
     */
    slopes: z.array(z.string()).optional(),
    /** Whole buildings seen from outside (outdoors), drawn as one painting over their footprint tiles. */
    buildings: z.array(buildingSchema).default([]),
    /** Stair tiles: [row, col] and which neighbor is the lower end. */
    stairs: z.array(z.object({ at: cell, down: z.enum(['+x', '-x', '+y', '-y']) })).default([]),
    /** Back walls (the front is cut away): along row 0 (one per column) and along column 0 (one per row). */
    walls: z.object({
      top: z.array(z.string()),
      left: z.array(z.string()),
      /** Walls between rooms, on a tile's north edge ('top') or west edge ('left'). Doors in them are wall props. */
      inner: z.array(z.object({ at: cell, side: z.enum(['top', 'left']), id: z.string() })).default([]),
    }),
    props: z
      .array(
        z.object({
          id: z.string(),
          /** [row, col] of the tile it stands on. */
          at: cell,
          /** Fine offset from the tile center in meters [x, y] (things are not snapped). */
          offset: cell.default([0, 0]),
          /** Mirror the art. */
          flip: z.boolean().default(false),
          /** For wall props: which back wall. */
          wall: z.enum(['top', 'left']).optional(),
          /** Overrides for the art's painter parameters (a railing's side, a table's axis). */
          params: z.record(z.string(), z.unknown()).default({}),
          /** A secret (hidden door, trapdoor, stash): unseen and inert until found. The id is the secret's. */
          secret: z.string().optional(),
          /** Doors and chests that need a key or a lockpick. */
          locked: z.boolean().default(false),
        }),
      )
      .default([]),
    spawn: cell,
    /** Rooms, for line of sight (a room you can't see into stays dark) and for the tracker's places. */
    rooms: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          purpose: z.string().default(''),
          /** Rectangles [row0, col0, row1, col1], inclusive. */
          rects: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).min(1),
          /** The tracker place this room is, when it has one. */
          placeId: z.string().nullable().default(null),
        }),
      )
      .default([]),
    /**
     * Ways to another storey of the same building (stairs, a trapdoor) or outside. Standing on the tile
     * takes you there; `via` names a prop (a trapdoor) that must be open first.
     */
    exits: z
      .array(
        z.object({
          at: cell,
          /** Place id of the storey it leads to, or null for outside. */
          to: z.string().nullable(),
          /** Where you arrive there, [x, y] in meters. */
          arrive: cell.nullable().default(null),
          label: z.string(),
          via: z.number().int().optional(),
        }),
      )
      .default([]),
    /** Hidden things and how hard they are to find (a check's difficulty). */
    secrets: z
      .array(
        z.object({
          id: z.string(),
          kind: z.enum(['door', 'trapdoor', 'stash', 'peephole', 'passage']),
          /** Tile it is on or next to. */
          at: cell,
          note: z.string().default(''),
          difficulty: z.enum(['easy', 'normal', 'hard', 'extreme']).default('normal'),
          /** What lies in a stash, in words. */
          holds: z.string().default(''),
        }),
      )
      .default([]),
    /** Highest step people can walk up, in levels. */
    maxStep: z.number().int().min(0).default(1),
    vibe: z.object({
      /** Darkness of the room's ambient light (multiplied over the scene). */
      ambient: color,
      background: color,
    }),
    actors: z.array(actorSchema).default([]),
  })
  .superRefine((p, ctx) => {
    const rows = p.floor.length;
    const cols = p.floor[0]!.length;
    if (p.heights.length !== rows) ctx.addIssue({ code: 'custom', message: `heights has ${p.heights.length} rows, floor has ${rows}` });
    p.floor.forEach((row, r) => {
      if (row.length !== cols) ctx.addIssue({ code: 'custom', message: `floor row ${r} has ${row.length} tiles, expected ${cols}` });
      for (const ch of row) if (ch !== '#' && ch !== ' ' && !(ch in p.legend)) ctx.addIssue({ code: 'custom', message: `floor row ${r}: '${ch}' is not in the legend` });
    });
    p.heights.forEach((row, r) => {
      if (row.length !== cols) ctx.addIssue({ code: 'custom', message: `heights row ${r} has ${row.length} levels, expected ${cols}` });
      if (!/^[0-9a-zA-Z]*$/.test(row)) ctx.addIssue({ code: 'custom', message: `heights row ${r} has characters other than 0-9, a-z and A-Z` });
    });
    if (p.walls.top.length !== cols) ctx.addIssue({ code: 'custom', message: `walls.top needs ${cols} entries` });
    if (p.walls.left.length !== rows) ctx.addIssue({ code: 'custom', message: `walls.left needs ${rows} entries` });
  });
export type PlaceDef = z.infer<typeof placeSchema>;

export function parsePack(data: unknown): Pack {
  return packSchema.parse(data);
}

/** Parse a place and check every id it uses exists in its pack. Throws with all problems listed. */
export function parsePlace(data: unknown, pack: Pack): PlaceDef {
  const place = placeSchema.parse(data);
  const problems = placeProblems(place, pack);
  if (problems.length) throw new Error(`Place ${place.id}: ${problems.join('; ')}`);
  return place;
}

export function placeProblems(place: PlaceDef, pack: Pack): string[] {
  const out: string[] = [];
  if (place.pack !== pack.id) out.push(`uses pack ${place.pack}, not ${pack.id}`);
  for (const [ch, id] of Object.entries(place.legend)) {
    const t = pack.tiles[id];
    if (!t) out.push(`legend '${ch}': no tile ${id}`);
    else if (t.kind !== 'floor') out.push(`legend '${ch}': ${id} is not a floor`);
  }
  for (const id of [...place.walls.top, ...place.walls.left, ...place.walls.inner.map((w) => w.id)]) {
    if (id === '-') continue;
    const t = pack.tiles[id];
    if (!t) out.push(`wall: no tile ${id}`);
    else if (t.kind !== 'wall') out.push(`wall: ${id} is not a wall`);
  }
  const rows = place.floor.length;
  const cols = place.floor[0]?.length ?? 0;
  for (const p of place.props) {
    const def = pack.props[p.id];
    if (!def) out.push(`no prop ${p.id}`);
    const [r, c] = p.at;
    if (r < 0 || c < 0 || r >= rows || c >= cols) out.push(`prop ${p.id} at [${r}, ${c}] is outside the place`);
    if (def?.onWall && !p.wall) out.push(`wall prop ${p.id} at [${r}, ${c}] needs "wall"`);
    if (p.secret && !place.secrets.some((s) => s.id === p.secret)) out.push(`prop ${p.id} at [${r}, ${c}]: no secret ${p.secret}`);
  }
  for (const w of place.walls.inner) {
    const [r, c] = w.at;
    if (r < 0 || c < 0 || r >= rows || c >= cols) out.push(`inner wall at [${r}, ${c}] is outside the place`);
  }
  for (const e of place.exits) {
    const [r, c] = e.at;
    if (r < 0 || c < 0 || r >= rows || c >= cols) out.push(`exit "${e.label}" at [${r}, ${c}] is outside the place`);
    if (e.via !== undefined && !place.props[e.via]) out.push(`exit "${e.label}": no prop ${e.via}`);
  }
  return out;
}
