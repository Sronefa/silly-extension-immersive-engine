import { z } from 'zod';
import type { World } from '../../core/world';
import { bloodVolumeMl, currentAttributes, profile } from '../body/profile';
import { ATTRIBUTES } from '../body/schema';
import { skillTier } from '../body/skills';
import { layerIndex } from '../inventory/rules';
import type { Item } from '../inventory/schema';
import { ANATOMY, anatomy, armorMaterial, STANCES, weaponDef, WEAPONS } from './packs';
import type { ArmorPiece, Combatant, Held } from './schema';

/** Building combatants: the player from the tracked world, NPCs from a fight spec plus what they carry. */

export const FIGHT_SKILLS = ['blades', 'axes', 'polearms', 'shields', 'unarmed', 'archery', 'crossbows', 'throwing', 'firearms', 'athletics', 'insight', 'intimidation'] as const;

/** How an NPC (or a nameless extra) joins a fight. Everything is optional except the name and side. */
export const FighterSpecSchema = z.object({
  id: z.string().min(1).max(80),
  /** NPC id from the world, or null for a nameless extra. */
  ref: z.string().max(80).nullable().default(null),
  name: z.string().min(1).max(80),
  side: z.string().min(1).max(40),
  anatomy: z.string().default('humanoid'),
  /** Attribute values (10 = average human). */
  attributes: z.partialRecord(z.enum(ATTRIBUTES), z.number().min(0).max(60)).default({}),
  /** Skill tiers 0..6 ("a veteran guard": blades 4, shields 3). */
  skills: z.record(z.string(), z.number().min(0).max(6)).default({}),
  /** Weapon template ids; when left out, what they carry in the world is used. */
  weapon: z.string().nullable().default(null),
  offhand: z.string().nullable().default(null),
  armor: z.array(z.object({ material: z.string(), parts: z.array(z.string()).min(1) })).default([]),
  ammo: z.object({ kind: z.string(), count: z.number().int().min(0) }).nullable().default(null),
  courage: z.number().min(0).max(1).default(0.5),
  style: z.string().nullable().default(null),
  stance: z.enum(STANCES).default('guard'),
  massKg: z.number().positive().default(70),
  x: z.number().default(0),
  y: z.number().default(0),
  z: z.number().default(0),
  cover: z.number().min(0).max(1).default(0),
});
export type FighterSpec = z.input<typeof FighterSpecSchema>;

function held(item: Item | null): Held {
  const w = weaponDef(item);
  return {
    itemId: item?.id ?? null,
    weapon: w.id,
    name: item?.name ?? w.name ?? 'bare hands',
    quality: item?.gear?.quality ?? 0,
    edge: item?.gear ? Math.max(0, item.gear.edge - item.gear.rust * 0.3) : 1,
    damage: item?.gear?.damage ?? 0,
    loaded: false,
  };
}

function heldTemplate(template: string | null): Held {
  if (!template || !WEAPONS.weapons[template]) return held(null);
  const w = WEAPONS.weapons[template]!;
  return { itemId: null, weapon: template, name: w.name ?? template.replace(/-/g, ' '), quality: 0, edge: 1, damage: 0, loaded: false };
}

/** Body parts a worn item covers, from its garment slots. */
function coveredParts(anatomyId: string, slots: readonly string[]): string[] {
  return anatomy(anatomyId)
    .parts.filter((p) => p.covers.some((c) => slots.includes(c)))
    .map((p) => p.id);
}

function armorFrom(items: readonly Item[], anatomyId: string): ArmorPiece[] {
  const out: ArmorPiece[] = [];
  for (const i of items) {
    if (!i.garment || i.restraint) continue;
    const parts = coveredParts(anatomyId, i.garment.slots);
    if (parts.length === 0) continue;
    const m = armorMaterial(i);
    out.push({ itemId: i.id, name: i.name, material: m.id, parts, layer: layerIndex(i.garment.layer), damage: i.gear?.damage ?? (i.state.torn ? 0.4 : 0), weightKg: i.weightKg });
  }
  return out.sort((a, b) => a.layer - b.layer);
}

function pools(anatomyId: string, scale = 1): Combatant['parts'] {
  const out: Combatant['parts'] = {};
  for (const p of anatomy(anatomyId).parts) out[p.id] = { hp: p.hp * scale, max: p.hp * scale, disabled: false };
  return out;
}

const SEVERITY_SHARE = [0, 0.08, 0.18, 0.35, 0.6, 0.85];

/** The player as a combatant: current attributes, skill tiers, wounds already on the body, held weapons and worn armor. */
export function playerCombatant(world: Readonly<World>, at: { x: number; y: number; z?: number; cover?: number }): Combatant {
  const body = world.body;
  const now = world.clock.seconds;
  const p = profile(body, now);
  const cur = currentAttributes(body, now);
  const scale = Math.max(0.05, (p.massKg / 70) ** (2 / 3));
  const parts = pools('humanoid', scale);
  for (const w of body.wounds) {
    const id = ANATOMY.woundToPart[w.part] ?? null;
    const pool = id ? parts[id] : undefined;
    if (!pool) continue;
    pool.hp -= pool.max * (SEVERITY_SHARE[w.severity] ?? 0.3) * (1 - w.healed);
    if (w.type === 'fracture' && w.healed < 0.6) pool.disabled = true;
  }
  for (const lost of p.lostParts) {
    const id = ANATOMY.woundToPart[lost];
    if (id && parts[id]) parts[id] = { ...parts[id]!, hp: 0, disabled: true };
  }
  const mine = Object.values(world.items);
  const hands = mine.filter((i) => i.loc.at === 'hand');
  const main = hands.find((i) => i.loc.at === 'hand' && (i.loc.hand === 'right' || i.loc.hand === 'both') && i.kind === 'weapon') ?? hands.find((i) => i.kind === 'weapon' || i.gear) ?? null;
  const off = hands.find((i) => i !== main && i.loc.at === 'hand' && i.loc.hand === 'left' && (i.kind === 'weapon' || i.gear)) ?? null;
  const weapon = held(main);
  const ranged = WEAPONS.weapons[weapon.weapon]?.ranged;
  let ammo: Combatant['ammo'] = null;
  if (ranged) {
    if (ranged.ammo === 'self') ammo = { itemId: main?.id ?? null, kind: weapon.weapon, count: main?.qty ?? 1 };
    else {
      const stock = mine.filter((i) => i.tags.includes(ranged.ammo) && i.loc.at !== 'place' && i.loc.at !== 'npc').sort((a, b) => b.qty - a.qty)[0];
      if (stock) ammo = { itemId: stock.id, kind: stock.template || ranged.ammo, count: stock.qty };
    }
  }
  const attributes: Record<string, number> = {};
  for (const a of ATTRIBUTES) attributes[a] = cur[a].value;
  const skills: Record<string, number> = {};
  for (const s of FIGHT_SKILLS) skills[s] = skillTier(body, s);
  return {
    id: 'player',
    ref: 'player',
    name: world.player.name || 'you',
    side: 'player',
    anatomy: 'humanoid',
    parts,
    attributes,
    skills,
    style: world.mechanics.style ? (world.mechanics.styles[world.mechanics.style]?.base ?? null) : null,
    stance: world.mechanics.stance,
    weapon,
    offhand: off ? held(off) : null,
    armor: armorFrom(mine.filter((i) => i.loc.at === 'worn'), 'humanoid'),
    ammo,
    x: at.x,
    y: at.y,
    z: at.z ?? 0,
    cover: at.cover ?? 0,
    prone: false,
    grappling: null,
    nextAt: 0,
    movedAt: null,
    status: body.status === 'dead' ? 'dead' : body.status === 'awake' ? 'fighting' : 'down',
    stamina: Math.max(5, 100 - body.needs.fatigue),
    morale: 70,
    courage: Math.min(1, (cur.willpower.value / 10) * 0.5),
    bloodMl: body.needs.bloodLossMl,
    bleedMlH: 0,
    bloodVolumeMl: bloodVolumeMl(p),
    opening: null,
    feinted: null,
    wounds: [],
  };
}

/** An NPC or extra from a fight spec; weapons and armor they carry in the world are used when the spec names none. */
export function npcCombatant(world: Readonly<World>, raw: FighterSpec): Combatant {
  const spec = FighterSpecSchema.parse(raw);
  const carried = spec.ref ? Object.values(world.items).filter((i) => i.loc.at === 'npc' && i.loc.npcId === spec.ref) : [];
  const weapons = carried.filter((i) => i.kind === 'weapon');
  const mainItem = spec.weapon ? null : (weapons.find((w) => w.template !== 'shield') ?? null);
  const offItem = spec.offhand ? null : (weapons.find((w) => w.template === 'shield') ?? null);
  const weapon = spec.weapon ? heldTemplate(spec.weapon) : held(mainItem);
  const offhand = spec.offhand ? heldTemplate(spec.offhand) : offItem ? held(offItem) : null;
  const armor: ArmorPiece[] =
    spec.armor.length > 0
      ? spec.armor.map((a, i) => ({ itemId: null, name: WEAPONS.materials[a.material]?.name ?? a.material, material: WEAPONS.materials[a.material] ? a.material : 'leather', parts: a.parts, layer: 3 + i, damage: 0, weightKg: 4 }))
      : armorFrom(carried, spec.anatomy);
  const attributes: Record<string, number> = {};
  for (const a of ATTRIBUTES) attributes[a] = spec.attributes[a] ?? 10;
  const skills: Record<string, number> = {};
  for (const s of FIGHT_SKILLS) skills[s] = spec.skills[s] ?? 0;
  for (const [k, v] of Object.entries(spec.skills)) skills[k] = v;
  const ranged = WEAPONS.weapons[weapon.weapon]?.ranged;
  const scale = Math.max(0.05, (spec.massKg / 70) ** (2 / 3));
  return {
    id: spec.id,
    ref: spec.ref,
    name: spec.name,
    side: spec.side,
    anatomy: ANATOMY.templates[spec.anatomy] ? spec.anatomy : 'humanoid',
    parts: pools(spec.anatomy, scale),
    attributes,
    skills,
    style: spec.style,
    stance: spec.stance,
    weapon,
    offhand,
    armor,
    ammo: spec.ammo ? { itemId: null, ...spec.ammo } : (ranged ? { itemId: null, kind: ranged.ammo === 'self' ? weapon.weapon : ranged.ammo, count: ranged.ammo === 'self' ? 1 : 12 } : null),
    x: spec.x,
    y: spec.y,
    z: spec.z,
    cover: spec.cover,
    prone: false,
    grappling: null,
    nextAt: 0,
    movedAt: null,
    status: 'fighting',
    stamina: 100,
    morale: 55 + spec.courage * 35,
    courage: spec.courage,
    bloodMl: 0,
    bleedMlH: 0,
    bloodVolumeMl: 70 * spec.massKg,
    opening: null,
    feinted: null,
    wounds: [],
  };
}
