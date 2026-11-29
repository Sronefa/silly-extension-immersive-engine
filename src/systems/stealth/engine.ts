import type { Patch } from '../../core/patch';
import type { RandomSource } from '../../core/rng';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { currentAttributes, pain } from '../body/profile';
import { skillTier } from '../body/skills';
import { carriedWeight, worn } from '../inventory/rules';
import { lightView } from '../light/model';
import { crimePatches } from '../law/engine';
import type { Grade } from '../mechanics/grades';
import { normalCdf } from '../mechanics/grades';
import { calendarFor } from '../time';
import { sizeRatio } from '../scale';
import type { Attention, Suspicion } from './schema';

/**
 * Stealth rules (agreed core): every watcher has senses (a sight range from the light, a hearing radius, smell for
 * beasts) and an attention state; suspicion builds gradually and decays. How visible the player is comes from light,
 * cover, clothing, armour noise, speed, load, injuries and size. Getting caught hands over to combat or talk; disguises
 * are the social layer's. On the iso map sneaking runs in real time with pause; in chat it auto-resolves here.
 */

export const ATTENTION_FROM: { upTo: number; state: Attention }[] = [
  { upTo: 10, state: 'idle' },
  { upTo: 30, state: 'distracted' },
  { upTo: 60, state: 'alert' },
  { upTo: 90, state: 'searching' },
  { upTo: 100, state: 'hunting' },
];

export function attentionOf(level: number): Attention {
  for (const a of ATTENTION_FROM) if (level <= a.upTo) return a.state;
  return 'hunting';
}

export const ATTENTION_WORDS: Record<Attention, string> = {
  idle: 'paying no attention',
  distracted: 'busy with something else',
  alert: 'alert, glancing round',
  searching: 'searching for something they heard',
  hunting: 'hunting for an intruder',
};

const LIGHT_SEEN: Record<string, number> = { 'pitch black': 0.05, dark: 0.3, dim: 0.65, lit: 1, bright: 1.15, blinding: 1.2 };

export interface Exposure {
  /** How easy the player is to see, 0 (invisible) .. ~2. */
  sight: number;
  /** How easy to hear. */
  sound: number;
  /** For the stakes screen and a skill-gated hint. */
  factors: string[];
  light: string;
}

/** How visible and how loud the player is right now. */
export function exposure(world: Readonly<World>, o: { cover?: number; pace?: 'still' | 'creep' | 'walk' | 'run' } = {}): Exposure {
  const factors: string[] = [];
  let level = 'lit';
  try {
    level = lightView(world, calendarFor(world)).level;
  } catch {
    // no light model for this world yet
  }
  let sight = LIGHT_SEEN[level] ?? 1;
  factors.push(`${level} light`);
  const cover = Math.max(0, Math.min(1, o.cover ?? 0.3));
  sight *= 1 - cover * 0.7;
  if (cover >= 0.6) factors.push('good cover');
  const ratio = sizeRatio(world);
  sight *= Math.max(0.05, Math.min(3, ratio ** 0.8));
  if (ratio < 0.6) factors.push('small and easy to miss');
  if (ratio > 1.6) factors.push('too big to hide');
  const on = worn(world);
  const pale = on.some((i) => i.garment?.layer === 'outer' && /white|bright|red|yellow|gold/.test(i.name));
  const darkCloak = on.some((i) => i.garment && /black|dark|grey|gray|brown/.test(`${i.name} ${i.description}`) && (i.garment.layer === 'outer' || i.garment.layer === 'over'));
  if (pale) {
    sight *= 1.2;
    factors.push('bright clothes');
  } else if (darkCloak && (level === 'dark' || level === 'dim')) {
    sight *= 0.8;
    factors.push('dark clothes');
  }
  if (world.magic.active.some((a) => a.effect === 'cloak' && a.target === 'self' && a.until > world.clock.seconds)) {
    sight *= 0.35;
    factors.push('a hiding spell');
  }
  let sound = 0.4;
  const armour = on.filter((i) => i.gear && /mail|plate|scale|brigandine/.test(`${i.gear.family} ${i.name}`));
  if (armour.length > 0) {
    sound += 0.5 * armour.length;
    factors.push('clinking armour');
  }
  const pace = o.pace ?? 'creep';
  const paceF = { still: 0.2, creep: 0.6, walk: 1, run: 1.8 }[pace];
  sound *= paceF;
  sight *= pace === 'run' ? 1.3 : pace === 'still' ? 0.7 : 1;
  const load = carriedWeight(world) / Math.max(1, world.body.massKg * (ratio ** 3 || 1));
  if (load > 0.3) {
    sound *= 1 + (load - 0.3) * 1.5;
    factors.push('a heavy load');
  }
  if (world.body.wounds.some((w) => /leg|foot|knee|ankle|hip/.test(w.part) && w.healed < 0.7) || pain(world.body) > 50) {
    sound *= 1.3;
    factors.push('a limp or a hiss of pain');
  }
  sound *= Math.max(0.1, Math.min(2.5, ratio));
  return { sight: Math.round(sight * 100) / 100, sound: Math.round(sound * 100) / 100, factors, light: level };
}

export interface Watcher {
  id: string;
  name: string;
  /** 0..2: how sharp their senses are (a guard, a hound). */
  sharp: number;
  smell: boolean;
  suspicion: number;
}

/** Everyone present, with their senses: guards and beasts are sharper, and a hound smells you. */
export function watchers(world: Readonly<World>): Watcher[] {
  return world.scene.present
    .map((id) => world.npcs[id])
    .filter((n): n is NonNullable<typeof n> => Boolean(n && n.status === 'alive'))
    .map((n) => {
      const t = `${n.name} ${n.knownAs} ${n.description}`.toLowerCase();
      const beast = /\b(dog|hound|wolf|cat|beast|mastiff)\b/.test(t);
      const guard = /\b(guard|watch|soldier|sentry|warden|knight|hunter|thief)\b/.test(t);
      const drunk = /\b(drunk|asleep|sleeping|dozing)\b/.test(t);
      return { id: n.id, name: n.name, sharp: (guard ? 1.4 : beast ? 1.5 : 1) * (drunk ? 0.4 : 1), smell: beast, suspicion: world.stealth.suspicion[n.id]?.level ?? 0 };
    });
}

/** Chance per stretch that one watcher notices something (sight against the light, sound, smell). */
export function noticeChance(w: Watcher, e: Exposure, skill: number, distanceM: number): number {
  const dist = Math.max(0.5, distanceM);
  const att = 1 + w.suspicion / 60;
  const see = e.sight * w.sharp * att * Math.min(1.5, 12 / dist);
  const hear = e.sound * w.sharp * att * Math.min(1.5, 6 / dist);
  const smell = w.smell ? 0.3 * Math.min(1.5, 8 / dist) : 0;
  const raw = (see + hear) * 0.2 + smell * 0.25;
  return Math.max(0.005, Math.min(0.95, raw * (1 - skill * 0.1)));
}

export function suspicionPatch(world: Readonly<World>, npcId: string, level: number, why: string): Patch {
  const s: Suspicion = { level: Math.round(Math.max(0, Math.min(100, level))), state: attentionOf(level), at: world.clock.seconds, why: why.slice(0, 300) };
  return { type: 'stealth.suspicion', payload: { npcId, suspicion: s } };
}

/* ---------- the games' cores ---------- */

export interface SneakOutcome {
  grade: Grade;
  seconds: number;
  facts: string[];
  patches: Patch[];
  caughtBy: string | null;
}

/** Play a sneak out stretch by stretch: each watcher may notice, suspicion builds; past 100 you are caught. */
export function playSneak(world: Readonly<World>, o: { distanceM: number; cover: number; pace: 'creep' | 'walk' | 'run'; target: string }, rng: RandomSource): SneakOutcome {
  const e = exposure(world, { cover: o.cover, pace: o.pace });
  const skill = skillTier(world.body, 'stealth');
  const agi = currentAttributes(world.body, world.clock.seconds).agility.value;
  const ws = watchers(world);
  const stretches = Math.max(1, Math.round(o.distanceM / 5));
  const sus = new Map(ws.map((w) => [w.id, w.suspicion]));
  let caught: Watcher | null = null;
  let at = 0;
  for (let i = 0; i < stretches && !caught; i++) {
    at = i + 1;
    for (const w of ws) {
      const p = noticeChance({ ...w, suspicion: sus.get(w.id)! }, e, skill + (agi / 10 - 1), Math.max(2, 12 - i));
      if (rng.next() < p) {
        const s = sus.get(w.id)! + 20 + rng.next() * 30;
        sus.set(w.id, s);
        if (s >= 100) {
          caught = w;
          break;
        }
      } else sus.set(w.id, Math.max(0, sus.get(w.id)! - 3));
    }
  }
  const max = Math.max(0, ...sus.values());
  const secPer = { creep: 6, walk: 3, run: 1.5 }[o.pace];
  const seconds = Math.round(at * 5 * secPer);
  const patches: Patch[] = ws.map((w) => suspicionPatch(world, w.id, sus.get(w.id)!, caught?.id === w.id ? 'caught someone sneaking' : 'heard or saw something'));
  const facts: string[] = [];
  let grade: Grade;
  if (caught) {
    grade = at <= stretches / 3 ? 'disaster' : 'failure';
    facts.push(`${caught.name} spots them ${grade === 'disaster' ? 'almost at once' : `partway to ${o.target || 'where they were going'}`}.`);
  } else if (ws.length === 0 || max < 10) {
    grade = max < 3 && e.sight < 0.5 ? 'triumph' : 'success';
    facts.push(`They reach ${o.target || 'their goal'} unseen.`);
  } else if (max < 60) {
    grade = 'success';
    facts.push(`They reach ${o.target || 'their goal'}; someone glanced their way but saw nothing.`);
  } else {
    grade = 'partial';
    const w = ws.find((x) => sus.get(x.id)! === max)!;
    facts.push(`They make it to ${o.target || 'their goal'}, but ${w.name} heard something and is ${ATTENTION_WORDS[attentionOf(max)]}.`);
  }
  if (e.factors.length) facts.push(`(It counted: ${e.factors.slice(0, 4).join(', ')}.)`);
  return { grade, seconds, facts, patches, caughtBy: caught?.name ?? null };
}

/** A theft: the record for the watch, the witnesses' memories, the goods marked as stolen. */
export function theftCrime(world: Readonly<World>, victim: { npcId: string | null; name: string }, what: string, hidden: boolean, evidence: string[] = [], goods: string[] = []): Patch[] {
  return crimePatches(world, { offense: 'pickpocketing', victim, what, hidden, evidence, goods });
}

/** The words of an overheard talk that reach the listener: distance, noise, a wall, lip reading. */
export function hearingClarity(world: Readonly<World>, o: { distanceM: number; noise: number; wall: boolean; seesLips: boolean }): number {
  const per = currentAttributes(world.body, world.clock.seconds).perception.value / 10;
  const ratio = sizeRatio(world);
  let c = 1.15 - o.distanceM / 14 - o.noise * 0.35 - (o.wall ? 0.35 : 0);
  c *= 0.75 + per * 0.25;
  if (ratio < 0.3) c *= 0.85;
  if (o.seesLips && skillTier(world.body, 'insight') >= 3) c = Math.max(c, 0.55 + skillTier(world.body, 'insight') * 0.06);
  return Math.max(0, Math.min(1, Math.round(c * 100) / 100));
}

/** Blank the words a listener misses, stable per text, so the UI and the narrator agree. */
export function blankWords(text: string, clarity: number, key = ''): string {
  let i = 0;
  return text.replace(/[\p{L}\p{N}'’-]+/gu, (w) => (stableRoll('hear', key, w, i++) < clarity ? w : '…'));
}

/** Chance of at least a partial result, for stakes. */
export function sneakChance(world: Readonly<World>, distanceM: number, cover: number): number {
  const e = exposure(world, { cover, pace: 'creep' });
  const skill = skillTier(world.body, 'stealth');
  const ws = watchers(world);
  if (ws.length === 0) return 0.98;
  const per = ws.reduce((s, w) => s + noticeChance(w, e, skill, 6), 0);
  const stretches = Math.max(1, Math.round(distanceM / 5));
  return Math.max(0.02, Math.min(0.98, normalCdf(1.4 - per * stretches * 0.9)));
}
