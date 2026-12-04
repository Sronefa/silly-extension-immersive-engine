import { z } from 'zod';
import microJson from '../../packs/fantasy/iso/micro.json';
import type { Pack, PropDef } from './pack';

/**
 * Micro maps (G8): the small world a tiny person explores. Ordinary furniture opens onto a finer place, built on
 * demand from the pack's micro.json and the same every time (the seed is the place and the furniture), with what
 * was moved there saved like any storey. A micro place is drawn at the player's own scale: one tile is `unitM`
 * real meters, chosen so the player stands about as tall as an ordinary person does on an ordinary map, and the
 * things in it are their real size divided by the unit (a 9 cm cup is a 1.8 m tower to a 10 cm person).
 */

const thingSchema = z.object({
  name: z.string().min(1),
  w: z.number().positive(),
  d: z.number().positive(),
  h: z.number().min(0),
  color: z.string(),
  block: z.boolean().default(true),
  climb: z.boolean().default(false),
  verbs: z.array(z.string()).default([]),
  light: z.object({ radius: z.number().positive(), color: z.string(), flicker: z.number().default(0), heightM: z.number().default(0.1) }).optional(),
});

const microPlaceSchema = z.object({
  name: z.string(),
  w: z.number().positive(),
  d: z.number().positive(),
  floor: z.string(),
  walls: z.boolean(),
  exit: z.string(),
  dark: z.boolean().default(false),
  things: z.array(z.string()),
  leads: z.string().optional(),
});

const microSchema = z.object({
  places: z.record(z.string(), microPlaceSchema),
  furniture: z.record(z.string(), z.string()),
  things: z.record(z.string(), thingSchema),
});

export const MICRO = microSchema.parse(microJson);
export type MicroThing = z.infer<typeof thingSchema>;

/** Below this real height (m) a person is small enough for the micro world. */
export const TINY_M = 0.4;
/** Tile sizes a micro map may use, in real meters. */
export const MICRO_UNITS = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2];
/** The most tiles a micro map is across (a very small person sees one corner of the table). */
const MAX_TILES = 40;

/** The tile size (real meters) that makes a body of this height look about ordinary on screen. */
export function microUnit(heightM: number): number {
  let best = MICRO_UNITS[0]!;
  for (const u of MICRO_UNITS) if (Math.abs(Math.log(heightM / u / 1.7)) < Math.abs(Math.log(heightM / best / 1.7))) best = u;
  return best;
}

/** Which micro place a piece of furniture opens onto, or null. */
export function microKindOf(propId: string): string | null {
  return MICRO.furniture[propId] ?? null;
}

/** The words on the ring for going into it. */
export function microVerb(kind: string): string {
  return kind === 'tabletop' ? 'Climb up' : kind === 'drawer' ? 'Slip inside' : kind === 'underbed' ? 'Crawl under' : 'Go in';
}

/** The pack with the micro things added at this scale: `micro-<id>` to see, `micro-<id>~solid` for the rest of its tiles. */
export function microPack(pack: Pack, unitM: number): Pack {
  const props: Record<string, PropDef> = { ...pack.props };
  for (const [id, t] of Object.entries(MICRO.things)) {
    const [fw, fd] = footprint(t, unitM);
    const h = t.h / unitM;
    const base: PropDef = {
      name: t.name,
      material: 'thing',
      verbs: t.verbs,
      block: t.block,
      heightM: h,
      clearM: 0,
      climb: t.climb,
      fade: h > 2.4,
      onWall: false,
      art: { paint: 'block', params: { w: Math.max(0.08, Math.min(fw, t.w / unitM)), d: Math.max(0.08, Math.min(fd, t.d / unitM)), h: Math.max(0.01, h), color: t.color } },
      ...(t.light ? { light: { radius: t.light.radius / unitM, color: t.light.color, intensity: 1, flicker: t.light.flicker, heightM: t.light.heightM / unitM } } : {}),
    };
    props[`micro-${id}`] = base;
    props[`micro-${id}~solid`] = { ...base, verbs: [], light: undefined, art: { paint: 'none', params: {} } };
  }
  props['micro-way'] = { name: 'the way out', material: 'wood', verbs: [], block: false, heightM: 0.02, clearM: 0, climb: false, fade: false, onWall: false, art: { paint: 'block', params: { w: 0.9, d: 0.9, h: 0.02, color: '#2a1a10' } } };
  return { ...pack, props };
}

/** Tiles a thing covers at this scale, [across, deep], 1 to 6. */
function footprint(t: MicroThing, unitM: number): [number, number] {
  const f = (m: number) => Math.max(1, Math.min(6, Math.round(m / unitM)));
  return [f(t.w), f(t.d)];
}

function seeded(text: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  let s = h >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MicroParent {
  /** The storey or window it is in, and the furniture (prop index and tile). */
  placeId: string;
  index: number;
  at: [number, number];
}

/** The id a micro place has: one per piece of furniture. */
export function microId(parent: MicroParent, kind: string): string {
  return kind === 'mousehole' ? `${parent.placeId}~micro~${parent.index}~hole` : `${parent.placeId}~micro~${parent.index}`;
}

/**
 * The micro places behind a piece of furniture, in the storey format: the first is where you arrive, the rest
 * are reached from it (under the bed leads on into a mouse hole). The same parent always gives the same places.
 */
export function microPlaces(kind: string, parent: MicroParent, unitM: number): unknown[] {
  const out: unknown[] = [];
  const first = buildMicro(kind, parent, unitM, null);
  out.push(first.def);
  const spec = MICRO.places[kind];
  if (spec?.leads && MICRO.places[spec.leads]) {
    const next = buildMicro(spec.leads, parent, unitM, { id: microId(parent, kind), at: first.lead! });
    out.push(next.def);
    // The way on from the first place.
    const def = first.def as { exits: unknown[] };
    def.exits.push({ at: first.lead!, to: microId(parent, spec.leads), arrive: next.arrive, label: MICRO.places[spec.leads]!.name });
  }
  return out;
}

function buildMicro(kind: string, parent: MicroParent, unitM: number, back: { id: string; at: [number, number] } | null): { def: unknown; lead: [number, number] | null; arrive: [number, number] } {
  const spec = MICRO.places[kind];
  if (!spec) throw new Error(`No micro place ${kind}`);
  const rnd = seeded(`${parent.placeId}:${parent.index}:${kind}`);
  const inCols = Math.max(4, Math.min(MAX_TILES, Math.round(spec.w / unitM)));
  const inRows = Math.max(3, Math.min(MAX_TILES, Math.round(spec.d / unitM)));
  // A table top floats over the room below: void around it. Walled places fill their grid.
  const m = spec.walls ? 0 : 2;
  const rows = inRows + m * 2;
  const cols = inCols + m * 2;
  const floor: string[] = [];
  const heights: string[] = [];
  for (let r = 0; r < rows; r++) {
    let row = '';
    for (let c = 0; c < cols; c++) row += r >= m && r < m + inRows && c >= m && c < m + inCols ? 'f' : '#';
    floor.push(row);
    heights.push('0'.repeat(cols));
  }
  const used = new Set<number>();
  const take = (r: number, c: number) => used.add(r * cols + c);
  // The way out: a leg at the near corner, or the opening at the front.
  const exitAt: [number, number] = spec.walls ? [m + inRows - 1, m + Math.floor(inCols / 2)] : [m + inRows - 1, m];
  const spawn: [number, number] = [exitAt[1] + 0.5, Math.max(m, exitAt[0] - 1) + 0.5];
  const props: unknown[] = [{ id: 'micro-way', at: exitAt }];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) take(exitAt[0] + dr, exitAt[1] + dc);
  take(Math.floor(spawn[1]), Math.floor(spawn[0]));
  // The way on (a mouse hole in the back wall).
  let lead: [number, number] | null = null;
  if (spec.leads) {
    lead = [m, m + Math.floor(rnd() * Math.max(1, inCols - 2)) + 1];
    props.push({ id: 'micro-way', at: lead });
    for (let dr = 0; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) take(lead[0] + dr, lead[1] + dc);
  }
  for (const thingId of spec.things) {
    const t = MICRO.things[thingId];
    if (!t) continue;
    const [fw, fd] = footprint(t, unitM);
    for (let tries = 0; tries < 30; tries++) {
      const r = m + Math.floor(rnd() * Math.max(1, inRows - fd + 1));
      const c = m + Math.floor(rnd() * Math.max(1, inCols - fw + 1));
      let free = true;
      for (let dr = 0; dr < fd && free; dr++) for (let dc = 0; dc < fw && free; dc++) if (used.has((r + dr) * cols + c + dc) || r + dr >= m + inRows || c + dc >= m + inCols) free = false;
      if (!free) continue;
      props.push({ id: `micro-${thingId}`, at: [r, c], offset: [(fw - 1) / 2, (fd - 1) / 2] });
      for (let dr = 0; dr < fd; dr++)
        for (let dc = 0; dc < fw; dc++) {
          take(r + dr, c + dc);
          if ((dr || dc) && t.block) props.push({ id: `micro-${thingId}~solid`, at: [r + dr, c + dc] });
        }
      break;
    }
  }
  const id = back ? microId(parent, kind) : microId(parent, kind);
  const toParent = back ? back.id : parent.placeId;
  const arrive: [number, number] = back ? [back.at[1] + 0.5, back.at[0] + 1.5] : [parent.at[1] + 0.5, parent.at[0] + 1.5];
  const wall = spec.walls ? (kind === 'mousehole' ? 'wall-stone' : 'wall-timber') : '-';
  const ambient = spec.dark ? (kind === 'mousehole' ? '#3a3028' : '#5a5048') : spec.walls ? '#8a7a64' : '#d8c8a8';
  const def = {
    id,
    name: spec.name,
    pack: 'fantasy-iso',
    legend: { f: spec.floor },
    floor,
    heights,
    stairs: [],
    walls: { top: new Array(cols).fill(wall), left: new Array(rows).fill(wall), inner: [] },
    props,
    spawn,
    rooms: [],
    exits: [{ at: exitAt, to: toParent, arrive, label: spec.exit }],
    secrets: [],
    maxStep: 1,
    vibe: { ambient, background: '#0a0806' },
    actors: [],
  };
  return { def, lead, arrive: [exitAt[1] + 0.5, exitAt[0] - 0.5] };
}
