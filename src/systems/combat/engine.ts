import type { World } from '../../core/world';
import { anatomy, WEAPONS } from './packs';
import type { ActionSpec } from './rules';
import {
  attackOdds,
  attr,
  bleedFor,
  canAct,
  cardBlocked,
  distance,
  fighting,
  gauss,
  hasProp,
  landHit,
  log,
  painOf,
  partDef,
  pickPart,
  rawDamage,
  rolls,
  setStatus,
  shake,
  speed,
  strikeSeconds,
  throughArmor,
  tier,
  vertReach,
  weaponOf,
} from './rules';
import type { Combat, Combatant } from './schema';

/**
 * One action of one combatant, on the fight's seconds clock. The actor must be the next one free to act; time
 * moves to their moment first (blood keeps running), the action plays out, and it costs them its seconds.
 */

export function nextActor(c: Combat): Combatant | null {
  let best: Combatant | null = null;
  for (const cb of Object.values(c.combatants)) {
    if (!fighting(cb)) continue;
    if (!best || cb.nextAt < best.nextAt || (cb.nextAt === best.nextAt && cb.id < best.id)) best = cb;
  }
  return best;
}

/** Sides that still have someone on their feet and fighting. */
export function activeSides(c: Combat): string[] {
  return [...new Set(Object.values(c.combatants).filter(fighting).map((cb) => cb.side))];
}

/** Over when one side (or none) is left fighting, or the player is out of it. */
export function isOver(c: Combat): boolean {
  if (activeSides(c).length <= 1) return true;
  const p = c.combatants.player;
  return Boolean(p && !fighting(p));
}

function reachOf(cb: Combatant): number {
  return weaponOf(cb).reach + 0.5;
}

/** Step toward a target until in reach (or as far as `seconds` allows). Returns seconds used. */
function close(c: Combat, me: Combatant, target: Combatant, maxSeconds = 4): number {
  const d = distance(me, target);
  const want = Math.max(0, d - reachOf(me) * 0.85);
  if (want <= 0) return 0;
  const v = speed(me, want > 3);
  const step = Math.min(want, v * maxSeconds);
  const k = step / d;
  me.x += (target.x - me.x) * k;
  me.y += (target.y - me.y) * k;
  me.movedAt = c.t;
  return step / v;
}

/** Leaving an enemy's reach gives them a free swing if they are ready. */
function freeSwings(c: Combat, world: World, mover: Combatant, from: { x: number; y: number }): void {
  for (const e of Object.values(c.combatants)) {
    if (e.side === mover.side || !fighting(e) || weaponOf(e).ranged) continue;
    const was = Math.hypot(e.x - from.x, e.y - from.y) <= reachOf(e);
    const now = distance(e, mover) <= reachOf(e);
    if (was && !now && e.nextAt - c.t < 1) {
      log(c, e.id, 'free', `${e.name} takes a free swing as ${mover.name} breaks away`);
      strike(c, world, e, mover, { kind: 'strike', power: 'quick' }, true);
    }
  }
}

function strike(c: Combat, world: World, me: Combatant, target: Combatant, spec: ActionSpec, free = false): number {
  const odds = attackOdds(c, me, target, spec);
  const next = rolls(c, 'strike', me.id, target.id, free ? 'free' : '');
  const margin = gauss(next) + odds.attack - odds.defend + 0.3;
  const power = spec.power ?? 'normal';
  const ranged = spec.kind === 'shoot';
  if (margin > 0) {
    let part = spec.part ?? spec.card?.part ?? null;
    if (!part || !partDef(target, part)) part = pickPart(target, next);
    const raw = rawDamage(me, ranged, power, margin, spec.card);
    const ap = hasProp(me, 'armor-piercing');
    const { dmg, stoppedBy } = throughArmor(c, target, part, raw, ap, next);
    const text = landHit(c, world, me, target, part, dmg);
    log(c, me.id, ranged ? 'shot' : 'hit', stoppedBy.length > 0 ? `${text}; ${stoppedBy.join(' and ')} took part of it` : text);
    me.weapon.edge = Math.max(0, me.weapon.edge - (stoppedBy.length > 0 ? 0.012 : 0.004));
    if (next() < 0.01 + (stoppedBy.length > 0 ? 0.01 : 0)) me.weapon.damage = Math.min(1, me.weapon.damage + 0.1);
  } else {
    const blow = `${me.name}'s ${power === 'power' ? 'heavy ' : ''}blow`;
    const how: Record<string, string> = { block: `${target.name} blocks ${blow}`, parry: `${target.name} parries ${blow}`, bind: `${target.name} catches ${blow} in a bind`, dodge: `${target.name} dodges ${blow}`, none: `${blow} misses ${target.name}` };
    log(c, me.id, 'miss', ranged ? `${me.name}'s shot misses ${target.name}` : (how[odds.defense] ?? how.none!));
    if (!ranged && (power === 'power' || margin < -1.2)) {
      me.opening = { by: target.id, until: c.t + odds.seconds + 1.5 };
      log(c, me.id, 'opening', `${me.name} overextends`);
    }
    if (odds.defense === 'bind') me.nextAt += 0.4;
    if (spec.card && next() < spec.card.risk) {
      me.prone = true;
      log(c, me.id, 'backfire', `${me.name}'s ${spec.card.name} goes wrong and ${me.name} falls`);
    }
  }
  return odds.seconds;
}

function contest(c: Combat, key: string, a: number, b: number): boolean {
  const next = rolls(c, key);
  return gauss(next) + a - b > 0;
}

/** Apply one action. Returns the seconds it took. */
export function act(c: Combat, world: World, actorId: string, spec: ActionSpec): number {
  const me = c.combatants[actorId];
  if (!me) throw new Error(`No combatant ${actorId}`);
  c.seq++;
  const dt = Math.max(0, me.nextAt - c.t);
  if (dt > 0) {
    bleedFor(c, world, dt);
    c.t = me.nextAt;
  }
  if (!fighting(me)) return 0;
  const target = spec.target ? c.combatants[spec.target] : undefined;
  let seconds = 1;
  const w = weaponOf(me);
  switch (spec.kind) {
    case 'strike': {
      if (!target || target.status === 'dead') {
        log(c, me.id, 'wait', `${me.name} finds no one to strike`);
        break;
      }
      if (spec.card) {
        const blocked = cardBlocked(me, spec.card);
        if (blocked) {
          log(c, me.id, 'refused', `${spec.card.name} cannot be done: ${blocked}`);
          seconds = 0.5;
          break;
        }
      }
      if (!vertReach(me, target)) {
        log(c, me.id, 'refused', `${target.name} is out of reach ${target.z > me.z ? 'above' : 'below'} ${me.name}`);
        seconds = 0.5;
        break;
      }
      const from = { x: me.x, y: me.y };
      seconds = close(c, me, target);
      if (distance(me, target) > reachOf(me)) {
        log(c, me.id, 'move', `${me.name} closes in on ${target.name}`);
        freeSwings(c, world, me, from);
        break;
      }
      seconds += strike(c, world, me, target, spec);
      spend(me, 3 + (WEAPONS.weapons[me.weapon.weapon] ? 1 : 0) * (spec.power === 'power' ? 6 : 3) + (spec.card?.stamina ?? 0));
      if (spec.card) growTechnique(world, spec.card.id);
      break;
    }
    case 'shoot': {
      const r = w.ranged;
      if (!target || !r) {
        log(c, me.id, 'refused', `${me.name} has nothing to shoot with`);
        seconds = 0.5;
        break;
      }
      if (r.reload > 0 && !me.weapon.loaded) {
        log(c, me.id, 'refused', `${me.name}'s ${me.weapon.name} is not loaded`);
        seconds = 0.3;
        break;
      }
      if (!me.ammo || me.ammo.count <= 0) {
        log(c, me.id, 'refused', `${me.name} is out of ammunition`);
        seconds = 0.3;
        break;
      }
      me.ammo.count--;
      const key = me.ammo.itemId ?? `${me.id}:${me.ammo.kind}`;
      const rec = (c.ammo[key] ??= { shot: 0, recoverable: 0 });
      rec.shot++;
      me.weapon.loaded = false;
      if (w.props.includes('misfire') && rolls(c, 'misfire')() < 0.1 + me.weapon.damage * 0.2) {
        log(c, me.id, 'misfire', `${me.name}'s ${me.weapon.name} misfires`);
        seconds = 1.5;
        break;
      }
      const before = target.wounds.length;
      seconds = strike(c, world, me, target, spec);
      const hit = target.wounds.length > before;
      const back = WEAPONS.ammo[me.ammo.kind]?.recover ?? (r.ammo === 'self' ? 0.9 : 0.4);
      if (rolls(c, 'recover')() < back * (hit ? 0.4 : 1)) rec.recoverable++;
      if (r.ammo === 'self' && me.ammo.count <= 0) me.weapon = { itemId: null, weapon: 'unarmed', name: 'bare hands', quality: 0, edge: 1, damage: 0, loaded: false };
      spend(me, r.drawKg > 0 ? r.drawKg / 6 : 2);
      break;
    }
    case 'reload': {
      const r = w.ranged;
      if (!r || r.reload <= 0) {
        seconds = 0.3;
        break;
      }
      seconds = r.reload * (10 / Math.max(3, attr(me, 'dexterity'))) ** 0.3;
      me.weapon.loaded = true;
      log(c, me.id, 'reload', `${me.name} reloads the ${me.weapon.name}`);
      spend(me, 3);
      break;
    }
    case 'feint': {
      if (!target) break;
      seconds = close(c, me, target);
      if (distance(me, target) > reachOf(me)) break;
      const style = me.style ? (WEAPONS.styles[me.style]?.feint ?? 0) : 0;
      const ok = contest(c, `feint:${me.id}`, (attr(me, 'wits') / 10 - 1) * 2 + tier(me, 'blades') * 0.3 + style + (spec.card?.bonus ?? 0), (attr(target, 'perception') / 10 - 1) * 2 + tier(target, 'blades') * 0.3);
      seconds += strikeSeconds(me) * 0.8;
      if (ok) {
        target.feinted = { by: me.id, until: c.t + seconds + 2.5 };
        log(c, me.id, 'feint', `${me.name}'s feint draws ${target.name} out of guard`);
      } else log(c, me.id, 'feint', `${target.name} does not fall for ${me.name}'s feint`);
      spend(me, 3);
      break;
    }
    case 'shove': {
      if (!target) break;
      seconds = close(c, me, target);
      if (distance(me, target) > 1.4) break;
      const shove = hasProp(me, 'shove') || (me.offhand && WEAPONS.weapons[me.offhand.weapon]?.props.includes('shove')) ? 0.6 : 0;
      const ok = contest(c, `shove:${me.id}`, (attr(me, 'strength') / 10 - 1) * 2.4 + tier(me, 'unarmed') * 0.3 + shove, (attr(target, 'strength') / 10 - 1) * 1.4 + (attr(target, 'agility') / 10 - 1) * 1.2 + (target.prone ? -1 : 0));
      seconds += 1;
      if (ok) {
        target.prone = true;
        target.nextAt += 0.8;
        log(c, me.id, 'shove', `${me.name} knocks ${target.name} to the ground`);
      } else {
        me.opening = { by: target.id, until: c.t + 2 };
        log(c, me.id, 'shove', `${target.name} stands firm against ${me.name}'s shove`);
      }
      spend(me, 6);
      break;
    }
    case 'disarm': {
      if (!target || target.weapon.weapon === 'unarmed') break;
      seconds = close(c, me, target);
      if (distance(me, target) > reachOf(me)) break;
      const hook = hasProp(me, 'hook') ? 0.6 : 0;
      const ok = contest(c, `disarm:${me.id}`, tier(me, 'blades') * 0.4 + (attr(me, 'dexterity') / 10 - 1) * 2 + hook - 0.6, tier(target, 'blades') * 0.4 + (attr(target, 'strength') / 10 - 1) * 1.8);
      seconds += 1.2;
      if (ok) {
        log(c, me.id, 'disarm', `${me.name} tears the ${target.weapon.name} out of ${target.name}'s hand`);
        if (target.ref === 'player' && target.weapon.itemId) {
          const it = world.items[target.weapon.itemId];
          if (it) it.loc = { at: 'place', placeId: world.player.placeId };
        }
        target.weapon = { itemId: null, weapon: 'unarmed', name: 'bare hands', quality: 0, edge: 1, damage: 0, loaded: false };
      } else log(c, me.id, 'disarm', `${target.name} keeps hold of the ${target.weapon.name}`);
      spend(me, 4);
      break;
    }
    case 'grapple': {
      if (!target) break;
      seconds = close(c, me, target);
      if (distance(me, target) > 1.2) break;
      const a = (attr(me, 'strength') / 10 - 1) * 2 + tier(me, 'unarmed') * 0.5;
      const b = (attr(target, 'agility') / 10 - 1) * 1.6 + tier(target, 'unarmed') * 0.5;
      seconds += 1.2;
      if (me.grappling === target.id) {
        if (contest(c, `pin:${me.id}`, a, b)) {
          target.prone = true;
          target.nextAt += 1.5;
          log(c, me.id, 'grapple', `${me.name} wrestles ${target.name} to the ground`);
        }
      } else if (target.grappling === me.id) {
        if (contest(c, `break:${me.id}`, b + 0.3, a)) {
          me.grappling = null;
          target.grappling = null;
          log(c, me.id, 'grapple', `${me.name} breaks free of ${target.name}`);
        }
      } else if (contest(c, `grab:${me.id}`, a, b)) {
        me.grappling = target.id;
        target.grappling = me.id;
        log(c, me.id, 'grapple', `${me.name} grabs hold of ${target.name}`);
      } else log(c, me.id, 'grapple', `${target.name} twists out of ${me.name}'s grab`);
      spend(me, 8);
      break;
    }
    case 'move': {
      if (!spec.to) break;
      if (me.grappling) {
        log(c, me.id, 'refused', `${me.name} is held fast`);
        seconds = 0.5;
        break;
      }
      const from = { x: me.x, y: me.y };
      const d = Math.hypot(spec.to.x - me.x, spec.to.y - me.y);
      const v = speed(me, d > 3);
      const go = Math.min(d, v * 6);
      if (d > 0) {
        me.x += ((spec.to.x - me.x) * go) / d;
        me.y += ((spec.to.y - me.y) * go) / d;
      }
      me.movedAt = c.t;
      seconds = Math.max(0.3, go / v);
      spend(me, d > 3 ? go * 0.6 : go * 0.1);
      freeSwings(c, world, me, from);
      break;
    }
    case 'flee': {
      const foes = Object.values(c.combatants).filter((o) => o.side !== me.side && fighting(o));
      const near = foes.sort((a, b) => distance(me, a) - distance(me, b))[0];
      const from = { x: me.x, y: me.y };
      me.grappling = null;
      if (near && distance(me, near) > 0.01) {
        const k = 8 / distance(me, near);
        me.x += (me.x - near.x) * k;
        me.y += (me.y - near.y) * k;
      } else me.x += 8;
      me.movedAt = c.t;
      seconds = 8 / speed(me, true);
      spend(me, 6);
      freeSwings(c, world, me, from);
      if (fighting(me)) {
        const left = foes.filter(fighting);
        const safe = left.every((o) => distance(me, o) > 14 || speed(o, true) < speed(me, true) * 0.8);
        log(c, me.id, 'flee', `${me.name} runs`);
        if (safe) setStatus(c, world, me, 'fled', 'got away');
      }
      break;
    }
    case 'surrender':
      setStatus(c, world, me, 'surrendered', 'threw down their arms');
      seconds = 2;
      break;
    case 'beg':
      setStatus(c, world, me, 'begging', 'begs for their life');
      seconds = 2;
      break;
    case 'demand': {
      seconds = 2;
      const foes = target ? [target] : Object.values(c.combatants).filter((o) => o.side !== me.side && fighting(o));
      const mine = Object.values(c.combatants).filter((o) => o.side === me.side && fighting(o)).length;
      for (const f of foes) {
        const theirs = Object.values(c.combatants).filter((o) => o.side === f.side && fighting(o)).length;
        const push = (attr(me, 'presence') / 10 - 1) * 2 + tier(me, 'intimidation') * 0.4 + (mine - theirs) * 0.5 + (WEAPONS.weapons[me.weapon.weapon]?.props.includes('fear') ? 0.4 : 0);
        const hold = f.courage * 2 + f.morale / 50 - 1;
        const margin = gauss(rolls(c, 'demand', f.id)) + push - hold;
        if (margin > 0) shake(c, f, 15 + margin * 10);
        if (f.morale < 25) setStatus(c, world, f, 'surrendered', `yields to ${me.name}`);
        log(c, me.id, 'speak', `${me.name} demands surrender; ${f.name} ${f.status === 'surrendered' ? 'yields' : margin > 0 ? 'wavers' : 'refuses'}`);
      }
      break;
    }
    case 'aid': {
      const who = target ?? me;
      seconds = 8;
      if (distance(me, who) > 1.5) break;
      if (who.ref === 'player') for (const wd of world.body.wounds) wd.bleeding *= 0.5;
      else who.bleedMlH *= 0.35;
      log(c, me.id, 'aid', `${me.name} presses on ${who.id === me.id ? 'their own' : `${who.name}'s`} wounds to stop the bleeding`);
      break;
    }
    case 'stance':
      if (spec.stance && WEAPONS.stances[spec.stance]) me.stance = spec.stance;
      seconds = 0.6;
      break;
    case 'stand':
      me.prone = false;
      seconds = 1.5;
      break;
    case 'wait':
    default:
      me.stamina = Math.min(100, me.stamina + 8);
      seconds = 1;
      break;
  }
  if (me.opening && me.opening.until < c.t) me.opening = null;
  if (me.feinted && me.feinted.until < c.t) me.feinted = null;
  me.nextAt = c.t + Math.max(0.2, seconds);
  return seconds;
}

function spend(cb: Combatant, n: number): void {
  const endurance = Math.max(3, cb.attributes.endurance ?? 10);
  cb.stamina = Math.max(0, cb.stamina - n * (10 / endurance) ** 0.5);
}

function growTechnique(world: World, id: string): void {
  const t = world.mechanics.techniques.find((x) => x.id === id);
  if (!t) return;
  t.uses++;
  t.potency = Math.min(1, t.potency + 0.03 * (1 - t.potency));
}

// ---------------------------------------------------------------------------------------------- AI

/**
 * The rule engine's side of the hybrid enemy AI: it executes the side's plan (set by the side LLM at key moments)
 * with simple, readable tactics. Breaking morale turns into fleeing, surrender or begging.
 */
export function aiAction(c: Combat, actorId: string): ActionSpec {
  const me = c.combatants[actorId]!;
  const side = c.sides[me.side] ?? { plan: 'fight', focus: null, leader: null };
  const legs = anatomy(me.anatomy).parts.filter((p) => p.limb === 'leg');
  const canRun = legs.length === 0 || legs.some((p) => !me.parts[p.id]?.disabled);
  if (side.plan === 'surrender') return { kind: 'surrender' };
  // Pain eats into nerve, more so for the faint-hearted.
  const nerve = me.morale - painOf(me) * 0.35 * (1 - me.courage);
  if (side.plan === 'flee' || nerve < 25) {
    if (canRun && !me.grappling) return { kind: 'flee' };
    return nerve < 10 ? { kind: 'beg' } : { kind: 'surrender' };
  }
  const foes = Object.values(c.combatants).filter((o) => o.side !== me.side && (fighting(o) || (side.plan === 'kill' && canAct(o))));
  if (foes.length === 0) return { kind: 'wait' };
  if (me.prone) return { kind: 'stand' };
  const focus = side.focus ? foes.find((f) => f.id === side.focus) : undefined;
  const target = focus ?? foes.sort((a, b) => distance(me, a) - distance(me, b))[0]!;
  const w = weaponOf(me);
  const d = distance(me, target);
  if (w.ranged && me.ammo && me.ammo.count > 0) {
    if (w.ranged.reload > 0 && !me.weapon.loaded) return d > 4 ? { kind: 'reload' } : { kind: 'strike', target: target.id };
    if (d > 2.5 || w.ranged.ammo === 'self') return { kind: 'shoot', target: target.id };
  }
  const want = me.morale > 75 ? 'aggressive' : me.morale < 40 ? 'defensive' : 'guard';
  if (want !== me.stance && rolls(c, 'stance', me.id)() < 0.5) return { kind: 'stance', stance: want };
  if (side.plan === 'hold' && d > reachOf(me) + 1) return { kind: 'wait' };
  const capture = side.plan === 'capture';
  if (target.opening && target.opening.by === me.id && target.opening.until >= c.t) return { kind: 'strike', target: target.id, power: 'power' };
  if (capture && target.parts.leftLeg && rolls(c, 'aim', me.id)() < 0.4) return { kind: 'strike', target: target.id, part: rolls(c, 'leg', me.id)() < 0.5 ? 'leftLeg' : 'rightLeg', power: 'normal' };
  if (tier(me, 'blades') >= 3 && !target.feinted && rolls(c, 'feint?', me.id)() < 0.2) return { kind: 'feint', target: target.id };
  return { kind: 'strike', target: target.id, power: me.stamina > 40 && me.morale > 60 ? 'normal' : 'quick' };
}
