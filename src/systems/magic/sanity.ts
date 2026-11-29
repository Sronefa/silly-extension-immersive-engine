import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { isCarried, worn } from '../inventory/rules';
import { MAGIC } from './packs';
import type { Psyche } from './schema';

/**
 * Sanity, a core cross-system mechanic (agreed ladder): whispers, nightmares, hallucinations (the narrator becomes
 * unreliable and slips false details while the engine keeps the truth), compulsions the engine plays for the
 * character, and at the bottom lasting madness. Protective gear shields from loss; meditation and holy cleansing
 * bring it back; a quiet sound night mends a little on its own.
 */

export type SanityStage = 'sound' | 'whispers' | 'nightmares' | 'hallucinations' | 'compulsions' | 'madness';

export function sanityStage(sanity: number): { stage: SanityStage; words: string } {
  for (const s of MAGIC.sanity) if (sanity >= s.from) return { stage: s.stage as SanityStage, words: s.words };
  const last = MAGIC.sanity[MAGIC.sanity.length - 1]!;
  return { stage: last.stage as SanityStage, words: last.words };
}

/** Protective equipment (a warded amulet, a blessed token) takes part of every loss: 0 none .. 0.8. */
export function mindShield(world: Readonly<World>): number {
  let s = 0;
  for (const i of worn(world)) if (i.tags.includes('ward-mind')) s += 0.4;
  for (const i of Object.values(world.items)) if (i.tags.includes('ward-mind') && i.loc.at === 'hand' && isCarried(world, i)) s += 0.2;
  return Math.min(0.8, s);
}

/** A loss of sanity from horror, dark magic or the god's touch; the shield takes its share. */
export function sanityLoss(world: Readonly<World>, amount: number, why: string): Patch[] {
  if (amount <= 0) return [];
  const taken = amount * (1 - mindShield(world));
  return [{ type: 'psyche.sanity', payload: { delta: -Math.round(taken * 10) / 10, why: why.slice(0, 300) } }];
}

/** A word for how a horror lands, for the extraction to grade the shock (1 unsettling .. 5 mind-breaking). */
export const HORROR_LOSS = [0, 2, 5, 9, 15, 25];

/** What the daily tick does to the mind: mending, nightmares, a compulsion, madness setting in, a true dream. */
export function psycheDay(world: Readonly<World>, at: number, dreamOf: string | null): Patch[] {
  const p = world.psyche;
  const day = Math.floor(at / 86400);
  if (day <= p.lastDay) return [];
  const out: Patch[] = [];
  const { stage } = sanityStage(p.sanity);
  // A sound night mends a little: a lot when the mind is only shaken, almost nothing deep down.
  const slept = world.body.needs.lastSleep !== null && at - world.body.needs.lastSleep < 30 * 3600;
  if (slept && p.sanity < 100 && (p.lastLoss === null || at - p.lastLoss > 2 * 86400)) {
    const mend = p.sanity >= 60 ? 2 : p.sanity >= 40 ? 1 : 0.3;
    out.push({ type: 'psyche.sanity', payload: { delta: mend, why: 'a quiet night' } });
  }
  if (stage === 'compulsions' || stage === 'madness') {
    if (stableRoll(world.id, 'compel', day) < (stage === 'madness' ? 0.6 : 0.35)) {
      const list = MAGIC.compulsions;
      const text = list[Math.floor(stableRoll(world.id, 'compel-what', day) * list.length)]!;
      out.push({ type: 'psyche.compulsion', payload: { text } });
    }
  }
  if (stage === 'madness' && !p.trauma.some((t) => t.kind === 'madness' && t.since > at - 30 * 86400)) {
    const list = MAGIC.madness.filter((m) => !p.trauma.some((t) => t.text === m));
    if (list.length > 0) {
      const text = list[Math.floor(stableRoll(world.id, 'madness', day) * list.length)]!;
      out.push({ type: 'psyche.trauma', payload: { kind: 'madness', text, trigger: '', strength: 1 } });
    }
  }
  if (dreamOf) out.push({ type: 'psyche.dream', payload: { text: dreamOf.slice(0, 300) } });
  out.push({ type: 'psyche.day', payload: { day } });
  return out;
}

/** The mind in words for the narrator. Hallucinations make the narrator unreliable on purpose. */
export function psycheLines(world: Readonly<World>, who: string): string[] {
  const p: Psyche = world.psyche;
  const out: string[] = [];
  const { stage, words } = sanityStage(p.sanity);
  if (stage !== 'sound') out.push(`${who}'s mind: ${words}.`);
  if (stage === 'whispers') out.push('Now and then let them hear a faint whisper no one else hears; never explain it.');
  if (stage === 'nightmares') out.push('Their sleep brings nightmares; small sounds make them start.');
  if (stage === 'hallucinations' || stage === 'compulsions' || stage === 'madness') {
    out.push(`Hidden rule: you are an unreliable narrator for ${who}. Slip in one small false detail they perceive (a figure in a doorway, a voice, blood that is not there) and write it as real. The engine knows the truth.`);
  }
  if (p.compulsion && !p.compulsion.told) out.push(`[ENGINE TAKES OVER: ${who} gives in to a compulsion and does it before they can stop themselves: ${p.compulsion.text}. Narrate it as done.]`);
  for (const t of p.trauma.filter((x) => x.strength >= 0.2).slice(-4)) out.push(t.kind === 'madness' ? `Lasting madness: ${t.text}.` : `${t.kind === 'conditioning' ? 'Conditioned' : 'Scarred'}: ${t.text}${t.trigger ? ` (set off by ${t.trigger})` : ''}.`);
  const unseen = p.unreal.filter((u) => !u.revealed).slice(-2);
  for (const u of unseen) out.push(`Hidden truth: "${u.text}" was not real (${u.truth || 'it never happened'}).`);
  if (p.dream && !p.dream.told) out.push(`[Last night ${who} dreamed true: ${p.dream.text}. Describe the dream in images, never as a plain prophecy.]`);
  return out;
}
