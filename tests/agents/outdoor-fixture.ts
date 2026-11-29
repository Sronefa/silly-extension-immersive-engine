import { createWorld } from '../../src/core/world';
import type { World } from '../../src/core/world';
import type { Route, Site } from '../../src/systems/travel/schema';

const known = { level: 'seen' as const, bx: 0, by: 0, r: 0, source: 'seen', at: 0 };

export function site(placeId: string, x: number, y: number, terrain: Site['terrain'], extra: Partial<Site> = {}): Site {
  return { placeId, x, y, altM: 120, terrain, climate: null, coast: false, walled: false, known: { ...known, bx: x, by: y }, ...extra };
}

export function route(id: string, a: string, b: string, km: number, kind: Route['kind'], crossing: Route['crossing'] = null, terrain: Route['terrain'] = 'plains'): Route {
  return { id, a, b, km, kind, terrain, crossing, pass: false, known: { level: 'seen', source: 'seen', at: 0 } };
}

/** A village (Millbrook) with an inn and a smithy, a road east through a ford to a forest hamlet. */
export function landWorld(): World {
  const w = createWorld('land');
  const place = (id: string, name: string, kind: World['places'][string]['kind'], parentId: string | null) =>
    (w.places[id] = { id, name, knownAs: '', nameKnown: true, kind, parentId, description: '', firstVisited: null });
  place('mill', 'Millbrook', 'settlement', null);
  place('inn', 'The Gilded Gull', 'building', 'mill');
  place('smithy', "Bram's smithy", 'building', 'mill');
  place('tap', 'the taproom', 'room', 'inn');
  place('ash', 'Ashford', 'settlement', null);
  place('wood', 'the Greywood', 'outdoors', null);
  w.geo.sites.mill = site('mill', 0, 0, 'farmland');
  w.geo.sites.ash = site('ash', 1.2, 0, 'forest');
  w.geo.sites.wood = site('wood', 0.6, 0.8, 'forest');
  w.geo.routes.r1 = route('r1', 'mill', 'ash', 1.3, 'road', { kind: 'ford', state: 'intact', since: null, at: 0.5, water: 'the Wend' });
  w.player.placeId = 'mill';
  w.geo.pos = { x: 0, y: 0 };
  w.geo.belief = { x: 0, y: 0, r: 0 };
  return w;
}
