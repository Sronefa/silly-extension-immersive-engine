import { describe, expect, it } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import tavernJson from '../../packs/fantasy/iso/places/tavern.json';
import { parsePack, parsePlace } from '../../src/game/pack';
import { fallHarm, jumpHeight } from '../../src/game/physics';
import type { GameEvent, Target } from '../../src/game/session';
import { PlaceSession, pushCapacity } from '../../src/game/session';

const pack = parsePack(packJson);
const tavern = parsePlace(tavernJson, pack);

function session(heightM = 1.7) {
  const s = new PlaceSession(tavern, pack);
  if (heightM !== 1.7) s.setPlayer({ ...s.player.spec, heightM });
  const events: GameEvent[] = [];
  s.onEvent = (e) => events.push(e);
  return { s, events };
}

const run = (s: PlaceSession, seconds: number, input = { dx: 0, dy: 0 }) => {
  for (let t = 0; t < seconds * 30; t++) s.update(1 / 30, input);
};

const propAt = (s: PlaceSession, id: string, r: number, c: number): Target => {
  const p = s.grid.props.find((x) => x.id === id && x.r === r && x.c === c);
  if (!p) throw new Error(`no ${id} at ${r},${c}`);
  return { kind: 'prop', index: p.index };
};

describe('verb ring', () => {
  it('offers the verbs that fit each thing', () => {
    const { s } = session();
    const ids = (t: Target) => s.verbsFor(t).map((v) => v.id);
    expect(ids(propAt(s, 'chair', 8, 4))).toEqual(expect.arrayContaining(['sit', 'push', 'look']));
    expect(ids(propAt(s, 'table-round', 8, 9))).toEqual(expect.arrayContaining(['push', 'hide', 'climb', 'story:sit at']));
    expect(ids(propAt(s, 'door', 12, 0))).toContain('door');
    expect(ids({ kind: 'self' })).toEqual(expect.arrayContaining(['jump', 'crouch', 'pose:sit']));
    expect(s.verbsFor({ kind: 'self' }, [{ id: 'torch-1', name: 'torch' }]).map((v) => v.id)).toContain('drop:torch-1');
    expect(ids({ kind: 'actor', id: 'mira' })).toEqual(['talk', 'look', 'goto', 'attack']);
  });

  it('sends story verbs and talk to the story, look to a caption', () => {
    const { s, events } = session();
    s.act(propAt(s, 'table-round', 8, 9), 'story:sit at');
    s.act({ kind: 'actor', id: 'grald' }, 'talk');
    s.act(propAt(s, 'barrel', 1, 0), 'look');
    expect(events[0]).toEqual({ type: 'story', text: 'You will sit at the round table.' });
    expect(events[1]).toEqual({ type: 'talk', id: 'grald', name: 'Grald' });
    expect(events[2]).toMatchObject({ type: 'say', text: expect.stringContaining('oak and iron') });
  });
});

describe('sitting, lying, hiding, climbing', () => {
  it('walks to a chair, sits facing its way, and stands up to walk on', () => {
    const { s } = session();
    s.act(propAt(s, 'chair', 8, 4), 'sit');
    run(s, 8);
    expect(s.player.pose).toBe('sit');
    expect(s.player.seat).not.toBeNull();
    expect(s.player.x).toBeCloseTo(4.5, 1);
    expect(s.player.z).toBeCloseTo(0.45 / 0.4, 1);
    // The chair faces +x: front art, not mirrored.
    expect(s.player).toMatchObject({ back: false, flip: false });
    run(s, 1, { dx: 1, dy: 0 });
    expect(s.player.seat).toBeNull();
    expect(s.player.pose).toBe('stand');
  });

  it('lies down on a bench', () => {
    const { s } = session();
    s.act(propAt(s, 'bench', 10, 3), 'lie');
    run(s, 10);
    expect(s.player.pose).toBe('lie');
    expect(s.player.z).toBeGreaterThan(1);
  });

  it('crawls under a table to hide, and a tiny person walks under tables without crawling', () => {
    const { s } = session();
    const table = propAt(s, 'table-round', 8, 9);
    expect(s.canPlayerBe(9.5, 8.5)).toBe(false);
    s.act(table, 'hide');
    run(s, 8);
    expect(s.player).toMatchObject({ crouch: true, hidden: true, pose: 'kneel' });
    expect(s.player.x).toBeCloseTo(9.5, 1);
    expect(s.underProp(s.player)?.id).toBe('table-round');
    // No room to stand up under there.
    s.toggleCrouch();
    expect(s.player.crouch).toBe(true);
    const tiny = session(0.15).s;
    expect(tiny.canPlayerBe(9.5, 8.5)).toBe(true);
  });

  it('climbs onto a table, walks along it, and drops down without harm', () => {
    const { s, events } = session();
    s.act(propAt(s, 'table-long', 11, 3), 'climb');
    run(s, 8);
    expect(s.player.z).toBeCloseTo(0.75 / 0.4, 1);
    // Along the long table (11,3) -> (11,4) at the same height.
    run(s, 0.25, { dx: 0.894, dy: 0.447 });
    expect(Math.floor(s.player.y)).toBe(11);
    expect(s.player.z).toBeCloseTo(0.75 / 0.4, 1);
    // Off the edge: a short drop, no wound.
    run(s, 2, { dx: -0.894, dy: -0.447 });
    expect(s.player.z).toBeCloseTo(0, 1);
    expect(events.filter((e) => e.type === 'fall' && e.harm)).toEqual([]);
  });

  it('a tiny person cannot climb onto a table', () => {
    const { s, events } = session(0.15);
    s.act(propAt(s, 'table-long', 11, 3), 'climb');
    run(s, 30);
    expect(s.player.z).toBeLessThan(0.1);
    expect(events.some((e) => e.type === 'say' && /too high/.test(e.text))).toBe(true);
  });
});

describe('pushing and doors', () => {
  it('pushes a chair one meter and keeps the grid and the saved layout in step', () => {
    const { s, events } = session();
    const chair = propAt(s, 'chair', 7, 9);
    s.act(chair, 'push');
    run(s, 10);
    const p = s.grid.props[(chair as { index: number }).index]!;
    expect(`${p.r},${p.c}`).not.toBe('7,9');
    expect(s.grid.walk[7 * s.grid.cols + 9]).toBe(true);
    expect(s.grid.walk[p.r * s.grid.cols + p.c]).toBe(false);
    expect(events.some((e) => e.type === 'layout')).toBe(true);
    const saved = s.layout();
    expect(saved.props[String(p.index)]).toEqual([p.r, p.c]);
    // A new visit puts it back where it was left.
    const again = new PlaceSession(tavern, pack);
    again.applyLayout(saved);
    expect(again.grid.props[p.index]).toMatchObject({ r: p.r, c: p.c });
  });

  it('weight against size and strength decides what moves', () => {
    expect(pushCapacity(1.7)).toBeGreaterThan(60);
    expect(pushCapacity(0.15)).toBeLessThan(1);
    expect(pushCapacity(5)).toBeGreaterThan(500);
    const { s, events } = session(0.5);
    s.act(propAt(s, 'barrel', 9, 0), 'push');
    run(s, 12);
    expect(s.grid.props.find((x) => x.id === 'barrel' && x.r === 9 && x.c === 0)).toBeTruthy();
    expect(events.some((e) => e.type === 'say' && /won't budge/.test(e.text))).toBe(true);
  });

  it('opens and shuts the door, and remembers it open', () => {
    const { s } = session();
    const door = propAt(s, 'door', 12, 0);
    s.act(door, 'door');
    run(s, 8);
    const d = s.grid.props[(door as { index: number }).index]!;
    expect(d.open).toBe(true);
    expect(s.verbsFor(door).find((v) => v.id === 'door')!.label).toBe('Close');
    expect(s.layout().open).toEqual([d.index]);
  });
});

describe('jumping and falling', () => {
  it('jumps about half a meter at 1.7 m and lands where it started', () => {
    const { s } = session();
    expect(jumpHeight(s.player) * 0.4).toBeCloseTo(0.5, 2);
    expect(s.jump()).toBe(true);
    let peak = 0;
    for (let t = 0; t < 60; t++) {
      s.update(1 / 60, { dx: 0, dy: 0 });
      peak = Math.max(peak, s.player.z);
    }
    expect(peak * 0.4).toBeGreaterThan(0.4);
    expect(peak * 0.4).toBeLessThan(0.6);
    expect(s.player.air).toBe(false);
    expect(s.player.z).toBeCloseTo(0, 2);
  });

  it('a jump gets the player up onto a bench a step cannot reach', () => {
    const { s } = session();
    // Benches stand at x 3..5, y 10..11 (0.45 m, more than a step).
    s.walkTo(3.5, 9.4);
    run(s, 8);
    expect(s.canPlayerBe(3.5, 10.4)).toBe(false);
    // Screen down-left is +y on the ground: walk up to the bench, then jump while pushing on.
    const toward = { dx: -0.894, dy: 0.447 };
    run(s, 0.4, toward);
    expect(s.player.z).toBeLessThan(0.1);
    s.jump();
    run(s, 1, toward);
    expect(s.player.z).toBeGreaterThan(1);
  });

  it('harm grows with the drop and shrinks with size', () => {
    expect(fallHarm(1.5, 1.7)).toBeNull();
    expect(fallHarm(3, 1.7)).toMatchObject({ type: 'bruise' });
    expect(fallHarm(5, 1.7)).toMatchObject({ type: 'fracture' });
    expect(fallHarm(12, 1.7)).toMatchObject({ type: 'crush' });
    // A 10 cm person shrugs off a table drop; the same drop is a fall from many times their height.
    expect(fallHarm(0.75, 0.1)).toBeNull();
    expect(fallHarm(4, 0.1)).toBeNull();
    expect(fallHarm(30, 0.1)).not.toBeNull();
  });

  it('a long fall reports a wound', () => {
    const { s, events } = session();
    s.player.air = true;
    s.player.z = 10;
    s.player.peak = 10;
    run(s, 2);
    const fall = events.find((e) => e.type === 'fall');
    expect(fall).toMatchObject({ type: 'fall', harm: { type: 'fracture', part: expect.any(String) } });
    expect((fall as { meters: number }).meters).toBeCloseTo(4, 1);
  });
});

describe('items on the floor', () => {
  it('lie near the door, keep saved spots, and are picked up by walking there', () => {
    const { s, events } = session();
    s.setFloorItems([{ id: 'i1', name: 'torch', kind: 'tool', template: 'torch' }, { id: 'i2', name: 'mug', kind: 'drink', template: 'ale' }], { i2: [5.5, 10.5] });
    const [i1, i2] = s.items;
    expect(Math.hypot(i1!.x - 7.5, i1!.y - 11.7)).toBeLessThan(1.5);
    expect(i2).toMatchObject({ x: 5.5, y: 10.5 });
    s.act({ kind: 'item', id: 'i2' }, 'pickup');
    run(s, 8);
    expect(events).toContainEqual({ type: 'pickUp', id: 'i2' });
    s.act({ kind: 'self' }, 'drop:i9');
    const put = events.find((e) => e.type === 'putDown') as { x: number; y: number };
    expect(Math.hypot(put.x - s.player.x, put.y - s.player.y)).toBeLessThan(0.5);
  });
});

describe('reaching people', () => {
  it('walks up to the counter to speak to someone shut in behind it', () => {
    // A room cut in two by a counter wall to wall: the keeper's side can't be walked to.
    const def = parsePlace(
      {
        ...tavernJson,
        id: 'counter-test',
        legend: { p: 'planks' },
        floor: Array(6).fill('pppppp'),
        heights: Array(6).fill('000000'),
        stairs: [],
        walls: { top: Array(6).fill('-'), left: Array(6).fill('-'), inner: [] },
        props: [0, 1, 2, 3, 4, 5].map((c) => ({ id: 'counter', at: [2, c] })),
        spawn: [3, 5],
        actors: [{ id: 'keeper', name: 'Keeper', behavior: 'stand', at: [2.5, 1.2], route: [], wait: 3, heightM: 1.7, look: tavernJson.actors[0]!.look }],
      },
      pack,
    );
    const s = new PlaceSession(def, pack);
    const events: GameEvent[] = [];
    s.onEvent = (e) => events.push(e);
    s.act({ kind: 'actor', id: 'keeper' }, 'x:work');
    expect(events.find((e) => e.type === 'say' && /can't get to/.test(e.text))).toBeUndefined();
    run(s, 6);
    // Across the counter, within arm's length of the keeper.
    expect(s.player.y).toBeGreaterThan(3);
    expect(Math.hypot(s.player.x - 2.5, s.player.y - 1.2)).toBeLessThan(2.3);
    expect(events.find((e) => e.type === 'say' && /can't reach/.test(e.text))).toBeUndefined();
  });
});
