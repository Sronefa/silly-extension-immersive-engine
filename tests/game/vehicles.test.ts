import { afterEach, describe, expect, it, vi } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import type { Patch, World } from '../../src/core';
import { applyPatches, createWorld, migrateWorld, WORLD_SCHEMA_VERSION } from '../../src/core';
import { parsePack, parsePlace } from '../../src/game/pack';
import type { GameEvent } from '../../src/game/session';
import { PlaceSession } from '../../src/game/session';
import { VEHICLE_DEFS, deckPlaces, headingStep, sailSpeed, vehicleDef } from '../../src/game/vehicles';
import { createTracker } from '../../src/systems/tracker';
import { classOf, vehicleLines, vehiclesModule } from '../../src/systems/vehicles';

const pack = parsePack(packJson);
const tracker = createTracker();

/** A meadow with a pond (deep in the middle, shallow at the rim) and a low wall of rock. */
function meadow() {
  const rows: string[] = [];
  for (let r = 0; r < 40; r++) {
    let row = '';
    for (let c = 0; c < 40; c++) {
      const d = Math.hypot(r - 28, c - 28);
      row += d < 5 ? 'W' : d < 7 ? 'w' : 'g';
    }
    rows.push(row);
  }
  return parsePlace(
    {
      id: 'meadow',
      name: 'Meadow',
      pack: 'fantasy-iso',
      legend: { g: 'grass', w: 'water-shallow', W: 'water-deep' },
      floor: rows,
      heights: rows.map((r) => '0'.repeat(r.length)),
      walls: { top: new Array(40).fill('-'), left: new Array(40).fill('-') },
      props: [{ id: 'rock', at: [5, 12] }],
      spawn: [5.5, 5.5],
      vibe: { ambient: '#ffffff', background: '#141a14' },
    },
    pack,
  );
}

function withVehicles() {
  const s = new PlaceSession(meadow(), pack, { name: 'Ari' });
  const events: GameEvent[] = [];
  s.onEvent = (e) => events.push(e);
  const v = (id: string, type: string, x: number, y: number) => ({ id, name: id, type, def: vehicleDef(type), x, y, fatigue: 0, nerves: 0.4, gait: 'still' });
  s.setVehicles([v('Ash', 'horse', 7, 5.5), v('Skiff', 'rowboat', 28, 28), v('Cart', 'handcart', 5.5, 9)]);
  return { s, events };
}

const ride = (s: PlaceSession, seconds: number, input: { dx: number; dy: number; slow?: boolean }) => {
  for (let i = 0; i < seconds * 30; i++) s.update(1 / 30, input);
};

afterEach(() => vi.restoreAllMocks());

describe('G7: mounts, carts and boats on the map', () => {
  it('mounting a horse: you sit on it, the stick rides it, a gallop is fast and tires it', () => {
    const { s, events } = withVehicles();
    expect(s.verbsFor({ kind: 'vehicle', id: 'Ash' }).map((v) => v.label)).toContain('Mount');
    s.act({ kind: 'vehicle', id: 'Ash' }, 'board');
    expect(s.riding?.id).toBe('Ash');
    expect(events.some((e) => e.type === 'board' && e.id === 'Ash')).toBe(true);
    expect(s.player.pose).toBe('sit');
    // Seat height: the rider is up on the horse's back.
    expect(s.player.z).toBeGreaterThan(3);
    const start = { x: s.riding!.x, y: s.riding!.y };
    // Screen right is map +x and -y: ride across the meadow at a trot.
    ride(s, 2, { dx: 1, dy: 0 });
    const trot = Math.hypot(s.riding!.x - start.x, s.riding!.y - start.y);
    expect(trot).toBeGreaterThan(4);
    // The rider stays on it.
    expect(Math.hypot(s.player.x - s.riding!.x, s.player.y - s.riding!.y)).toBeLessThan(0.3);
    // A gallop covers ground far faster, and tires the horse.
    s.riding!.x = 10;
    s.riding!.y = 10;
    s.sprint = true;
    const before = { x: s.riding!.x, y: s.riding!.y, f: s.riding!.fatigue };
    ride(s, 1, { dx: 0.3, dy: 1 });
    expect(Math.hypot(s.riding!.x - before.x, s.riding!.y - before.y)).toBeGreaterThan((trot / 2) * 1.5);
    expect(s.riding!.fatigue).toBeGreaterThan(before.f);
    // A blown horse only walks.
    s.riding!.fatigue = 95;
    s.riding!.x = 10;
    s.riding!.y = 10;
    ride(s, 1, { dx: 0.3, dy: 1 });
    expect(Math.hypot(s.riding!.x - 10, s.riding!.y - 10)).toBeLessThan(2.2);
  });

  it('a horse will not walk into deep water; a rowboat only goes on water', () => {
    const { s } = withVehicles();
    const horse = s.vehicles.find((v) => v.id === 'Ash')!;
    expect(s.canVehicleBe(horse, 28, 28)).toBe(false);
    expect(s.canVehicleBe(horse, 15, 15)).toBe(true);
    const boat = s.vehicles.find((v) => v.id === 'Skiff')!;
    expect(s.canVehicleBe(boat, 28, 28)).toBe(true);
    expect(s.canVehicleBe(boat, 10, 10)).toBe(false);
    // Into the boat: rowing stops at the bank.
    s.player.x = 22;
    s.player.y = 22;
    expect(s.mount('Skiff')).toBe(true);
    ride(s, 8, { dx: -1, dy: -1 });
    const [r, c] = [Math.floor(boat.y), Math.floor(boat.x)];
    expect(s.grid.floor[r * s.grid.cols + c]).toMatch(/^water/);
  });

  it('getting off leaves it standing where it is; the handcart is pushed on foot', () => {
    const { s, events } = withVehicles();
    s.mount('Ash');
    ride(s, 1, { dx: 1, dy: 0 });
    const at = { x: s.riding!.x, y: s.riding!.y };
    s.act({ kind: 'self' }, 'unboard');
    expect(s.riding).toBeNull();
    const off = events.find((e) => e.type === 'unboard');
    expect(off && off.type === 'unboard' && Math.hypot(off.x - at.x, off.y - at.y)).toBeLessThan(0.01);
    expect(s.player.pose).toBe('stand');
    expect(s.canPlayerBe(s.player.x, s.player.y)).toBe(true);
    expect(s.verbsFor({ kind: 'vehicle', id: 'Cart' }).map((v) => v.label)).toContain('Take the handles');
    s.mount('Cart');
    expect(s.player.pose).toBe('stand');
    expect(s.player.z).toBeLessThan(0.5);
  });

  it('a horse that spooks throws a poor rider: the fall comes from the saddle', () => {
    const { s, events } = withVehicles();
    s.mount('Ash');
    s.athletic = 0.6;
    vi.spyOn(Math, 'random').mockReturnValue(0.01);
    expect(s.spook(1)).toBe(true);
    expect(s.riding).toBeNull();
    expect(events.some((e) => e.type === 'unboard' && e.thrown)).toBe(true);
    ride(s, 2, { dx: 0, dy: 0 });
    const fall = events.find((e) => e.type === 'fall');
    expect(fall && fall.type === 'fall' && fall.meters).toBeGreaterThan(1.4);
  });
});

describe('G7: ships as moving places', () => {
  it('the deck is a place you walk on with its stations, the sea around it and a hatch to the hold', () => {
    const { deck, hold } = deckPlaces(VEHICLE_DEFS.cog!, 'ship-1', 'Gull');
    const d = parsePlace(deck, pack);
    const h = parsePlace(hold, pack);
    const s = new PlaceSession(d, pack);
    for (const id of ['helm', 'mast', 'anchor', 'gangplank', 'trapdoor']) expect(s.grid.props.some((p) => p.id === id)).toBe(true);
    expect(s.canPlayerBe(d.spawn[0], d.spawn[1])).toBe(true);
    // The sea is not walkable.
    expect(s.canPlayerBe(0.5, 0.5)).toBe(false);
    expect(d.exits[0]?.to).toBe('ship-1~hold');
    expect(h.exits[0]?.to).toBe('ship-1');
    const helm = s.grid.props.find((p) => p.id === 'helm')!;
    expect(s.verbsFor({ kind: 'prop', index: helm.index }).map((v) => v.id)).toContain('helm');
    const mast = s.grid.props.find((p) => p.id === 'mast')!;
    expect(s.verbsFor({ kind: 'prop', index: mast.index }).map((v) => v.id)).toEqual(expect.arrayContaining(['sail:set', 'sail:furl']));
    // Using a station is a ship event once the player stands at it.
    const events: GameEvent[] = [];
    s.onEvent = (e) => events.push(e);
    s.act({ kind: 'prop', index: helm.index }, 'helm');
    ride(s, 15, { dx: 0, dy: 0 });
    expect(events.some((e) => e.type === 'ship' && e.verb === 'helm')).toBe(true);
  });

  it('sails by the wind: a reach is fastest, into the wind nothing moves, an anchor holds', () => {
    const cog = VEHICLE_DEFS.cog!;
    const wind = { strength: 2, fromDeg: 270 };
    const reach = sailSpeed(cog, { heading: 0, sail: 1, anchored: false }, wind);
    const run = sailSpeed(cog, { heading: 90, sail: 1, anchored: false }, wind);
    const into = sailSpeed(cog, { heading: 270, sail: 1, anchored: false }, wind);
    expect(reach).toBeGreaterThan(run);
    expect(run).toBeGreaterThan(into * 5);
    expect(sailSpeed(cog, { heading: 0, sail: 1, anchored: true }, wind)).toBe(0);
    expect(sailSpeed(cog, { heading: 0, sail: 0.5, anchored: false }, wind)).toBeCloseTo(reach / 2, 5);
    // North is up the map: the row goes down.
    expect(headingStep(0, 10).dy).toBeCloseTo(-10);
    expect(headingStep(90, 10).dx).toBeCloseTo(10);
  });
});

describe('G7: vehicles in the tracker (schema v12)', () => {
  function apply(w: World, patches: Patch[]): World {
    const r = applyPatches(w, patches, tracker.patches);
    if (!r.ok) throw r.error;
    return r.world;
  }

  it('the story gives a horse and the player rides it; the narrator is told', () => {
    let w = createWorld('w-ride');
    w.player.name = 'Ari';
    const ctx = {} as never;
    w = apply(w, vehiclesModule.delta!.after!(w, { vehicles: [{ name: 'Ash', kind: 'grey mare', owned: true, aboard: true }] }, ctx, []));
    const v = Object.values(w.vehicles.list)[0]!;
    expect(v).toMatchObject({ name: 'Ash', type: 'horse', cls: 'mount', owner: 'player' });
    expect(w.vehicles.riding).toBe(v.id);
    expect(vehicleLines(w).join(' ')).toMatch(/riding Ash \(horse, fresh/);
    w = apply(w, vehiclesModule.delta!.after!(w, { vehicles: [{ name: 'Ash', kind: 'horse', owned: true, aboard: false }] }, ctx, []));
    expect(w.vehicles.riding).toBeNull();
    expect(w.vehicles.list[v.id]!.pos).not.toBeNull();
  });

  it('knows a cog from a mule', () => {
    expect(classOf('the cog Seagull')).toEqual({ cls: 'ship', type: 'cog' });
    expect(classOf('a barge')).toEqual({ cls: 'ship', type: 'river-barge' });
    expect(classOf('old mule')).toEqual({ cls: 'mount', type: 'mule' });
    expect(classOf('hay wagon')).toEqual({ cls: 'cart', type: 'wagon' });
  });

  it('a ship aboard is told with its course and sail', () => {
    let w = createWorld('w-sail');
    w = apply(w, [
      { type: 'vehicle.add', payload: { id: 'gull', name: 'Gull', type: 'cog', owner: 'player' } },
      { type: 'vehicle.board', payload: { id: 'gull' } },
      { type: 'vehicle.update', payload: { id: 'gull', set: { heading: 45, sail: 1, anchored: false } } },
    ]);
    expect(vehicleLines(w)[0]).toMatch(/aboard the Gull \(cog\): under full sail, heading north-east/);
  });

  it('migrates v11 to v12', () => {
    const w = createWorld('w-old') as unknown as Record<string, unknown>;
    delete w.vehicles;
    w.schemaVersion = 11;
    const { world } = migrateWorld(w);
    expect(world.schemaVersion).toBe(WORLD_SCHEMA_VERSION);
    expect(world.vehicles.riding).toBeNull();
  });
});
