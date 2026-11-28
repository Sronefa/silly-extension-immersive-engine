import { z } from 'zod';

/**
 * Items live in real places: a hand, worn on the body, inside a container (at a grid cell), lying at a
 * place, or with a person. Clothing is per garment, layered per body slot; restraints are worn items.
 */

/** Body slots a garment can cover. belt, hip and back carry things (pouches, scabbards, packs). */
export const SLOTS = [
  'head', 'eyes', 'mouth', 'neck', 'shoulders', 'chest', 'torso', 'arms', 'wrists', 'hands',
  'waist', 'belt', 'hip', 'back', 'hips', 'legs', 'ankles', 'feet',
] as const;
export type Slot = (typeof SLOTS)[number];

/** Inner to outer. Restraints sit on their own layer and never block clothing. */
export const LAYERS = ['under', 'base', 'mid', 'outer', 'over', 'restraint'] as const;
export type Layer = (typeof LAYERS)[number];

/** How many items one slot holds on one layer (several pouches hang from one belt). */
export const SLOT_CAPACITY: Partial<Record<Slot, number>> = { belt: 4, hip: 2 };

export const RESTRAINT_KINDS = ['wrists-behind', 'wrists-front', 'ankles', 'gag', 'blindfold', 'collar'] as const;
export type RestraintKind = (typeof RESTRAINT_KINDS)[number];

export const RESTRAINT_SLOT: Record<RestraintKind, Slot> = {
  'wrists-behind': 'wrists',
  'wrists-front': 'wrists',
  ankles: 'ankles',
  gag: 'mouth',
  blindfold: 'eyes',
  collar: 'neck',
};

export const ITEM_KINDS = ['garment', 'container', 'weapon', 'tool', 'food', 'drink', 'restraint', 'valuable', 'misc'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

const Id = z.string().min(1).max(80);

export const LocationSchema = z.discriminatedUnion('at', [
  z.object({ at: z.literal('hand'), hand: z.enum(['left', 'right', 'both']) }),
  z.object({ at: z.literal('worn') }),
  z.object({
    at: z.literal('in'),
    containerId: Id,
    /** Grid cell of the top-left corner; null in weight-only containers. */
    x: z.number().int().min(0).nullable(),
    y: z.number().int().min(0).nullable(),
    rotated: z.boolean(),
  }),
  z.object({ at: z.literal('place'), placeId: Id.nullable() }),
  z.object({ at: z.literal('npc'), npcId: Id }),
]);
export type ItemLocation = z.infer<typeof LocationSchema>;

export const GarmentSchema = z.object({
  slots: z.array(z.enum(SLOTS)).min(1).max(6),
  layer: z.enum(LAYERS),
  /** Insulation, clo-like. */
  warmth: z.number().min(0).max(5),
  /** Body height it is cut for, cm. It fits about 85% to 115% of that. */
  fitCm: z.number().positive(),
  /** Cannot be taken off by the wearer (a locked collar, a cursed ring). */
  locked: z.boolean(),
});

export const ContainerSchema = z.object({
  /** Grid [w, h] in cells; null for weight-only containers (a cart, a ship's hull). */
  grid: z.tuple([z.number().int().min(1).max(40), z.number().int().min(1).max(40)]).nullable(),
  capacityKg: z.number().min(0),
});

export const RestraintSchema = z.object({
  kind: z.enum(RESTRAINT_KINDS),
  locked: z.boolean(),
  /** How hard it is to slip or break, 0..10. */
  escape: z.number().min(0).max(10),
});

/**
 * Condition and make of a weapon or a piece of armor (W1). Stats come from the weapons pack by template; this is
 * what changes per item: the edge dulls with use, rust grows when it is left wet, damage (chips, cracked hafts,
 * broken rings) builds up, and upkeep (sharpening, oiling, repairs) undoes it.
 */
export const GearSchema = z.object({
  /** Weapon family or armor material from the pack (for one-off items without a template). */
  family: z.string().min(1).max(40),
  /** -2 shoddy .. 0 common .. 2 masterwork; from crafting. */
  quality: z.number().int().min(-2).max(2),
  /** 1 keen .. 0 blunt as a spoon (cutting and piercing edges only). */
  edge: z.number().min(0).max(1),
  /** 0 clean .. 1 rotten with rust. */
  rust: z.number().min(0).max(1),
  /** 0 sound .. 1 about to break (chips, cracks, broken rings, cut straps). */
  damage: z.number().min(0).max(1),
  /** When it was last oiled or cared for. */
  lastCare: z.number().int().nonnegative().nullable(),
  /** Flaws and virtues from its making ("a hairline crack", "perfectly balanced"). */
  traits: z.array(z.string().min(1).max(60)).max(6),
});
export type Gear = z.infer<typeof GearSchema>;

export const FoodSchema = z.object({ kcal: z.number().min(0), waterL: z.number().min(0) });

export const ItemSchema = z.object({
  id: Id,
  name: z.string().min(1).max(80),
  /** Template id from the item pack, or '' for a one-off. */
  template: z.string().max(80),
  kind: z.enum(ITEM_KINDS),
  /** Weight of one, kg. */
  weightKg: z.number().min(0),
  /** Grid footprint in cells [w, h] before rotation. */
  size: z.tuple([z.number().int().min(1).max(40), z.number().int().min(1).max(40)]),
  /** Stack count (coins, arrows). */
  qty: z.number().int().min(1),
  /** Uses left (sips in a waterskin, bites of a loaf, bandage lengths); null = not used up. */
  uses: z.number().int().min(0).nullable(),
  tags: z.array(z.string().min(1).max(30)).max(12),
  twoHanded: z.boolean(),
  loc: LocationSchema,
  garment: GarmentSchema.nullable(),
  container: ContainerSchema.nullable(),
  restraint: RestraintSchema.nullable(),
  food: FoodSchema.nullable(),
  /** Weapons and armor: condition and make (W1). */
  gear: GearSchema.nullable().default(null),
  /** Wear and state, drawn as overlays (never a new image). */
  state: z.object({ wet: z.number().min(0).max(100), bloody: z.boolean(), torn: z.boolean(), broken: z.boolean() }),
  description: z.string().max(300),
});
export type Item = z.infer<typeof ItemSchema>;
