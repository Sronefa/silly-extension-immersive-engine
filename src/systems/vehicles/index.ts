import { z } from 'zod';
import type { Patch, PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import { playerRef } from '../time';
import type { Vehicle } from './schema';
import { classOf, Id, VehicleSchema } from './schema';

export * from './schema';

/**
 * Vehicles and mounts (G7, tracker side): horses and mules, carts and wagons, boats, barges and ships. Each one is
 * a thing in the world with a type (from the iso pack's vehicles.json), an owner, where it stands on the map when
 * nobody is on it, and its own state: a mount's fatigue and nerves, a ship's heading, sails and anchor. Ships and
 * barges are moving places: their decks are a place of kind "vehicle" that the player walks on while it sails.
 * Owning a ship as a business (crew, wages, morale) is the economy's property of kind "ship" (`propertyId`).
 */

const NewVehicle = VehicleSchema.partial().extend({ name: z.string().min(1).max(80), type: z.string().min(1).max(40) });

export const vehicleAdd: PatchDefinition<z.infer<typeof NewVehicle>> = {
  type: 'vehicle.add',
  payload: NewVehicle,
  apply: (d, p) => {
    d.vehicles.seq++;
    const id = p.id ?? `v${d.vehicles.seq}`;
    const k = classOf(`${p.type} ${p.name}`);
    d.vehicles.list[id] = {
      id,
      type: p.type,
      cls: p.cls ?? k.cls,
      name: p.name,
      owner: p.owner ?? null,
      placeId: p.placeId ?? null,
      propertyId: p.propertyId ?? null,
      pos: p.pos === undefined ? { x: d.geo.pos.x, y: d.geo.pos.y } : p.pos,
      fatigue: p.fatigue ?? 0,
      nerves: p.nerves ?? 0.35,
      condition: p.condition ?? 1,
      heading: p.heading ?? 0,
      sail: p.sail ?? 0,
      anchored: p.anchored ?? true,
      gait: p.gait ?? 'still',
      note: p.note ?? '',
    };
  },
};

export const vehicleUpdate: PatchDefinition<{ id: string; set: Partial<Omit<Vehicle, 'id'>> }> = {
  type: 'vehicle.update',
  payload: z.object({ id: Id, set: VehicleSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.vehicles.list[p.id] ? null : `No vehicle ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.vehicles.list[p.id]!, p.set);
  },
};

/** Get on (mount, climb onto the cart, step aboard): it goes where the player goes until they get off. */
export const vehicleBoard: PatchDefinition<{ id: string }> = {
  type: 'vehicle.board',
  payload: z.object({ id: Id }),
  validate: (w, p) => {
    const v = w.vehicles.list[p.id];
    if (!v) return `No vehicle ${p.id}`;
    if (v.condition <= 0.05) return `The ${v.name} is wrecked`;
    if (w.vehicles.riding && w.vehicles.riding !== p.id) return 'Already on another';
    return null;
  },
  apply: (d, p) => {
    d.vehicles.riding = p.id;
    d.vehicles.list[p.id]!.pos = null;
  },
};

/** Get off: it stays where it is (km on the map). */
export const vehicleLeave: PatchDefinition<{ id: string; pos?: { x: number; y: number } }> = {
  type: 'vehicle.leave',
  payload: z.object({ id: Id, pos: z.object({ x: z.number(), y: z.number() }).optional() }),
  validate: (w, p) => (w.vehicles.list[p.id] ? null : `No vehicle ${p.id}`),
  apply: (d, p) => {
    const v = d.vehicles.list[p.id]!;
    v.pos = p.pos ?? { x: d.geo.pos.x, y: d.geo.pos.y };
    v.gait = 'still';
    if (d.vehicles.riding === p.id) d.vehicles.riding = null;
  },
};

export const VEHICLE_PATCHES = [vehicleAdd, vehicleUpdate, vehicleBoard, vehicleLeave];

const FATIGUE_WORDS: [number, string][] = [
  [20, 'fresh'],
  [45, 'warm'],
  [70, 'tiring'],
  [88, 'winded'],
  [101, 'blown'],
];

export function fatigueWord(f: number): string {
  return FATIGUE_WORDS.find(([max]) => f < max)?.[1] ?? 'blown';
}

export function compassWord(deg: number): string {
  const names = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;
}

/** What the narrator is told: what the player rides or is aboard, and how it is going. */
export function vehicleLines(world: Readonly<World>): string[] {
  const id = world.vehicles.riding;
  const v = id ? world.vehicles.list[id] : null;
  const out: string[] = [];
  if (v) {
    const who = playerRef(world);
    if (v.cls === 'mount') out.push(`${who} is riding ${v.name} (${v.type}, ${fatigueWord(v.fatigue)}, ${v.gait === 'still' ? 'standing' : `at a ${v.gait}`}).`);
    else if (v.cls === 'cart') out.push(`${who} is on the ${v.name} (${v.type}${v.gait === 'still' ? ', standing' : ', rolling'}).`);
    else
      out.push(
        `${who} is aboard the ${v.name} (${v.type}): ${v.anchored ? 'at anchor' : v.sail > 0 ? `${v.sail >= 0.9 ? 'under full sail' : 'under reduced sail'}, heading ${compassWord(v.heading)}` : `drifting, heading ${compassWord(v.heading)}`}.`,
      );
  }
  const owned = Object.values(world.vehicles.list).filter((x) => x.owner === 'player' && x.id !== id);
  if (owned.length) out.push(`Owned: ${owned.map((x) => `${x.name} (${x.type})`).join(', ')}.`);
  return out;
}

const DeltaEntry = z.object({ name: z.string().min(1).max(80), kind: z.string().max(60), owned: z.boolean(), aboard: z.boolean() });

/** New mounts and vehicles from the story, and getting on or off them. */
function vehicleDelta(world: Readonly<World>, delta: Record<string, unknown>): Patch[] {
  const raw = delta.vehicles;
  if (!Array.isArray(raw)) return [];
  const out: Patch[] = [];
  let seq = world.vehicles.seq;
  for (const e of raw) {
    const parsed = DeltaEntry.safeParse(e);
    if (!parsed.success) continue;
    const { name, kind, owned, aboard } = parsed.data;
    const known = Object.values(world.vehicles.list).find((v) => v.name.toLowerCase() === name.toLowerCase());
    let id = known?.id;
    if (!known) {
      seq++;
      id = `v${seq}`;
      const k = classOf(`${kind} ${name}`);
      out.push({ type: 'vehicle.add', payload: { id, name, type: k.type, cls: k.cls, owner: owned ? 'player' : null } });
    } else if (owned && known.owner !== 'player') out.push({ type: 'vehicle.update', payload: { id, set: { owner: 'player' } } });
    if (aboard && world.vehicles.riding !== id) {
      if (world.vehicles.riding) out.push({ type: 'vehicle.leave', payload: { id: world.vehicles.riding } });
      out.push({ type: 'vehicle.board', payload: { id } });
    } else if (!aboard && world.vehicles.riding === id) out.push({ type: 'vehicle.leave', payload: { id } });
  }
  return out;
}

/** Vehicles and mounts (G7). */
export const vehiclesModule: TrackerModule = {
  id: 'vehicles',
  label: 'Mounts and vehicles',
  fields: [{ id: 'vehicles.riding', label: 'What you ride or are aboard', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  patches: VEHICLE_PATCHES,
  delta: {
    shape: { vehicles: z.array(DeltaEntry).nullable().optional() },
    instructions: ['vehicles: mounts, carts, boats or ships the player gets, boards or gets off this turn: { name, kind (horse, mule, cart, wagon, rowboat, barge, cog...), owned, aboard }; [] when none.'],
    after: (w, delta) => vehicleDelta(w, delta),
  },
  prompt: (world) => vehicleLines(world),
};
