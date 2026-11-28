import { z } from 'zod';
import anatomyJson from '../../../packs/core/anatomy.json';
import weaponsJson from '../../../packs/fantasy/weapons.json';
import type { Gear, Item } from '../inventory/schema';

/** Weapons, armor, styles, stances and anatomy as data. Rules read only these shapes. */

const Damage = { cut: z.number().min(0), pierce: z.number().min(0), blunt: z.number().min(0) };

export const PartSchema = z.object({
  id: z.string(),
  label: z.string(),
  size: z.number().positive(),
  hp: z.number().positive(),
  vital: z.boolean(),
  limb: z.enum(['arm', 'leg', 'wing']).nullable(),
  side: z.enum(['left', 'right']).optional(),
  wound: z.string(),
  covers: z.array(z.string()),
  weakTo: z.object(Damage).partial().optional(),
});
export type PartDef = z.infer<typeof PartSchema>;

const AnatomyPack = z.object({
  templates: z.record(z.string(), z.object({ name: z.string(), parts: z.array(PartSchema).min(1) })),
  woundToPart: z.record(z.string(), z.string()),
});
export const ANATOMY = AnatomyPack.parse(anatomyJson);
export type AnatomyId = string;

export function anatomy(id: string) {
  return ANATOMY.templates[id] ?? ANATOMY.templates.humanoid!;
}

export const LENGTHS = ['hand', 'short', 'medium', 'long', 'very long', 'ranged'] as const;
export type LengthClass = (typeof LENGTHS)[number];

const FamilySchema = z.object({
  name: z.string(),
  skill: z.string(),
  length: z.enum(LENGTHS),
  defense: z.array(z.enum(['parry', 'block', 'dodge', 'bind'])),
});

export const WeaponSchema = z.object({
  name: z.string().optional(),
  family: z.string(),
  ...Damage,
  reach: z.number().positive(),
  balance: z.number().min(0).max(1),
  seconds: z.number().positive(),
  grip: z.enum(['one', 'two', 'versatile']),
  props: z.array(z.string()),
  cover: z.number().min(0).max(1).optional(),
  ranged: z.object({ drawKg: z.number().min(0), rangeM: z.number().positive(), reload: z.number().min(0), ammo: z.string() }).optional(),
});
export type WeaponDef = z.infer<typeof WeaponSchema>;

const MaterialSchema = z.object({ name: z.string(), ...Damage, coverage: z.number().min(0).max(1), wear: z.number().min(0) });
export type MaterialDef = z.infer<typeof MaterialSchema>;

const StanceSchema = z.object({ name: z.string(), attack: z.number(), defense: z.number(), seconds: z.number().positive(), exposes: z.record(z.string(), z.number()) });
const StyleSchema = z.object({ name: z.string(), families: z.array(z.string()), attack: z.number(), defense: z.number(), feint: z.number(), group: z.number(), about: z.string() });

const WeaponPack = z.object({
  families: z.record(z.string(), FamilySchema),
  carryOver: z.record(z.string(), z.record(z.string(), z.number().min(0).max(1))),
  weapons: z.record(z.string(), WeaponSchema),
  ammo: z.record(z.string(), z.object({ tag: z.string(), ...Damage, recover: z.number().min(0).max(1), props: z.array(z.string()) })),
  materials: z.record(z.string(), MaterialSchema),
  armor: z.record(z.string(), z.object({ material: z.string() })),
  stances: z.record(z.string(), StanceSchema),
  styles: z.record(z.string(), StyleSchema),
});
export const WEAPONS = WeaponPack.parse(weaponsJson);

export const STANCES = ['guard', 'high', 'low', 'aggressive', 'defensive'] as const;
export type Stance = (typeof STANCES)[number];

/** Family defaults when a one-off item has no template ("a rusty cleaver" fights like a hand axe). */
const FAMILY_DEFAULT: Record<string, string> = {
  dagger: 'dagger', sword: 'sword', longsword: 'longsword', sabre: 'sabre', greatsword: 'greatsword', axe: 'axe', mace: 'mace',
  spear: 'spear', staff: 'staff', shield: 'shield', unarmed: 'unarmed', improvised: 'club', bow: 'bow', crossbow: 'crossbow',
  sling: 'sling', thrown: 'javelin', firearm: 'arquebus',
};

/** The weapon stats of an item: by template, then by its gear family, then as an improvised club. */
export function weaponDef(item: Pick<Item, 'template' | 'gear' | 'name' | 'kind'> | null): WeaponDef & { id: string } {
  if (!item) return { id: 'unarmed', ...WEAPONS.weapons.unarmed! };
  const byTemplate = WEAPONS.weapons[item.template];
  if (byTemplate) return { id: item.template, ...byTemplate };
  const fam = item.gear?.family;
  const def = fam ? FAMILY_DEFAULT[fam] : undefined;
  if (def && WEAPONS.weapons[def]) return { id: def, ...WEAPONS.weapons[def]! };
  return { id: 'club', ...WEAPONS.weapons.club! };
}

export function familyOf(w: WeaponDef) {
  return WEAPONS.families[w.family] ?? WEAPONS.families.improvised!;
}

/** Armor material of a worn item, or null when it is not armor (ordinary clothes count as cloth). */
export function armorMaterial(item: Pick<Item, 'template' | 'gear' | 'tags' | 'garment'>): MaterialDef & { id: string } {
  const byTemplate = WEAPONS.armor[item.template]?.material;
  const id = byTemplate ?? (item.gear && WEAPONS.materials[item.gear.family] ? item.gear.family : item.tags.includes('armor') ? 'leather' : 'cloth');
  return { id, ...(WEAPONS.materials[id] ?? WEAPONS.materials.cloth!) };
}

/** Is this item something the gear rules track (a weapon, ammo-firing tool, or armor)? */
export function gearFamily(templateId: string, kind: string, tags: readonly string[]): string | null {
  if (WEAPONS.weapons[templateId]) return WEAPONS.weapons[templateId]!.family;
  if (WEAPONS.armor[templateId]) return WEAPONS.armor[templateId]!.material;
  if (kind === 'weapon') return 'improvised';
  if (tags.includes('armor')) return 'leather';
  return null;
}

/** New gear in good common condition. */
export function freshGear(family: string, quality = 0): Gear {
  return { family, quality, edge: 1, rust: 0, damage: 0, lastCare: null, traits: [] };
}

/** Skill for a weapon family, plus how much each related skill carries over. */
export function skillFor(w: WeaponDef): string {
  return familyOf(w).skill;
}

export function carryOver(skill: string): Record<string, number> {
  return WEAPONS.carryOver[skill] ?? {};
}
