import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import { capabilities } from '../body/profile';
import type { Item, ItemLocation } from './schema';
import { ItemSchema, LocationSchema } from './schema';
import { contents, fitCheck, placementCheck, rootLocation, totalWeight } from './rules';

/** Patch types for belongings. Patches enforce physics; menus add what your own hands can do. */

export const itemAdd: PatchDefinition<Item> = {
  type: 'item.add',
  payload: ItemSchema,
  validate: (w, p) => (w.items[p.id] ? `Item ${p.id} already exists` : placementCheck(w, p, p.loc)),
  apply: (d, p) => {
    d.items[p.id] = p;
  },
};

export const itemMove: PatchDefinition<{ id: string; loc: ItemLocation }> = {
  type: 'item.move',
  payload: z.object({ id: z.string().min(1), loc: LocationSchema }),
  validate: (w, p) => {
    const item = w.items[p.id];
    if (!item) return `Unknown item ${p.id}`;
    return placementCheck(w, item, p.loc);
  },
  apply: (d, p) => {
    d.items[p.id]!.loc = p.loc;
  },
};

const ItemChanges = ItemSchema.omit({ id: true, loc: true }).partial();

export const itemUpdate: PatchDefinition<{ id: string; changes: z.infer<typeof ItemChanges> }> = {
  type: 'item.update',
  payload: z.object({ id: z.string().min(1), changes: ItemChanges }),
  validate: (w, p) => (w.items[p.id] ? null : `Unknown item ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.items[p.id]!, p.changes);
  },
};

/** Remove an item; whatever was inside it ends up where it was. */
export const itemRemove: PatchDefinition<{ id: string }> = {
  type: 'item.remove',
  payload: z.object({ id: z.string().min(1) }),
  validate: (w, p) => (w.items[p.id] ? null : `Unknown item ${p.id}`),
  apply: (d, p) => removeItem(d, p.id),
};

export function removeItem(d: World, id: string): void {
  const item = d.items[id];
  if (!item) return;
  const root = rootLocation(d, item);
  const spill: ItemLocation = root.at === 'place' || root.at === 'npc' ? root : { at: 'place', placeId: d.player.placeId };
  for (const c of contents(d, id)) c.loc = spill;
  delete d.items[id];
}

/** Use up some of an item (a sip, a bite, a length of bandage). At zero uses one of the stack goes. */
export const itemUse: PatchDefinition<{ id: string; uses: number }> = {
  type: 'item.use',
  payload: z.object({ id: z.string().min(1), uses: z.number().int().min(1).max(100) }),
  validate: (w, p) => (w.items[p.id] ? null : `Unknown item ${p.id}`),
  apply: (d, p) => {
    const item = d.items[p.id]!;
    if (item.uses === null) {
      if (item.qty > p.uses) item.qty -= p.uses;
      else removeItem(d, p.id);
      return;
    }
    item.uses -= p.uses;
    if (item.uses > 0) return;
    if (item.qty > 1) {
      item.qty -= 1;
      item.uses = Math.max(1, item.uses + p.uses);
    } else if (item.kind === 'drink' && item.tags.includes('water') && item.template === 'waterskin') {
      // An empty waterskin stays; it can be filled again.
      item.uses = 0;
      item.food = { kcal: 0, waterL: item.food?.waterL ?? 0 };
    } else removeItem(d, p.id);
  },
};

/**
 * After the body changed size: clothes that no longer fit slip off (or burst when the body grew), restraints
 * that are now too big fall away, and things too heavy to hold are dropped. Called by body patches.
 */
export function refit(d: World): string[] {
  const notes: string[] = [];
  const ground: ItemLocation = { at: 'place', placeId: d.player.placeId };
  const lift = capabilities(d.body).liftKg;
  for (const item of Object.values(d.items)) {
    if (item.loc.at === 'worn') {
      const bad = fitCheck(d, item);
      if (!bad) continue;
      const grew = bad.includes('too small');
      if (grew) item.state.torn = true;
      if (grew && item.restraint) item.state.broken = true;
      item.loc = ground;
      notes.push(grew ? `${item.name} bursts and falls away` : `${item.name} slips off`);
    } else if (item.loc.at === 'hand' && totalWeight(d, item) > lift) {
      item.loc = ground;
      notes.push(`${item.name} is too heavy to hold and falls`);
    }
  }
  return notes;
}
