import type { Patch } from '../../core/patch';
import type { RandomSource } from '../../core/rng';
import type { World } from '../../core/world';
import type { Difficulty } from '../body/skills';
import type { Grade } from '../mechanics/grades';
import { GRADE_MEANING } from '../mechanics/grades';

/**
 * The mini game framework (W1). Every mini game is a plugin with triggers, requirements (tools, free hands, light,
 * place), a mode, parameters read from the tracker, a stakes contract shown before you commit, five outcome grades
 * that carry tracker changes and narrator facts, and hooks for skill growth and auto-resolve. Core mechanics are
 * reused with skins. Hands-on screens come later; until then (and once you are skilled) games auto-resolve.
 */

export const CORES = ['tension', 'bluff', 'rhythm', 'attention', 'patience', 'endurance', 'mind', 'tiny', 'trace'] as const;
export type Core = (typeof CORES)[number];

export type Mode = 'touch' | 'turn' | 'cards' | 'llm';

/** What the story or the decider says about this attempt. */
export interface MiniGameInput {
  /** What is being worked on, in words ("the cellar door", "her iron cuffs"). */
  target: string;
  difficulty?: Difficulty;
  /** It is dark (no visual cues). */
  dark?: boolean;
  /** Game-specific extras from the decider. */
  details?: Record<string, unknown>;
}

/** Shown before you commit: what you risk, what you can gain, how long it takes. */
export interface Stakes {
  risk: string[];
  gain: string[];
  /** Rough seconds it takes, low to high. */
  seconds: [number, number];
  /** Chance of at least a partial success, 0..1, for the odds word. */
  chance: number;
}

export interface MiniGameResult {
  grade: Grade;
  /** Seconds the attempt took; the world kept ticking meanwhile. */
  seconds: number;
  /** For the narrator, in words. */
  facts: string[];
  /** Tracker changes the grade carries (broken picks, an opened restraint, lock memory). */
  patches: Patch[];
}

export interface MiniGame<P = unknown> {
  id: string;
  name: string;
  core: Core;
  /** Skill it grows, and which counts: the player's own touch, the character's skill, or both. */
  skill: string;
  playedBy: 'player' | 'character' | 'both';
  mode: Mode;
  /** Words that make the decider think of this game. */
  triggers: string[];
  /** Skins on the same core ("trap disarming", "safe cracking"). */
  skins?: string[];
  params(world: Readonly<World>, input: MiniGameInput): P;
  /** Why it cannot be tried right now, or null. */
  requirements(world: Readonly<World>, params: P): string | null;
  stakes(world: Readonly<World>, params: P): Stakes;
  /** Play it out by the character's skill (the hook for "skip when skilled" and for chat mode). */
  autoResolve(world: Readonly<World>, params: P, rng: RandomSource): MiniGameResult;
}

const REGISTRY = new Map<string, MiniGame<unknown>>();

export function registerMiniGame<P>(game: MiniGame<P>): void {
  if (REGISTRY.has(game.id)) throw new Error(`Mini game already registered: ${game.id}`);
  REGISTRY.set(game.id, game as MiniGame<unknown>);
}

export function miniGame(id: string): MiniGame<unknown> | undefined {
  return REGISTRY.get(id);
}

export function miniGames(): MiniGame<unknown>[] {
  return [...REGISTRY.values()];
}

/** The game a word points at ("pick the lock" -> lockpicking), by id, skin or trigger. */
export function findMiniGame(text: string): MiniGame<unknown> | undefined {
  const t = text.toLowerCase();
  const byId = REGISTRY.get(t.replace(/\s+/g, '-'));
  if (byId) return byId;
  return miniGames().find((g) => [g.name, ...(g.skins ?? []), ...g.triggers].some((w) => t.includes(w.toLowerCase())));
}

export type PlayResult = { ok: false; reason: string } | { ok: true; grade: Grade; chance: number; seconds: number; facts: string[]; patches: Patch[] };

/**
 * Auto-resolve a game for the story: requirements first, then the plugin plays it out; the result carries the
 * grade's patches plus the shared hooks (time passes, the skill grows, the outcome is recorded for the narrator).
 */
export function playAuto(world: Readonly<World>, id: string, input: MiniGameInput, rng: RandomSource): PlayResult {
  const game = REGISTRY.get(id);
  if (!game) return { ok: false, reason: `No mini game ${id}` };
  const params = game.params(world, input);
  const why = game.requirements(world, params);
  if (why) return { ok: false, reason: why };
  const stakes = game.stakes(world, params);
  const r = game.autoResolve(world, params, rng);
  const good = r.grade === 'success' || r.grade === 'triumph';
  const patches: Patch[] = [
    { type: 'clock.advance', payload: { seconds: Math.max(1, Math.round(r.seconds)) } },
    ...r.patches,
    { type: 'body.skill.use', payload: { skill: game.skill, difficulty: input.difficulty ?? 'normal', success: good, teacher: false } },
    {
      type: 'mechanics.outcome',
      payload: {
        at: world.clock.seconds + Math.round(r.seconds),
        kind: `minigame:${game.id}`,
        what: input.target.slice(0, 300) || game.name,
        grade: r.grade,
        chance: Math.round(stakes.chance * 100) / 100,
        text: `${game.name} (${input.target}): ${r.grade}. ${r.facts.join(' ')}`.slice(0, 300),
        factors: [],
      },
    },
  ];
  return { ok: true, grade: r.grade, chance: stakes.chance, seconds: r.seconds, facts: [...r.facts, `(${GRADE_MEANING[r.grade]})`], patches };
}
