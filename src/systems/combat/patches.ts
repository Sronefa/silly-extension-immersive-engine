import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import { FighterSpecSchema, npcCombatant, playerCombatant } from './build';
import type { ActionSpec } from './rules';
import { landHit, log } from './rules';
import { stableRoll } from '../../core/rng';
import { act, nextActor } from './engine';
import { anatomy, STANCES } from './packs';
import { CardSchema, EnvSchema, PLANS } from './schema';
import type { Combat } from './schema';

/** Patch types for fights. The iso map (G6) and headless tests drive fights only through these. */

const Point = z.object({ x: z.number(), y: z.number() });

export const ActionSpecSchema = z.object({
  kind: z.enum(['strike', 'feint', 'shove', 'disarm', 'grapple', 'shoot', 'reload', 'move', 'stance', 'wait', 'flee', 'surrender', 'beg', 'demand', 'aid', 'stand']),
  target: z.string().max(80).optional(),
  part: z.string().max(40).optional(),
  power: z.enum(['quick', 'normal', 'power']).optional(),
  to: Point.optional(),
  stance: z.enum(STANCES).optional(),
  card: CardSchema.optional(),
});

const StartSchema = z.object({
  env: EnvSchema.partial().default({}),
  /** Where the player stands; null keeps the player out of it (NPCs fighting each other). */
  player: z.object({ x: z.number(), y: z.number(), cover: z.number().min(0).max(1).default(0), side: z.string().max(40).default('player') }).nullable().default({ x: 0, y: 0, cover: 0, side: 'player' }),
  fighters: z.array(FighterSpecSchema).min(1).max(24),
  sides: z.record(z.string(), z.object({ plan: z.enum(PLANS).default('fight'), leader: z.string().nullable().default(null) })).default({}),
  /** The side that strikes first gets the first seconds (an ambush). */
  surprise: z.string().max(40).nullable().default(null),
});

export const combatStart: PatchDefinition<z.infer<typeof StartSchema>> = {
  type: 'combat.start',
  payload: StartSchema,
  validate: (w) => (w.mechanics.combat && !w.mechanics.combat.ended ? 'A fight is already going on' : w.body.status === 'dead' ? 'The dead do not fight' : null),
  apply: (d, p) => {
    d.mechanics.seq++;
    const id = `f-${d.clock.seconds}-${d.mechanics.seq}`;
    const c: Combat = {
      id,
      startedAt: d.clock.seconds,
      t: 0,
      seq: 0,
      env: { light: 1, wind: 0, rain: false, space: 'open', ...p.env },
      combatants: {},
      sides: {},
      log: [],
      ammo: {},
      ended: null,
    };
    if (p.player) {
      const me = playerCombatant(d, p.player);
      me.side = p.player.side;
      c.combatants.player = me;
    }
    for (const f of p.fighters) {
      if (c.combatants[f.id]) continue;
      c.combatants[f.id] = npcCombatant(d, f);
    }
    for (const cb of Object.values(c.combatants)) {
      const s = p.sides[cb.side];
      c.sides[cb.side] ??= { plan: s?.plan ?? 'fight', focus: null, leader: s?.leader ?? null };
      if (p.surprise && cb.side !== p.surprise) cb.nextAt = 2;
    }
    // Being outnumbered shakes the faint-hearted before a blow is struck.
    const count = (side: string) => Object.values(c.combatants).filter((x) => x.side === side).length;
    for (const cb of Object.values(c.combatants)) {
      const foes = Object.values(c.combatants).length - count(cb.side);
      const ratio = foes / Math.max(1, count(cb.side));
      if (ratio > 1) cb.morale = Math.max(0, cb.morale - (ratio - 1) * 14 * (1 - cb.courage));
    }
    log(c, '', 'start', `A fight breaks out: ${Object.values(c.combatants).map((x) => x.name).join(', ')}`);
    d.mechanics.combat = c;
  },
};

export const combatAct: PatchDefinition<{ actor: string; action: z.infer<typeof ActionSpecSchema> }> = {
  type: 'combat.act',
  payload: z.object({ actor: z.string().min(1), action: ActionSpecSchema }),
  validate: (w, p) => {
    const c = w.mechanics.combat;
    if (!c || c.ended) return 'No fight is going on';
    const cb = c.combatants[p.actor];
    if (!cb) return `${p.actor} is not in this fight`;
    if (cb.status !== 'fighting') return `${cb.name} cannot act (${cb.status})`;
    const next = nextActor(c);
    if (next && next.id !== p.actor && next.nextAt < cb.nextAt - 1e-9) return `It is ${next.name}'s moment, not ${cb.name}'s`;
    return null;
  },
  apply: (d, p) => {
    act(d.mechanics.combat!, d, p.actor, p.action as ActionSpec);
  },
};

/**
 * The iso map's say on where everyone really is: walls, stairs and props bend the straight lines the rules move
 * along, so before each action the map writes back positions, heights (m) and cover from the relief and the props.
 */
export const combatSync: PatchDefinition<{ at: Record<string, { x: number; y: number; z?: number; cover?: number }> }> = {
  type: 'combat.sync',
  payload: z.object({ at: z.record(z.string(), z.object({ x: z.number(), y: z.number(), z: z.number().min(-200).max(200).optional(), cover: z.number().min(0).max(1).optional() })) }),
  validate: (w) => (!w.mechanics.combat || w.mechanics.combat.ended ? 'No fight is going on' : null),
  apply: (d, p) => {
    const c = d.mechanics.combat!;
    for (const [id, at] of Object.entries(p.at)) {
      const cb = c.combatants[id];
      if (!cb) continue;
      cb.x = at.x;
      cb.y = at.y;
      if (at.z !== undefined) cb.z = at.z;
      if (at.cover !== undefined) cb.cover = at.cover;
    }
  },
};

/** Knocked off a ledge, a gallery or a cart on the map: the fall hurts by its height (legs first, then worse). */
export const combatFall: PatchDefinition<{ id: string; meters: number; by: string | null }> = {
  type: 'combat.fall',
  payload: z.object({ id: z.string().min(1), meters: z.number().min(0).max(200), by: z.string().nullable().default(null) }),
  validate: (w, p) => (!w.mechanics.combat || w.mechanics.combat.ended ? 'No fight is going on' : !w.mechanics.combat.combatants[p.id] ? `${p.id} is not in this fight` : null),
  apply: (d, p) => {
    const c = d.mechanics.combat!;
    const cb = c.combatants[p.id]!;
    cb.prone = true;
    cb.z = Math.max(0, cb.z - p.meters);
    cb.nextAt = Math.max(cb.nextAt, c.t) + 1;
    const m = Math.round(p.meters * 10) / 10;
    if (p.meters < 1) return log(c, cb.id, 'fall', `${cb.name} stumbles down ${m} m`);
    const by = (p.by && c.combatants[p.by]) || cb;
    const legs = anatomy(cb.anatomy).parts.filter((x) => x.limb === 'leg');
    const hard = p.meters >= 3.5;
    const part = hard && rollPart(c, cb.id) < 0.35 ? (cb.parts.thorax ? 'thorax' : (legs[0]?.id ?? Object.keys(cb.parts)[0]!)) : (legs[Math.floor(rollPart(c, `${cb.id}:leg`) * legs.length)]?.id ?? Object.keys(cb.parts)[0]!);
    const blunt = 6 * p.meters ** 1.35;
    const text = landHit(c, d, { ...by, name: 'the fall', weapon: { ...by.weapon, weapon: 'unarmed' } }, cb, part, { cut: 0, pierce: 0, blunt });
    log(c, cb.id, 'fall', `${cb.name} falls ${m} m: ${text.replace(/^the fall hits /, '')}`);
  },
};

function rollPart(c: Combat, key: string): number {
  return stableRoll(c.id, c.seq, 'fall', key);
}

/** The side LLM's call at a key moment: a side's plan, focus and a morale push. The rule engine executes it. */
export const combatPlan: PatchDefinition<{ side: string; plan: (typeof PLANS)[number]; focus?: string | null; morale?: number }> = {
  type: 'combat.plan',
  payload: z.object({ side: z.string().min(1), plan: z.enum(PLANS), focus: z.string().nullable().optional(), morale: z.number().min(-50).max(50).optional() }),
  validate: (w, p) => (!w.mechanics.combat || w.mechanics.combat.ended ? 'No fight is going on' : !w.mechanics.combat.sides[p.side] ? `No side ${p.side}` : null),
  apply: (d, p) => {
    const c = d.mechanics.combat!;
    const s = c.sides[p.side]!;
    s.plan = p.plan;
    if (p.focus !== undefined) s.focus = p.focus;
    if (p.morale) for (const cb of Object.values(c.combatants)) if (cb.side === p.side) cb.morale = Math.max(0, Math.min(100, cb.morale + p.morale));
    log(c, '', 'plan', `${p.side}: ${p.plan}`);
  },
};

/**
 * End the fight: its seconds go on the master clock, the player's spent stamina becomes fatigue, weapon and armor
 * wear goes back to the items, shot ammunition is used up (some picked up again), the dead are dead, and the
 * outcome is told to the narrator once.
 */
export const combatEnd: PatchDefinition<{ reason: string; recover: boolean }> = {
  type: 'combat.end',
  payload: z.object({ reason: z.string().max(300), recover: z.boolean().default(true) }),
  validate: (w) => (!w.mechanics.combat || w.mechanics.combat.ended ? 'No fight is going on' : null),
  apply: (d, p) => {
    const c = d.mechanics.combat!;
    c.ended = { at: c.t, reason: p.reason };
    const end = c.startedAt + Math.ceil(c.t);
    if (end > d.clock.seconds) d.clock.seconds = end;
    writeBack(d, c, p.recover);
    const summary = Object.values(c.combatants)
      .filter((x) => x.id !== 'player')
      .map((x) => `${x.name} ${x.status === 'fighting' ? 'still standing' : x.status}`)
      .join(', ');
    const me = c.combatants.player;
    const grade = !me ? 'partial' : me.status === 'dead' ? 'disaster' : me.status === 'fighting' && Object.values(c.combatants).every((x) => x.side === me.side || x.status !== 'fighting') ? (me.wounds.length === 0 ? 'triumph' : 'success') : me.status === 'fled' ? 'partial' : 'failure';
    d.mechanics.outcomes.push({ at: d.clock.seconds, kind: 'combat', what: 'a fight', grade, chance: null, text: `The fight is over after ${Math.round(c.t)} seconds (${p.reason}): ${summary}.`.slice(0, 300), factors: [] });
    if (d.mechanics.outcomes.length > 20) d.mechanics.outcomes.splice(0, d.mechanics.outcomes.length - 20);
    d.mechanics.combat = null;
  },
};

function writeBack(d: World, c: Combat, recover: boolean): void {
  const me = c.combatants.player;
  if (me) {
    d.body.needs.fatigue = Math.min(100, Math.max(d.body.needs.fatigue, 100 - me.stamina));
    for (const h of [me.weapon, me.offhand]) {
      const it = h?.itemId ? d.items[h.itemId] : undefined;
      if (it?.gear && h) {
        it.gear.edge = Math.min(it.gear.edge, h.edge + it.gear.rust * 0.3);
        it.gear.damage = Math.max(it.gear.damage, h.damage);
        it.state.bloody = it.state.bloody || me.wounds.length > 0 || Object.values(c.combatants).some((x) => x.wounds.some((w) => w.by === me.name));
      }
    }
    for (const a of me.armor) {
      const it = a.itemId ? d.items[a.itemId] : undefined;
      if (it?.gear) it.gear.damage = Math.max(it.gear.damage, a.damage);
      else if (it && a.damage > 0.5) it.state.torn = true;
    }
    const style = d.mechanics.style ? d.mechanics.styles[d.mechanics.style] : undefined;
    if (style) style.xp += c.t / 10;
  }
  for (const [itemId, rec] of Object.entries(c.ammo)) {
    const it = d.items[itemId];
    if (!it) continue;
    const used = rec.shot - (recover ? rec.recoverable : 0);
    if (used >= it.qty) delete d.items[itemId];
    else it.qty -= Math.max(0, used);
  }
  for (const cb of Object.values(c.combatants)) {
    if (!cb.ref || cb.ref === 'player') continue;
    const npc = d.npcs[cb.ref];
    if (!npc) continue;
    if (cb.status === 'dead') npc.status = 'dead';
  }
}

/** Save a custom action card to My techniques (already toned down by the engine). */
export const techniqueSave: PatchDefinition<z.infer<typeof CardSchema>> = {
  type: 'mechanics.technique.save',
  payload: CardSchema,
  validate: (w, p) => (w.mechanics.techniques.some((t) => t.id === p.id) ? 'A technique with that id exists' : w.mechanics.techniques.length >= 30 ? 'Too many saved techniques' : null),
  apply: (d, p) => {
    d.mechanics.techniques.push(p);
  },
};

export const techniqueRemove: PatchDefinition<{ id: string }> = {
  type: 'mechanics.technique.remove',
  payload: z.object({ id: z.string().min(1) }),
  apply: (d, p) => {
    d.mechanics.techniques = d.mechanics.techniques.filter((t) => t.id !== p.id);
  },
};

/** Learn a style from a teacher or a school, or name your own after long use. */
export const styleLearn: PatchDefinition<{ id: string; name: string; base: string; source: 'teacher' | 'school' | 'self' }> = {
  type: 'mechanics.style.learn',
  payload: z.object({ id: z.string().min(1).max(40), name: z.string().min(1).max(60), base: z.string().min(1).max(40), source: z.enum(['teacher', 'school', 'self']) }),
  apply: (d, p) => {
    d.mechanics.styles[p.id] ??= { name: p.name, base: p.base, source: p.source, xp: 0, since: d.clock.seconds };
  },
};

/** The style and stance the player fights in. */
export const fightingSet: PatchDefinition<{ style?: string | null; stance?: (typeof STANCES)[number] }> = {
  type: 'mechanics.fighting',
  payload: z.object({ style: z.string().max(40).nullable().optional(), stance: z.enum(STANCES).optional() }),
  validate: (w, p) => (p.style && !w.mechanics.styles[p.style] ? `You have not learned ${p.style}` : null),
  apply: (d, p) => {
    if (p.style !== undefined) d.mechanics.style = p.style;
    if (p.stance) d.mechanics.stance = p.stance;
  },
};

export const COMBAT_PATCHES = [combatStart, combatAct, combatSync, combatFall, combatPlan, combatEnd, techniqueSave, techniqueRemove, styleLearn, fightingSet];
