import { describe, expect, it } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import tavernJson from '../../packs/fantasy/iso/places/tavern.json';
import { MICRO, microKindOf, microPack, microPlaces, microUnit } from '../../src/game/micro';
import { parsePack, parsePlace } from '../../src/game/pack';
import type { PlaceDef } from '../../src/game/pack';
import { GIANT_M, stepUp, stepsOver } from '../../src/game/physics';
import type { GameEvent } from '../../src/game/session';
import { PlaceSession, sizeZoom } from '../../src/game/session';

const pack = parsePack(packJson);

const walk = (s: PlaceSession, seconds: number, input: { dx: number; dy: number }) => {
  for (let i = 0; i < seconds * 30; i++) s.update(1 / 30, input);
};

/** A village lane: grass, a cottage (roof at 2.8 m), a barrel, a crate and a villager. */
function lane(): PlaceDef {
  const rows: string[] = [];
  const heights: string[] = [];
  for (let r = 0; r < 30; r++) {
    let row = '';
    let h = '';
    for (let c = 0; c < 30; c++) {
      const roof = r >= 12 && r <= 16 && c >= 14 && c <= 20;
      row += roof ? 't' : 'g';
      h += roof ? '7' : '0';
    }
    rows.push(row);
    heights.push(h);
  }
  return parsePlace(
    {
      id: 'lane',
      name: 'Lane',
      pack: 'fantasy-iso',
      legend: { g: 'grass', t: 'roof-thatch' },
      floor: rows,
      heights,
      walls: { top: new Array(30).fill('-'), left: new Array(30).fill('-') },
      props: [
        { id: 'barrel', at: [5, 10] },
        { id: 'crate', at: [5, 12] },
        { id: 'tree-oak', at: [20, 5] },
      ],
      spawn: [6.5, 5.5],
      vibe: { ambient: '#ffffff', background: '#141a14' },
      actors: [{ id: 'mara', name: 'Mara', at: [9.6, 5.5], heightM: 1.6 }],
    },
    pack,
  );
}

describe('G8: micro maps', () => {
  it('picks a tile size that makes a tiny person look ordinary', () => {
    expect(microUnit(0.1)).toBe(0.05);
    expect(microUnit(0.02)).toBe(0.01);
    expect(microUnit(0.004)).toBe(0.002);
    expect(microKindOf('table-round')).toBe('tabletop');
    expect(microKindOf('bed')).toBe('underbed');
    expect(microKindOf('rock')).toBeNull();
  });

  it('a tiny player is offered the table top and goes there; an ordinary one is not', () => {
    const tavern = parsePlace(tavernJson, pack);
    const table = tavern.props.findIndex((p) => microKindOf(p.id) === 'tabletop');
    expect(table).toBeGreaterThanOrEqual(0);
    const big = new PlaceSession(tavern, pack, { name: 'Ari' });
    expect(big.verbsFor({ kind: 'prop', index: table }).some((v) => v.id === 'micro')).toBe(false);
    const tiny = new PlaceSession(tavern, pack, { name: 'Pip', heightM: 0.1 });
    const verbs = tiny.verbsFor({ kind: 'prop', index: table });
    expect(verbs[0]).toEqual({ id: 'micro', label: 'Climb up' });
    const events: GameEvent[] = [];
    tiny.onEvent = (e) => events.push(e);
    const pr = tiny.grid.props[table]!;
    tiny.placePlayer(pr.c + 0.5, pr.r + 1.2);
    tiny.act({ kind: 'prop', index: table }, 'micro');
    for (let i = 0; i < 300 && !events.some((e) => e.type === 'micro'); i++) tiny.update(1 / 30, { dx: 0, dy: 0 });
    expect(events.find((e) => e.type === 'micro')).toEqual({ type: 'micro', index: table, kind: 'tabletop' });
  });

  it('builds the table top at the player scale, the same every time, with a way back down', () => {
    const parent = { placeId: 'tavern-common-room', index: 4, at: [6, 7] as [number, number] };
    const a = microPlaces('tabletop', parent, 0.05);
    const b = microPlaces('tabletop', parent, 0.05);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const mp = microPack(pack, 0.05);
    const top = parsePlace(a[0], mp);
    expect(top.id).toBe('tavern-common-room~micro~4');
    // 1.2 m x 0.8 m at 5 cm a tile, with void around it.
    expect(top.floor[0]!.length).toBe(24 + 4);
    expect(top.floor.length).toBe(16 + 4);
    expect(top.exits[0]).toMatchObject({ to: 'tavern-common-room', arrive: [7.5, 7.5], label: 'climb down a leg' });
    // A 9 cm cup is a 1.8 m tower; a plate (22 cm) covers about four tiles each way.
    expect(mp.props['micro-cup']!.heightM).toBeCloseTo(1.8);
    const things = top.props.map((p) => p.id);
    expect(things).toContain('micro-cup');
    expect(things.filter((t) => t === 'micro-plate~solid').length).toBeGreaterThan(0);
    // The player walks it at their own scale: 10 cm tall is 2 tiles tall here.
    const s = new PlaceSession(top, mp, { name: 'Pip', heightM: 0.1, unitM: 0.05 });
    expect(s.player.heightM).toBeCloseTo(2);
    expect(sizeZoom(s.player.heightM)).toBeGreaterThan(0.8);
    const events: GameEvent[] = [];
    s.onEvent = (e) => events.push(e);
    const exit = top.exits[0]!;
    s.walkTo(exit.at[1] + 0.5, exit.at[0] + 0.5);
    walk(s, 4, { dx: 0, dy: 0 });
    expect(events.find((e) => e.type === 'exit')).toMatchObject({ to: 'tavern-common-room' });
  });

  it('under the bed leads on into a mouse hole, and back', () => {
    const parent = { placeId: 'inn~1', index: 2, at: [3, 3] as [number, number] };
    const [under, hole] = microPlaces('underbed', parent, 0.02);
    const mp = microPack(pack, 0.02);
    const u = parsePlace(under, mp);
    const h = parsePlace(hole, mp);
    expect(u.exits.map((e) => e.to)).toEqual(['inn~1', 'inn~1~micro~2~hole']);
    expect(h.exits[0]!.to).toBe('inn~1~micro~2');
    expect(h.vibe.ambient).toBe('#3a3028');
    expect(Object.keys(MICRO.places)).toEqual(['tabletop', 'drawer', 'underbed', 'mousehole']);
  });

  it('a fall off a micro ledge counts in real meters', () => {
    const parent = { placeId: 'room', index: 0, at: [1, 1] as [number, number] };
    const mp = microPack(pack, 0.05);
    const top = parsePlace(microPlaces('tabletop', parent, 0.05)[0], mp);
    const s = new PlaceSession(top, mp, { name: 'Pip', heightM: 0.1, unitM: 0.05 });
    const events: GameEvent[] = [];
    s.onEvent = (e) => events.push(e);
    // Jump from 4 levels up (1.6 tiles = 8 real cm): nothing happens to a 10 cm body.
    s.player.air = true;
    s.player.z = 4;
    s.player.peak = 4;
    s.player.vz = 0;
    walk(s, 1, { dx: 0, dy: 0 });
    expect(events.filter((e) => e.type === 'fall')).toEqual([]);
  });
});

describe('G8: giants on the ordinary map', () => {
  it('a giant steps onto a cottage roof and over barrels; a person does not', () => {
    const s = new PlaceSession(lane(), pack, { name: 'Ari' });
    const g = { heightM: 7, crouch: false };
    expect(stepUp(s.grid, g)).toBeGreaterThan(7);
    expect(stepUp(s.grid, { heightM: 1.7, crouch: false })).toBeLessThan(2);
    const barrel = s.grid.props[0]!;
    expect(stepsOver(g, barrel)).toBe(true);
    expect(stepsOver({ heightM: 1.7, crouch: false }, barrel)).toBe(false);
    expect(stepsOver(g, s.grid.props[2]!)).toBe(false);
    expect(GIANT_M).toBe(2.5);
    expect(sizeZoom(10)).toBeCloseTo(0.264, 2);
  });

  it('walking breaks small things underfoot (saved), careful crouched steps do not', () => {
    const s = new PlaceSession(lane(), pack, { name: 'Gor', heightM: 8 });
    const events: GameEvent[] = [];
    s.onEvent = (e) => events.push(e);
    s.rand = () => 0;
    s.placePlayer(10.5, 2.5);
    s.toggleCrouch();
    walk(s, 0.6, { dx: -0.9, dy: 0.45 });
    expect(s.broken.size).toBe(0);
    s.toggleCrouch();
    s.placePlayer(10.5, 2.5);
    walk(s, 1.2, { dx: -0.9, dy: 0.45 });
    expect(events.some((e) => e.type === 'crush' && e.name === 'ale barrel')).toBe(true);
    expect(s.grid.props[0]!.hidden).toBe(true);
    expect(s.decals.some((d) => d.kind === 'debris')).toBe(true);
    const layout = s.layout();
    expect(layout.broken).toContain(0);
    const again = new PlaceSession(lane(), pack, { name: 'Gor', heightM: 8 });
    again.applyLayout(layout);
    expect(again.grid.props[0]!.hidden).toBe(true);
    expect(again.grid.walk[5 * 30 + 10]).toBe(true);
  });

  it('people under a giant foot mostly scramble clear; the unlucky one is stepped on', () => {
    for (const [roll, dodged] of [
      [0.1, true],
      [0.95, false],
    ] as const) {
      const s = new PlaceSession(lane(), pack, { name: 'Gor', heightM: 8 });
      const events: GameEvent[] = [];
      s.onEvent = (e) => events.push(e);
      s.rand = () => roll;
      s.placePlayer(6.5, 5.5);
      walk(s, 1.5, { dx: 1, dy: 0.5 });
      const st = events.find((e) => e.type === 'stomp');
      expect(st).toMatchObject({ type: 'stomp', id: 'mara', name: 'Mara', dodged });
      const mara = s.actors.find((a) => a.id === 'mara')!;
      if (!dodged) {
        expect(mara.pose).toBe('lie');
        expect(s.decals.some((d) => d.kind === 'blood')).toBe(true);
      }
    }
  });
});
