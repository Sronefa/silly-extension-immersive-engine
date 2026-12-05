import { describe, expect, it } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import { CHUNK, OutdoorService, crossingAt, landTile } from '../../src/agents/map/outdoor';
import { compileGrid } from '../../src/game/grid';
import { findPath } from '../../src/game/nav';
import { parsePack, parsePlace } from '../../src/game/pack';
import type { GameEvent } from '../../src/game/session';
import { PlaceSession } from '../../src/game/session';
import { landWorld } from './outdoor-fixture';

const pack = parsePack(packJson);

function service() {
  const store = new Map<string, unknown>();
  const bulk = { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, structuredClone(v)), remove: async (k: string) => void store.delete(k) };
  return { o: new OutdoorService(bulk), store };
}

describe('outdoors', () => {
  it('builds a window of chunks around the player, saved once seen and never changed', async () => {
    const { o, store } = service();
    const w = landWorld();
    const a = await o.window(w);
    expect(a.place.floor.length).toBe(CHUNK * 3);
    expect(a.place.name).toBe('Millbrook');
    expect([...store.keys()].filter((k) => k.startsWith('iee:chunk:land:')).length).toBe(9);
    // The world map changes later (the village was really a town): what was seen stays.
    w.geo.sites.mill!.terrain = 'desert';
    const b = await o.window(w);
    expect(b.place.floor).toEqual(a.place.floor);
    // It parses as a game place, and you start on open ground.
    const def = parsePlace(a.place, pack);
    const g = compileGrid(def, pack);
    expect(g.walk[Math.floor(a.start[1]) * g.cols + Math.floor(a.start[0])]).toBe(true);
  });

  it('lays out a village: a square with a well, streets, houses; the story buildings get doors', async () => {
    const { o } = service();
    const w = landWorld();
    const win = await o.window(w);
    const ids = win.place.props.map((p) => p.id);
    expect(ids).toContain('well');
    const doors = win.place.props.filter((p) => p.id === 'house-door');
    expect(doors.length).toBeGreaterThan(6);
    const owned = doors.filter((d) => d.params?.building);
    expect(owned.map((d) => d.params!.building).sort()).toEqual(['inn', 'smithy']);
    expect(doors.filter((d) => d.locked).length).toBe(doors.length - 2);
    expect(win.place.floor.join('')).toMatch(/h/);
    // Houses are whole buildings now, each with a pitched roof (or a flat one in the desert).
    expect(win.place.buildings!.length).toBeGreaterThan(6);
    // The door of the inn, on the map, is where you step out.
    const inn = owned.find((d) => d.params!.building === 'inn')!;
    const out = o.doorOf(w, 'inn')!;
    expect(Math.hypot(out[0] - win.origin[0] - inn.at[0] - 0.5, out[1] - win.origin[1] - inn.at[1] - 0.5)).toBeLessThan(0.6);
  });

  it('crosses the river the way the map says: ford, bridge, ferry, or a bridge that is gone', () => {
    const w = landWorld();
    const at = crossingAt(w, 'r1')!;
    const road = (world = w) => landTile(world, Math.round(at[0]), Math.round(at[1])).floor;
    expect(road()).toBe('water-shallow');
    // Off the road the river is deep.
    const banks = [-30, 30].map((dr) => {
      for (let dc = -12; dc <= 12; dc++) if (landTile(w, Math.round(at[0]) + dr, Math.round(at[1]) + dc).floor === 'water-deep') return true;
      return false;
    });
    expect(banks).toEqual([true, true]);
    w.geo.routes.r1!.crossing!.kind = 'bridge';
    expect(road()).toBe('bridge');
    w.geo.routes.r1!.crossing!.state = 'gone';
    expect(road()).toBe('water-deep');
    w.geo.routes.r1!.crossing = { kind: 'ferry', state: 'intact', since: null, at: 0.5, water: 'the Wend' };
    expect(road()).toBe('water-deep');
  });

  it('walks the road across the ford', async () => {
    const { o } = service();
    const w = landWorld();
    const at = crossingAt(w, 'r1')!;
    const win = await o.window(w, at);
    const def = parsePlace(win.place, pack);
    const g = compileGrid(def, pack);
    const lx = at[1] - win.origin[1];
    const ly = at[0] - win.origin[0];
    const west = { x: lx - 15, y: ly };
    const east = { x: lx + 15, y: ly };
    const onRoad = (p: { x: number; y: number }) => {
      for (let dy = -4; dy <= 4; dy++) {
        const r = Math.floor(p.y + dy);
        const c = Math.floor(p.x);
        if (['d', 'c'].includes(win.place.floor[r]![c]!)) return { x: c + 0.5, y: r + 0.5 };
      }
      return null;
    };
    const a = onRoad(west)!;
    const b = onRoad(east)!;
    expect(a && b).toBeTruthy();
    expect(findPath(g, a, b, 0.2)).toBeTruthy();
  });

  it('thins the woods near a village', () => {
    const w = landWorld();
    const trees = (row: number, col: number) => {
      let n = 0;
      for (let r = 0; r < 40; r++) for (let c = 0; c < 40; c++) if (/^tree/.test(landTile(w, row + r, col + c).prop ?? '')) n++;
      return n;
    };
    // Deep in the Greywood against the edge of Ashford's fields.
    const deep = trees(-820, 580);
    const edge = trees(-20, 1120 - 90);
    expect(deep).toBeGreaterThan(edge * 2);
    expect(deep).toBeGreaterThan(150);
  });

  it('bounds the country: hedged fields in the lowland, walled sheep runs in the hills', async () => {
    const count = async (w: ReturnType<typeof landWorld>) => {
      const n: Record<string, number> = {};
      // Millbrook's fields a little west of the village.
      const win = await service().o.window(w, [10, -260]);
      for (const p of win.place.props ?? []) n[p.id] = (n[p.id] ?? 0) + 1;
      return n;
    };
    const low = await count(landWorld());
    expect((low['hedge-x'] ?? 0) + (low['hedge-y'] ?? 0) + (low['wall-x'] ?? 0) + (low['wall-y'] ?? 0)).toBeGreaterThan(40);
    // The same village set in hill country.
    const hw = landWorld();
    hw.geo.sites.mill!.terrain = 'hills';
    hw.geo.sites.mill!.altM = 320;
    const hill = await count(hw);
    expect((hill['wall-x'] ?? 0) + (hill['wall-y'] ?? 0)).toBeGreaterThan(30);
    expect(hill['hedge-x'] ?? 0).toBe(0);
    expect(hill.sheep ?? 0).toBeGreaterThan(0);
  });

  it('puts a coastal village on the sea: a beach, a pier down its main street, boats moored along it', async () => {
    const w = landWorld();
    w.geo.sites.mill!.coast = true;
    const { o } = service();
    const h = o.harboursNear(w, [0, 0], 200)[0]!;
    expect(h).toBeDefined();
    const win = await o.window(w, h.at);
    const floors = win.place.floor.join('');
    const n = (re: RegExp) => (floors.match(re) ?? []).length;
    const legend = (win.place as unknown as { legend: Record<string, string> }).legend;
    const ch = (name: string) => Object.entries(legend).find(([, v]) => v === name)?.[0] ?? '?';
    expect(n(new RegExp(`[${ch('water-deep')}${ch('water-shallow')}]`, 'g'))).toBeGreaterThan(300);
    expect(n(new RegExp(ch('bridge'), 'g'))).toBeGreaterThan(20);
    expect(n(new RegExp(ch('sand'), 'g'))).toBeGreaterThan(10);
    expect(win.place.props?.filter((p) => p.id === 'boat').length).toBeGreaterThan(0);
    // Inland villages stay dry.
    expect(o.harboursNear(landWorld(), [0, 0], 200)).toEqual([]);
  });

  it('opens a house door to the building inside, and moves the map on near the edge', async () => {
    const { o } = service();
    const w = landWorld();
    const win = await o.window(w);
    const s = new PlaceSession(parsePlace(win.place, pack), pack);
    const events: GameEvent[] = [];
    s.onEvent = (e) => events.push(e);
    const door = s.grid.props.find((p) => p.id === 'house-door' && p.params.building === 'inn')!;
    expect(s.verbsFor({ kind: 'prop', index: door.index }).map((v) => v.id)).toContain('enter');
    s.placePlayer(door.c + 0.5, door.r + 0.5);
    s.act({ kind: 'prop', index: door.index }, 'enter');
    expect(events.at(-1)).toMatchObject({ type: 'exit', to: 'building:inn' });
    const locked = s.grid.props.find((p) => p.id === 'house-door' && p.locked)!;
    s.placePlayer(locked.c + 0.5, locked.r + 0.5);
    s.act({ kind: 'prop', index: locked.index }, 'enter');
    expect(events.at(-1)).toMatchObject({ type: 'say' });
    // Near the edge of the window, the map moves on.
    s.edgeMargin = 12;
    s.placePlayer(win.start[0], win.start[1]);
    expect(s.walkTo(win.start[0], 10.5) || s.walkTo(win.start[0] + 1, 10.5)).toBe(true);
    for (let t = 0; t < 30 * 30 && !events.some((e) => e.type === 'edge'); t++) s.update(1 / 30, { dx: 0, dy: 0 });
    expect(events.some((e) => e.type === 'edge')).toBe(true);
  });
});
