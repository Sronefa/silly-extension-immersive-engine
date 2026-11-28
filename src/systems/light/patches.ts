import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { removeItem } from '../inventory/patches';
import { isCarried, isHere } from '../inventory/rules';
import { environment } from '../body/physiology';
import { weatherAt } from '../weather/model';
import { lightKind, SOURCE_FUEL_MIN } from './model';
import { FIXTURES, LIGHT_KINDS, OPENINGS } from './schema';

/** Light a lamp, torch or candle, or put it out. Lighting needs fuel. */
export const lightSet: PatchDefinition<{ itemId: string; lit: boolean }> = {
  type: 'light.set',
  payload: z.object({ itemId: z.string().min(1), lit: z.boolean() }),
  validate: (w, p) => {
    const item = w.items[p.itemId];
    if (!item) return `Unknown item ${p.itemId}`;
    const kind = lightKind(item);
    if (!kind) return `${item.name} does not burn`;
    const s = w.light.sources[p.itemId];
    if (p.lit && s && s.fuelMin <= 0) return kind === 'lantern' || kind === 'lamp' ? `The ${item.name} is out of oil` : `The ${item.name} is burnt out`;
    return null;
  },
  apply: (d, p) => {
    const item = d.items[p.itemId]!;
    const kind = lightKind(item)!;
    const s = (d.light.sources[p.itemId] ??= { kind, lit: false, fuelMin: SOURCE_FUEL_MIN[kind], last: d.clock.seconds });
    s.lit = p.lit;
    s.last = d.clock.seconds;
  },
};

/** Fill a lantern or lamp from a flask of lamp oil (one use of the flask). */
export const lightRefuel: PatchDefinition<{ itemId: string; fuelId: string }> = {
  type: 'light.refuel',
  payload: z.object({ itemId: z.string().min(1), fuelId: z.string().min(1) }),
  validate: (w, p) => {
    const item = w.items[p.itemId];
    const fuel = w.items[p.fuelId];
    if (!item || !fuel) return 'Unknown item';
    const kind = lightKind(item);
    if (kind !== 'lantern' && kind !== 'lamp') return `${item.name} takes no oil`;
    if (!fuel.tags.includes('lamp-oil')) return `${fuel.name} is not lamp oil`;
    if (fuel.uses !== null && fuel.uses <= 0) return `${fuel.name} is empty`;
    return null;
  },
  apply: (d, p) => {
    const item = d.items[p.itemId]!;
    const kind = lightKind(item)!;
    const s = (d.light.sources[p.itemId] ??= { kind, lit: false, fuelMin: 0, last: d.clock.seconds });
    s.fuelMin = SOURCE_FUEL_MIN[kind];
    s.last = d.clock.seconds;
    const fuel = d.items[p.fuelId]!;
    if (fuel.uses !== null) {
      fuel.uses -= 1;
      if (fuel.uses <= 0 && fuel.qty <= 1) removeItem(d, fuel.id);
      else if (fuel.uses <= 0) {
        fuel.qty -= 1;
        fuel.uses = 4;
      }
    }
  },
};

/**
 * Lights burn down over time; rain and wind put out what is not shielded outdoors (a candle in any wind, a torch
 * in a downpour or a gale, a lantern only in a storm). Stable rolls, so a replay burns the same.
 */
export const lightBurn: PatchDefinition<{ until: number }> = {
  type: 'light.burn',
  payload: z.object({ until: z.number().int().nonnegative() }),
  apply: (d, p) => {
    const env = environment(d, p.until);
    const open = env.shelter === 'open';
    const w = open ? weatherAt(d, d.geo.pos.x, d.geo.pos.y, p.until) : null;
    for (const [id, s] of Object.entries(d.light.sources)) {
      const item = d.items[id];
      if (!item) {
        delete d.light.sources[id];
        continue;
      }
      if (!s.lit) {
        s.last = p.until;
        continue;
      }
      const mins = Math.max(0, (p.until - s.last) / 60);
      s.last = p.until;
      if (s.kind !== 'magic') s.fuelMin = Math.max(0, s.fuelMin - mins);
      if (s.fuelMin <= 0) {
        s.lit = false;
        if (s.kind === 'torch' || s.kind === 'candle') {
          item.state.broken = true;
          if (!/burnt/.test(item.name)) item.name = `burnt-out ${item.name}`.slice(0, 80);
        }
        continue;
      }
      const withPlayer = isCarried(d, item) || isHere(d, item);
      if (!w || !withPlayer) continue;
      const wet = w.kind === 'downpour' ? 0.5 : w.kind === 'rain' || w.kind === 'sleet' || w.kind === 'hail' ? 0.2 : w.kind === 'snow' ? 0.1 : 0;
      const douse =
        s.kind === 'candle' ? (w.wind >= 1 || wet > 0 ? 0.85 : 0.05) : s.kind === 'torch' ? Math.min(0.9, wet + (w.wind === 3 ? 0.3 : 0)) : s.kind === 'lantern' || s.kind === 'lamp' ? (w.wind === 3 ? 0.08 : 0) : 0;
      if (douse > 0 && stableRoll(d.id, 'douse', id, Math.floor(p.until / 600)) < douse * Math.min(1, mins / 10)) s.lit = false;
    }
  },
};

/** How a place is lit (from the story): windows and fixtures. */
export const lightPlace: PatchDefinition<{ placeId: string; openings?: (typeof OPENINGS)[number]; fixtures?: (typeof FIXTURES)[number] }> = {
  type: 'light.place',
  payload: z.object({ placeId: z.string().min(1), openings: z.enum(OPENINGS).optional(), fixtures: z.enum(FIXTURES).optional() }),
  validate: (w, p) => (w.places[p.placeId] ? null : `Unknown place ${p.placeId}`),
  apply: (d, p) => {
    const kind = d.places[p.placeId]!.kind;
    const cur = (d.light.places[p.placeId] ??= { openings: kind === 'outdoors' || kind === 'region' || kind === 'settlement' ? 'open' : 'few', fixtures: 'none', at: d.clock.seconds });
    if (p.openings) cur.openings = p.openings;
    if (p.fixtures) cur.fixtures = p.fixtures;
    cur.at = d.clock.seconds;
  },
};

/** The eyes adapt to the light. */
export const lightEyes: PatchDefinition<{ log: number }> = {
  type: 'light.eyes',
  payload: z.object({ log: z.number().min(-7).max(7) }),
  apply: (d, p) => {
    d.light.eyes = { log: p.log, at: d.clock.seconds };
  },
};

export const LIGHT_PATCHES = [lightSet, lightRefuel, lightBurn, lightPlace, lightEyes];

/** The burn tick: only when something is lit, so quiet worlds cost nothing. */
export function burnTick(world: Readonly<World>, at: number): Patch[] {
  return Object.values(world.light.sources).some((s) => s.lit) ? [{ type: 'light.burn', payload: { until: at } }] : [];
}

export { LIGHT_KINDS };
