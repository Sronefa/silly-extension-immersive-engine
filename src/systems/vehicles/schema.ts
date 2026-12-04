import { z } from 'zod';

export const Id = z.string().min(1).max(80);

export const VEHICLE_CLASSES = ['mount', 'cart', 'boat', 'ship'] as const;
export type VehicleClass = (typeof VEHICLE_CLASSES)[number];

export const VehicleSchema = z.object({
  id: Id,
  /** Type id in the pack (horse, mule, handcart, wagon, rowboat, river-barge, cog...). */
  type: z.string().min(1).max(40),
  cls: z.enum(VEHICLE_CLASSES),
  name: z.string().min(1).max(80),
  /** "player", an NPC id, or null (nobody's, or not known). */
  owner: z.string().max(80).nullable(),
  /** The deck as a place (ships, barges): its id in world.places. */
  placeId: Id.nullable(),
  /** The ship's business in the economy, when it is owned as property. */
  propertyId: Id.nullable(),
  /** Where it stands or lies at anchor on the map (km), while the player is not on it. */
  pos: z.object({ x: z.number(), y: z.number() }).nullable(),
  /** Mounts: 0 fresh .. 100 blown. */
  fatigue: z.number().min(0).max(100),
  /** Mounts: 0 calm .. 1 skittish (how easily it spooks). */
  nerves: z.number().min(0).max(1),
  /** 1 sound .. 0 wrecked. */
  condition: z.number().min(0).max(1),
  /** Boats and ships: course in degrees (0 north, 90 east), sail set (0 furled .. 1 full), anchored. */
  heading: z.number().min(0).max(360),
  sail: z.number().min(0).max(1),
  anchored: z.boolean(),
  /** The pace the rider asks for: still, walk, trot, gallop (mounts); slow, steady, fast (others). */
  gait: z.string().max(20),
  note: z.string().max(200),
});
export type Vehicle = z.infer<typeof VehicleSchema>;

export const VehiclesSchema = z.object({
  list: z.record(Id, VehicleSchema),
  /** The one the player rides, drives or is aboard. */
  riding: Id.nullable(),
  seq: z.number().int().nonnegative(),
});
export type Vehicles = z.infer<typeof VehiclesSchema>;

export function defaultVehicles(): Vehicles {
  return { list: {}, riding: null, seq: 0 };
}

/** Word classes for the story's words: a "mare" is a mount, a "cog" a ship. */
export function classOf(words: string): { cls: VehicleClass; type: string } {
  const w = words.toLowerCase();
  if (/\b(cog|ship|caravel|carrack|galley|galleon|sloop|brig|schooner|longship|knarr|frigate)\b/.test(w)) return { cls: 'ship', type: 'cog' };
  if (/\b(barge|keelboat|ferry)\b/.test(w)) return { cls: 'ship', type: 'river-barge' };
  if (/\b(boat|rowboat|skiff|canoe|dinghy|punt|raft)\b/.test(w)) return { cls: 'boat', type: 'rowboat' };
  if (/\b(wagon|carriage|coach|caravan)\b/.test(w)) return { cls: 'cart', type: 'wagon' };
  if (/\b(cart|handcart|wheelbarrow|sled|sledge)\b/.test(w)) return { cls: 'cart', type: 'handcart' };
  if (/\b(mule|donkey|ass)\b/.test(w)) return { cls: 'mount', type: 'mule' };
  if (/\b(pony)\b/.test(w)) return { cls: 'mount', type: 'pony' };
  return { cls: 'mount', type: 'horse' };
}
