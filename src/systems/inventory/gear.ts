import { z } from 'zod';
import type { Patch, PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import { skillTier } from '../body/skills';
import type { ActionResult } from './actions';
import { access, isCarried, isReachable } from './rules';
import type { Gear, Item } from './schema';

/**
 * Real upkeep for weapons and armor (agreed): edges dull with use, steel rusts when it is left wet and unoiled,
 * hafts crack and rings break. Sharpening, oiling and repairs undo it, with the right tool and some time.
 */

const RUSTLESS = new Set(['padded', 'leather', 'hardened-leather', 'cloth', 'staff', 'bow', 'sling', 'improvised', 'unarmed']);

export function rusts(g: Gear): boolean {
  return !RUSTLESS.has(g.family);
}

/** How a piece of gear looks, in words (shown as icon overlays later). */
export function gearWords(g: Gear): string[] {
  const out: string[] = [];
  if (g.edge < 0.4) out.push('blunt');
  else if (g.edge < 0.75) out.push('dull');
  if (g.rust > 0.6) out.push('badly rusted');
  else if (g.rust > 0.25) out.push('rusty');
  else if (g.rust > 0.08) out.push('spotted with rust');
  if (g.damage > 0.6) out.push('close to breaking');
  else if (g.damage > 0.3) out.push('chipped and worn');
  if (g.quality >= 2) out.push('masterwork');
  else if (g.quality <= -2) out.push('shoddy');
  return out;
}

const fail = (reason: string): ActionResult => ({ ok: false, reason });

function tool(world: Readonly<World>, tag: string): Item | undefined {
  return Object.values(world.items).find((i) => i.tags.includes(tag) && isCarried(world, i) && (i.uses === null || i.uses > 0));
}

function care(world: Readonly<World>, item: Item, toolTag: string, verb: string): { tool: Item } | { reason: string } {
  if (!item.gear) return { reason: `${item.name} needs no upkeep` };
  const why = access(world).fine ?? (isReachable(world, item) ? null : `${item.name} is not within reach`);
  if (why) return { reason: why };
  const t = tool(world, toolTag);
  if (!t) return { reason: `You need ${toolTag === 'whetstone' ? 'a whetstone' : toolTag === 'oil' ? 'weapon oil' : "an armorer's kit"} to ${verb} it` };
  return { tool: t };
}

function done(item: Item, gear: Gear, tool: Item, seconds: number, text: string, use: boolean): ActionResult {
  const patches: Patch[] = [
    { type: 'body.activity', payload: { activity: 'craft' } },
    { type: 'clock.advance', payload: { seconds } },
    { type: 'item.update', payload: { id: item.id, changes: { gear } } },
  ];
  if (use && tool.uses !== null) patches.push({ type: 'item.use', payload: { id: tool.id, uses: 1 } });
  patches.push({ type: 'player.action', payload: { text } });
  return { ok: true, patches };
}

/** Whetstone: back to a keen edge (a skilled hand gets it keener, faster). Rust on the edge comes off too. */
export function sharpenAction(world: Readonly<World>, item: Item): ActionResult {
  const c = care(world, item, 'whetstone', 'sharpen');
  if ('reason' in c) return fail(c.reason);
  const g = item.gear!;
  if (g.edge > 0.97 && g.rust < 0.05) return fail(`${item.name} is already keen`);
  const skill = Math.max(skillTier(world.body, 'smithing'), skillTier(world.body, 'blades') - 1);
  const edge = Math.min(1, Math.max(g.edge, 0.75 + skill * 0.05));
  return done(item, { ...g, edge, rust: Math.max(0, g.rust - 0.15) }, c.tool, 900 - skill * 90, `sharpened ${item.name}`, false);
}

/** Oil: keeps rust away for a week or so and takes the worst of it off. */
export function oilAction(world: Readonly<World>, item: Item): ActionResult {
  const c = care(world, item, 'oil', 'oil');
  if ('reason' in c) return fail(c.reason);
  const g = item.gear!;
  if (!rusts(g)) return fail(`${item.name} does not need oil`);
  return done(item, { ...g, rust: g.rust * 0.6, lastCare: world.clock.seconds }, c.tool, 300, `oiled ${item.name}`, true);
}

/** Armorer's kit: rivets, new straps, a re-wrapped grip. Takes a while; skill decides how much it mends. */
export function repairAction(world: Readonly<World>, item: Item): ActionResult {
  const c = care(world, item, 'repair', 'repair');
  if ('reason' in c) return fail(c.reason);
  const g = item.gear!;
  if (g.damage < 0.05) return fail(`${item.name} is sound`);
  const skill = Math.max(skillTier(world.body, 'smithing'), skillTier(world.body, 'tailoring'));
  return done(item, { ...g, damage: Math.max(0, g.damage - 0.25 - skill * 0.08) }, c.tool, 3600, `repaired ${item.name}`, true);
}

/** The upkeep a piece of gear could use right now (for the item menu). */
export function upkeepOptions(world: Readonly<World>, item: Item): { id: 'sharpen' | 'oil' | 'repair'; label: string; result: ActionResult }[] {
  if (!item.gear) return [];
  const out: { id: 'sharpen' | 'oil' | 'repair'; label: string; result: ActionResult }[] = [];
  if (item.kind === 'weapon' || item.template === 'knife') out.push({ id: 'sharpen', label: 'Sharpen', result: sharpenAction(world, item) });
  if (rusts(item.gear)) out.push({ id: 'oil', label: 'Oil', result: oilAction(world, item) });
  if (item.gear.damage >= 0.05) out.push({ id: 'repair', label: 'Repair', result: repairAction(world, item) });
  return out;
}

/** Daily: steel that is carried wet and unoiled rusts; oiled steel holds for a week. Pure time, no rolls. */
export const gearWeather: PatchDefinition<{ day: number }> = {
  type: 'gear.weather',
  payload: z.object({ day: z.number().int().nonnegative() }),
  apply: (d) => {
    const now = d.clock.seconds;
    const wetBody = d.body.needs.wet > 50;
    for (const it of Object.values(d.items)) {
      const g = it.gear;
      if (!g || !rusts(g)) continue;
      const wet = it.state.wet > 30 || (wetBody && isCarried(d, it));
      const oiled = g.lastCare !== null && now - g.lastCare < 7 * 86400;
      const rate = (wet ? 0.03 : 0.003) * (oiled ? 0.15 : 1);
      g.rust = Math.min(1, g.rust + rate);
    }
  },
};

export function gearTicker(world: Readonly<World>, at: number): Patch[] {
  return Object.values(world.items).some((i) => i.gear && rusts(i.gear)) ? [{ type: 'gear.weather', payload: { day: Math.floor(at / 86400) } }] : [];
}
