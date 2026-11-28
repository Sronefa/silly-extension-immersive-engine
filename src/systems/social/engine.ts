import type { Patch } from '../../core/patch';
import type { RandomSource } from '../../core/rng';
import type { World } from '../../core/world';
import type { AttributeId } from '../body/schema';
import { activeConditions, totalBleeding } from '../body/profile';
import { skillTier } from '../body/skills';
import { restraints } from '../inventory/rules';
import type { Grade } from '../mechanics/grades';
import { normalRoll } from '../mechanics/grades';
import { rating } from '../mechanics/resolve';
import { bondKey, PLAYER } from '../people/schema';
import type { Approach, Encounter, Haggle, SocialGame, SocialProfile } from './schema';
import { plainProfile } from './schema';

/**
 * The social engine's rules. Stats decide most of it (Charisma, Presence and the social skills); the wording of the
 * line is a bonus or a penalty; the person's profile (soft spots, hard walls, greed, courage, wariness) and your state
 * (bloody, drunk, bound, collared, watched) shape it. Rolls are live; the patches carry the result.
 */

/** What the hidden side call read from one player line. */
export interface SocialLine {
  approach: Approach;
  /** -1 (wrong approach for this person and moment) .. 1 (just right). */
  fit: number;
  /** -1 (vague, rude, clumsy) .. 1 (sharp, well put). */
  wording: number;
  /** A price the player names (haggling). */
  offer?: number | null;
  /** Which hidden objection the argument goes at (persuasion), by index. */
  objection?: number | null;
  /** A lie and how plausible it is against what they know (0..1). */
  lie?: { text: string; plausibility: number } | null;
  /** The line insults them. */
  insult?: boolean;
  /** The player walks away or ends the talk. */
  leave?: boolean;
}

const GAME_SKILL: Record<SocialGame, { skill: string; attr: AttributeId }> = {
  talk: { skill: 'persuasion', attr: 'charisma' },
  haggle: { skill: 'haggling', attr: 'wits' },
  persuade: { skill: 'persuasion', attr: 'charisma' },
  deceive: { skill: 'deception', attr: 'wits' },
  intimidate: { skill: 'intimidation', attr: 'presence' },
  seduce: { skill: 'persuasion', attr: 'charisma' },
  beg: { skill: 'persuasion', attr: 'charisma' },
  interrogate: { skill: 'intimidation', attr: 'presence' },
};

const FRIENDLY: readonly Approach[] = ['reason', 'emotion', 'flattery', 'empathy', 'smalltalk', 'flirt', 'pleading', 'authority', 'offer'];

export function profileOf(world: Readonly<World>, npcId: string): SocialProfile {
  return world.mechanics.social.profiles[npcId] ?? plainProfile();
}

function bondAxes(world: Readonly<World>, npcId: string) {
  return world.people.bonds[bondKey(npcId, PLAYER)]?.axes;
}

export interface StartOptions {
  goal?: string;
  haggle?: { item: string; asked: number; currency?: string; playerSells?: boolean } | null;
  objections?: string[];
  audience?: number;
}

/** A new encounter: meters start from the bond and the last time you dealt with them. */
export function startEncounter(world: Readonly<World>, npcId: string, game: SocialGame, o: StartOptions = {}): Encounter {
  const prof = profileOf(world, npcId);
  const b = bondAxes(world, npcId);
  const last = [...world.mechanics.social.history].reverse().find((h) => h.npcId === npcId);
  const lastBonus = !last ? 0 : last.grade === 'triumph' || last.grade === 'success' ? 10 : last.grade === 'disaster' ? -15 : 0;
  const warmth = Math.max(-100, Math.min(100, (b ? (b.affection + b.trust) / 2 : 0) + lastBonus));
  let haggle: Haggle | null = null;
  if (game === 'haggle' && o.haggle && o.haggle.asked > 0) {
    const sells = Boolean(o.haggle.playerSells);
    // Buying from them: the floor is the least they take. Selling to them: the most they pay.
    const floor = sells ? o.haggle.asked * (1.35 - prof.greed * 0.3) : o.haggle.asked * (0.58 + prof.greed * 0.27);
    haggle = { item: o.haggle.item.slice(0, 300), currency: (o.haggle.currency ?? 'coins').slice(0, 30), asked: o.haggle.asked, floor, playerSells: sells, lastOffer: null, counter: o.haggle.asked, walked: 0, deal: null };
  }
  const n = 2 + Math.floor(prof.wariness * 2.5);
  const objections =
    game === 'persuade'
      ? (o.objections && o.objections.length > 0 ? o.objections : Array.from({ length: Math.min(4, n) }, (_, i) => `an unspoken doubt (${i + 1})`)).slice(0, 4).map((text) => ({ text: text.slice(0, 300), cleared: false, found: false }))
      : [];
  return {
    id: `s-${world.clock.seconds}-${world.mechanics.seq + 1}`,
    npcId,
    game,
    goal: (o.goal ?? '').slice(0, 300),
    started: world.clock.seconds,
    meters: { warmth, interest: game === 'haggle' ? 50 : 30, suspicion: Math.round(prof.wariness * 25 + Math.max(0, -(b?.trust ?? 0)) / 4), patience: 100, comfort: 40 + Math.max(0, b?.trust ?? 0) / 4 },
    used: {},
    haggle,
    objections,
    audience: Math.max(0, Math.min(50, o.audience ?? 0)),
    beats: [],
    outcome: null,
  };
}

/** Your state as others see it, as modifiers by approach. */
function stateMods(world: Readonly<World>, approach: Approach, game: SocialGame): { value: number; why: string[] } {
  const why: string[] = [];
  let v = 0;
  const r = restraints(world);
  const scary = approach === 'threat' || game === 'intimidate';
  if (totalBleeding(world.body) > 30 || Object.values(world.items).some((i) => i.loc.at === 'worn' && i.state.bloody)) {
    v += scary ? 0.4 : -0.4;
    why.push('bloody');
  }
  if (activeConditions(world.body, world.clock.seconds).some((c) => /drunk|tipsy/i.test(c.name))) {
    v -= 0.4;
    why.push('drunk');
  }
  if (r.wrists !== 'free') {
    v += game === 'beg' || approach === 'pleading' ? 0.6 : scary ? -1.2 : -0.6;
    why.push('bound');
  }
  if (r.collared) {
    v += scary || approach === 'authority' ? -0.9 : game === 'beg' ? 0.3 : -0.3;
    why.push('collared');
  }
  if (r.gagged) {
    v -= 2;
    why.push('gagged');
  }
  return { value: v, why };
}

function words(n: number): string {
  return n > 1.2 ? 'it lands very well' : n > 0.4 ? 'it lands well' : n > -0.4 ? 'it barely moves them' : n > -1.2 ? 'it goes down badly' : 'it backfires';
}

export interface LineResult {
  encounter: Encounter;
  /** What the engine made of it, for the narrator. */
  notes: string[];
  /** Extra patches: lies into the ledger, the end of the talk. */
  patches: Patch[];
  /** Set when the encounter ends with this line. */
  grade: Grade | null;
  /** The line turned threatening enough that they may fight. */
  fight: boolean;
}

/** One player line through the engine. */
export function playLine(world: Readonly<World>, enc0: Encounter, line: SocialLine, rng: RandomSource): LineResult {
  const enc: Encounter = structuredClone(enc0);
  const prof = profileOf(world, enc.npcId);
  const m = enc.meters;
  const notes: string[] = [];
  const patches: Patch[] = [];
  const name = world.npcs[enc.npcId]?.name ?? 'they';
  const gs = GAME_SKILL[enc.game];
  const stat = rating(world, gs.skill, gs.attr).value;
  const st = stateMods(world, line.approach, enc.game);
  let effect = stat * 0.6 + clamp1(line.fit) * 0.8 + clamp1(line.wording) * 0.6 + st.value + normalRoll(() => rng.next()) * 0.7 - 0.3;
  const used = enc.used[line.approach] ?? 0;
  effect -= used * 0.45;
  if (used >= 2) notes.push(`${line.approach} again: it wears thin`);
  const soft = prof.soft.find((s) => s.approach === line.approach);
  if (soft) {
    effect += 1.2;
    if (!soft.found) notes.push(`it touches a soft spot (${soft.text})`);
  }
  const wall = prof.walls.find((s) => s.approach === line.approach);
  if (wall) {
    effect -= 2;
    if (!wall.found) notes.push(`it hits a hard wall (${wall.text})`);
  }
  if (line.approach === 'threat' && enc.audience > 0) effect -= 0.3;
  if (line.insult) {
    effect -= 1.5;
    m.warmth -= 25;
    m.patience -= 25;
    notes.push(`${name} is insulted`);
  }
  enc.used[line.approach] = used + 1;
  // Meters.
  if (FRIENDLY.includes(line.approach)) {
    m.warmth += effect * 10;
    if (line.approach === 'flattery' && prof.wariness > 0.6) m.suspicion += 8;
    if (line.approach === 'flirt' || enc.game === 'seduce') {
      m.interest += effect * 9;
      m.comfort += effect * 6;
    } else m.interest += effect * 6;
  }
  if (line.approach === 'threat') {
    const push = effect - prof.courage * 1.5 + 0.5;
    m.interest += push * 16;
    m.warmth -= 12;
    m.patience -= 8;
  }
  if (line.approach === 'bribe') {
    m.interest += effect * 8 + prof.greed * 18;
    if (prof.values.some((v) => /honest|duty|law|honou?r/i.test(v))) {
      m.warmth -= 15;
      notes.push(`${name} takes the bribe as an insult`);
    }
  }
  if (line.approach === 'pleading' || enc.game === 'beg') m.interest += (effect + prof.compassion * 1.2 - 0.4) * 10;
  if (line.lie) {
    const p = Math.max(0, Math.min(1, line.lie.plausibility));
    const stacked = world.mechanics.social.lies.filter((l) => l.npcId === enc.npcId && l.status === 'standing').length;
    m.suspicion += (1 - p) * 40 + stacked * 5 - effect * 8 + prof.wariness * 10;
    patches.push({ type: 'social.lie', payload: { npcId: enc.npcId, text: line.lie.text.slice(0, 300), plausibility: p } });
  }
  m.patience -= 9 + Math.max(0, -effect) * 6 - Math.max(0, effect) * 2;
  clampMeters(enc);
  const beatNote = words(effect);
  notes.unshift(`${line.approach}: ${beatNote}`);

  let grade: Grade | null = null;
  let fight = false;
  let outcome = '';
  // Game rules.
  if (enc.game === 'haggle' && enc.haggle) {
    const h = enc.haggle;
    const sells = h.playerSells;
    const give = 1 - m.warmth / 100 * 0.12 - Math.max(0, effect) * 0.01;
    const floor = sells ? h.floor * (2 - give) : h.floor * give;
    if (line.leave) {
      h.walked++;
      const close = h.lastOffer !== null && (sells ? h.lastOffer <= floor * 1.08 : h.lastOffer >= floor * 0.92);
      if (close && m.warmth > -25 && h.walked <= 2) {
        h.counter = round(sells ? Math.min(h.counter, floor) : Math.max(floor, h.lastOffer!));
        notes.push(`${name} calls you back: "${h.counter} ${h.currency}, and that's my last word."`);
        m.patience = Math.max(m.patience, 25);
      } else {
        grade = 'failure';
        outcome = `No deal: you walked away from ${name}.`;
      }
    } else if (line.offer && line.offer > 0) {
      const o = line.offer;
      h.lastOffer = o;
      const accept = sells ? o <= h.counter : o >= h.counter;
      if (accept) {
        h.deal = round(o);
      } else if (sells ? o > floor * 1.45 : o < floor * 0.7) {
        m.warmth -= 15;
        m.patience -= 20;
        notes.push(`${name} is offended by the offer`);
      } else {
        const concede = Math.max(0.1, Math.min(0.6, 0.25 + effect * 0.1 + m.warmth / 400));
        const next = sells ? Math.min(floor, h.counter + (o - h.counter) * concede) : Math.max(floor, h.counter - (h.counter - o) * concede);
        h.counter = round(next);
        if (Math.abs(h.counter - o) <= h.asked * 0.03) h.deal = round(o);
        else notes.push(`${name} counters at ${h.counter} ${h.currency}`);
      }
      if (h.deal !== null) {
        const span = Math.abs(h.asked - h.floor) || 1;
        const saved = (sells ? h.deal - h.asked : h.asked - h.deal) / span;
        grade = saved >= 0.95 ? 'triumph' : saved >= 0.55 ? 'success' : saved >= 0.2 ? 'partial' : 'partial';
        outcome = `Deal: ${h.item} for ${h.deal} ${h.currency}.`;
      }
    }
  } else if (enc.game === 'persuade') {
    const i = line.objection ?? null;
    const target = i !== null ? enc.objections[i] : enc.objections.find((x) => !x.cleared);
    if (target && effect > 0.3 && !target.cleared) {
      target.cleared = true;
      target.found = true;
      notes.push(`that answers one of ${name}'s doubts (${target.text})`);
    } else if (target && effect > -0.2) target.found = true;
    if (enc.objections.every((x) => x.cleared) || (m.warmth >= 70 && effect > 0.5)) {
      grade = enc.beats.length + 1 <= enc.objections.length + 1 ? 'triumph' : 'success';
      outcome = `${name} is persuaded.`;
    }
  } else if (enc.game === 'deceive') {
    if (line.lie && m.suspicion < 45 && effect > -0.2) {
      grade = m.suspicion < 20 ? 'triumph' : m.suspicion < 35 ? 'success' : 'partial';
      outcome = `${name} believes it.`;
    } else if (m.suspicion >= 85) {
      grade = 'disaster';
      outcome = `${name} sees through the lie.`;
    }
  } else if (enc.game === 'intimidate' || enc.game === 'interrogate') {
    if (m.interest >= 60) {
      grade = m.interest >= 85 ? 'triumph' : 'success';
      outcome = enc.game === 'interrogate' ? `${name} talks.` : `${name} backs down and does as told.`;
    } else if (line.approach === 'threat' && effect < -1.3 && prof.courage > 0.55) {
      fight = true;
      grade = 'disaster';
      outcome = `${name} will not be cowed and reaches for a weapon.`;
    }
  } else if (enc.game === 'beg') {
    if (m.interest >= 60) {
      grade = m.interest >= 85 ? 'triumph' : 'success';
      outcome = `${name} relents.`;
    }
  } else if (enc.game === 'seduce') {
    if (m.interest >= 65 && m.comfort >= 55) {
      grade = m.interest >= 85 ? 'triumph' : 'success';
      outcome = `${name} is won over.`;
    }
  }
  if (!grade && line.leave && enc.game !== 'haggle') {
    grade = enc.game === 'talk' ? (m.warmth > 30 ? 'success' : 'partial') : 'failure';
    outcome = 'You leave it there.';
  }
  if (!grade && m.patience <= 0) {
    grade = m.warmth < -50 ? 'disaster' : enc.game === 'talk' ? 'partial' : 'failure';
    outcome = m.warmth < -50 ? `${name} has had enough and throws you out.` : `${name} has no patience left and ends it.`;
  }
  enc.beats.push({ at: world.clock.seconds, approach: line.approach, effect: Math.max(-5, Math.min(5, Math.round(effect * 100) / 100)), note: notes.join('; ').slice(0, 300) });
  if (enc.beats.length > 30) enc.beats.splice(0, enc.beats.length - 30);
  if (grade) {
    enc.outcome = { grade, at: world.clock.seconds, text: outcome.slice(0, 300) };
    notes.push(outcome);
  }
  return { encounter: enc, notes, patches, grade, fight };
}

function clamp1(v: number): number {
  return Math.max(-1, Math.min(1, Number.isFinite(v) ? v : 0));
}

function round(v: number): number {
  return v >= 20 ? Math.round(v) : Math.round(v * 10) / 10;
}

function clampMeters(e: Encounter): void {
  const m = e.meters;
  m.warmth = Math.max(-100, Math.min(100, m.warmth));
  for (const k of ['interest', 'suspicion', 'patience', 'comfort'] as const) m[k] = Math.max(0, Math.min(100, m[k]));
}

/** What the end of an encounter does to the bond and to their memory. */
export function closingPatches(world: Readonly<World>, enc: Encounter): Patch[] {
  if (!enc.outcome) return [];
  const g = enc.outcome.grade;
  const npc = world.npcs[enc.npcId];
  const out: Patch[] = [];
  const warm = Math.max(-8, Math.min(8, Math.round(enc.meters.warmth / 10)));
  const changes: Record<string, number> = { familiarity: 4 };
  if (warm !== 0) changes.affection = warm;
  if (enc.used.threat) {
    changes.fear = 6 * enc.used.threat;
    changes.affection = (changes.affection ?? 0) - 4 * enc.used.threat;
  }
  if (g === 'triumph' || g === 'success') changes.respect = enc.game === 'haggle' ? 3 : 2;
  if (npc) {
    out.push({ type: 'people.bond', payload: { from: enc.npcId, to: PLAYER, changes, why: enc.outcome.text.slice(0, 160) || enc.game, cause: null } });
    out.push({
      type: 'people.remember',
      payload: { npcId: enc.npcId, placeId: world.player.placeId, who: [PLAYER], about: PLAYER, text: `${playerLabel(world)}: ${enc.outcome.text}`.slice(0, 400), emotion: g === 'disaster' ? 'angry' : g === 'triumph' ? 'impressed' : '', importance: g === 'disaster' || g === 'triumph' ? 6 : 4, source: 'saw', confidence: 1, core: false },
    });
  }
  return out;
}

function playerLabel(world: Readonly<World>): string {
  return world.people.disguise || world.player.name || 'the stranger';
}

// ---------------------------------------------------------------------------------------------- reads

export function warmthWord(w: number): string {
  if (w <= -60) return 'hostile';
  if (w <= -25) return 'cold';
  if (w < -5) return 'wary';
  if (w <= 15) return 'neutral';
  if (w <= 45) return 'warming up';
  if (w <= 75) return 'friendly';
  return 'charmed';
}

export function patienceWord(p: number): string {
  if (p > 70) return 'patient';
  if (p > 45) return 'getting restless';
  if (p > 20) return 'impatient';
  return 'about to end it';
}

export function suspicionWord(s: number): string | null {
  if (s < 25) return null;
  if (s < 50) return 'a little suspicious';
  if (s < 75) return 'suspicious';
  return 'sure something is off';
}

export interface Reads {
  npc: string;
  game: SocialGame;
  /** Body-language words, always. */
  words: string[];
  /** Meters, only with a sharp Insight (Journeyman or better). */
  meters: { label: string; value: number }[] | null;
  /** A hint about their limit, only at Adept or better. */
  hint: string | null;
  counter: string | null;
  learned: string[];
}

/** How the person seems to you: words only; Insight unlocks meters and hints. */
export function reads(world: Readonly<World>, enc: Encounter): Reads {
  const insight = skillTier(world.body, 'insight');
  const m = enc.meters;
  const npc = world.npcs[enc.npcId];
  const label = npc ? (npc.nameKnown ? npc.name : npc.knownAs || npc.name) : 'they';
  const w = [warmthWord(m.warmth), patienceWord(m.patience)];
  const s = suspicionWord(m.suspicion);
  if (s && insight >= 1) w.push(s);
  const prof = profileOf(world, enc.npcId);
  const learned = [
    ...prof.learned,
    ...prof.soft.filter((x) => x.found).map((x) => `soft spot: ${x.text}`),
    ...prof.walls.filter((x) => x.found).map((x) => `will not stand: ${x.text}`),
    ...enc.objections.filter((o) => o.found).map((o) => `${o.cleared ? 'answered' : 'doubt'}: ${o.text}`),
  ];
  const h = enc.haggle;
  const hint = insight >= 4 && h ? `You sense ${label} would ${h.playerSells ? 'pay' : 'go'} as ${h.playerSells ? 'high' : 'low'} as about ${round(h.floor * (h.playerSells ? 0.95 : 1.05))} ${h.currency}.` : null;
  return {
    npc: label,
    game: enc.game,
    words: w,
    meters:
      insight >= 3
        ? [
            { label: 'Warmth', value: (m.warmth + 100) / 2 },
            { label: 'Patience', value: m.patience },
            ...(insight >= 4 ? [{ label: 'Suspicion', value: m.suspicion }] : []),
          ]
        : null,
    hint,
    counter: h ? (h.deal !== null ? `Deal at ${h.deal} ${h.currency}` : `Asking ${h.counter} ${h.currency}`) : null,
    learned,
  };
}

/** Lines for the narrator while a talk is on: who, what they want, how they feel, what the last line did. */
export function socialPrompt(world: Readonly<World>): string[] {
  const enc = world.mechanics.social.encounter;
  if (!enc) return [];
  const npc = world.npcs[enc.npcId];
  const name = npc?.name ?? 'the other person';
  const lines = [`Social (${enc.game}${enc.goal ? `: ${enc.goal}` : ''}) with ${name}. The engine moves ${name}; play ${name} reacting to exactly this.`];
  const m = enc.meters;
  lines.push(`${name} is ${[warmthWord(m.warmth), patienceWord(m.patience), suspicionWord(m.suspicion)].filter(Boolean).join(', ')}.`);
  if (enc.haggle) {
    const h = enc.haggle;
    lines.push(h.deal !== null ? `The deal is struck: ${h.item} for ${h.deal} ${h.currency}.` : `${name} currently asks ${h.counter} ${h.currency} for ${h.item}${h.lastOffer ? ` (the player offered ${h.lastOffer})` : ''}. [Hidden: ${h.playerSells ? `the most ${name} would pay` : `the least ${name} would take`} is about ${round(h.floor)}; never say so.]`);
  }
  const open = enc.objections.filter((o) => !o.cleared);
  if (enc.game === 'persuade' && open.length > 0) lines.push(`[Hidden: ${name} still doubts: ${open.map((o) => o.text).join('; ')}.]`);
  const last = enc.beats[enc.beats.length - 1];
  if (last) lines.push(`The player's last line (${last.approach}): ${last.note}.`);
  if (enc.outcome) lines.push(`Outcome: ${enc.outcome.grade}. ${enc.outcome.text}`);
  return lines;
}
