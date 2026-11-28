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

export const placeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    pack: z.string(),
    /** One character per tile; the legend maps it to a floor tile id. `#` or space = nothing (void). */
    legend: z.record(z.string().length(1), z.string()),
    floor: z.array(z.string()).min(1),
    /** Height level per tile: 0-9 then a-z for 10-35. */
    heights: z.array(z.string()).min(1),
    /** Stair tiles: [row, col] and which neighbor is the lower end. */
    stairs: z.array(z.object({ at: cell, down: z.enum(['+x', '-x', '+y', '-y']) })).default([]),
    /** Back walls only (the front is cut away): along row 0 (one per column) and along column 0 (one per row). */
    walls: z.object({ top: z.array(z.string()), left: z.array(z.string()) }),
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
        }),
      )
      .default([]),
    spawn: cell,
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
      if (!/^[0-9a-z]*$/.test(row)) ctx.addIssue({ code: 'custom', message: `heights row ${r} has characters other than 0-9 and a-z` });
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
  for (const id of [...place.walls.top, ...place.walls.left]) {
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
  }
  return out;
}
