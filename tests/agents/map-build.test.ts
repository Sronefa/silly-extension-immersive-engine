import { describe, expect, it } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import { buildPlace } from '../../src/agents/map/build';
import type { Plan } from '../../src/agents/map/plan';
import { PlanSchema, purposeOf, sketchPlan } from '../../src/agents/map/plan';
import { compileGrid, edgeOpen } from '../../src/game/grid';
import { findPath } from '../../src/game/nav';
import { parsePack, parsePlace } from '../../src/game/pack';

const pack = parsePack(packJson);

function check(plan: Plan, seed = 7) {
  const built = buildPlace(plan, { id: 'b1', name: 'The test house', seed });
  const defs = built.storeys.map((s) => parsePlace(s, pack));
  for (const def of defs) {
    const g = compileGrid(def, pack);
    // Every room can be walked to from where you arrive (closed doors open as you walk into them).
    const from = { x: def.spawn[0], y: def.spawn[1] };
    for (const room of def.rooms) {
      const cells: [number, number][] = [];
      for (const [r0, c0, r1, c1] of room.rects) for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push([r, c]);
      const free = cells.filter(([r, c]) => g.walk[r * g.cols + c] && g.level[r * g.cols + c] === 0);
      expect(free.length, `${def.id} ${room.name} has floor`).toBeGreaterThan(0);
      const ok = free.some(([r, c]) => findPath(g, from, { x: c + 0.5, y: r + 0.5 }, 0.2));
      expect(ok, `${def.id}: ${room.name} can be reached`).toBe(true);
    }
    for (const e of def.exits) {
      if (e.to === null) continue;
      const to = defs.find((d) => d.id === e.to);
      expect(to, `${def.id} exit ${e.label}`).toBeTruthy();
      const tg = compileGrid(to!, pack);
      const [x, y] = e.arrive!;
      expect(tg.walk[Math.floor(y) * tg.cols + Math.floor(x)], `${e.label} arrives on floor`).toBe(true);
    }
  }
  return { built, defs };
}

describe('map agent floor plans', () => {
  it('reads purposes leniently', () => {
    expect(purposeOf('Taproom')).toBe('common room');
    expect(purposeOf('Guest bedroom')).toBe('guest room');
    expect(purposeOf('wine cellar')).toBe('cellar');
    expect(purposeOf('Scriptorium')).toBe('study');
    const p = PlanSchema.parse({ storeys: [{ rooms: [{ name: 'Hall', purpose: 'hall', size: 'huge', light: 'blinding' }] }], wealth: 'filthy rich' });
    expect(p.storeys[0]!.rooms[0]!.size).toBe('medium');
    expect(p.wealth).toBe('modest');
  });

  for (const name of ['The Kettle and Hearth inn', 'Old Bram the smith', 'a cloth merchant shop', 'Temple of the Dawn', 'Ravel manor', 'the guard barracks', 'dockside warehouse', 'a farmhouse']) {
    it(`builds a walkable ${name}`, () => {
      const { built, defs } = check(sketchPlan(name));
      expect(defs.length).toBeGreaterThan(0);
      expect(built.summary).toMatch(/storey/);
      // Doors between rooms on every storey with more than one room.
      for (const def of defs) if (def.rooms.length > 1) expect(def.props.some((p) => p.id === 'door-inner')).toBe(true);
    });
  }

  it('is the same for the same seed, and differs for another', () => {
    const plan = sketchPlan('inn');
    const a = JSON.stringify(buildPlace(plan, { id: 'x', name: 'X', seed: 3 }));
    const b = JSON.stringify(buildPlace(plan, { id: 'x', name: 'X', seed: 3 }));
    const c = JSON.stringify(buildPlace(plan, { id: 'x', name: 'X', seed: 4 }));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('puts stairs between storeys and a trapdoor down to the cellar', () => {
    const { defs } = check(sketchPlan('inn'));
    const [ground, upper, cellar] = defs;
    expect(ground!.exits.some((e) => e.to === upper!.id)).toBe(true);
    expect(upper!.exits.some((e) => e.to === ground!.id)).toBe(true);
    const trap = ground!.exits.find((e) => e.to === cellar!.id)!;
    expect(ground!.props[trap.via!]!.id).toBe('trapdoor');
    expect(cellar!.exits.some((e) => e.to === ground!.id)).toBe(true);
    // The stairs are a ramp of three steps and the hole is over them.
    expect(ground!.stairs.length).toBe(3);
    expect(upper!.floor[0]!.slice(0, 3)).toBe('hhh');
  });

  it('places the secrets the plan asks for, hidden until found', () => {
    const plan = sketchPlan('Ravel manor');
    plan.secrets = [
      { kind: 'hidden door', room: 'study', note: 'The old lord met smugglers here.', holds: '', difficulty: 'hard' },
      { kind: 'stash', room: "master's bedroom", note: '', holds: 'a purse of 40 silver', difficulty: 'normal' },
      { kind: 'trapdoor', room: 'kitchen', note: 'To the wine cellar.', holds: '', difficulty: 'easy' },
    ];
    const { built, defs } = check(plan);
    expect(built.secrets.length).toBe(3);
    expect(built.secrets.join(' ')).toMatch(/40 silver/);
    const all = defs.flatMap((d) => d.secrets);
    expect(all.map((s) => s.kind).sort()).toEqual(['door', 'stash', 'trapdoor']);
    const ground = defs[0]!;
    const g = compileGrid(ground, pack);
    const hidden = g.props.filter((p) => p.hidden);
    expect(hidden.length).toBeGreaterThanOrEqual(2);
    // A hidden door is wall until found.
    const door = hidden.find((p) => p.id === 'door-inner');
    if (door) {
      door.open = true;
      expect(edgeOpen(g, door.r, door.c, door.wall!)).toBe(false);
      door.hidden = false;
      expect(edgeOpen(g, door.r, door.c, door.wall!)).toBe(true);
    }
  });

  it('names rooms after the tracker places of the building', () => {
    const plan = sketchPlan('inn', ['the taproom', "Mira's room"]);
    const built = buildPlace(plan, { id: 'b', name: 'Inn', seed: 1, places: [{ id: 'p-tap', name: 'The Taproom' }, { id: 'p-mira', name: "Mira's room" }] });
    const rooms = built.storeys.flatMap((s) => s.rooms ?? []);
    expect(rooms.find((r) => r.placeId === 'p-tap')?.name).toBe('the taproom');
    expect(rooms.some((r) => r.placeId === 'p-mira')).toBe(true);
  });
});
