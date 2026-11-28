import { describe, expect, it } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import tavernJson from '../../packs/fantasy/iso/places/tavern.json';
import { compileGrid, levelOf, surfaceAt, walkable } from '../../src/game/grid';
import { facingOf, screenDirToWorld, toScreen, toWorld } from '../../src/game/iso';
import { canStand, findPath, moveWithCollision, nearestWalkable, segmentClear } from '../../src/game/nav';
import { parsePack, parsePlace, placeProblems, placeSchema } from '../../src/game/pack';
import { PlaceSession } from '../../src/game/session';

const pack = parsePack(packJson);
const tavern = parsePlace(tavernJson, pack);

describe('iso projection', () => {
  it('round-trips ground points at any height', () => {
    for (const [x, y, z] of [
      [0, 0, 0],
      [3.25, 7.5, 0],
      [12.1, 1.3, 4],
    ] as const) {
      const s = toScreen(x, y, z);
      const w = toWorld(s.x, s.y, z);
      expect(w.x).toBeCloseTo(x, 9);
      expect(w.y).toBeCloseTo(y, 9);
    }
  });

  it('maps screen directions so up on the screen walks up the screen', () => {
    const up = screenDirToWorld(0, -1);
    const s = toScreen(up.x, up.y);
    expect(s.x).toBeCloseTo(0, 9);
    expect(s.y).toBeLessThan(0);
    expect(Math.hypot(up.x, up.y)).toBeCloseTo(1, 9);
    const right = toScreen(...(Object.values(screenDirToWorld(1, 0)) as [number, number]));
    expect(right.y).toBeCloseTo(0, 9);
    expect(right.x).toBeGreaterThan(0);
  });

  it('picks front or back art and the mirror from the walking direction', () => {
    expect(facingOf(1, 0)).toEqual({ back: false, flip: false }); // down-right on screen
    expect(facingOf(0, 1)).toEqual({ back: false, flip: true }); // down-left
    expect(facingOf(-1, 0)).toEqual({ back: true, flip: false }); // up-left
    expect(facingOf(0, -1)).toEqual({ back: true, flip: true }); // up-right
    expect(facingOf(0, 0)).toBeNull();
  });
});

describe('pack and place format', () => {
  it('loads the fantasy pack and the tavern with no problems', () => {
    expect(placeProblems(tavern, pack)).toEqual([]);
    expect(Object.keys(pack.tiles).length).toBeGreaterThan(5);
    for (const prop of Object.values(pack.props)) expect(prop.material).toBeTruthy();
  });

  it('reports unknown ids and wrong sizes', () => {
    const bad = structuredClone(tavernJson) as typeof tavernJson;
    bad.floor[3] = 'pppppppppppppx';
    expect(() => placeSchema.parse(bad)).toThrow(/not in the legend/);
    const bad2 = structuredClone(tavernJson) as typeof tavernJson;
    bad2.props.push({ id: 'dragon-statue', at: [5, 5] } as (typeof bad2.props)[number]);
    expect(() => parsePlace(bad2, pack)).toThrow(/no prop dragon-statue/);
    const bad3 = structuredClone(tavernJson) as typeof tavernJson;
    bad3.heights = bad3.heights.slice(1);
    expect(() => placeSchema.parse(bad3)).toThrow(/heights has 13 rows/);
  });
});

describe('tavern grid and movement', () => {
  const g = compileGrid(tavern, pack);

  it('reads heights, stairs and blocking props', () => {
    expect(levelOf(g, 1, 10)).toBe(4); // gallery
    expect(levelOf(g, 6, 1)).toBe(1); // hearth dais
    expect(walkable(g, 8, 5)).toBe(false); // table
    expect(walkable(g, 2, 10)).toBe(true); // railing does not block
    expect(surfaceAt(g, 6.1, 0.5)).toBeCloseTo(0.6, 5); // bottom of the stairs
    expect(surfaceAt(g, 8.9, 0.5)).toBeCloseTo(3.4, 5); // top of the stairs
  });

  it('never stands people inside tables or walks them up a ledge', () => {
    expect(canStand(g, 5.5, 8.5, 0.2, 0)).toBe(false);
    expect(canStand(g, 10.5, 3.5, 0.2, 0)).toBe(true);
    // From the floor in front of the gallery, the 1.6 m ledge stops you.
    const p = moveWithCollision(g, { x: 10.5, y: 3.5 }, 0, -2, 0.2);
    expect(p.y).toBeGreaterThan(3);
    // Sliding: walking diagonally into a table keeps the free axis.
    const s = moveWithCollision(g, { x: 5.5, y: 7.75 }, 0.3, 0.3, 0.2);
    expect(s.x).toBeGreaterThan(5.5);
  });

  it('finds the way up the stairs to the gallery and ends on the exact tapped spot', () => {
    const path = findPath(g, { x: 7.5, y: 12.5 }, { x: 12.3, y: 1.7 }, 0.2)!;
    expect(path).not.toBeNull();
    expect(path[path.length - 1]).toEqual({ x: 12.3, y: 1.7 });
    // It has to pass the stairs on row 0.
    expect(path.some((pt) => pt.y < 1 && pt.x > 5.5 && pt.x < 9.5)).toBe(true);
    let at = { x: 7.5, y: 12.5 };
    for (const pt of path) {
      expect(segmentClear(g, at, pt, 0.2)).toBe(true);
      at = pt;
    }
  });

  it('refuses places that cannot be reached and finds the nearest free spot', () => {
    expect(findPath(g, { x: 7.5, y: 12.5 }, { x: 5.5, y: 8.5 }, 0.2)).toBeNull();
    const near = nearestWalkable(g, 5.5, 8.5, 0.2)!;
    expect(canStand(g, near.x, near.y, 0.2, 0)).toBe(true);
    expect(Math.hypot(near.x - 5.5, near.y - 8.5)).toBeLessThan(1.2);
  });
});

describe('place session', () => {
  it('walks the player to a tapped spot on the gallery over a few seconds', () => {
    const s = new PlaceSession(tavern, pack);
    expect(s.walkTo(12.3, 1.7)).toBe(true);
    for (let t = 0; t < 20 * 30 && s.player.path; t++) s.update(1 / 30, { dx: 0, dy: 0 });
    expect(s.player.path).toBeNull();
    expect(s.player.x).toBeCloseTo(12.3, 1);
    expect(s.player.y).toBeCloseTo(1.7, 1);
    expect(s.player.z).toBeCloseTo(4, 1);
  });

  it('moves with the joystick in screen directions and stops at the room edge', () => {
    const s = new PlaceSession(tavern, pack);
    const start = toScreen(s.player.x, s.player.y);
    for (let t = 0; t < 30; t++) s.update(1 / 30, { dx: 0, dy: -1 });
    const now = toScreen(s.player.x, s.player.y);
    expect(now.y).toBeLessThan(start.y - 30);
    expect(Math.abs(now.x - start.x)).toBeLessThan(2);
    for (let t = 0; t < 300; t++) s.update(1 / 30, { dx: 0, dy: 1 });
    expect(s.player.y).toBeLessThan(14);
    expect(s.player.x).toBeLessThan(14);
  });

  it('pauses the whole place', () => {
    const s = new PlaceSession(tavern, pack);
    s.paused = true;
    const before = { x: s.player.x, y: s.player.y };
    s.update(0.1, { dx: 1, dy: 0 });
    expect({ x: s.player.x, y: s.player.y }).toEqual(before);
  });

  it('keeps Brenna close behind the player', () => {
    const s = new PlaceSession(tavern, pack);
    s.walkTo(12.5, 7.5);
    for (let t = 0; t < 10 * 30; t++) s.update(1 / 30, { dx: 0, dy: 0 });
    const b = s.actors.find((a) => a.id === 'brenna')!;
    expect(Math.hypot(b.x - s.player.x, b.y - s.player.y)).toBeLessThan(2.3);
  });
});
