import { z } from 'zod';
import { STANCES } from './packs';

/**
 * Combat rules state (W1, headless). A fight is a set of combatants with body-part pools, gear and morale on a
 * free plane in meters, run on a seconds clock: each action costs time, and whoever's next free moment comes
 * first acts next. Combat has no screen of its own; it is played on the iso map (G6), which drives these rules.
 */

const Id = z.string().min(1).max(80);
const Text = z.string().max(300);

export const COMBAT_STATUS = ['fighting', 'down', 'fled', 'surrendered', 'begging', 'dead'] as const;
export type CombatStatus = (typeof COMBAT_STATUS)[number];

export const PLANS = ['fight', 'hold', 'capture', 'flee', 'surrender', 'kill'] as const;
export type Plan = (typeof PLANS)[number];

export const PoolSchema = z.object({
  hp: z.number(),
  max: z.number().positive(),
  /** A destroyed or broken limb: an arm cannot hold, a leg cannot carry. */
  disabled: z.boolean(),
});

export const ArmorPieceSchema = z.object({
  /** The worn item (null for armor an NPC was given in the fight spec). */
  itemId: Id.nullable(),
  name: z.string().max(80),
  material: z.string().min(1),
  /** Body-part ids it covers. */
  parts: z.array(z.string()).max(12),
  /** Inner (0) to outer. */
  layer: z.number().int().min(0).max(9),
  /** Condition, 0 sound .. 1 ruined; worsens as it stops blows. */
  damage: z.number().min(0).max(1),
  weightKg: z.number().min(0),
});
export type ArmorPiece = z.infer<typeof ArmorPieceSchema>;

export const HeldSchema = z.object({
  itemId: Id.nullable(),
  /** Weapon id in the weapons pack ("sword", "unarmed"). */
  weapon: z.string().min(1),
  name: z.string().max(80),
  quality: z.number().int().min(-2).max(2),
  edge: z.number().min(0).max(1),
  damage: z.number().min(0).max(1),
  /** Crossbows and guns: ready to shoot. */
  loaded: z.boolean(),
});
export type Held = z.infer<typeof HeldSchema>;

export const CombatWoundSchema = z.object({
  part: z.string(),
  type: z.string(),
  severity: z.number().int().min(1).max(5),
  at: z.number().min(0),
  by: z.string().max(80),
});

export const CombatantSchema = z.object({
  id: Id,
  /** "player", an NPC id, or null for a nameless extra ("bandit 2"). */
  ref: z.string().max(80).nullable(),
  name: z.string().min(1).max(80),
  side: z.string().min(1).max(40),
  anatomy: z.string().min(1),
  parts: z.record(z.string(), PoolSchema),
  /** Snapshot of current attributes at the start, lowered by what happens in the fight. */
  attributes: z.record(z.string(), z.number().min(0).max(60)),
  /** Competence tier (0..6) per skill. */
  skills: z.record(z.string(), z.number().min(0).max(6)),
  style: z.string().max(40).nullable(),
  stance: z.enum(STANCES),
  weapon: HeldSchema,
  offhand: HeldSchema.nullable(),
  armor: z.array(ArmorPieceSchema).max(12),
  ammo: z.object({ itemId: Id.nullable(), kind: z.string(), count: z.number().int().min(0) }).nullable(),
  /** Position in meters on the fight's plane. */
  x: z.number(),
  y: z.number(),
  /** Height of the feet above the fight's ground, in meters (from the iso map's relief; 0 on a flat plane). */
  z: z.number().default(0),
  /** 0 in the open .. 1 behind full cover (from the map). */
  cover: z.number().min(0).max(1),
  prone: z.boolean(),
  grappling: Id.nullable(),
  /** Fight time (seconds since the start) when they can act next. */
  nextAt: z.number().min(0),
  /** Fight time they last moved (moving targets are harder to shoot). */
  movedAt: z.number().nullable(),
  status: z.enum(COMBAT_STATUS),
  /** 0 spent .. 100 fresh. */
  stamina: z.number().min(0).max(100),
  /** 0 broken .. 100 eager; breaks into fleeing, surrender or begging. */
  morale: z.number().min(0).max(100),
  /** 0 coward .. 1 fearless; how wounds and losses shake them. */
  courage: z.number().min(0).max(1),
  /** NPC blood: loss and current bleeding (the player's blood lives in the body). */
  bloodMl: z.number().min(0),
  bleedMlH: z.number().min(0),
  bloodVolumeMl: z.number().positive(),
  /** A window: this combatant overextended; `by` gets a free strike until `until`. */
  opening: z.object({ by: Id, until: z.number() }).nullable(),
  /** Fooled by a feint from `by` until `until`. */
  feinted: z.object({ by: Id, until: z.number() }).nullable(),
  wounds: z.array(CombatWoundSchema).max(60),
});
export type Combatant = z.infer<typeof CombatantSchema>;

export const SideSchema = z.object({
  /** Set by the side LLM at key moments; the rule engine executes it. */
  plan: z.enum(PLANS),
  /** Whom the side focuses on, if anyone. */
  focus: Id.nullable(),
  leader: Id.nullable(),
});

export const EnvSchema = z.object({
  /** 0 pitch dark .. 1 daylight. */
  light: z.number().min(0).max(1),
  /** 0 still .. 3 gale. */
  wind: z.number().int().min(0).max(3),
  rain: z.boolean(),
  /** tight: corridors and low ceilings punish long weapons. */
  space: z.enum(['open', 'tight']),
});
export type Env = z.infer<typeof EnvSchema>;

export const LogLineSchema = z.object({ t: z.number(), actor: z.string(), kind: z.string().max(30), text: Text });

export const CombatSchema = z.object({
  id: Id,
  /** Master clock when it began; the fight's seconds are added to it as it runs. */
  startedAt: z.number().int().nonnegative(),
  /** Fight time, seconds since the start. */
  t: z.number().min(0),
  /** Counter for stable rolls (each action gets its own). */
  seq: z.number().int().nonnegative(),
  env: EnvSchema,
  combatants: z.record(z.string(), CombatantSchema),
  sides: z.record(z.string(), SideSchema),
  log: z.array(LogLineSchema).max(120),
  /** Ammo shot per item id, and how much of it could be picked up again. */
  ammo: z.record(z.string(), z.object({ shot: z.number().int().min(0), recoverable: z.number().int().min(0) })),
  /** How it ended, once it has. */
  ended: z.object({ at: z.number(), reason: Text }).nullable(),
});
export type Combat = z.infer<typeof CombatSchema>;

/** A custom action card: free text turned into something the engine understands, used once or saved. */
export const CardSchema = z.object({
  id: Id,
  name: z.string().min(1).max(60),
  /** What it is underneath. */
  base: z.enum(['strike', 'feint', 'shove', 'disarm', 'grapple', 'shoot']),
  about: Text,
  /** Extra seconds on top of the base action. */
  seconds: z.number().min(0).max(10),
  stamina: z.number().min(0).max(40),
  /** Attack bonus in rating points (already toned down by the engine). */
  bonus: z.number().min(-2).max(1.5),
  /** Damage multiplier. */
  power: z.number().min(0.3).max(1.6),
  /** A body part it always aims at. */
  part: z.string().max(40).nullable(),
  /** "shield", "two hands", "a free hand", "prone target". */
  needs: z.array(z.string().max(30)).max(4),
  /** Chance on a failed use that it backfires (you stumble and fall prone). */
  risk: z.number().min(0).max(0.6),
  /** Saved techniques grow in potency with use (0..1); the move itself stays the same. */
  potency: z.number().min(0).max(1),
  uses: z.number().int().min(0),
  /** Why the engine toned it down, if it did. */
  toned: Text,
});
export type Card = z.infer<typeof CardSchema>;

export const StyleStateSchema = z.object({
  name: z.string().min(1).max(60),
  /** Pack style it builds on (self-invented styles name one too). */
  base: z.string().min(1).max(40),
  source: z.enum(['teacher', 'school', 'self']),
  /** Practice in this style; grows with every fight fought in it. */
  xp: z.number().min(0),
  since: z.number().int().nonnegative(),
});
export type StyleState = z.infer<typeof StyleStateSchema>;
