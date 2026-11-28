import { z } from 'zod';
import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import { findNpc } from '../tracker/delta';
import { makeItem, itemId } from './make';
import { resolveTemplate, restraintTemplate } from './packs';
import type { Item, ItemLocation, RestraintKind } from './schema';
import { RESTRAINT_KINDS } from './schema';
import { freeSpot, holdCheck, isCarried, isReachable, items, placementCheck, wearCheck } from './rules';
import { stowLocation } from './actions';

/** What the extraction call reports about belongings after each reply. */

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

export const InventoryDeltaShape = {
  itemsGained: z
    .array(z.object({ name: Str(80), where: z.string().default('carried'), container: Str(80).nullable().default(null), qty: z.coerce.number().default(1) }))
    .max(10)
    .nullable()
    .default(null)
    .describe('Things the player got or picked up in this exchange, or null. where: hand, worn, carried (put away), or here (left lying where they are); container: the bag or pouch it went into, if said'),
  itemsLost: z
    .array(z.object({ name: Str(80), how: z.string().default('dropped'), to: Str(80).nullable().default(null) }))
    .max(10)
    .nullable()
    .default(null)
    .describe('Things the player no longer has, or null. how: dropped, given, taken, used, destroyed; to: who has it now'),
  clothing: z
    .array(z.object({ name: Str(80), on: z.boolean() }))
    .max(10)
    .nullable()
    .default(null)
    .describe('Clothes or gear the player put on (on: true) or took off (on: false) in this exchange, or null'),
  restraints: z
    .array(z.object({ kind: z.string(), on: z.boolean(), item: Str(80).nullable().default(null), locked: z.boolean().nullable().default(null) }))
    .max(6)
    .nullable()
    .default(null)
    .describe(`Restraints put on (on: true) or taken off the player, or null. kind: ${RESTRAINT_KINDS.join(', ')}; item: what it is (iron cuffs, rope)`),
};

export const INVENTORY_INSTRUCTIONS = [
  '- itemsGained / itemsLost / clothing: only changes in THIS exchange, by plain names ("wool cloak", "loaf of bread").',
  '- restraints: wrists-behind when the hands are tied or cuffed behind the back, wrists-front when in front.',
];

const DeltaSchema = z.object(InventoryDeltaShape);

const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^(a|an|the|some|his|her|their|my|your)\s+/, '');

/** The item the story means by a name: carried first, then nearby, then anywhere. */
export function findItem(world: Readonly<World>, name: string, filter: (i: Item) => boolean = () => true): Item | undefined {
  const n = norm(name);
  if (!n) return undefined;
  const tpl = resolveTemplate(name);
  const all = items(world).filter(filter);
  const ranked = [...all.filter((i) => isCarried(world, i)), ...all.filter((i) => !isCarried(world, i) && isReachable(world, i)), ...all.filter((i) => !isReachable(world, i))];
  return (
    ranked.find((i) => norm(i.name) === n) ??
    ranked.find((i) => tpl !== null && i.template === tpl) ??
    ranked.find((i) => norm(i.name).includes(n) || n.includes(norm(i.name)))
  );
}

function restraintKind(raw: string): RestraintKind | null {
  const k = raw.trim().toLowerCase();
  if ((RESTRAINT_KINDS as readonly string[]).includes(k)) return k as RestraintKind;
  if (/behind/.test(k)) return 'wrists-behind';
  if (/front|wrist|hand|cuff|manacle/.test(k)) return 'wrists-front';
  if (/ankle|leg|feet|foot|hobble|shackle/.test(k)) return 'ankles';
  if (/gag|mouth|muzzle/.test(k)) return 'gag';
  if (/blind|eye|hood/.test(k)) return 'blindfold';
  if (/collar|neck|leash/.test(k)) return 'collar';
  return null;
}

/**
 * Turn the reported changes into item patches. Works on a private copy so later entries see earlier ones
 * (a pouch gained and a coin put into it in the same reply).
 */
export function inventoryAfter(world0: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const parsed = DeltaSchema.safeParse(raw);
  if (!parsed.success) return [];
  const d = parsed.data;
  const world = structuredClone(world0) as World;
  const out: Patch[] = [];
  const ground: ItemLocation = { at: 'place', placeId: world.player.placeId };
  const add = (item: Item) => {
    world.items[item.id] = item;
    out.push({ type: 'item.add', payload: structuredClone(item) });
  };
  const move = (item: Item, loc: ItemLocation) => {
    world.items[item.id]!.loc = loc;
    out.push({ type: 'item.move', payload: { id: item.id, loc } });
  };

  for (const g of d.itemsGained ?? []) {
    if (!g.name) continue;
    const tpl = resolveTemplate(g.name);
    // Picking up something the world already knows (lying here) moves it instead of making a copy.
    const known = findItem(world, g.name, (i) => !isCarried(world, i) && isReachable(world, i));
    const item = known ?? makeItem(world, itemId(world, g.name), tpl, ground, { name: g.name, qty: g.qty });
    const where = g.where.trim().toLowerCase();
    let loc: ItemLocation | null = null;
    if (where === 'here' || where === 'ground') loc = ground;
    else if (where === 'worn' && !wearCheck(world, { ...item, loc: ground })) loc = { at: 'worn' };
    else if (where === 'hand' || where === 'hands') {
      for (const hand of item.twoHanded ? (['both'] as const) : (['right', 'left'] as const)) if (!loc && !holdCheck(world, item, hand)) loc = { at: 'hand', hand };
    }
    if (!loc && g.container) {
      const c = findItem(world, g.container, (i) => Boolean(i.container) && i.id !== item.id);
      const spot = c ? freeSpot(world, c, item) : null;
      if (c && spot) loc = { at: 'in', containerId: c.id, ...spot };
    }
    loc ??= stowLocation(world, { ...item, loc: ground });
    if (loc.at === 'place' && where !== 'here' && where !== 'ground') notes.push(`No room for ${item.name}; it is lying at your feet`);
    if (known) move(known, loc);
    else add({ ...item, loc });
  }

  for (const l of d.itemsLost ?? []) {
    const item = findItem(world, l.name, (i) => isReachable(world, i));
    if (!item) {
      notes.push(`Lost item "${l.name}" was not tracked`);
      continue;
    }
    const how = l.how.trim().toLowerCase();
    if (/used|eaten|drunk|destroy|broke|burn|consum/.test(how)) {
      delete world.items[item.id];
      out.push({ type: 'item.remove', payload: { id: item.id } });
    } else if (/given|taken|stolen|handed|sold|confiscat/.test(how) || l.to) {
      const npc = l.to ? findNpc(world, l.to) : undefined;
      if (npc) move(item, { at: 'npc', npcId: npc.id });
      else {
        delete world.items[item.id];
        out.push({ type: 'item.remove', payload: { id: item.id } });
      }
    } else move(item, ground);
  }

  for (const c of d.clothing ?? []) {
    if (c.on) {
      let item = findItem(world, c.name, (i) => i.loc.at !== 'worn' && isReachable(world, i) && Boolean(i.garment));
      if (!item) {
        const tpl = resolveTemplate(c.name);
        item = makeItem(world, itemId(world, c.name), tpl, ground, { name: c.name });
        if (!item.garment) {
          notes.push(`"${c.name}" is not something to wear`);
          continue;
        }
        add(item);
      }
      const why = wearCheck(world, item);
      if (why) notes.push(`Could not put on ${item.name}: ${why}`);
      else move(item, { at: 'worn' });
    } else {
      const item = findItem(world, c.name, (i) => i.loc.at === 'worn' && !i.restraint);
      if (!item) continue;
      move(item, stowLocation(world, item, false));
    }
  }

  for (const r of d.restraints ?? []) {
    const kind = restraintKind(r.kind) ?? (r.item ? restraintKind(r.item) : null);
    if (!kind) {
      notes.push(`Unknown restraint "${r.kind}"`);
      continue;
    }
    const wornOne = items(world).find((i) => i.loc.at === 'worn' && i.restraint && (i.restraint.kind === kind || (kind.startsWith('wrists') && i.restraint.kind.startsWith('wrists'))));
    if (r.on) {
      if (wornOne) {
        // Re-tied (front to behind) or relocked.
        out.push({ type: 'item.update', payload: { id: wornOne.id, changes: { restraint: { ...wornOne.restraint!, kind, locked: r.locked ?? wornOne.restraint!.locked } } } });
        continue;
      }
      const tpl = (r.item && resolveTemplate(r.item)) || restraintTemplate(kind);
      const base = makeItem(world, itemId(world, r.item || tpl), tpl, ground, { name: r.item ?? undefined, restraintKind: kind, locked: r.locked ?? undefined });
      const item: Item = base.restraint ? base : { ...base, kind: 'restraint', restraint: { kind, locked: r.locked ?? false, escape: 5 } };
      const why = placementCheck(world, item, { at: 'worn' });
      if (why) notes.push(`Could not restrain: ${why}`);
      else add({ ...item, loc: { at: 'worn' } });
    } else if (wornOne) move(wornOne, ground);
  }
  return out;
}
