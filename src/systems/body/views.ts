import type { World } from '../../core/world';
import { encumbrance, restraints } from '../inventory/rules';
import type { HudWord } from '../tracker/framework';
import { DISEASES, WOUNDS } from './packs';
import { environment, feltC } from './physiology';
import {
  activeConditions,
  bloodVolumeMl,
  lethalReserve,
  lethalWater,
  pain,
  profile,
  stomachCapacity,
  totalBleeding,
} from './profile';
import type { Body, Wound } from './schema';

/**
 * The body in words. The player feels hunger, cold and pain, so these are diegetic; numbers stay behind
 * the meter toggle. Each need gives a word, a 0..100 level for the optional meter and an urgency for the HUD.
 */

export interface NeedView {
  id: 'hunger' | 'thirst' | 'sleep' | 'fatigue' | 'warmth' | 'hygiene' | 'pain' | 'blood' | 'stress' | 'wet';
  label: string;
  word: string;
  /** 0 fine .. 100 deadly, for the meter. */
  level: number;
  /** For the HUD; 0 means not worth a word. */
  urgency: number;
}

function band<T>(value: number, bands: [number, T][], last: T): T {
  for (const [upTo, v] of bands) if (value < upTo) return v;
  return last;
}

export function needViews(world: Readonly<World>): NeedView[] {
  const body = world.body;
  const n = body.needs;
  const p = profile(body, world.clock.seconds);
  const out: NeedView[] = [];

  if (p.needs.food > 0) {
    const starving = Math.max(0, -n.reserveKcal) / lethalReserve(body, p);
    const dayDeficit = Math.max(0, -n.reserveKcal) / (2300 * p.metabolic);
    const full = n.stomachKcal / stomachCapacity(p);
    let level = Math.min(100, dayDeficit * 32 + starving * 60);
    if (full > 0.15) level = Math.max(0, level - full * 60);
    const word =
      starving > 0.6 ? 'wasting away' : starving > 0.25 ? 'starving' : full > 0.55 ? 'full' : band(level, [[12, 'fed'], [28, 'peckish'], [50, 'hungry'], [70, 'very hungry']], 'famished');
    out.push({ id: 'hunger', label: 'Hunger', word, level, urgency: starving > 0.25 ? 80 + starving * 20 : level > 28 ? level : 0 });
  }

  if (p.needs.water > 0) {
    const f = n.waterDeficitL / lethalWater(p);
    const word = band(f, [[0.04, 'not thirsty'], [0.1, 'thirsty'], [0.25, 'very thirsty'], [0.5, 'parched'], [0.75, 'dying of thirst']], 'delirious with thirst');
    out.push({ id: 'thirst', label: 'Thirst', word, level: Math.min(100, f * 100), urgency: f < 0.04 ? 0 : f < 0.1 ? 30 : f < 0.25 ? 55 : f < 0.5 ? 78 : 95 });
  }

  if (p.needs.sleep > 0) {
    const s = n.sleepNeedH;
    const word = band(s, [[4, 'rested'], [8, 'tired'], [14, 'weary'], [22, 'exhausted'], [30, 'reeling from lack of sleep']], 'about to collapse');
    out.push({ id: 'sleep', label: 'Sleep', word, level: Math.min(100, (s / 36) * 100), urgency: s < 8 ? 0 : s < 14 ? 35 : s < 22 ? 60 : s < 30 ? 80 : 92 });
  }

  const f = n.fatigue;
  out.push({ id: 'fatigue', label: 'Breath', word: band(f, [[30, 'fresh'], [60, 'winded'], [85, 'worn out']], 'spent'), level: f, urgency: f < 60 ? 0 : f < 85 ? 40 : 70 });

  const c = n.coreC;
  const felt = feltC(world, environment(world, world.clock.seconds), p, body.activity);
  const fever = body.diseases.some((d) => d.stage === 'sick') || body.wounds.some((w) => w.infection > 50);
  const warmWord =
    c < 32 ? 'freezing to death' : c < 35 ? 'hypothermic, shaking hard' : c < 36.3 ? 'cold to the bone' : c > 41 ? 'burning up' : c > 39.5 ? (fever ? 'in a high fever' : 'overheating') : c > 38 ? (fever ? 'feverish' : 'too hot') : felt < 12 ? 'chilly' : felt > 30 ? 'sweltering' : 'comfortable';
  const warmUrg = c < 32 ? 96 : c < 35 ? 82 : c < 36.3 ? 50 : c > 41 ? 92 : c > 39.5 ? 70 : c > 38 ? 40 : felt < 12 ? 15 : 0;
  out.push({ id: 'warmth', label: 'Warmth', word: warmWord, level: Math.min(100, Math.abs(c - 37) * 11), urgency: warmUrg });

  out.push({
    id: 'hygiene',
    label: 'Cleanliness',
    word: band(n.dirt, [[15, 'clean'], [35, 'fresh enough'], [55, 'grubby'], [75, 'dirty'], [90, 'filthy']], 'reeking'),
    level: n.dirt,
    urgency: n.dirt < 75 ? 0 : 20,
  });

  const hurt = pain(body);
  out.push({ id: 'pain', label: 'Pain', word: band(hurt, [[8, 'no pain'], [25, 'sore'], [50, 'in pain'], [75, 'in great pain']], 'in agony'), level: hurt, urgency: hurt < 25 ? 0 : hurt < 50 ? 45 : hurt < 75 ? 70 : 90 });

  const bleed = totalBleeding(body);
  const blood = n.bloodLossMl / bloodVolumeMl(p);
  const bloodWord = bleed > 300 ? 'bleeding heavily' : bleed > 30 ? 'bleeding' : blood > 0.3 ? 'fading from blood loss' : blood > 0.2 ? 'lightheaded from blood loss' : blood > 0.1 ? 'pale' : 'steady';
  out.push({ id: 'blood', label: 'Blood', word: bloodWord, level: Math.min(100, blood * 250), urgency: bleed > 300 ? 97 : bleed > 30 ? 75 : blood > 0.2 ? 80 : blood > 0.1 ? 30 : 0 });

  out.push({ id: 'stress', label: 'Nerves', word: band(n.stress, [[25, 'calm'], [50, 'on edge'], [75, 'frightened']], 'panicking'), level: n.stress, urgency: n.stress < 75 ? 0 : 50 });
  out.push({ id: 'wet', label: 'Wet', word: band(n.wet, [[10, 'dry'], [45, 'damp']], 'soaked'), level: n.wet, urgency: n.wet >= 45 && c < 36.5 ? 45 : 0 });
  return out;
}

export function woundWords(w: Wound): string {
  const type = WOUNDS.types[w.type]!;
  const sev = WOUNDS.severities[w.severity - 1]!;
  const state =
    w.infection > 75 ? 'black and rotting' : w.infection > 50 ? 'festering' : w.infection > 25 ? 'red, hot and swollen' : w.bleeding > 30 ? 'bleeding' : w.healed > 0.8 ? 'nearly healed' : w.healed > 0.4 ? 'healing well' : w.healed > 0.15 ? 'healing' : 'fresh';
  const done = w.treatments.filter((t) => t !== 'cleaned' || w.infection < 25);
  return `${sev} ${type.label} on the ${w.part}, ${state}${done.length > 0 ? ` (${done.join(', ')})` : ''}`;
}

/** Status words for the HUD (Dead, Unconscious, Cuffed, Gagged...). */
export function statusWords(world: Readonly<World>): HudWord[] {
  const body = world.body;
  const out: HudWord[] = [];
  if (body.status === 'dead') return [{ word: 'Dead', urgency: 100 }];
  if (body.status === 'unconscious') out.push({ word: 'Unconscious', urgency: 99 });
  const r = restraints(world);
  if (r.wrists === 'behind') out.push({ word: 'Hands bound behind', urgency: 72 });
  else if (r.wrists === 'front') out.push({ word: 'Wrists bound', urgency: 62 });
  if (r.ankles) out.push({ word: 'Ankles chained', urgency: 55 });
  if (r.gagged) out.push({ word: 'Gagged', urgency: 58 });
  if (r.blind) out.push({ word: 'Blindfolded', urgency: 74 });
  for (const d of body.diseases) if (d.known && d.stage === 'sick') out.push({ word: `Sick (${DISEASES[d.diseaseId]?.name ?? d.diseaseId})`, urgency: 50 + d.severity * 40 });
  const load = encumbrance(world);
  if (load.ratio >= 1.6) out.push({ word: load.word.replace(/^./, (c) => c.toUpperCase()), urgency: 50 });
  return out;
}

export function capitalize(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

/** Conditions the player knows about. */
export function knownConditions(body: Body, now: number) {
  return activeConditions(body, now).filter((c) => c.known);
}
