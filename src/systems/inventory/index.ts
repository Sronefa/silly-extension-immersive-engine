import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import { playerRef } from '../time';
import { formatMass } from '../body/profile';
import { INVENTORY_INSTRUCTIONS, InventoryDeltaShape, inventoryAfter } from './delta';
import { itemAdd, itemMove, itemRemove, itemUpdate, itemUse } from './patches';
import { contents, encumbrance, held, restraints, worn } from './rules';
import type { Item } from './schema';

export * from './schema';
export * from './packs';
export * from './rules';
export * from './patches';
export * from './make';
export * from './actions';
export * from './gear';
import { gearWords } from './gear';
export { findItem } from './delta';

function itemWords(i: Item): string {
  const marks = [i.state.wet > 40 && 'wet', i.state.bloody && 'bloodied', i.state.torn && 'torn', i.state.broken && 'broken', ...(i.gear ? gearWords(i.gear) : [])].filter(Boolean);
  const qty = i.qty > 1 ? `${i.qty} ` : '';
  return `${qty}${i.name}${marks.length > 0 ? ` (${marks.join(', ')})` : ''}`;
}

/** Belongings: items in real places, per-garment clothing, restraints that block hands and menus. */
export const inventoryModule: TrackerModule = {
  id: 'inventory',
  label: 'Belongings',
  fields: [{ id: 'inventory.items', label: 'What you wear and carry', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  patches: [itemAdd, itemMove, itemUpdate, itemRemove, itemUse],
  delta: { shape: InventoryDeltaShape, instructions: INVENTORY_INSTRUCTIONS, after: (w, d, _ctx, notes) => inventoryAfter(w, d, notes) },
  prompt(world) {
    return inventoryPrompt(world);
  },
};

export function inventoryPrompt(world: Readonly<World>): string[] {
  const who = playerRef(world);
  const lines: string[] = [];
  const clothes = worn(world).filter((i) => !i.restraint);
  const hands = held(world);
  if (clothes.length === 0 && hands.length === 0 && Object.keys(world.items).length === 0) return [];
  lines.push(clothes.length > 0 ? `Wearing: ${clothes.map(itemWords).join(', ')}.` : `${who} is wearing nothing.`);
  if (hands.length > 0) lines.push(`In hand: ${hands.map((i) => `${itemWords(i)} (${i.loc.at === 'hand' ? i.loc.hand : ''})`).join(', ')}.`);
  const bags = worn(world).filter((i) => i.container);
  for (const b of bags) {
    const inside = contents(world, b.id);
    if (inside.length > 0) lines.push(`In the ${b.name}: ${inside.map(itemWords).join(', ')}.`);
  }
  const r = restraints(world);
  const bound: string[] = [];
  if (r.wrists === 'behind') bound.push('hands bound behind the back (cannot use hands, reach belongings, dress or break a fall)');
  if (r.wrists === 'front') bound.push('wrists bound in front (no two-handed tasks, cannot dress or undress the upper body, climbing and swimming are very hard)');
  if (r.ankles) bound.push('ankles chained (cannot run; small steps only)');
  if (r.gagged) bound.push('gagged (speech is muffled to mumbles; no spoken spells)');
  if (r.blind) bound.push('blindfolded (sees nothing; knows the world by sound, smell and touch)');
  if (r.collared) bound.push('collared');
  if (bound.length > 0) lines.push(`Restrained: ${who} is ${bound.join('; ')}. Restraints: ${r.items.map((i) => `${i.name}${i.restraint?.locked ? ' (locked)' : ''}`).join(', ')}.`);
  const load = encumbrance(world);
  if (load.ratio >= 1) lines.push(`${who} is ${load.word} (${formatMass(load.kg)}).`);
  return lines;
}
