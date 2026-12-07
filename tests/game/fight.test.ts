import { describe, expect, it } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import tavernJson from '../../packs/fantasy/iso/places/tavern.json';
import type { World } from '../../src/core';
import { applyPatches, createWorld } from '../../src/core';
import { attackOdds } from '../../src/systems/combat';
import { createTracker } from '../../src/systems/tracker';
import type { FightEvent } from '../../src/game/fight';
import { MapFight, fighterLook } from '../../src/game/fight';
import { levelOf, tileOf } from '../../src/game/grid';
import { LEVEL_M } from '../../src/game/iso';
import { parsePack, parsePlace } from '../../src/game/pack';
import { PlaceSession } from '../../src/game/session';

const tracker = createTracker();
const pack = parsePack(packJson);
const tavern = parsePlace(tavernJson, pack);

function setup(mutate?: (w: World) => void) {
  let world = createWorld('w-map-fight');
  world.player.name = 'Ari';
  mutate?.(world);
  const session = new PlaceSession(tavern, pack, { name: 'Ari' });
  const sent: string[] = [];
  const fight = new MapFight(session, {
    combat: () => world.mechanics.combat,
    send: (patches) => {
      const r = applyPatches(world, patches as never, tracker.patches);
      if (!r.ok) return r.error.message;
      world = r.world;
      sent.push(...patches.map((p) => p.type));
      return null;
    },
    light: () => 0.8,
  });
  const events: FightEvent[] = [];
  fight.onEvent = (e) => events.push(e);
  return { session, fight, events, sent, world: () => world, setWorld: (w: World) => (world = w) };
}

/** Run the map and the fight together; the player strikes the nearest foe at each moment. */
function play(t: ReturnType<typeof setup>, seconds: number, choose?: (t: ReturnType<typeof setup>) => void) {
  for (let i = 0; i < seconds * 30; i++) {
    t.session.update(1 / 30, { dx: 0, dy: 0 });
    t.fight.update(1 / 30);
    if (t.fight.phase === 'yours') {
      if (choose) choose(t);
      else {
        const c = t.fight.combat!;
        const foe = Object.values(c.combatants).find((x) => x.side !== 'player' && x.status === 'fighting');
        if (foe) t.fight.playerAct({ kind: 'strike', target: foe.id, power: 'normal' });
        else t.fight.playerAct({ kind: 'wait' });
      }
    }
    if (!t.fight.active && t.fight.phase === 'idle' && i > 30) break;
  }
}

describe('G6: fights on the iso map', () => {
  it('attacking someone starts a fight; a follower joins your side; it plays to an end the story hears about', () => {
    const t = setup();
    expect(t.session.verbsFor({ kind: 'actor', id: 'stranger' }).map((v) => v.id)).toContain('attack');
    // Walk up to the hooded stranger first.
    t.session.walkTo(11.3, 1.6);
    for (let i = 0; i < 30 * 12; i++) t.session.update(1 / 30, { dx: 0, dy: 0 });
    expect(t.fight.start('stranger')).toBeNull();
    const c = t.world().mechanics.combat!;
    expect(Object.keys(c.combatants).sort()).toEqual(['brenna', 'player', 'stranger']);
    expect(c.combatants.brenna!.side).toBe('player');
    expect(c.combatants.stranger!.side).toBe('foe');
    expect(t.session.locked).toBe(true);
    // The joystick no longer moves the player during the fight.
    const before = { x: t.session.player.x, y: t.session.player.y };
    t.session.update(0.5, { dx: 1, dy: 0 });
    expect(Math.hypot(t.session.player.x - before.x, t.session.player.y - before.y)).toBeLessThan(0.05);
    play(t, 240);
    expect(t.world().mechanics.combat).toBeNull();
    const over = t.events.find((e) => e.type === 'over');
    expect(over && over.type === 'over' && over.summary).toMatch(/The fight is over/);
    expect(t.world().mechanics.outcomes.at(-1)?.kind).toBe('combat');
    expect(t.events.some((e) => e.type === 'line' && /hit|cut|stab|block|parr|dodge|miss/.test(e.text))).toBe(true);
    expect(t.sent).toContain('combat.sync');
    expect(t.session.locked).toBe(false);
  });

  it('keeps the rules and the map in the same place: everyone stands on walkable floor, synced before each blow', () => {
    const t = setup();
    t.session.walkTo(6, 9);
    for (let i = 0; i < 30 * 10; i++) t.session.update(1 / 30, { dx: 0, dy: 0 });
    expect(t.fight.start('grald')).toBeNull();
    let checked = 0;
    for (let i = 0; i < 30 * 60 && t.fight.active; i++) {
      t.session.update(1 / 30, { dx: 0, dy: 0 });
      t.fight.update(1 / 30);
      if (t.fight.phase === 'yours') {
        const c = t.fight.combat!;
        for (const cb of Object.values(c.combatants)) {
          const a = t.fight.actorOf(cb.id)!;
          // The rules' plane is the map's meters (synced at the last action).
          if (!a.path && !a.tween && cb.status === 'fighting') {
            expect(t.session.standable(a, a.x, a.y) || a.z > 0).toBe(true);
            checked++;
          }
        }
        t.fight.playerAct({ kind: 'strike', target: 'grald', power: 'quick' });
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('a fight the story started brings its fighters onto the map around the player', () => {
    const t = setup();
    const w = t.world();
    const r = applyPatches(w, [{ type: 'combat.start', payload: { player: { x: 0, y: 0 }, fighters: [{ id: 'bandit-1', name: 'Bandit', side: 'bandits', weapon: 'dagger', x: 3, y: 0 }, { id: 'bandit-2', name: 'Bandit archer', side: 'bandits', weapon: 'shortbow', ammo: { kind: 'arrow', count: 6 }, x: 7, y: 2 }] } } as never], tracker.patches);
    if (!r.ok) throw r.error;
    t.setWorld(r.world);
    t.fight.update(1 / 30);
    const b1 = t.session.actors.find((a) => a.id === 'fight:bandit-1');
    const b2 = t.session.actors.find((a) => a.id === 'fight:bandit-2');
    expect(b1 && b2).toBeTruthy();
    expect(t.session.standable(b1!, b1!.x, b1!.y)).toBe(true);
    expect(b1!.spec.garments.some((g) => g.shape.includes('hood'))).toBe(true);
    expect(b1!.spec.held.right ?? b1!.spec.held.both).toBe('dagger');
    // The rules now use map meters: the player's combat position is the map position.
    const me = t.world().mechanics.combat!.combatants.player!;
    expect(Math.hypot(me.x - t.session.player.x, me.y - t.session.player.y)).toBeLessThan(0.05);
    expect(t.events[0]?.type).toBe('start');
    play(t, 240);
    expect(t.world().mechanics.combat).toBeNull();
  });

  it('relief matters: striking down from higher ground is easier, and out of reach above is refused', () => {
    const t = setup();
    expect(t.fight.start('mira')).toBeNull();
    const c = t.world().mechanics.combat!;
    const me = c.combatants.player!;
    const mira = c.combatants.mira!;
    const flat = attackOdds(c, me, { ...mira, x: me.x + 1, y: me.y, z: me.z }, { kind: 'strike' }).hit;
    const high = attackOdds(c, { ...me, z: 0.8 }, { ...mira, x: me.x + 1, y: me.y, z: 0 }, { kind: 'strike' });
    const low = attackOdds(c, { ...me, z: 0 }, { ...mira, x: me.x + 1, y: me.y, z: 0.8 }, { kind: 'strike' });
    expect(high.hit).toBeGreaterThan(flat);
    expect(high.notes).toContain('the high ground');
    expect(low.hit).toBeLessThan(flat);
  });

  it('a shove at the gallery edge sends someone over: the fall hurts by its height', () => {
    const t = setup();
    // Find a gallery tile (level 3) with a floor tile below it right next to it.
    const g = t.session.grid;
    let edge: { top: [number, number]; down: [number, number] } | null = null;
    for (let r = 0; r < g.rows && !edge; r++)
      for (let cc = 0; cc < g.cols && !edge; cc++) {
        if (levelOf(g, r, cc) < 3 || !g.floorWalk[r * g.cols + cc]) continue;
        for (const [dr, dc] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
          const r2 = r + dr;
          const c2 = cc + dc;
          if (r2 < 0 || c2 < 0 || r2 >= g.rows || c2 >= g.cols || !g.floorWalk[r2 * g.cols + c2] || levelOf(g, r2, c2) !== 0) continue;
          if (g.propAt[r2 * g.cols + c2] !== -1 || g.stair[r2 * g.cols + c2]) continue;
          edge = { top: [r, cc], down: [r2, c2] };
          break;
        }
      }
    expect(edge).not.toBeNull();
    const [r, cc] = edge!.top;
    const [r2, c2] = edge!.down;
    // Mira at the very edge, the player behind her on the gallery, pushing toward the drop.
    const mira = t.session.actors.find((a) => a.id === 'mira')!;
    mira.behavior = 'stand';
    mira.route = [];
    mira.path = null;
    Object.assign(mira, { x: cc + 0.5 + (c2 - cc) * 0.35, y: r + 0.5 + (r2 - r) * 0.35, z: 3, ground: 3 });
    const p = t.session.player;
    Object.assign(p, { x: cc + 0.5 - (c2 - cc) * 0.3, y: r + 0.5 - (r2 - r) * 0.3, z: 3, ground: 3, path: null });
    expect(t.fight.start('mira')).toBeNull();
    // Shove until it lands (the rules decide); each shove is one moment.
    let fell = false;
    play(t, 120, (tt) => {
      const c = tt.fight.combat!;
      if (c.log.some((l) => l.kind === 'fall')) fell = true;
      tt.fight.playerAct(fell ? { kind: 'wait' } : { kind: 'shove', target: 'mira' });
    });
    expect(fell || t.events.some((e) => e.type === 'line' && e.kind === 'fall')).toBe(true);
    const line = t.events.find((e) => e.type === 'line' && e.kind === 'fall');
    expect(line && line.type === 'line' && line.text).toMatch(/falls 1\.2 m/);
    // Let the fall finish (it can land on the last moment of the fight).
    for (let i = 0; i < 30; i++) t.session.update(1 / 30, { dx: 0, dy: 0 });
    const [mr, mc] = tileOf(mira.x, mira.y);
    expect(levelOf(g, mr, mc) * LEVEL_M).toBeLessThan(0.5);
  });

  it('blood stays on the floor and is saved with the place', () => {
    const t = setup();
    t.session.stain(3, 3, 0.6);
    t.session.stain(3.1, 3.05, 0.4);
    expect(t.session.decals).toHaveLength(1);
    const l = t.session.layout();
    expect(l.stains).toHaveLength(1);
    const again = new PlaceSession(tavern, pack);
    again.applyLayout(l);
    expect(again.decals[0]!.size).toBeGreaterThan(0.6);
  });

  it('names pick a placeholder look', () => {
    expect(fighterLook('Town guard', 'spear', 'guards').wears).toContain('helmet');
    expect(fighterLook('Bandit', 'dagger', 'bandits').holds).toEqual(['dagger']);
  });
});
