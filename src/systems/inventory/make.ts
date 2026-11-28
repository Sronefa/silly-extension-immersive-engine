import type { World } from '../../core/world';
import { freshGear, gearFamily } from '../combat/packs';
import { slug } from '../tracker/delta';
import type { ItemTemplate } from './packs';
import { ITEM_TEMPLATES } from './packs';
import type { Item, ItemKind, ItemLocation, RestraintKind } from './schema';
import { ITEM_KINDS } from './schema';

/** A free item id based on a name. */
export function itemId(world: Readonly<World>, name: string, taken: Record<string, unknown> = {}): string {
  const root = `i-${slug(name)}`;
  const used = (id: string) => Boolean(world.items[id] ?? taken[id]);
  if (!used(root)) return root;
  for (let i = 2; ; i++) if (!used(`${root}-${i}`)) return `${root}-${i}`;
}

export interface MakeOptions {
  name?: string;
  qty?: number;
  kind?: string;
  restraintKind?: RestraintKind;
  locked?: boolean;
  description?: string;
}

/** An item from a template (or a plain one-off), cut to fit the wearer's base height. */
export function makeItem(world: Readonly<World>, id: string, templateId: string | null, loc: ItemLocation, o: MakeOptions = {}): Item {
  const t: ItemTemplate | undefined = templateId ? ITEM_TEMPLATES[templateId] : undefined;
  const name = (o.name?.trim() || t?.name || 'thing').slice(0, 80);
  const kind: ItemKind = t?.kind ?? ((ITEM_KINDS as readonly string[]).includes(o.kind ?? '') ? (o.kind as ItemKind) : 'misc');
  const fitCm = world.body.heightCm;
  const restraint = t?.restraint ? { ...t.restraint, kind: o.restraintKind ?? t.restraint.kind, locked: o.locked ?? t.restraint.locked } : null;
  const tags = [...(t?.tags ?? [])];
  const family = gearFamily(t ? templateId! : '', kind, tags);
  return {
    id,
    name,
    template: t ? templateId! : '',
    kind,
    weightKg: t?.weightKg ?? 0.5,
    size: t ? [t.size[0], t.size[1]] : [1, 1],
    qty: Math.max(1, Math.round(o.qty ?? 1)),
    uses: t?.uses ?? null,
    tags,
    twoHanded: t?.twoHanded ?? false,
    loc,
    garment: t?.garment ? { ...t.garment, fitCm, locked: false } : null,
    container: t?.container ? { grid: t.container.grid ? [t.container.grid[0], t.container.grid[1]] : null, capacityKg: t.container.capacityKg } : null,
    restraint,
    food: t?.food ? { ...t.food } : null,
    gear: family ? freshGear(family) : null,
    state: { wet: 0, bloody: false, torn: false, broken: false },
    description: (o.description ?? '').slice(0, 300),
  };
}
