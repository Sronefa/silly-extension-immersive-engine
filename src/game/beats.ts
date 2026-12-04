/**
 * Beats, not messages (next steps, seamless play): small things done on the map pile up quietly. The narrator writes
 * one short beat when something matters (a new place, a discovery, a risk) or after a pause that follows a run of
 * actions, covering everything since the last beat. Saying something to the story covers them too.
 */

export interface BeatEntry {
  text: string;
  at: number;
  big: boolean;
  /** Something heard, not done (overheard talk): told in the beat, but it neither starts one nor holds one back. */
  heard?: boolean;
}

export interface BeatRules {
  /** Small actions that make a pause worth a beat. */
  minRun: number;
  /** Quiet milliseconds after the last action before the pause beat. */
  pauseMs: number;
  /** So many small actions are a beat even without a pause. */
  maxRun: number;
  /** Never two beats closer than this (ms). */
  gapMs: number;
}

export const BEAT_RULES: BeatRules = { minRun: 3, pauseMs: 20_000, maxRun: 8, gapMs: 8_000 };

export class BeatLog {
  entries: BeatEntry[] = [];
  lastBeat = -Infinity;

  constructor(readonly rules: BeatRules = BEAT_RULES) {}

  /** Something overheard: kept once for the next beat, without counting as a thing done. */
  hear(text: string, now: number): void {
    if (this.entries.some((e) => e.text === text)) return;
    this.entries.push({ text, at: now, big: false, heard: true });
  }

  push(text: string, big: boolean, now: number): void {
    const prev = this.entries.filter((e) => !e.heard).at(-1);
    // The same thing twice in a row (opened, closed, opened the door) reads as fidgeting: keep the last only.
    if (prev && !prev.big && !big && prev.text.replace(/^(opened|closed) /, '') === text.replace(/^(opened|closed) /, '')) this.entries.splice(this.entries.lastIndexOf(prev), 1);
    this.entries.push({ text, at: now, big });
  }

  /** Is a beat due now? */
  due(now: number): boolean {
    const done = this.entries.filter((e) => !e.heard);
    const n = done.length;
    if (n === 0 || now - this.lastBeat < this.rules.gapMs) return false;
    if (done.some((e) => e.big)) return true;
    if (n >= this.rules.maxRun) return true;
    const last = done[n - 1]!;
    return n >= this.rules.minRun && now - last.at >= this.rules.pauseMs;
  }

  /** Take everything since the last beat (the beat is being written). */
  take(now: number): BeatEntry[] {
    const out = this.entries;
    this.entries = [];
    this.lastBeat = now;
    return out;
  }

  /** The player said something to the story: that reply covers what was done. */
  clear(): void {
    this.entries = [];
  }
}

/** The instruction for the narrator's beat. */
export function beatPrompt(entries: readonly BeatEntry[], name: string): string {
  const done = entries.map((e) => e.text).join('; ');
  return (
    `[A beat of play on the map. Since the last beat, ${name || 'the player'}: ${done}.] ` +
    'Narrate one short beat, two to four sentences, of how these moments look, sound and feel, true to them and in the order done. ' +
    'Do not add actions, words or decisions for the player, and do not move the story on beyond what happened.'
  );
}

/** A plain line when the narrator cannot be reached: the world keeps running. */
export function engineLine(entries: readonly BeatEntry[]): string {
  const last = entries[entries.length - 1];
  if (!last) return 'A quiet moment passes.';
  return `You ${last.text}.`;
}
