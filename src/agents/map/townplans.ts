import type { World } from '../../core/world';
import type { HouseUse, TownPlan } from '../../systems/townlife/schema';
import { townPlans } from './outdoor';

/**
 * The settlements' street plans as the living-town engine reads them: the map generator's own plans (outdoor.ts
 * `townPlans`, with house uses, the square and the well), so walkers and the drawn houses always agree.
 */
export function townPlansStub(world: Readonly<World>): TownPlan[] {
  return fromMapPlans(townPlans(world));
}

const USES: ReadonlySet<string> = new Set(['home', 'tavern', 'smithy', 'bakery', 'shop', 'temple', 'stable', 'farm', 'workshop', 'warehouse']);
/** The map generator's words for a house that the town engine knows by another. */
const USE_ALIASES: Record<string, HouseUse> = { mill: 'workshop', hall: 'home', inn: 'tavern', forge: 'smithy', chapel: 'temple', store: 'shop', barn: 'farm' };

/**
 * The map generator's plans (outdoor.ts `townPlans`) as the town engine reads them: its house uses
 * mapped onto the engine's, unknown ones left for the engine to choose.
 */
export function fromMapPlans(
  plans: readonly { id: string; name: string; row: number; col: number; R: number; big: boolean; square?: TownPlan['square']; well?: [number, number]; houses: readonly { n: number; door: [number, number]; side: '-y' | '-x'; r0: number; c0: number; r1: number; c1: number; use?: string; storeys?: number }[] }[],
): TownPlan[] {
  return plans.map((p) => ({
    id: p.id,
    name: p.name,
    row: p.row,
    col: p.col,
    R: p.R,
    big: p.big,
    ...(p.square ? { square: p.square } : {}),
    ...(p.well ? { well: p.well } : {}),
    houses: p.houses.map((h) => {
      const use = h.use ? (USES.has(h.use) ? (h.use as HouseUse) : USE_ALIASES[h.use]) : undefined;
      return { n: h.n, door: h.door, side: h.side, r0: h.r0, c0: h.c0, r1: h.r1, c1: h.c1, ...(use ? { use } : {}), ...(h.storeys ? { storeys: h.storeys } : {}) };
    }),
  }));
}
