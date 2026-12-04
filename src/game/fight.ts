import { ITEM_TEMPLATES } from '../systems/inventory/packs';
import type { ActionSpec, Combat, Combatant } from '../systems/combat';
import { aiAction, anatomy, combatantView, fighting, isOver, nextActor, preview, speed, vertReach, weaponOf, WEAPONS } from '../systems/combat';
import { actorLookSchema, specFromActorLook } from './chibi/spec';
import { levelOf, surfaceAt, tileOf } from './grid';
import type { Vec2 } from './iso';
import { LEVEL_M } from './iso';
import type { Actor, PlaceSession } from './session';

/**
 * G6: fights played on the iso map. The rules (src/systems/combat) stay the only judge of blows, wounds and
 * morale; this layer is their body on the map. It starts fights from the map, brings the story's fighters
 * onto it, turns the rule AI's straight-line moves into paths around walls and up stairs, writes back where
 * everyone really stands (height and cover from the relief and props), knocks people off ledges, and plays
 * each action out slowly enough to read: time slows, and the map waits for the player's moment.
 */

/** What the fight needs from the tracker. */
export interface FightPort {
  combat(): Combat | null;
  /** Apply patches to the world; returns why they were refused, or null. */
  send(patches: { type: string; payload: unknown }[]): string | null;
  /** The world NPC a person on the map is, when the story knows them. */
  npcFor?(actorId: string, name: string): string | null;
  /** 0 pitch dark .. 1 daylight where the player is. */
  light?(): number;
}

export type FightEvent =
  | { type: 'start'; text: string }
  | { type: 'line'; kind: string; text: string; actor: string; at: Vec2 | null }
  | { type: 'yours' }
  | { type: 'over'; summary: string; player: Combatant['status'] | null };

/** Real seconds per fight second while an action plays out ("time slows" is literal: half speed). */
export const PLAYBACK = 0.55;

/** Weapon templates the map chibis can hold, from the weapons pack ids. */
const HOLDABLE = new Set(['dagger', 'knife', 'sword', 'greatsword', 'axe', 'spear', 'staff', 'bow', 'shield', 'torch']);

/** A placeholder look for a fighter the story brought in, from the words in their name. */
export function fighterLook(name: string, weapon: string, side: string) {
  const n = name.toLowerCase();
  const hash = [...n].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const hair = ['black', 'brown', 'dark brown', 'auburn', 'blonde', 'grey'][hash % 6]!;
  const wears = /guard|soldier|knight|watch|sergeant|captain/.test(n)
    ? ['linen-shirt', 'gambeson', 'breeches', 'leather-boots', 'helmet', 'leather-belt']
    : /bandit|thug|brigand|raider|cutthroat|thief/.test(n)
      ? ['linen-shirt:grey', 'breeches:brown', 'leather-boots', 'hood:dark brown', 'leather-belt']
      : /cultist|priest|mage|witch/.test(n)
        ? ['linen-shirt:black', 'wool-cloak:crimson', 'hood:crimson', 'shoes']
        : side === 'player'
          ? ['linen-shirt', 'leather-armor', 'breeches', 'leather-boots']
          : ['linen-shirt', 'wool-tunic:brown', 'breeches', 'leather-boots'];
  const holds = HOLDABLE.has(weapon) ? [weapon] : [];
  return actorLookSchema.parse({ sex: /woman|girl|she|lady|maid/.test(n) ? 'female' : hash % 3 === 0 ? 'female' : 'male', tone: 10 + (hash % 60), hair, hairLength: 10 + (hash % 50), eyes: 'brown', muscle: 55 + (hash % 30), wears, holds, mood: 'angry' });
}

interface Snapshot {
  at: Record<string, Vec2>;
  status: Record<string, Combatant['status']>;
  prone: Record<string, boolean>;
  wounds: Record<string, number>;
  logCount: number;
  lastLine: string;
}

export class MapFight {
  /** idle: no fight; playing: an action plays out; yours: waiting for the player; ending: the last blow lands. */
  phase: 'idle' | 'playing' | 'yours' = 'idle';
  /** Real seconds left of the action playing out. */
  busy = 0;
  /** The fight this map has aligned (its plane matches the map's meters). */
  private fightId: string | null = null;
  /** Fighters who ran: walking off the map, gone when they arrive. */
  private leaving = new Map<string, number>();
  /** Bumped whenever something the screen shows changed (lines, the queue, the phase). */
  version = 0;
  onEvent: (e: FightEvent) => void = () => {};
  /** Ordered companions' plan by talking (shown on their popover). */
  lastOrder: string | null = null;

  constructor(
    readonly session: PlaceSession,
    readonly port: FightPort,
  ) {}

  get combat(): Combat | null {
    const c = this.port.combat();
    return c && !c.ended ? c : null;
  }

  get active(): boolean {
    return this.combat !== null;
  }

  /** The map person for a combatant. */
  actorOf(id: string): Actor | null {
    if (id === 'player') return this.session.player;
    return this.session.actors.find((a) => a.id === id || a.id === `fight:${id}`) ?? null;
  }

  /** The combatant for a map person (when they are in the fight). */
  combatantOf(actorId: string): Combatant | null {
    const c = this.combat;
    if (!c) return null;
    if (actorId === 'player') return c.combatants.player ?? null;
    return c.combatants[actorId] ?? c.combatants[actorId.replace(/^fight:/, '')] ?? null;
  }

  /** The player attacks someone on the map: the fight starts, followers join on the player's side. */
  start(targetId: string): string | null {
    if (this.combat) return 'A fight is already going on.';
    const s = this.session;
    const target = s.actors.find((a) => a.id === targetId);
    if (!target) return 'They are not here.';
    const p = s.player;
    const fighters = [target, ...s.actors.filter((a) => a.behavior === 'follow' && a !== target)].map((a) => {
      const held = a.spec.held.right ?? a.spec.held.both ?? null;
      const weapon = held && WEAPONS.weapons[held] ? held : null;
      return {
        id: a.id,
        ref: this.port.npcFor?.(a.id, a.name) ?? null,
        name: a.name,
        side: a === target ? 'foe' : 'player',
        weapon,
        offhand: a.spec.held.left && WEAPONS.weapons[a.spec.held.left] ? a.spec.held.left : null,
        massKg: Math.round(70 * (a.heightM / 1.7) ** 3),
        courage: a.behavior === 'follow' ? 0.7 : 0.45,
        skills: weapon ? { blades: 1, polearms: 1 } : {},
        x: a.x,
        y: a.y,
        z: a.z * LEVEL_M,
      };
    });
    const light = this.port.light?.() ?? 1;
    const why = this.port.send([{ type: 'combat.start', payload: { env: { light, space: s.place.rooms.length ? 'tight' : 'open' }, player: { x: p.x, y: p.y, cover: 0, side: 'player' }, fighters, sides: { foe: { plan: 'fight' } } } }]);
    if (why) return why;
    const c = this.port.combat();
    if (c && !c.ended) {
      this.fightId = c.id;
      this.send([]);
    }
    this.begin(`You attack ${target.name}.`);
    return null;
  }

  private begin(text: string): void {
    this.session.locked = true;
    this.session.stop();
    this.phase = 'playing';
    this.busy = 0.6;
    this.version++;
    this.onEvent({ type: 'start', text });
  }

  /** Every frame: bring fighters in, play the next action, or wait for the player. */
  update(dt: number): void {
    const c = this.combat;
    this.walkOff();
    if (!c) {
      if (this.phase !== 'idle' || this.fightId) this.finish(null);
      return;
    }
    if (this.fightId !== c.id) this.align(c);
    this.poses(c);
    if (this.busy > 0) {
      this.busy -= dt;
      if (this.busy > 0) return;
    }
    if (isOver(c)) return this.end(c);
    const next = nextActor(c);
    if (!next) return this.end(c);
    if (next.id === 'player') {
      if (this.phase !== 'yours') {
        this.phase = 'yours';
        this.version++;
        this.face(c);
        this.onEvent({ type: 'yours' });
      }
      return;
    }
    this.phase = 'playing';
    this.play(next.id, this.mapAware(c, next.id, aiAction(c, next.id)));
  }

  /** A fight the story started (or one already running when the map opened): bring everyone onto the map. */
  private align(c: Combat): void {
    const s = this.session;
    const p = s.player;
    const me = c.combatants.player;
    const off = me ? { x: p.x - me.x, y: p.y - me.y } : { x: p.x + 2, y: p.y };
    const known = this.fightId === null && Object.keys(c.combatants).every((id) => id === 'player' || s.actors.some((a) => a.id === id));
    let k = 0;
    for (const cb of Object.values(c.combatants)) {
      if (cb.id === 'player' || this.actorOf(cb.id)) continue;
      // Ring them around where the rules put them, on free floor.
      const a = k++ * 2.1;
      const want = { x: cb.x + off.x, y: cb.y + off.y };
      const d = Math.hypot(want.x - p.x, want.y - p.y);
      const at = d < 1.2 || d > 14 ? { x: p.x + Math.cos(a) * (2.5 + k * 0.4), y: p.y + Math.sin(a) * (2.5 + k * 0.4) } : want;
      const look = fighterLook(cb.name, cb.weapon.weapon, cb.side);
      const heightM = 1.6 + ((cb.name.length * 7) % 25) / 100;
      const spot = s.nearestFree(p, at.x, at.y, 6) ?? s.nearestFree(p, p.x + 1, p.y + 1, 8) ?? { x: p.x, y: p.y };
      s.addActor({ id: `fight:${cb.id}`, name: cb.name, spec: specFromActorLook(look, heightM, ITEM_TEMPLATES), at: [spot.x, spot.y], heightM, pose: 'stand', behavior: 'stand', route: [], wait: 0 });
    }
    this.fightId = c.id;
    this.send([]);
    if (!known) this.begin(`A fight breaks out: ${Object.values(c.combatants).map((x) => (x.id === 'player' ? 'you' : x.name)).join(', ')}.`);
    else {
      this.session.locked = true;
      this.phase = 'playing';
    }
  }

  /** Positions, heights (m) and cover from the map, for every fighter on it. */
  private syncPayload(c: Combat): { type: string; payload: unknown } {
    const at: Record<string, { x: number; y: number; z: number; cover: number }> = {};
    for (const cb of Object.values(c.combatants)) {
      const a = this.actorOf(cb.id);
      if (!a) continue;
      at[cb.id] = { x: round(a.x), y: round(a.y), z: round(a.z * LEVEL_M), cover: round(this.coverOf(c, cb, a)) };
    }
    return { type: 'combat.sync', payload: { at } };
  }

  private send(patches: { type: string; payload: unknown }[]): string | null {
    const c = this.combat;
    if (!c) return 'No fight is going on.';
    return this.port.send([this.syncPayload(c), ...patches]);
  }

  /** Cover from props between someone and the nearest foe who is still fighting (tables, crates, barrels). */
  coverOf(c: Combat, cb: Combatant, a: Actor): number {
    const foe = this.nearestFoe(c, cb);
    const fa = foe ? this.actorOf(foe.id) : null;
    if (!fa) return 0;
    const dx = fa.x - a.x;
    const dy = fa.y - a.y;
    const d = Math.hypot(dx, dy);
    if (d < 1.2) return 0;
    let best = a.hidden ? 0.3 : 0;
    for (const pr of this.session.grid.props) {
      if (pr.wall || pr.hidden || !pr.def.block || pr.def.heightM < 0.6) continue;
      const px = pr.c + 0.5 - a.x;
      const py = pr.r + 0.5 - a.y;
      const pd = Math.hypot(px, py);
      if (pd > 1.4 || pd < 0.05) continue;
      if ((px * dx + py * dy) / (pd * d) < 0.55) continue;
      const tall = pr.def.heightM / Math.max(0.3, a.heightM * (a.crouch ? 0.55 : 1));
      best = Math.max(best, Math.min(0.85, tall * 0.7));
    }
    return best;
  }

  private nearestFoe(c: Combat, cb: Combatant): Combatant | null {
    let best: Combatant | null = null;
    let bd = Infinity;
    for (const o of Object.values(c.combatants)) {
      if (o.side === cb.side || !fighting(o)) continue;
      const d = Math.hypot(o.x - cb.x, o.y - cb.y);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }

  /**
   * The rule AI moves in straight lines on a flat plane. On the map a wall, a counter or a gallery can be in the
   * way: then the fighter walks the path instead, as far as their moment allows.
   */
  mapAware(c: Combat, id: string, spec: ActionSpec): ActionSpec {
    const me = c.combatants[id];
    const a = this.actorOf(id);
    if (!me || !a) return spec;
    const target = spec.target ? c.combatants[spec.target] : undefined;
    const ta = target ? this.actorOf(target.id) : null;
    const melee = ['strike', 'feint', 'shove', 'disarm', 'grapple'].includes(spec.kind);
    if (melee && target && ta) {
      const reach = weaponOf(me).reach + 0.5;
      const near = Math.hypot(ta.x - a.x, ta.y - a.y) <= reach && vertReach(me, target);
      if (near || (this.clearLine(a, ta) && vertReach(me, target))) return spec;
      const step = this.stepToward(me, a, ta, reach * 0.8);
      return step ? { kind: 'move', to: step } : { kind: 'wait' };
    }
    if (spec.kind === 'move' && spec.to) {
      const step = this.stepToward(me, a, spec.to, 0);
      return step ? { kind: 'move', to: step } : { kind: 'wait' };
    }
    return spec;
  }

  /** Is the straight line between two people walkable (no wall, no blocking prop, no ledge)? */
  private clearLine(a: Actor, b: Vec2): boolean {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.ceil(d / 0.35);
    const g = this.session.grid;
    let last = levelOf(g, ...tileOf(a.x, a.y));
    for (let i = 1; i < n; i++) {
      const x = a.x + ((b.x - a.x) * i) / n;
      const y = a.y + ((b.y - a.y) * i) / n;
      if (!this.session.standable(a, x, y)) return false;
      const lv = levelOf(g, ...tileOf(x, y));
      if (Math.abs(lv - last) > 1.01) return false;
      last = lv;
    }
    return true;
  }

  /** A point along the real path toward `to`, stopping `stopShort` meters before it, no farther than 4 s of running. */
  private stepToward(me: Combatant, a: Actor, to: Vec2, stopShort: number): Vec2 | null {
    const goal = this.session.standable(a, to.x, to.y) ? to : this.session.nearestFree(a, to.x, to.y, 2);
    if (!goal) return null;
    const route = this.session.pathLength(a, goal);
    if (!route) return null;
    const budget = Math.min(route.len - stopShort, speed(me, true) * 4);
    if (budget <= 0.05) return null;
    let left = budget;
    let at: Vec2 = { x: a.x, y: a.y };
    for (const p of route.path) {
      const seg = Math.hypot(p.x - at.x, p.y - at.y);
      if (seg >= left) return { x: round(at.x + ((p.x - at.x) * left) / seg), y: round(at.y + ((p.y - at.y) * left) / seg) };
      left -= seg;
      at = p;
    }
    return { x: round(at.x), y: round(at.y) };
  }

  /** What a move to a spot would cost the player (seconds), how far they get, and whether a foe gets a free swing. */
  moveInfo(to: Vec2): { reach: Vec2; seconds: number; meters: number; partial: boolean; freeSwing: string | null } | null {
    const c = this.combat;
    const me = c?.combatants.player;
    if (!c || !me) return null;
    const step = this.stepToward(me, this.session.player, to, 0);
    if (!step) return null;
    const meters = Math.hypot(step.x - me.x, step.y - me.y);
    const v = speed(me, meters > 3);
    let freeSwing: string | null = null;
    for (const e of Object.values(c.combatants)) {
      if (e.side === me.side || !fighting(e) || weaponOf(e).ranged) continue;
      const r = weaponOf(e).reach + 0.5;
      if (Math.hypot(e.x - me.x, e.y - me.y) <= r && Math.hypot(e.x - step.x, e.y - step.y) > r) freeSwing = e.name;
    }
    return { reach: step, seconds: Math.round(Math.max(0.3, meters / v) * 10) / 10, meters: Math.round(meters * 10) / 10, partial: Math.hypot(step.x - to.x, step.y - to.y) > 0.4, freeSwing };
  }

  /** The player's choice at their moment. Returns why it can't be done, or null. */
  playerAct(spec: ActionSpec): string | null {
    const c = this.combat;
    if (!c) return 'No fight is going on.';
    if (this.phase !== 'yours') return 'Wait for your moment.';
    const real = spec.kind === 'move' && spec.to ? this.mapAware(c, 'player', spec) : spec;
    if (spec.kind === 'move' && real.kind !== 'move') return 'You cannot get there.';
    if (['strike', 'feint', 'shove', 'disarm', 'grapple'].includes(spec.kind) && spec.target) {
      const t = c.combatants[spec.target];
      const ta = t ? this.actorOf(t.id) : null;
      if (t && ta && !vertReach(c.combatants.player!, t)) return `${t.name} is out of reach ${t.z > c.combatants.player!.z ? 'above' : 'below'} you.`;
      if (t && ta && !this.clearLine(this.session.player, ta) && Math.hypot(ta.x - this.session.player.x, ta.y - this.session.player.y) > weaponOf(c.combatants.player!).reach + 0.5) return `You cannot get at ${t.name} from here: move first.`;
    }
    return this.play('player', real);
  }

  /** Orders to companions, given by talking (a shout): their side's plan. */
  order(plan: 'fight' | 'hold' | 'capture' | 'flee', focus: string | null = null): string | null {
    const c = this.combat;
    if (!c?.sides.player) return 'Nobody fights beside you.';
    const why = this.port.send([{ type: 'combat.plan', payload: { side: 'player', plan, focus } }]);
    if (!why) {
      this.lastOrder = plan;
      this.version++;
    }
    return why;
  }

  /** Apply one action and play it out on the map. */
  private play(id: string, spec: ActionSpec): string | null {
    const c0 = this.combat;
    if (!c0) return 'No fight is going on.';
    const snap = this.snapshot(c0);
    const why = this.send([{ type: 'combat.act', payload: { actor: id, action: spec } }]);
    if (why) {
      // The rules refused (a race with the story): wait instead, so the fight never stalls.
      if (id !== 'player') this.port.send([{ type: 'combat.act', payload: { actor: id, action: { kind: 'wait' } } }]);
      this.busy = 0.3;
      return why;
    }
    const c = this.combat ?? this.port.combat();
    if (!c) return null;
    const me = c.combatants[id];
    const seconds = me ? Math.max(0.2, me.nextAt - c.t) : 1;
    this.busy = Math.max(0.45, Math.min(2.4, seconds * PLAYBACK));
    this.phase = 'playing';
    this.playOut(c, snap, id, spec);
    this.version++;
    return null;
  }

  private snapshot(c: Combat): Snapshot {
    const at: Snapshot['at'] = {};
    const status: Snapshot['status'] = {};
    const prone: Snapshot['prone'] = {};
    const wounds: Snapshot['wounds'] = {};
    for (const cb of Object.values(c.combatants)) {
      at[cb.id] = { x: cb.x, y: cb.y };
      status[cb.id] = cb.status;
      prone[cb.id] = cb.prone;
      wounds[cb.id] = cb.wounds.length;
    }
    const last = c.log.at(-1);
    return { at, status, prone, wounds, logCount: c.log.length, lastLine: last ? `${last.t}|${last.text}` : '' };
  }

  /** Walk, flash, bleed, fall and tell what the action did. */
  private playOut(c: Combat, snap: Snapshot, id: string, spec: ActionSpec): void {
    const s = this.session;
    // Moves: walk the path to where the rules put them, in the time the action took.
    for (const cb of Object.values(c.combatants)) {
      const a = this.actorOf(cb.id);
      const was = snap.at[cb.id];
      if (!a || !was) continue;
      const d = Math.hypot(cb.x - was.x, cb.y - was.y);
      if (d < 0.05) continue;
      const v = Math.max(1.2, Math.min(7, d / Math.max(0.3, this.busy * 0.85)));
      if (cb.status === 'fled') {
        const away = this.exitPoint(a, cb.x - was.x, cb.y - was.y);
        s.drive(a, away, Math.max(3, v));
        this.leaving.set(a.id, 6);
        continue;
      }
      if (!s.drive(a, { x: cb.x, y: cb.y }, v)) {
        // No way there on the map: they stay, and the rules learn it on the next sync.
      }
    }
    // Shots: a streak from the shooter to the target.
    if (spec.kind === 'shoot' && spec.target) {
      const from = this.actorOf(id);
      const to = this.actorOf(spec.target);
      if (from && to) s.streak({ x: from.x, y: from.y, z: from.z }, { x: to.x, y: to.y, z: to.z });
    }
    // Wounds: a flash, and blood on the floor when it cuts or stabs.
    for (const cb of Object.values(c.combatants)) {
      const n = snap.wounds[cb.id] ?? 0;
      if (cb.wounds.length <= n) continue;
      const a = this.actorOf(cb.id);
      if (!a) continue;
      a.flash = 0.3;
      for (const w of cb.wounds.slice(n)) {
        if (w.type === 'bruise' || w.type === 'fracture') continue;
        s.stain(a.x + (Math.random() - 0.5) * 0.3, a.y + (Math.random() - 0.5) * 0.3, 0.35 + w.severity * 0.15);
      }
    }
    // Shoves that knock someone down near a drop send them over the edge.
    for (const cb of Object.values(c.combatants)) {
      if (!cb.prone || snap.prone[cb.id] || id === cb.id) continue;
      const by = c.combatants[id];
      if (by) this.overTheEdge(cb, by);
    }
    // New log lines, told on screen.
    let start = c.log.findIndex((l) => `${l.t}|${l.text}` === snap.lastLine);
    start = snap.lastLine === '' ? 0 : start + 1;
    if (start <= 0 && snap.lastLine !== '') start = Math.max(0, c.log.length - Math.max(1, c.log.length - snap.logCount));
    for (const l of c.log.slice(start)) {
      const a = l.actor ? this.actorOf(l.actor) : null;
      this.onEvent({ type: 'line', kind: l.kind, text: l.text, actor: l.actor, at: a ? { x: a.x, y: a.y } : null });
    }
    this.poses(c);
  }

  /** A point off toward the edge of the map, the way someone runs. */
  private exitPoint(a: Actor, dx: number, dy: number): Vec2 {
    const g = this.session.grid;
    const d = Math.hypot(dx, dy) || 1;
    for (let k = 14; k >= 2; k -= 2) {
      const x = Math.max(0.5, Math.min(g.cols - 0.5, a.x + (dx / d) * k));
      const y = Math.max(0.5, Math.min(g.rows - 0.5, a.y + (dy / d) * k));
      const spot = this.session.nearestFree(a, x, y, 2);
      if (spot && this.session.pathLength(a, spot)) return spot;
    }
    return { x: this.session.place.spawn[0], y: this.session.place.spawn[1] };
  }

  /** Knocked down at the edge of a drop (the gallery, a step, a cart): over they go. */
  private overTheEdge(cb: Combatant, by: Combatant): void {
    const s = this.session;
    const a = this.actorOf(cb.id);
    const ba = this.actorOf(by.id);
    if (!a || !ba) return;
    const dx = a.x - ba.x;
    const dy = a.y - ba.y;
    const d = Math.hypot(dx, dy) || 1;
    const here = a.z;
    for (const k of [0.6, 1.0, 1.4]) {
      const x = a.x + (dx / d) * k;
      const y = a.y + (dy / d) * k;
      const [r, c] = tileOf(x, y);
      if (r < 0 || c < 0 || r >= s.grid.rows || c >= s.grid.cols || !s.grid.floorWalk[r * s.grid.cols + c]) continue;
      const lower = surfaceAt(s.grid, x, y);
      const meters = (here - lower) * LEVEL_M;
      if (meters < 0.9) continue;
      const spot = s.nearestFree(a, x, y, 0.6);
      if (!spot || Math.abs(surfaceAt(s.grid, spot.x, spot.y) - lower) > 0.01) continue;
      s.knock(a, spot);
      this.port.send([{ type: 'combat.fall', payload: { id: cb.id, meters: Math.round(meters * 10) / 10, by: by.id } }]);
      const last = this.combat?.log.at(-1);
      if (last) this.onEvent({ type: 'line', kind: 'fall', text: last.text, actor: cb.id, at: spot });
      return;
    }
  }

  /** Poses from the rules: down and dead lie, the beaten kneel, everyone else faces their foe. */
  private poses(c: Combat): void {
    for (const cb of Object.values(c.combatants)) {
      const a = this.actorOf(cb.id);
      if (!a || a.tween) continue;
      if (cb.status === 'dead' || cb.status === 'down') {
        a.pose = 'lie';
        a.faceId = cb.id === 'player' ? null : a.faceId;
        a.spec = a.spec.emotion === 'hurt' ? a.spec : { ...a.spec, emotion: 'hurt' };
        continue;
      }
      if (cb.status === 'surrendered' || cb.status === 'begging') {
        if (!a.path) a.pose = 'kneel';
        continue;
      }
      if (cb.status === 'fled') continue;
      if (!a.path) a.pose = cb.prone ? 'lie' : 'stand';
    }
  }

  /** Everyone still fighting turns to face their nearest foe. */
  private face(c: Combat): void {
    for (const cb of Object.values(c.combatants)) {
      const a = this.actorOf(cb.id);
      if (!a || a === this.session.player || !fighting(cb)) continue;
      const foe = this.nearestFoe(c, cb);
      a.faceId = foe ? (foe.id === 'player' ? 'player' : (this.actorOf(foe.id)?.id ?? null)) : null;
    }
  }

  /** Runners leave the map once they get where they were going. */
  private walkOff(): void {
    for (const [id, left] of this.leaving) {
      const a = this.session.actors.find((x) => x.id === id);
      if (!a) {
        this.leaving.delete(id);
        continue;
      }
      if (!a.path || left <= 0) {
        this.session.removeActor(id);
        this.leaving.delete(id);
      } else this.leaving.set(id, left - 1 / 30);
    }
  }

  /** One side is beaten or the player is out of it: the fight ends and the story is told once. */
  private end(c: Combat): void {
    const me = c.combatants.player;
    const reason = !me ? 'one side is beaten' : me.status === 'dead' ? 'you were killed' : me.status === 'down' ? 'you went down' : me.status === 'fled' ? 'you got away' : me.status === 'surrendered' || me.status === 'begging' ? 'you gave up' : 'your foes are beaten';
    const summary = Object.values(c.combatants)
      .filter((x) => x.id !== 'player')
      .map((x) => `${x.name} ${x.status === 'fighting' ? 'still standing' : x.status}`)
      .join(', ');
    const why = this.port.send([{ type: 'combat.end', payload: { reason, recover: true } }]);
    if (why) console.warn('[Immersive Engine] fight end refused:', why);
    this.finish({ summary: `The fight is over after ${Math.round(c.t)} seconds (${reason}): ${summary}.`, player: me?.status ?? null });
  }

  private finish(over: { summary: string; player: Combatant['status'] | null } | null): void {
    const s = this.session;
    s.locked = false;
    for (const a of s.actors) {
      a.faceId = null;
      a.drive = 0;
    }
    this.phase = 'idle';
    this.busy = 0;
    this.fightId = null;
    this.version++;
    if (over) this.onEvent({ type: 'over', ...over });
  }

  /* ---------------- views for the screen ---------------- */

  /** Who acts next, soonest first (the "Next" strip). */
  queue(n = 4): { id: string; name: string; inS: number }[] {
    const c = this.combat;
    if (!c) return [];
    return Object.values(c.combatants)
      .filter(fighting)
      .sort((a, b) => a.nextAt - b.nextAt || (a.id < b.id ? -1 : 1))
      .slice(0, n)
      .map((cb) => ({ id: cb.id, name: cb.id === 'player' ? 'You' : cb.name, inS: Math.max(0, Math.round((cb.nextAt - c.t) * 10) / 10) }));
  }

  /** A combatant in words (parts fine..destroyed, mood, pain), for the popover and the top panel. */
  view(id: string) {
    const cb = this.combat?.combatants[id];
    return cb ? combatantView(cb) : null;
  }

  /** Body parts that can be aimed at on a combatant. */
  parts(id: string): { id: string; label: string }[] {
    const cb = this.combat?.combatants[id];
    return cb ? anatomy(cb.anatomy).parts.map((p) => ({ id: p.id, label: p.label })) : [];
  }

  /** Odds in words before committing. */
  odds(spec: ActionSpec): { odds: string; chance: number; seconds: number; notes: string[] } | null {
    const c = this.combat;
    return c ? preview(c, 'player', spec) : null;
  }

  /** What the player can do with their weapon right now. */
  playerKit(): { ranged: boolean; loaded: boolean; ammo: number; prone: boolean; reloadable: boolean } {
    const me = this.combat?.combatants.player;
    if (!me) return { ranged: false, loaded: false, ammo: 0, prone: false, reloadable: false };
    const w = weaponOf(me);
    return { ranged: !!w.ranged, loaded: me.weapon.loaded, ammo: me.ammo?.count ?? 0, prone: me.prone, reloadable: !!w.ranged && w.ranged.reload > 0 };
  }

  /** The last lines of the fight log. */
  lines(n = 4): string[] {
    return (this.combat?.log ?? []).slice(-n).map((l) => l.text);
  }
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}
