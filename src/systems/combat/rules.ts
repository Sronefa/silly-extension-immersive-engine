import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { newWound } from '../body/physiology';
import type { WoundType } from '../body/schema';
import { WOUNDS } from '../body/packs';
import { normalCdf } from '../mechanics/grades';
import type { PartDef, WeaponDef } from './packs';
import { anatomy, carryOver, familyOf, skillFor, WEAPONS } from './packs';
import type { Card, Combat, Combatant } from './schema';

/**
 * The combat rules, as pure functions on a fight (mutated in place inside a patch). Every chance uses a stable
 * roll keyed by the fight id and its action counter, so replaying the same patches gives the same fight.
 */

export type Power = 'quick' | 'normal' | 'power';

export interface ActionSpec {
  kind: 'strike' | 'feint' | 'shove' | 'disarm' | 'grapple' | 'shoot' | 'reload' | 'move' | 'stance' | 'wait' | 'flee' | 'surrender' | 'beg' | 'demand' | 'aid' | 'stand';
  target?: string;
  /** Aimed at a body part. */
  part?: string;
  power?: Power;
  /** Where to move to, in meters. */
  to?: { x: number; y: number };
  stance?: Combatant['stance'];
  /** A custom action card (already toned down) this action is made with. */
  card?: Card;
}

// ---------------------------------------------------------------------------------------------- basics

function rolls(c: Combat, ...key: (string | number)[]): () => number {
  let n = 0;
  return () => stableRoll(c.id, c.seq, ...key, n++);
}

/** A roughly normal roll (sd 1) from stable rolls. */
function gauss(next: () => number): number {
  return (next() + next() + next() - 1.5) * 2;
}

export function log(c: Combat, actor: string, kind: string, text: string): void {
  c.log.push({ t: Math.round(c.t * 10) / 10, actor, kind, text: text.slice(0, 300) });
  if (c.log.length > 120) c.log.splice(0, c.log.length - 120);
}

export function weaponOf(cb: Combatant): WeaponDef {
  return WEAPONS.weapons[cb.weapon.weapon] ?? WEAPONS.weapons.unarmed!;
}

export function offhandOf(cb: Combatant): WeaponDef | null {
  return cb.offhand ? (WEAPONS.weapons[cb.offhand.weapon] ?? null) : null;
}

export function hasShield(cb: Combatant): boolean {
  return (cb.offhand && WEAPONS.weapons[cb.offhand.weapon]?.family === 'shield' && !armDisabled(cb, 'left')) || weaponOf(cb).family === 'shield';
}

function armDisabled(cb: Combatant, side: 'left' | 'right'): boolean {
  const part = anatomy(cb.anatomy).parts.find((p) => p.limb === 'arm' && p.side === side);
  return part ? Boolean(cb.parts[part.id]?.disabled) : false;
}

function legs(cb: Combatant): { total: number; working: number } {
  const ls = anatomy(cb.anatomy).parts.filter((p) => p.limb === 'leg');
  return { total: ls.length, working: ls.filter((p) => !cb.parts[p.id]?.disabled).length };
}

/** Pain 0..100 from how much of each pool is gone. */
export function painOf(cb: Combatant): number {
  let total = 0;
  for (const p of anatomy(cb.anatomy).parts) {
    const pool = cb.parts[p.id];
    if (!pool) continue;
    const lost = 1 - Math.max(0, pool.hp) / pool.max;
    total += lost * (p.vital ? 75 : 45);
  }
  return Math.min(100, total);
}

const PHYSICAL = ['strength', 'agility', 'dexterity', 'endurance'];

/** An attribute as it is right now in the fight: lowered by pain and, for the body, by spent stamina. */
export function attr(cb: Combatant, a: string): number {
  const base = cb.attributes[a] ?? 10;
  const pain = 1 - painOf(cb) / 260;
  const stamina = PHYSICAL.includes(a) ? 0.65 + 0.35 * (cb.stamina / 100) : 1;
  return base * pain * stamina;
}

/** Skill tier with partial carry-over from related weapon skills. */
export function tier(cb: Combatant, skill: string): number {
  let best = cb.skills[skill] ?? 0;
  for (const [other, f] of Object.entries(WEAPONS.carryOver)) {
    const to = f[skill];
    if (to) best = Math.max(best, (cb.skills[other] ?? 0) * to);
  }
  for (const [other, f] of Object.entries(carryOver(skill))) best = Math.max(best, (cb.skills[other] ?? 0) * f);
  return best;
}

export function armorKg(cb: Combatant): number {
  return cb.armor.reduce((s, a) => s + a.weightKg, 0);
}

export function distance(a: Combatant, b: Combatant): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Can a melee blow reach across the height between them (a ledge, a gallery, a cart)? */
export function vertReach(a: Combatant, b: Combatant): boolean {
  return Math.abs((a.z ?? 0) - (b.z ?? 0)) <= weaponOf(a).reach + 1.1;
}

/** Top speed in m/s now: legs, wounds, armor, stamina, prone. */
export function speed(cb: Combatant, sprint = true): number {
  const l = legs(cb);
  let v = sprint ? 6.5 * Math.sqrt(Math.max(0.05, attr(cb, 'agility') / 10)) : 1.5;
  if (l.total > 0) v *= l.working === l.total ? 1 : l.working === 0 ? 0.08 : 0.35;
  if (cb.prone) v *= 0.25;
  v *= Math.max(0.4, 1 - armorKg(cb) / 70);
  return Math.max(0.1, v);
}

export function canAct(cb: Combatant): boolean {
  return cb.status === 'fighting' || cb.status === 'begging' || cb.status === 'surrendered';
}

export function fighting(cb: Combatant): boolean {
  return cb.status === 'fighting';
}

function styleBonus(cb: Combatant, w: WeaponDef, key: 'attack' | 'defense' | 'feint'): number {
  if (!cb.style) return 0;
  const s = WEAPONS.styles[cb.style];
  if (!s || !s.families.includes(w.family)) return 0;
  return s[key];
}

function stanceOf(cb: Combatant) {
  return WEAPONS.stances[cb.stance] ?? WEAPONS.stances.guard!;
}

/** Time a strike takes: the weapon's swing, the stance, power, agility and the weight of armor. */
export function strikeSeconds(cb: Combatant, power: Power = 'normal'): number {
  const w = weaponOf(cb);
  const p = power === 'quick' ? 0.7 : power === 'power' ? 1.4 : 1;
  return w.seconds * stanceOf(cb).seconds * p * (10 / Math.max(3, attr(cb, 'agility'))) ** 0.3 * (1 + armorKg(cb) / 90);
}


// ---------------------------------------------------------------------------------------------- defense

export type Defense = 'parry' | 'block' | 'dodge' | 'bind' | 'none';

/**
 * The engine chooses the defense from the stance and the weapon (there is no reaction prompt):
 * a shield blocks, a sword parries or binds, everything else dodges. Ranged shots can only be blocked or dodged.
 */
export function chooseDefense(def: Combatant, ranged: boolean): Defense {
  if (!fighting(def) || def.prone && ranged) return def.status === 'fighting' ? 'dodge' : 'none';
  if (hasShield(def)) return 'block';
  if (ranged) return 'dodge';
  const fam = familyOf(weaponOf(def));
  if (fam.defense.includes('bind') && (def.stance === 'guard' || def.stance === 'high')) return 'bind';
  if (fam.defense.includes('parry') && weaponOf(def).family !== 'unarmed' && !armDisabled(def, 'right')) return 'parry';
  return 'dodge';
}

export function defenseRating(c: Combat, def: Combatant, attacker: Combatant, ranged: boolean): { value: number; kind: Defense } {
  const kind = chooseDefense(def, ranged);
  if (kind === 'none') return { value: -3, kind };
  const w = weaponOf(def);
  const stance = stanceOf(def).defense;
  let value: number;
  if (kind === 'block') {
    value = tier(def, 'shields') * 0.55 + (attr(def, 'strength') / 10 - 1) * 1.2 + 0.9;
  } else if (kind === 'parry' || kind === 'bind') {
    value = tier(def, skillFor(w)) * 0.55 + (attr(def, 'dexterity') / 10 - 1) * 1.6 + (kind === 'bind' ? 0.2 : 0);
  } else {
    value = tier(def, 'athletics') * 0.3 + Math.max(tier(def, skillFor(w)), tier(def, 'unarmed')) * 0.25 + (attr(def, 'agility') / 10 - 1) * 2 - armorKg(def) / 25;
    if (ranged) value -= 1.2;
  }
  value += stance + styleBonus(def, w, 'defense');
  if (def.prone) value -= 1;
  if (def.grappling) value -= 0.6;
  // Busy (spanning a crossbow, mid-sprint): the next free moment is far off.
  if (def.nextAt - c.t > 2.5) value -= 0.8;
  if (def.feinted && def.feinted.by === attacker.id && def.feinted.until >= c.t) value -= kind === 'parry' || kind === 'bind' ? 1.4 : 0.8;
  if (def.status === 'surrendered' || def.status === 'begging') value -= 2;
  return { value, kind };
}

// ---------------------------------------------------------------------------------------------- attack

export interface AttackOdds {
  /** Chance the blow or shot lands. */
  hit: number;
  defense: Defense;
  attack: number;
  defend: number;
  /** Seconds the action takes. */
  seconds: number;
  /** Why, in words. */
  notes: string[];
}

function partDef(cb: Combatant, part: string): PartDef | undefined {
  return anatomy(cb.anatomy).parts.find((p) => p.id === part);
}

/** Aiming at a small part costs accuracy. */
export function aimPenalty(size: number): number {
  return Math.max(0, Math.log(0.2 / size) * 0.8);
}

export function attackOdds(c: Combat, att: Combatant, def: Combatant, spec: Pick<ActionSpec, 'kind' | 'part' | 'power' | 'card'>): AttackOdds {
  const w = weaponOf(att);
  const ranged = spec.kind === 'shoot';
  const notes: string[] = [];
  const skill = skillFor(w);
  const attrName = ranged ? (w.family === 'bow' ? 'perception' : 'dexterity') : w.balance < 0.5 ? 'strength' : 'dexterity';
  let attack = tier(att, skill) * 0.55 + (attr(att, attrName) / 10 - 1) * 2.2 + stanceOf(att).attack * (ranged ? 0.3 : 1) + styleBonus(att, w, 'attack') + att.weapon.quality * 0.2;
  if (spec.power === 'power') attack -= 0.2;
  if (spec.power === 'quick') attack += 0.15;
  if (spec.card) attack += spec.card.bonus * (1 + spec.card.potency * 0.5);
  if (def.opening && def.opening.by === att.id && def.opening.until >= c.t) {
    attack += 1.2;
    notes.push('an opening');
  }
  const d = distance(att, def);
  if (ranged) {
    const r = w.ranged!;
    if (r.drawKg > 0) {
      const can = attr(att, 'strength') * 3.2;
      if (can < r.drawKg) {
        attack -= ((r.drawKg - can) / r.drawKg) * 2;
        notes.push('the draw is too heavy');
      }
    }
    attack -= (d / r.rangeM) ** 2 * 1.5;
    if (d > r.rangeM) notes.push('beyond good range');
    attack -= (1 - c.env.light) * 2.2;
    if (c.env.light < 0.4) notes.push('poor light');
    attack -= c.env.wind * 0.35 + (c.env.rain ? 0.4 : 0);
    if (def.movedAt !== null && c.t - def.movedAt < 2) {
      attack -= 0.5;
      notes.push('a moving target');
    }
    attack -= def.cover * 2.5;
    if (def.cover > 0.3) notes.push('behind cover');
    if (att.movedAt !== null && c.t - att.movedAt < 1) attack -= 0.4;
  } else {
    if (c.env.space === 'tight' && (familyOf(w).length === 'very long' || familyOf(w).length === 'long')) {
      attack -= familyOf(w).length === 'very long' ? 1 : 0.5;
      notes.push('no room to swing');
    }
    if (att.grappling && (familyOf(w).length === 'long' || familyOf(w).length === 'very long')) attack -= 1.2;
    attack -= (1 - c.env.light) * 1.2;
  }
  if (att.prone) attack -= 0.7;
  // Relief: striking down from a step, a ledge or a table is easier; striking up at someone harder.
  const dz = (att.z ?? 0) - (def.z ?? 0);
  if (!ranged && dz >= 0.35) {
    attack += Math.min(0.6, dz * 0.5);
    notes.push('the high ground');
  } else if (!ranged && dz <= -0.35) {
    attack -= Math.min(0.6, -dz * 0.5);
    notes.push('striking uphill');
  } else if (ranged && dz >= 1.5) {
    attack += 0.25;
    notes.push('shooting from above');
  }
  const part = spec.part ?? spec.card?.part ?? null;
  if (part) {
    const pd = partDef(def, part);
    if (pd) attack -= aimPenalty(pd.size);
  }
  const defense = defenseRating(c, def, att, ranged);
  const hit = normalCdf(attack - defense.value + 0.3);
  const seconds = ranged ? w.seconds * (10 / Math.max(3, attr(att, 'dexterity'))) ** 0.3 + (part ? 0.5 : 0) : strikeSeconds(att, spec.power) + (part ? 0.3 : 0) + (spec.card?.seconds ?? 0);
  return { hit, defense: defense.kind, attack, defend: defense.value, seconds, notes };
}

// ---------------------------------------------------------------------------------------------- damage

interface Dmg {
  cut: number;
  pierce: number;
  blunt: number;
}

/** Raw damage of a blow before armor: weapon profile, strength, power, edge, condition, quality and ammo. */
/** Pack damage is a clean full blow; most blows in a real fight land at about three quarters of that. */
const DAMAGE_SCALE = 0.75;

export function rawDamage(att: Combatant, ranged: boolean, power: Power, margin: number, card?: Card): Dmg {
  const w = weaponOf(att);
  const str = Math.max(1, attr(att, 'strength'));
  let force = ranged ? (w.ranged?.drawKg ? Math.min(1, (str * 3.2) / w.ranged.drawKg) : 1) : Math.sqrt(str / 10);
  force *= power === 'quick' ? 0.75 : power === 'power' ? 1.35 : 1;
  force *= Math.max(0.6, Math.min(1.3, 0.85 + margin * 0.12));
  force *= DAMAGE_SCALE * (1 + att.weapon.quality * 0.08);
  force *= 1 - att.weapon.damage * 0.3;
  if (card) force *= card.power;
  const edge = att.weapon.edge;
  const ammo = ranged && att.ammo ? WEAPONS.ammo[att.ammo.kind] : undefined;
  return {
    cut: w.cut * force * (0.4 + 0.6 * edge) * (ammo?.cut ?? 1),
    pierce: w.pierce * force * (0.7 + 0.3 * edge) * (ammo?.pierce ?? 1),
    blunt: w.blunt * force * (ammo?.blunt ?? 1) + (ammo && ammo.cut === 0 && ammo.pierce === 0 ? w.pierce * force * 0.5 : 0),
  };
}

function hasProp(att: Combatant, prop: string): boolean {
  if (weaponOf(att).props.includes(prop)) return true;
  const ammo = att.ammo ? WEAPONS.ammo[att.ammo.kind] : undefined;
  return Boolean(ammo?.props.includes(prop));
}

/** Armor on the struck part, outermost first: each layer may be missed (coverage), else it stops its share. */
export function throughArmor(c: Combat, def: Combatant, part: string, dmg: Dmg, armorPiercing: boolean, next: () => number): { dmg: Dmg; stoppedBy: string[] } {
  const out = { ...dmg };
  const stoppedBy: string[] = [];
  const layers = def.armor.filter((a) => a.parts.includes(part)).sort((a, b) => b.layer - a.layer);
  for (const a of layers) {
    const m = WEAPONS.materials[a.material] ?? WEAPONS.materials.cloth!;
    if (next() > m.coverage * (1 - a.damage * 0.5)) continue;
    const condition = 1 - a.damage * 0.6;
    const pierceResist = m.pierce * (armorPiercing ? 0.5 : 1) * condition;
    const cutStop = out.cut * m.cut * condition;
    const pierceStop = out.pierce * pierceResist;
    const bluntStop = out.blunt * m.blunt * condition;
    out.cut -= cutStop;
    out.pierce -= pierceStop;
    // Stopped edges and points still hit like a club through the armor.
    out.blunt = out.blunt - bluntStop + (cutStop + pierceStop) * 0.22;
    const absorbed = cutStop + pierceStop + bluntStop;
    if (absorbed > 2) stoppedBy.push(a.name);
    a.damage = Math.min(1, a.damage + m.wear * (absorbed / 10));
  }
  return { dmg: out, stoppedBy };
}

const SEVERITY_AT = [0.1, 0.22, 0.4, 0.65];

export function severityOf(loss: number, max: number): number {
  const f = loss / max;
  let s = 1;
  for (const t of SEVERITY_AT) if (f >= t) s++;
  return Math.min(5, s);
}

function woundType(dmg: Dmg, part: PartDef, total: number, max: number): WoundType {
  const top = Math.max(dmg.cut, dmg.pierce, dmg.blunt);
  if (top === dmg.pierce && dmg.pierce > 0) return 'stab';
  if (top === dmg.cut && dmg.cut > 0) return total < max * 0.08 ? 'graze' : 'cut';
  if (dmg.blunt >= max * 0.35 && (part.limb || part.id === 'head')) return 'fracture';
  if (dmg.blunt >= max * 0.5) return 'crush';
  return 'bruise';
}

/** Where an unaimed blow lands: by part size and the defender's stance. */
export function pickPart(def: Combatant, next: () => number): string {
  const parts = anatomy(def.anatomy).parts;
  const exposes = stanceOf(def).exposes;
  const weights = parts.map((p) => p.size * (exposes[p.id] ?? 1) * (def.cover > 0.4 && p.limb === 'leg' ? 0.3 : 1));
  const sum = weights.reduce((a, b) => a + b, 0);
  let r = next() * sum;
  for (const [i, p] of parts.entries()) {
    r -= weights[i]!;
    if (r <= 0) return p.id;
  }
  return parts[parts.length - 1]!.id;
}

/**
 * Land damage on a part: pools, a wound (the same wound data the body heals over days), bleeding, a destroyed limb
 * spilling into the chest, and death or collapse. The player's wounds go straight into the body.
 */
export function landHit(c: Combat, world: World, att: Combatant, def: Combatant, partId: string, dmg: Dmg): string {
  const part = partDef(def, partId) ?? anatomy(def.anatomy).parts[0]!;
  const pool = def.parts[part.id]!;
  const weak = part.weakTo;
  const total = dmg.cut * (weak?.cut ?? 1) + dmg.pierce * (weak?.pierce ?? 1) + dmg.blunt * 0.9 * (weak?.blunt ?? 1);
  if (total < 1) return `${att.name}'s blow glances off ${def.name}'s ${part.label}`;
  const before = pool.hp;
  pool.hp -= total;
  const type = woundType(dmg, part, total, pool.max);
  const severity = severityOf(total, pool.max);
  def.wounds.push({ part: part.wound, type, severity, at: c.t, by: att.name });
  const bleed = (WOUNDS.types[type]?.bleed[severity - 1] ?? 0) * (hasProp(att, 'bleeding') ? 1.5 : 1);
  if (type === 'fracture' && part.limb) pool.disabled = true;
  let text = `${att.name} ${type === 'bruise' || type === 'fracture' || type === 'crush' ? 'hits' : type === 'stab' ? 'stabs' : 'cuts'} ${def.name}'s ${part.label} (${WOUNDS.severities[severity - 1] ?? 'bad'} ${WOUNDS.types[type]?.label ?? type})`;
  if (def.ref === 'player') {
    world.body.wounds.push(newWound(world, { type, part: part.wound, severity, cause: `${att.name}'s ${att.weapon.name}` }, world.clock.seconds, world.body.wounds.length));
    if (world.body.wounds.length > 60) world.body.wounds.splice(0, world.body.wounds.length - 60);
  } else def.bleedMlH += bleed;
  if (pool.hp <= 0) {
    if (part.vital) {
      setStatus(c, world, def, 'dead', `killed by ${att.name} (${part.label})`);
      text += ` and ${def.name} falls dead`;
    } else {
      if (!pool.disabled) text += `; the ${part.label} is useless now`;
      pool.disabled = true;
      // Damage beyond a destroyed limb spreads into the body.
      const spill = (before <= 0 ? total : Math.max(0, -pool.hp)) * 0.5;
      pool.hp = Math.max(-pool.max, pool.hp);
      const core = def.parts.thorax;
      if (spill > 0 && core) {
        core.hp -= spill;
        if (core.hp <= 0) {
          setStatus(c, world, def, 'dead', `bled out from the ${part.label}`);
          text += ` and ${def.name} collapses, dying`;
        }
      }
      if (part.limb === 'arm') dropFrom(def, part.side ?? 'right');
    }
  }
  if (def.status === 'fighting' || def.status === 'begging' || def.status === 'surrendered') {
    shake(c, def, severity * 4);
    collapseCheck(c, world, def, () => stableRoll(c.id, c.seq, 'collapse', def.id));
    if ((def.status as string) === 'down') text += ` and ${def.name} goes down`;
  }
  return text;
}

function dropFrom(cb: Combatant, side: 'left' | 'right'): void {
  if (side === 'left' && cb.offhand) cb.offhand = null;
  else if (side === 'right' && cb.weapon.weapon !== 'unarmed') cb.weapon = { itemId: null, weapon: 'unarmed', name: 'bare hands', quality: 0, edge: 1, damage: 0, loaded: false };
}

/** Pain, shock and blood loss can drop someone even before a pool runs out. */
export function collapseCheck(c: Combat, world: World, cb: Combatant, next: () => number): void {
  if (cb.status === 'dead' || cb.status === 'down') return;
  const blood = cb.ref === 'player' ? world.body.needs.bloodLossMl : cb.bloodMl;
  const lost = blood / cb.bloodVolumeMl;
  if (cb.ref !== 'player' && lost > 0.45) {
    setStatus(c, world, cb, 'dead', 'bled to death');
    return;
  }
  const p = painOf(cb);
  const shock = p / 100 + lost * 1.6 - cb.courage * 0.25;
  if (shock > 0.85 && next() < shock - 0.6) setStatus(c, world, cb, 'down', lost > 0.3 ? 'faint from blood loss' : 'overwhelmed by pain');
}

export function setStatus(c: Combat, world: World, cb: Combatant, status: Combatant['status'], why: string): void {
  if (cb.status === status) return;
  const wasUp = cb.status === 'fighting';
  cb.status = status;
  log(c, cb.id, 'status', `${cb.name}: ${status} (${why})`);
  if (cb.ref === 'player') {
    if (status === 'dead') {
      world.body.status = 'dead';
      world.body.statusReason = why;
    } else if (status === 'down') {
      world.body.status = 'unconscious';
      world.body.statusReason = why;
    }
  }
  if (wasUp && (status === 'dead' || status === 'down' || status === 'fled' || status === 'surrendered')) {
    // Losses shake the fallen one's side and lift the other.
    const leader = c.sides[cb.side]?.leader === cb.id;
    for (const o of Object.values(c.combatants)) {
      if (o.id === cb.id || !fighting(o)) continue;
      if (o.side === cb.side) shake(c, o, leader ? 25 : 14);
      else o.morale = Math.min(100, o.morale + 8);
    }
  }
}

/** Morale drops by `amount`, softened by courage. */
export function shake(_c: Combat, cb: Combatant, amount: number): void {
  cb.morale = Math.max(0, cb.morale - amount * (1 - cb.courage * 0.6));
}

/** Blood keeps running while the fight goes on. */
export function bleedFor(c: Combat, world: World, seconds: number): void {
  for (const cb of Object.values(c.combatants)) {
    if (cb.status === 'dead' || cb.ref === 'player') continue;
    if (cb.bleedMlH > 0) {
      cb.bloodMl += (cb.bleedMlH * seconds) / 3600;
      collapseCheck(c, world, cb, () => stableRoll(c.id, c.seq, 'bleed', cb.id));
    }
  }
}

// ---------------------------------------------------------------------------------------------- cards

/**
 * Tone down a custom action card so the free text never beats the rules: bonuses are capped and cost time, damage
 * is capped and costs stamina, and an aimed part is kept only if the target has it. Returns the card and why.
 */
export function toneDown(card: Card): Card {
  const why: string[] = [];
  let bonus = card.bonus;
  let power = card.power;
  if (bonus > 1) {
    why.push('no move is that sure');
    bonus = 1;
  }
  if (power > 1.4) {
    why.push('no blow is that strong');
    power = 1.4;
  }
  const seconds = Math.max(card.seconds, Math.max(0, bonus) * 0.8 + Math.max(0, power - 1) * 2);
  const stamina = Math.max(card.stamina, 4 + Math.max(0, power - 1) * 20 + Math.max(0, bonus) * 6);
  const risk = Math.max(card.risk, Math.max(0, bonus) * 0.15 + Math.max(0, power - 1) * 0.2);
  return { ...card, bonus, power, seconds, stamina, risk: Math.min(0.6, risk), toned: [card.toned, ...why].filter(Boolean).join('; ').slice(0, 300) };
}

export function cardBlocked(cb: Combatant, card: Card): string | null {
  for (const n of card.needs) {
    const k = n.toLowerCase();
    if (k.includes('shield') && !hasShield(cb)) return 'needs a shield';
    if (k.includes('two hands') && (cb.offhand || armDisabled(cb, 'left') || armDisabled(cb, 'right'))) return 'needs both hands';
    if (k.includes('free hand') && cb.offhand && weaponOf(cb).grip !== 'one') return 'needs a free hand';
    if (k.includes('ranged') && !weaponOf(cb).ranged) return 'needs a ranged weapon';
  }
  return null;
}

export { gauss, rolls, partDef, hasProp };
