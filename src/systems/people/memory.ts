import type { World } from '../../core/world';
import type { Belief, Episode, Mind } from './schema';
import { DISGUISE_PREFIX, PLAYER } from './schema';

/**
 * Memory rules, as plain functions: how a new memory is merged with what an NPC already holds
 * (add, update, ignore, supersede), how memories are recalled into a scene (relevance, importance,
 * recency, emotion, within a token budget), and how they fade with time and the NPC's memory quality.
 */

const STOP = new Set(
  'a an the and or but of to in on at by for with from into onto over under is was were are be been being it its this that these those he she they them his her their him i you your we our me my as so then than there here not no yes do did done has had have just very also only about after before while who whom which what when where why how all any some one two'.split(' '),
);

export function tokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    // A crude stem keeps "rings"/"ring" and "paid"/"pays" close enough for matching.
    out.add(raw.replace(/(ing|ed|es|s)$/, '') || raw);
  }
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Share of the memory's words that appear in the query (0..1). */
export function overlap(memory: Set<string>, query: Set<string>): number {
  if (memory.size === 0 || query.size === 0) return 0;
  let inter = 0;
  for (const t of memory) if (query.has(t)) inter++;
  return inter / memory.size;
}

const NEGATION = /\b(not|no|never|isn't|wasn't|aren't|don't|doesn't|didn't|cannot|can't|won't|nobody|nothing)\b/i;

export type MergeDecision = { kind: 'add' } | { kind: 'ignore'; id: string } | { kind: 'update'; id: string };

/**
 * Mem0-style decision for a new episode against the NPC's recent ones: a near-duplicate from the last day is
 * ignored, a close match is merged into the older memory, anything else is added.
 */
export function mergeEpisode(mind: Mind | undefined, text: string, at: number): MergeDecision {
  if (!mind) return { kind: 'add' };
  const t = tokens(text);
  let best: { id: string; score: number } | null = null;
  for (const e of mind.episodes) {
    if (at - e.at > 86400) continue;
    const s = jaccard(t, tokens(e.text));
    if (!best || s > best.score) best = { id: e.id, score: s };
  }
  if (best && best.score >= 0.8) return { kind: 'ignore', id: best.id };
  if (best && best.score >= 0.5) return { kind: 'update', id: best.id };
  return { kind: 'add' };
}

export type BeliefDecision = { kind: 'add' } | { kind: 'reinforce'; id: string } | { kind: 'supersede'; id: string };

/**
 * A new belief about a subject either repeats one already held (reinforce), replaces one (the extraction named
 * it, or it is the same claim with the negation flipped), or is new.
 */
export function mergeBelief(mind: Mind | undefined, about: string, text: string, replaces: string | null): BeliefDecision {
  if (!mind) return { kind: 'add' };
  const holding = mind.beliefs.filter((b) => b.until === null && b.about === about);
  const t = tokens(text);
  if (replaces) {
    const r = tokens(replaces);
    let best: { id: string; score: number } | null = null;
    for (const b of holding) {
      const s = jaccard(r, tokens(b.text));
      if (!best || s > best.score) best = { id: b.id, score: s };
    }
    if (best && best.score >= 0.3) return { kind: 'supersede', id: best.id };
  }
  for (const b of holding) {
    const s = jaccard(t, tokens(b.text));
    if (s >= 0.5 && NEGATION.test(b.text) !== NEGATION.test(text)) return { kind: 'supersede', id: b.id };
    if (s >= 0.7) return { kind: 'reinforce', id: b.id };
  }
  return { kind: 'add' };
}

/** Memory quality from traits (and later Intellect and Wits): 0.6 for most people. */
export function memoryQualityFor(traits: readonly string[]): number {
  let q = 0.6;
  for (const raw of traits) {
    const t = raw.toLowerCase();
    if (/(sharp|clever|scholar|observant|meticulous|genius|keen|spy|wise)/.test(t)) q += 0.2;
    if (/(airhead|forgetful|scatter|simple|drunk|dim|dull|senile|absent)/.test(t)) q -= 0.3;
  }
  return Math.max(0.1, Math.min(1, q));
}

/** Days a memory stays clear before it fades to a gist. Important, often recalled memories last longer. */
export function clearDays(e: Episode, quality: number): number {
  return 2 + e.importance * quality * 5 + e.recalls * 2;
}

export interface FadeResult {
  /** Episodes that fade now (ids). */
  fade: string[];
  /** Episodes forgotten entirely now (ids). */
  forget: string[];
}

/** Which memories fade or are forgotten at time `now`. Core memories never fade. Pure. */
export function fadeCheck(mind: Mind, now: number): FadeResult {
  const fade: string[] = [];
  const forget: string[] = [];
  for (const e of mind.episodes) {
    if (e.core) continue;
    const age = (now - e.at) / 86400;
    const clear = clearDays(e, mind.memoryQuality);
    if (!e.faded && age > clear) fade.push(e.id);
    else if (e.faded && e.importance < 4 && age > clear * 3) forget.push(e.id);
  }
  return { fade, forget };
}

// ---------------------------------------------------------------------------------------------------------
// Recall

export interface RecallOptions {
  /** The latest exchange (and whatever else the scene is about). */
  query: string;
  now: number;
  /** Max memories per NPC. */
  limit?: number;
}

export interface Recalled {
  episode: Episode;
  score: number;
}

/** Recency decays per in-world hour (the Generative Agents factor). */
const DECAY_PER_HOUR = 0.995;

/**
 * Generative Agents style retrieval: relevance to the scene, importance, recency and emotion, each 0..1,
 * summed with weights. Core memories get a lift so a first meeting or an oath is never lost from view.
 */
export function recall(mind: Mind, options: RecallOptions): Recalled[] {
  const q = tokens(options.query);
  const out: Recalled[] = [];
  for (const e of mind.episodes) {
    const hours = Math.max(0, (options.now - e.at) / 3600);
    const recency = Math.pow(DECAY_PER_HOUR, hours);
    const importance = e.importance / 10;
    const relevance = overlap(tokens(e.text), q);
    const emotion = e.emotion && !/^(calm|neutral|none|indifferent)$/i.test(e.emotion) ? 1 : 0;
    const score = 1.0 * relevance + 1.0 * importance + 0.8 * recency + 0.3 * emotion + (e.core ? 0.4 : 0) - (e.faded ? 0.2 : 0);
    out.push({ episode: e, score });
  }
  return out.sort((a, b) => b.score - a.score || b.episode.at - a.episode.at).slice(0, options.limit ?? 6);
}

/** Beliefs that still hold, newest first; superseded ones are kept for history but not recalled. */
export function holdingBeliefs(mind: Mind, about?: string): Belief[] {
  return mind.beliefs.filter((b) => b.until === null && (about === undefined || b.about === about)).sort((a, b) => b.since - a.since);
}

export function confidenceWord(c: number): string {
  if (c >= 0.85) return 'sure';
  if (c >= 0.6) return 'fairly sure';
  if (c >= 0.35) return 'unsure';
  return 'barely remembers';
}

/** Name of a subject as the narrator should read it (true names, with disguises spelled out). */
export function subjectName(world: Readonly<World>, subject: string | null): string {
  if (!subject) return '';
  if (subject === PLAYER) return world.player.name.trim() || '{{user}}';
  if (subject.startsWith(DISGUISE_PREFIX)) return subject.slice(DISGUISE_PREFIX.length);
  return world.npcs[subject]?.name ?? subject;
}

/** Whether an NPC knows that a disguise subject was the player (they never do unless told). */
export function isDisguise(subject: string | null): boolean {
  return !!subject && subject.startsWith(DISGUISE_PREFIX);
}
