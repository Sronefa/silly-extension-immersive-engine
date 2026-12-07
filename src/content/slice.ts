import type { Patch } from '../core/patch';
import type { World } from '../core/world';

/**
 * The first polished slice (next steps): the Tallow Candle, the village of Hollowmere around it, and the east road
 * out to Ashford, in the Wend Vale of the Holy Crown of Aldreich (packs/fantasy/lore/aerth/80-places.json). The
 * atlas is not baked yet, so for now the slice sits on a PLACEHOLDER spot (SLICE.atlas) that moves once it is.
 */
export const SLICE = {
  startId: 'slice-tallow-candle',
  village: 'Hollowmere',
  inn: 'The Tallow Candle',
  town: 'Ashford',
  keeper: 'Odo Brack',
  server: 'Lisbet',
  /** PLACEHOLDER atlas spot, in km on the world map. Replace with the baked atlas position. */
  atlas: { x: 4200, y: 3100, placeholder: true },
  /** The east road to Ashford: km, and the bridge over the Wend on the way. */
  road: { km: 14, bridgeAt: 0.35, river: 'the Wend' },
} as const;

const known = (x: number, y: number, at: number) => ({ level: 'seen' as const, bx: x, by: y, r: 0, source: 'seen', at });

/** Is this the slice's inn (by name, as the creator writes it)? */
export function isSliceInn(world: Readonly<World>, placeId: string | null): boolean {
  let p = placeId ? world.places[placeId] : undefined;
  for (let i = 0; p && i < 6; i++) {
    if (p.name === SLICE.inn) return true;
    p = p.parentId ? world.places[p.parentId] : undefined;
  }
  return false;
}

/**
 * Put the slice on the world map: the village on its atlas spot, Ashford down the east road with its bridge, and
 * the player at the inn's door. Nothing when the village is not in this world or is already on the map.
 */
export function slicePatches(world: Readonly<World>): Patch[] {
  const village = Object.values(world.places).find((p) => p.name === SLICE.village && p.kind === 'settlement');
  if (!village || world.geo.sites[village.id]) return [];
  const now = world.clock.seconds;
  const { x, y } = SLICE.atlas;
  const out: Patch[] = [];
  out.push({ type: 'geo.site', payload: { placeId: village.id, x, y, altM: 60, terrain: 'farmland', climate: null, coast: false, walled: false, known: known(x, y, now) } } as Patch);
  let town = Object.values(world.places).find((p) => p.name === SLICE.town);
  if (!town) {
    town = { id: 'slice-ashford', name: SLICE.town, knownAs: 'a market town', nameKnown: true, kind: 'settlement', parentId: village.parentId, description: 'A market town with a wool hall, a day east along the road.', firstVisited: null };
    out.push({ type: 'place.upsert', payload: town } as Patch);
  }
  const tx = x + 12;
  const ty = y + 5;
  out.push({ type: 'geo.site', payload: { placeId: town.id, x: tx, y: ty, altM: 45, terrain: 'farmland', climate: null, coast: false, walled: true, known: { ...known(tx, ty, now), level: 'told' } } } as Patch);
  out.push({
    type: 'geo.route',
    payload: {
      id: 'slice-east-road',
      a: village.id,
      b: town.id,
      km: SLICE.road.km,
      kind: 'road',
      terrain: 'farmland',
      crossing: { kind: 'bridge', state: 'intact', since: null, at: SLICE.road.bridgeAt, water: SLICE.road.river },
      pass: false,
      known: { level: 'seen', source: 'seen', at: now },
    },
  } as Patch);
  out.push({ type: 'geo.pos', payload: { x, y } } as Patch);
  return out;
}
