import type { World } from '../../core/world';
import { profile } from '../body/profile';
import { restraints } from '../inventory/rules';
import type { TrackerModule } from '../tracker/framework';
import { playerRef } from '../time';

/**
 * The scale engine (W6), both ways: a size ratio against ordinary people scales strides, travel time, what can be
 * carried and lifted, the voice's reach and how the world treats you. Lethality is realistic: square-cube means a
 * tiny body survives a fall that would hurt a big one, but a cat, a careless step or a rough hand can kill it; a giant
 * crushes by accident. A big person can own a tiny one (legal status and restraints), and the tiny one cannot really
 * fight back. The body's needs already scale with mass (Phase 2); this module tells the narrator the rest.
 */

/** The height ordinary people in the world have, cm. */
export const ORDINARY_CM = 170;

export function sizeRatio(world: Readonly<World>): number {
  return profile(world.body, world.clock.seconds).heightCm / ORDINARY_CM;
}

export type ScaleBand = 'speck' | 'tiny' | 'small' | 'ordinary' | 'big' | 'giant' | 'colossal';

export function scaleBand(ratio: number): ScaleBand {
  if (ratio < 0.03) return 'speck';
  if (ratio < 0.25) return 'tiny';
  if (ratio < 0.6) return 'small';
  if (ratio <= 1.6) return 'ordinary';
  if (ratio <= 3) return 'big';
  if (ratio <= 12) return 'giant';
  return 'colossal';
}

export interface ScaleFacts {
  ratio: number;
  band: ScaleBand;
  /** One stride, m. */
  strideM: number;
  /** Minutes to walk a kilometre (walking speed grows with the square root of leg length). */
  minutesPerKm: number;
  /** About how far a shout carries, m. */
  voiceM: number;
  /** Load they can carry all day, kg (muscle grows with the square of size, weight with the cube). */
  carryKg: number;
  /** How many times bigger (or smaller) ordinary people are. */
  times: number;
}

export function scaleFacts(world: Readonly<World>): ScaleFacts {
  const ratio = sizeRatio(world);
  const p = profile(world.body, world.clock.seconds);
  return {
    ratio,
    band: scaleBand(ratio),
    strideM: Math.round(0.75 * ratio * 1000) / 1000,
    minutesPerKm: Math.round(12 / Math.sqrt(Math.max(0.001, ratio))),
    voiceM: Math.max(0.5, Math.round(80 * ratio ** 1.5)),
    carryKg: Math.round(Math.max(0.001, p.massKg * 0.35 * Math.min(3, 1 / Math.max(0.05, ratio) ** 0.5)) * 1000) / 1000,
    times: ratio < 1 ? Math.round((1 / ratio) * 10) / 10 : Math.round(ratio * 10) / 10,
  };
}

function metres(m: number): string {
  if (m < 0.01) return `${Math.round(m * 1000)} mm`;
  if (m < 1) return `${Math.round(m * 100)} cm`;
  return `${Math.round(m * 10) / 10} m`;
}

/** The scale in words for the narrator, only when it is far from ordinary. */
export function scaleLines(world: Readonly<World>): string[] {
  const f = scaleFacts(world);
  if (f.band === 'ordinary') return [];
  const who = playerRef(world);
  const out: string[] = [];
  const people = world.scene.present.length;
  const owner = world.law.status.owner?.name;
  if (f.ratio < 1) {
    out.push(`Scale: ordinary people are about ${f.times} times ${who}'s height. One of ${who}'s strides is ${metres(f.strideM)}; a kilometre takes them about ${f.minutesPerKm} minutes on foot; a shout carries only about ${metres(f.voiceM)}; they can carry about ${f.carryKg < 1 ? `${Math.round(f.carryKg * 1000)} g` : `${Math.round(f.carryKg * 10) / 10} kg`} all day.`);
    out.push(`Realistic danger at this size: falls hurt them less than you would think, but a cat, a dog or a rat is a deadly predator, a careless step crushes, and even rough handling (a tight grip, a toss onto a table) does heavy damage.`);
    if (f.band === 'tiny' || f.band === 'speck') out.push(`Unless they shout, move like a person or are pointed out, big people take ${who} for a mouse or an insect at first and may swat or step on them.`);
    if (people > 0) out.push(`Footstep danger: anyone walking here can tread on ${who} without noticing unless they keep clear or are seen.`);
    if (owner && (world.law.status.kind === 'slave' || world.law.status.kind === 'bonded' || restraints(world).collared)) out.push(`${who} is owned by ${owner}; at this size they cannot really fight back against their owner.`);
  } else {
    out.push(`Scale: ${who} towers about ${f.times} times over ordinary people. Doors, chairs, beds and boats are not made for them; a careless step or swing can kill someone; their ordinary voice booms (a shout carries ${metres(f.voiceM)}); they can carry about ${Math.round(f.carryKg)} kg.`);
    if (people > 0) out.push(`Ordinary people near ${who} keep their distance and watch their feet.`);
  }
  return out;
}

/** The scale engine as a tracker module: words only, everything is computed from the body. */
export const scaleModule: TrackerModule = {
  id: 'scale',
  label: 'Size and scale',
  fields: [{ id: 'scale.words', label: 'What size means (tiny or giant)', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  prompt: (world) => scaleLines(world),
};
