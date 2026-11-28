import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import { makeItem, itemId } from './make';
import { ITEM_TEMPLATES } from './packs';
import type { Item, ItemLocation } from './schema';
import { access, contents, freeSpot, held, holdCheck, isCarried, isReachable, items, layerBlock, placementCheck, wearCheck, worn } from './rules';

/**
 * What the player's own hands can do with belongings, as menu actions. Each returns the patches plus a short
 * line for the narrator, or a reason it cannot be done. Restraints block here, on top of the physical checks.
 */

export type ActionResult = { ok: true; patches: Patch[] } | { ok: false; reason: string };

const fail = (reason: string): ActionResult => ({ ok: false, reason });
const ok = (patches: Patch[], text: string): ActionResult => ({ ok: true, patches: [...patches, { type: 'player.action', payload: { text } }] });

function ensureReach(world: Readonly<World>, item: Item): string | null {
  const inv = access(world).inventory;
  if (inv) return inv;
  return isReachable(world, item) ? null : `${item.name} is not within reach`;
}

export function wearAction(world: Readonly<World>, item: Item): ActionResult {
  const why = ensureReach(world, item) ?? access(world).dress(item) ?? wearCheck(world, item);
  if (why) return fail(why);
  return ok([{ type: 'item.move', payload: { id: item.id, loc: { at: 'worn' } } }], `put on ${item.name}`);
}

/** Where a taken-off or put-away item goes: a free hand, a carried container with room, else the ground. */
export function stowLocation(world: Readonly<World>, item: Item, preferHand = true): ItemLocation {
  const draft = { ...world, items: { ...world.items, [item.id]: { ...item, loc: { at: 'place', placeId: null } as ItemLocation } } } as World;
  if (preferHand) {
    for (const hand of ['right', 'left'] as const) if (!holdCheck(draft, item, item.twoHanded ? 'both' : hand) && !access(world).hold(item)) return { at: 'hand', hand: item.twoHanded ? 'both' : hand };
  }
  for (const c of items(world).filter((i) => i.container && i.id !== item.id && isCarried(world, i))) {
    const spot = freeSpot(draft, c, item);
    if (spot) return { at: 'in', containerId: c.id, ...spot };
  }
  return { at: 'place', placeId: world.player.placeId };
}

export function takeOffAction(world: Readonly<World>, item: Item): ActionResult {
  if (item.loc.at !== 'worn') return fail(`You are not wearing ${item.name}`);
  const why = access(world).dress(item) ?? layerBlock(world, item);
  if (why) return fail(why);
  const loc = stowLocation(world, item);
  return ok([{ type: 'item.move', payload: { id: item.id, loc } }], `took off ${item.name}`);
}

export function holdAction(world: Readonly<World>, item: Item, hand: 'left' | 'right'): ActionResult {
  const target = item.twoHanded ? 'both' : hand;
  const why = ensureReach(world, item) ?? access(world).hold(item) ?? (item.loc.at === 'worn' ? 'Take it off first' : null) ?? holdCheck(world, item, target);
  if (why) return fail(why);
  return ok([{ type: 'item.move', payload: { id: item.id, loc: { at: 'hand', hand: target } } }], `took ${item.name} in hand`);
}

export function storeAction(world: Readonly<World>, item: Item, containerId: string, x: number | null, y: number | null, rotated: boolean): ActionResult {
  const container = world.items[containerId];
  if (!container) return fail('That container is gone');
  const why = ensureReach(world, item) ?? ensureReach(world, container) ?? (item.loc.at === 'worn' ? 'Take it off first' : null);
  if (why) return fail(why);
  const loc: ItemLocation = { at: 'in', containerId, x: container.container?.grid ? x : null, y: container.container?.grid ? y : null, rotated };
  const bad = placementCheck(world, item, loc);
  if (bad) return fail(bad);
  const same = item.loc.at === 'in' && item.loc.containerId === containerId;
  return ok([{ type: 'item.move', payload: { id: item.id, loc } }], same ? `rearranged ${item.name} in ${container.name}` : `put ${item.name} in ${container.name}`);
}

/** Put an item anywhere it fits in a container. */
export function storeAnywhere(world: Readonly<World>, item: Item, containerId: string): ActionResult {
  const container = world.items[containerId];
  if (!container) return fail('That container is gone');
  const spot = freeSpot(world, container, item);
  if (!spot) return fail(`${item.name} does not fit in ${container.name}`);
  return storeAction(world, item, containerId, spot.x, spot.y, spot.rotated);
}

export function dropAction(world: Readonly<World>, item: Item): ActionResult {
  const r = access(world);
  // Dropping what you hold still works with bound hands (you just let go).
  if (item.loc.at !== 'hand') {
    const why = ensureReach(world, item) ?? (item.loc.at === 'worn' ? (r.dress(item) ?? layerBlock(world, item)) : null);
    if (why) return fail(why);
  }
  return ok([{ type: 'item.move', payload: { id: item.id, loc: { at: 'place', placeId: world.player.placeId } } }], `put down ${item.name}`);
}

export function pickUpAction(world: Readonly<World>, item: Item): ActionResult {
  const why = ensureReach(world, item);
  if (why) return fail(why);
  const loc = stowLocation(world, item);
  if (loc.at === 'place') return fail(`You have no free hand or room for ${item.name}`);
  return ok([{ type: 'item.move', payload: { id: item.id, loc } }], `picked up ${item.name}`);
}

export function consumeAction(world: Readonly<World>, item: Item): ActionResult {
  const why = ensureReach(world, item) ?? (access(world).hold(item) && item.loc.at !== 'hand' ? access(world).hold(item) : null);
  if (why) return fail(why);
  if (!item.food) return fail(`${item.name} is not food or drink`);
  if (item.uses === 0) return fail(`${item.name} is empty`);
  const share = 1 / Math.max(1, ITEM_TEMPLATES[item.template]?.uses ?? 1);
  const kcal = Math.round(item.food.kcal * share);
  const waterL = Math.round(item.food.waterL * share * 1000) / 1000;
  const drink = item.kind === 'drink';
  return ok(
    [
      { type: 'body.activity', payload: { activity: drink ? 'drink' : 'meal' } },
      { type: 'clock.advance', payload: { seconds: drink ? 60 : 600 } },
      { type: 'body.intake', payload: { kcal, waterL, alcohol: item.tags.includes('alcohol') } },
      { type: 'item.use', payload: { id: item.id, uses: 1 } },
    ],
    `${drink ? 'drank from' : 'ate some of'} ${item.name}`,
  );
}

/** Ordinary clothes and a few things to begin with, cut to the body; for tests and empty worlds. */
export function starterKit(world: Readonly<World>): Patch[] {
  const taken: Record<string, true> = {};
  const add = (tpl: string, loc: ItemLocation, name?: string): string => {
    const id = itemId(world, name ?? tpl, taken);
    taken[id] = true;
    patches.push({ type: 'item.add', payload: makeItem(world, id, tpl, loc, name ? { name } : {}) });
    return id;
  };
  const patches: Patch[] = [];
  const W: ItemLocation = { at: 'worn' };
  for (const t of ['smallclothes', 'linen-shirt', 'breeches', 'wool-socks', 'leather-boots', 'leather-belt', 'wool-cloak']) add(t, W);
  const pouch = add('belt-pouch', W);
  const satchel = add('satchel', W);
  patches.push({ type: 'item.add', payload: makeItem(world, itemId(world, 'coins', taken), 'coins', { at: 'in', containerId: pouch, x: 0, y: 0, rotated: false }, { qty: 24, name: 'silver coins' }) });
  const into = (tpl: string, x: number, y: number, rotated = false) => add(tpl, { at: 'in', containerId: satchel, x, y, rotated });
  into('waterskin', 0, 0);
  into('bread', 2, 0);
  into('cheese', 4, 0);
  into('bandages', 2, 1);
  into('knife', 3, 1, true);
  into('tinderbox', 2, 2);
  return patches;
}

export { contents, held, worn };
