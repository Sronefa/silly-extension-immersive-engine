import type { World } from '../../core/world';
import { capabilities, profile } from '../body/profile';
import type { Item, ItemLocation, Layer, RestraintKind, Slot } from './schema';
import { LAYERS, RESTRAINT_SLOT, SLOT_CAPACITY } from './schema';

/**
 * Inventory rules. Physical checks (does it fit, is the slot free, is the grid cell empty) are what patches
 * enforce; player checks (can your own hands do it while cuffed) are what menus enforce on top.
 */

export function items(world: Readonly<World>): Item[] {
  return Object.values(world.items);
}

export function contents(world: Readonly<World>, containerId: string): Item[] {
  return items(world).filter((i) => i.loc.at === 'in' && i.loc.containerId === containerId);
}

export function worn(world: Readonly<World>): Item[] {
  return items(world).filter((i) => i.loc.at === 'worn');
}

export function held(world: Readonly<World>): Item[] {
  return items(world).filter((i) => i.loc.at === 'hand');
}

/** The container an item sits in, then that one's container, and so on. */
export function containerChain(world: Readonly<World>, item: Item): Item[] {
  const out: Item[] = [];
  let cur: Item | undefined = item;
  for (let n = 0; cur && cur.loc.at === 'in' && n < 30; n++) {
    cur = world.items[cur.loc.containerId];
    if (cur) out.push(cur);
  }
  return out;
}

/** Where the item is at the top of its container chain. */
export function rootLocation(world: Readonly<World>, item: Item): ItemLocation {
  const chain = containerChain(world, item);
  return (chain[chain.length - 1] ?? item).loc;
}

/** On the player's body: in a hand, worn, or inside something that is. */
export function isCarried(world: Readonly<World>, item: Item): boolean {
  const root = rootLocation(world, item);
  return root.at === 'hand' || root.at === 'worn';
}

/** Lying where the player is (or inside something that does). */
export function isHere(world: Readonly<World>, item: Item): boolean {
  const root = rootLocation(world, item);
  return root.at === 'place' && root.placeId === world.player.placeId;
}

export function isReachable(world: Readonly<World>, item: Item): boolean {
  return isCarried(world, item) || isHere(world, item);
}

/** Total weight of an item with everything inside it, kg. */
export function totalWeight(world: Readonly<World>, item: Item, depth = 0): number {
  const own = item.weightKg * item.qty;
  if (!item.container || depth > 30) return own;
  return own + contents(world, item.id).reduce((s, c) => s + totalWeight(world, c, depth + 1), 0);
}

export function carriedWeight(world: Readonly<World>): number {
  return items(world)
    .filter((i) => i.loc.at === 'hand' || i.loc.at === 'worn')
    .reduce((s, i) => s + totalWeight(world, i), 0);
}

export function footprint(item: Item, rotated: boolean): [number, number] {
  return rotated ? [item.size[1], item.size[0]] : [item.size[0], item.size[1]];
}

/** Would `item` fit in `container` at (x, y)? Returns a reason or null. */
export function gridCheck(world: Readonly<World>, container: Item, item: Item, x: number | null, y: number | null, rotated: boolean): string | null {
  const c = container.container;
  if (!c) return `${container.name} is not a container`;
  if (container.id === item.id) return `${item.name} cannot go inside itself`;
  if (containerChain(world, container).some((x) => x.id === item.id)) return `${container.name} is inside ${item.name}`;
  const others = contents(world, container.id).filter((i) => i.id !== item.id);
  const load = others.reduce((s, i) => s + totalWeight(world, i), 0) + totalWeight(world, item);
  if (load > c.capacityKg + 1e-9) return `${container.name} cannot hold that much weight`;
  if (!c.grid) return null;
  if (x === null || y === null) return `${container.name} needs a grid position`;
  const [w, h] = footprint(item, rotated);
  if (x + w > c.grid[0] || y + h > c.grid[1]) return `${item.name} does not fit in ${container.name}`;
  for (const o of others) {
    if (o.loc.at !== 'in' || o.loc.x === null || o.loc.y === null) continue;
    const [ow, oh] = footprint(o, o.loc.rotated);
    if (x < o.loc.x + ow && o.loc.x < x + w && y < o.loc.y + oh && o.loc.y < y + h) return `${item.name} would overlap ${o.name}`;
  }
  return null;
}

/** First free spot in a container (tries both rotations), or null. */
export function freeSpot(world: Readonly<World>, container: Item, item: Item): { x: number | null; y: number | null; rotated: boolean } | null {
  const c = container.container;
  if (!c) return null;
  if (!c.grid) return gridCheck(world, container, item, null, null, false) ? null : { x: null, y: null, rotated: false };
  for (const rotated of item.size[0] === item.size[1] ? [false] : [false, true]) {
    for (let y = 0; y < c.grid[1]; y++) for (let x = 0; x < c.grid[0]; x++) if (!gridCheck(world, container, item, x, y, rotated)) return { x, y, rotated };
  }
  return null;
}

export function layerIndex(layer: Layer): number {
  return LAYERS.indexOf(layer);
}

/** Items worn on a slot, inner first. */
export function wornOn(world: Readonly<World>, slot: Slot): Item[] {
  return worn(world)
    .filter((i) => i.garment?.slots.includes(slot) || (i.restraint && RESTRAINT_SLOT[i.restraint.kind] === slot))
    .sort((a, b) => layerIndex(a.garment?.layer ?? 'restraint') - layerIndex(b.garment?.layer ?? 'restraint'));
}

/** The slots an item occupies when worn, with its layer. */
export function wornSlots(item: Item): { slots: Slot[]; layer: Layer } | null {
  if (item.restraint) return { slots: [RESTRAINT_SLOT[item.restraint.kind]], layer: 'restraint' };
  if (item.garment) return { slots: item.garment.slots, layer: item.garment.layer };
  return null;
}

/** Does the garment fit the body as it is now? */
export function fitCheck(world: Readonly<World>, item: Item): string | null {
  if (!item.garment && !item.restraint) return null;
  const fit = item.garment?.fitCm ?? world.body.heightCm;
  const h = profile(world.body).heightCm;
  if (h < fit * 0.85) return `${item.name} is far too big for you`;
  if (h > fit * 1.15) return `${item.name} is far too small for you`;
  return null;
}

/** Physical check for wearing: it is wearable, it fits, and the slots on its layer are free. */
export function wearCheck(world: Readonly<World>, item: Item): string | null {
  const ws = wornSlots(item);
  if (!ws) return `${item.name} cannot be worn`;
  const fit = fitCheck(world, item);
  if (fit) return fit;
  for (const slot of ws.slots) {
    const same = wornOn(world, slot).filter((o) => o.id !== item.id && wornSlots(o)?.layer === ws.layer);
    if (same.length >= (SLOT_CAPACITY[slot] ?? 1)) return `You already wear ${same[0]!.name} there`;
  }
  if (ws.slots.includes('belt') && !worn(world).some((o) => o.id !== item.id && o.garment?.slots.includes('waist'))) return `${item.name} needs a belt to hang from`;
  return null;
}

/** Physical check for holding: free hand(s) and not too heavy. */
export function holdCheck(world: Readonly<World>, item: Item, hand: 'left' | 'right' | 'both'): string | null {
  const others = held(world).filter((i) => i.id !== item.id);
  const busy = (h: 'left' | 'right') => others.some((o) => o.loc.at === 'hand' && (o.loc.hand === h || o.loc.hand === 'both'));
  if (item.twoHanded && hand !== 'both') return `${item.name} needs both hands`;
  if (hand === 'both' ? busy('left') || busy('right') : busy(hand)) return 'That hand is not free';
  const lift = capabilities(world.body).liftKg;
  if (totalWeight(world, item) > lift) return `${item.name} is too heavy for you to lift`;
  const lost = profile(world.body).lostParts;
  if ((hand === 'left' || hand === 'both') && lost.some((p) => p === 'left hand' || p === 'left arm')) return 'You have no left hand';
  if ((hand === 'right' || hand === 'both') && lost.some((p) => p === 'right hand' || p === 'right arm')) return 'You have no right hand';
  return null;
}

/** Physical check for any location (what item.add and item.move enforce). */
export function placementCheck(world: Readonly<World>, item: Item, loc: ItemLocation): string | null {
  switch (loc.at) {
    case 'hand':
      return holdCheck(world, item, loc.hand);
    case 'worn':
      return wearCheck(world, item);
    case 'in': {
      const c = world.items[loc.containerId];
      if (!c) return `Unknown container ${loc.containerId}`;
      return gridCheck(world, c, item, loc.x, loc.y, loc.rotated);
    }
    case 'place':
      return loc.placeId !== null && !world.places[loc.placeId] ? `Unknown place ${loc.placeId}` : null;
    case 'npc':
      return world.npcs[loc.npcId] ? null : `Unknown person ${loc.npcId}`;
  }
}

export interface RestraintState {
  wrists: 'free' | 'front' | 'behind';
  ankles: boolean;
  gagged: boolean;
  blind: boolean;
  collared: boolean;
  /** The restraint items worn, for words. */
  items: Item[];
}

export function restraints(world: Readonly<World>): RestraintState {
  const on = worn(world).filter((i) => i.restraint);
  const has = (k: RestraintKind) => on.some((i) => i.restraint!.kind === k);
  return {
    wrists: has('wrists-behind') ? 'behind' : has('wrists-front') ? 'front' : 'free',
    ankles: has('ankles'),
    gagged: has('gag'),
    blind: has('blindfold'),
    collared: has('collar'),
    items: on,
  };
}

/** What your own body can do with its hands right now, as reasons (null = allowed). */
export interface Access {
  /** Rummaging through your things (the Inventory screen). */
  inventory: string | null;
  /** Treating your own wounds with your hands. */
  treat: string | null;
  /** Fine work: stitching, splinting, crafting. */
  fine: string | null;
  /** Putting clothes on or taking them off. */
  dress: (item: Item) => string | null;
  hold: (item: Item) => string | null;
}

const UPPER: readonly Slot[] = ['torso', 'arms', 'shoulders', 'chest', 'hands', 'back', 'wrists', 'hip', 'belt'];

export function access(world: Readonly<World>): Access {
  const r = restraints(world);
  const status = world.body.status;
  const out = status === 'dead' ? 'You are dead' : status === 'unconscious' ? 'You are unconscious' : status === 'asleep' ? 'You are asleep' : null;
  const behind = r.wrists === 'behind' ? 'Your hands are bound behind your back' : null;
  const front = r.wrists === 'front' ? 'Your wrists are bound together' : null;
  return {
    inventory: out ?? (behind ? `${behind}; you cannot reach your things.` : null),
    treat: out ?? behind,
    fine: out ?? behind ?? front,
    dress: (item) => {
      if (out) return out;
      if (item.restraint) {
        if (item.restraint.locked) return `${item.name} is locked`;
        if (r.wrists !== 'free' && (item.restraint.kind === 'wrists-behind' || item.restraint.kind === 'wrists-front')) return 'You cannot untie your own wrists';
        if (behind) return behind;
        return null;
      }
      if (item.garment?.locked) return `${item.name} is locked on you`;
      if (behind) return behind;
      if (front && wornSlots(item)?.slots.some((s) => UPPER.includes(s))) return `${front}; you cannot get that over your arms`;
      return null;
    },
    hold: (item) => {
      if (out) return out;
      if (behind) return behind;
      if (front && held(world).some((i) => i.id !== item.id)) return `${front}; you can only hold one thing`;
      return null;
    },
  };
}

/** Can the wearer take this off without first removing what lies over it? */
export function layerBlock(world: Readonly<World>, item: Item): string | null {
  const ws = wornSlots(item);
  if (!ws || ws.layer === 'restraint') return null;
  const carry: Slot[] = ['belt', 'hip', 'back'];
  for (const slot of ws.slots) {
    if (carry.includes(slot)) continue;
    const over = wornOn(world, slot).find((o) => o.id !== item.id && o.garment && layerIndex(o.garment.layer) > layerIndex(ws.layer) && o.garment.layer !== 'over');
    if (over) return `Take off ${over.name} first`;
  }
  if (ws.slots.includes('waist')) {
    const hanging = worn(world).find((o) => o.garment?.slots.includes('belt'));
    if (hanging) return `Take ${hanging.name} off the belt first`;
  }
  return null;
}

/** Warmth of what is worn, with wet clothes losing most of theirs. */
export function insulation(world: Readonly<World>): number {
  return worn(world).reduce((s, i) => s + (i.garment?.warmth ?? 0) * (1 - (i.state.wet / 100) * 0.75), 0);
}

export function encumbrance(world: Readonly<World>): { kg: number; ratio: number; word: string } {
  const kg = carriedWeight(world);
  const ratio = kg / Math.max(1e-6, capabilities(world.body).carryKg);
  const word = ratio < 0.5 ? 'travelling light' : ratio < 1 ? 'laden' : ratio < 1.6 ? 'heavily laden' : ratio < 2.5 ? 'staggering under the load' : 'overloaded';
  return { kg, ratio, word };
}
