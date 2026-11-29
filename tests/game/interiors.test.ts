import { describe, expect, it } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import { buildPlace } from '../../src/agents/map/build';
import { sketchPlan } from '../../src/agents/map/plan';
import { doorBetween, edgeOpen } from '../../src/game/grid';
import { parsePack, parsePlace } from '../../src/game/pack';
import type { GameEvent } from '../../src/game/session';
import { PlaceSession } from '../../src/game/session';

const pack = parsePack(packJson);

function inn() {
  const plan = sketchPlan('The Kettle inn');
  plan.secrets = [{ kind: 'stash', room: 'common room', note: '', holds: 'a purse of silver', difficulty: 'easy' }];
  const built = buildPlace(plan, { id: 'inn', name: 'The Kettle', seed: 11 });
  return built.storeys.map((s) => parsePlace(s, pack));
}

function session(def = inn()[0]!) {
  const s = new PlaceSession(def, pack);
  const events: GameEvent[] = [];
  s.onEvent = (e) => events.push(e);
  return { s, events };
}

const run = (s: PlaceSession, seconds: number) => {
  for (let t = 0; t < seconds * 30; t++) s.update(1 / 30, { dx: 0, dy: 0 });
};

describe('interiors', () => {
  it('sees only the room it is in, until a door opens', () => {
    const { s } = session();
    expect(s.room).toBeGreaterThanOrEqual(0);
    expect([...s.visible]).toEqual([s.room]);
    const g = s.grid;
    const door = g.props.find((p) => p.id === 'door-inner' && !p.hidden && (g.room[p.r * g.cols + p.c] === s.room || g.room[p.wall === 'top' ? (p.r - 1) * g.cols + p.c : p.r * g.cols + p.c - 1] === s.room))!;
    s.act({ kind: 'prop', index: door.index }, 'door');
    run(s, 12);
    expect(door.open).toBe(true);
    expect(s.visible.size).toBe(2);
    expect(s.seen.size).toBe(2);
  });

  it('opens a closed door when the player walks into it, and walls stop the player', () => {
    const { s } = session();
    const g = s.grid;
    const door = g.props.find((p) => p.id === 'door-inner' && !p.hidden)!;
    expect(door.open).toBe(false);
    // Walk to a point on the far side of the door: the path goes through it and opens it.
    const far = door.wall === 'top' ? { x: door.c + 0.5, y: door.r - 0.6 } : { x: door.c - 0.6, y: door.r + 0.5 };
    const near = door.wall === 'top' ? { x: door.c + 0.5, y: door.r + 0.6 } : { x: door.c + 0.6, y: door.r + 0.5 };
    s.placePlayer(near.x, near.y);
    expect(s.walkTo(far.x, far.y)).toBe(true);
    run(s, 6);
    expect(door.open).toBe(true);
    expect(Math.hypot(s.player.x - far.x, s.player.y - far.y)).toBeLessThan(0.1);
    // A plain wall is never crossed.
    const wall = g.wallTop.findIndex((w, i) => w !== null && g.doorTop[i] === -1 && g.walk[i] && g.walk[i - g.cols]);
    expect(wall).toBeGreaterThan(0);
    const r = Math.floor(wall / g.cols);
    const c = wall % g.cols;
    expect(edgeOpen(g, r, c, 'top')).toBe(false);
    expect(doorBetween(g, r, c, r - 1, c)).toBeNull();
    s.placePlayer(c + 0.5, r + 0.5);
    for (let t = 0; t < 60; t++) s.update(1 / 30, { dx: 0.7, dy: -0.7 });
    expect(s.player.y).toBeGreaterThan(r);
  });

  it('goes up the stairs to the next storey', () => {
    const { s, events } = session();
    const up = s.place.exits.find((e) => e.label.startsWith('up'))!;
    expect(s.walkTo(up.at[1] + 0.5, up.at[0] + 0.5)).toBe(true);
    run(s, 10);
    const exit = events.find((e) => e.type === 'exit');
    expect(exit).toMatchObject({ type: 'exit', to: 'inn~1' });
  });

  it('finds a stash by searching the room it is in, and remembers it', () => {
    const { s, events } = session();
    // Search from the room the stash is in.
    const sec = s.place.secrets[0]!;
    s.placePlayer(sec.at[1] + 0.5, sec.at[0] + 0.5);
    s.act({ kind: 'self' }, 'search');
    const ev = events.find((e) => e.type === 'search') as Extract<GameEvent, { type: 'search' }>;
    expect(ev.secrets.map((x) => x.id)).toEqual([sec.id]);
    const board = s.grid.props.find((p) => p.secret === sec.id)!;
    expect(board.hidden).toBe(true);
    expect(s.verbsFor({ kind: 'prop', index: board.index })).toEqual([]);
    expect(s.reveal(sec.id)).toMatch(/purse of silver/);
    expect(board.hidden).toBe(false);
    const saved = s.layout();
    expect(saved.found).toEqual([sec.id]);
    const again = session().s;
    again.applyLayout(saved);
    expect(again.grid.props.find((p) => p.secret === sec.id)!.hidden).toBe(false);
    expect(again.seen.size).toBeGreaterThan(0);
  });
});
