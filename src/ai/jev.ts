import type { World } from '../core/world';
import { ATTRIBUTES } from '../systems/body/schema';
import { DIFFICULTIES } from '../systems/body/skills';
import { SKILLS } from '../systems/body/packs';
import type { Decision } from '../systems/mechanics/decision';
import { miniGames } from '../systems/minigames/framework';
import '../systems/minigames';
import type { SOCIAL_GAMES } from '../systems/social/schema';
import type { Answers, ChoiceQuestion, NoulQuestion, ScoreQuestion } from './decisions';

/**
 * The engine's questions for a decision model (Jev) and how their answers are read. Each set is one request about one
 * state. The thresholds below were tuned on the labelled cases in tests/jev; change them only with that bench.
 *
 * Wording rules: option keys say what they mean (never "yes"/"no" for something else), every option and level has a
 * plain description, and scales run from the least to the most.
 */

// ---------------------------------------------------------------- the player's move

/** At or above this confidence, a "nothing to resolve" move skips the language model entirely. */
export const NONE_SKIP = 0.85;
/** Kind confidence needed before the engine builds a check or a fight from Jev's answers alone. */
export const DIRECT_KIND = 0.8;
/** Skill confidence needed for the same. */
export const DIRECT_SKILL = 0.45;

const KINDS = {
  none: 'Nothing to resolve: talk, questions, looking around, moving, resting, eating, or an everyday action that cannot really fail.',
  check: 'One attempt that can fail and matters, settled by skill: climbing, forcing a door, treating a wound, spotting something, riding hard, swimming a current.',
  minigame: 'A longer, hands-on task the game plays out step by step (listed in the instructions).',
  social: 'Trying to change what a person thinks or does with words: bargaining, persuading, lying, threatening, charming, begging, interrogating.',
  fight: 'Attacking someone, or fighting back against an attack, with weapons or bare hands.',
  spell: 'Casting magic: a known spell, shaping raw mana, breaking a spell, reading a scroll.',
} as const;
export type MoveKind = keyof typeof KINDS;

/** Difficulty levels with anchors a model can compare against (kept apart from the bench cases). */
const DIFFICULTY_LEVELS = [
  'Trivial: no real chance to fail (opening an unlocked door, lighting a candle).',
  'Easy: most untrained adults manage it (jumping a ditch, calming a nervous horse, cleaning a graze).',
  'Normal: an untrained adult fails about half the time; a trained one usually succeeds (setting a simple snare, talking a shopkeeper down a little, stitching a shallow cut).',
  'Hard: an amateur usually fails; it needs real training (scaling a slick wall, robbing a wary target unseen, opening a good lock, lying convincingly to a suspicious official).',
  'Extreme: even experts often fail (climbing an overhang in a storm, stealing from a guarded vault, fooling someone who knows the truth).',
];

const SITUATION_LEVELS = [
  'The situation works strongly against it (darkness, injury, being watched, bad tools, foul weather).',
  'The situation works somewhat against it.',
  'Nothing in the situation helps or hinders much.',
  'The situation helps somewhat (good tools, time, a distraction, help from someone).',
  'The situation helps a lot.',
];

export interface MoveInput {
  world: Readonly<World>;
  playerName: string;
  message: string;
  before: string;
}

function skillCriteria(): Record<string, string> {
  return Object.fromEntries(Object.entries(SKILLS.skills).map(([id, s]) => [id, [s.name, ...s.aliases.slice(0, 4)].join(', ')]));
}

function gameCriteria(): Record<string, string> {
  const out: Record<string, string> = { no_game: 'None of these games fits.' };
  for (const g of miniGames()) out[g.id] = `${g.name}: ${g.triggers.slice(0, 4).join(', ')}`;
  return out;
}

export function moveQuestions() {
  const games = miniGames()
    .map((g) => g.name.toLowerCase())
    .join(', ');
  return {
    kind: { type: 'choice', instructions: `What does the player's move need from the game's rules? The hands-on games are: ${games}.`, criteria: { ...KINDS } } satisfies ChoiceQuestion,
    skill: { type: 'choice', instructions: 'Which one skill does the attempt rely on most? Pick the closest.', criteria: skillCriteria() } satisfies ChoiceQuestion,
    attribute: {
      type: 'choice',
      instructions: 'Which bodily or mental quality does the attempt rely on most?',
      criteria: Object.fromEntries(ATTRIBUTES.map((a) => [a, a])),
    } satisfies ChoiceQuestion,
    difficulty: { type: 'score', instructions: 'How hard is this attempt in itself, for an ordinary adult, before the situation is counted?', criteria: DIFFICULTY_LEVELS } satisfies ScoreQuestion,
    situation: { type: 'score', instructions: 'Does the situation described make this attempt harder or easier?', criteria: SITUATION_LEVELS } satisfies ScoreQuestion,
    hands: { type: 'noul', instructions: 'Does the attempt need the character to use their hands?', criteria: { true: 'It is done with the hands.', false: 'Hands are not needed.' } } satisfies NoulQuestion,
    sight: { type: 'noul', instructions: 'Does the attempt need the character to see clearly?', criteria: { true: 'It fails without seeing.', false: 'It can be done by touch, sound or memory.' } } satisfies NoulQuestion,
    game: { type: 'choice', instructions: 'If this is one of the hands-on games, which one?', criteria: gameCriteria() } satisfies ChoiceQuestion,
    social_game: {
      type: 'choice',
      instructions: 'If the player is working on a person with words, what are they trying?',
      criteria: {
        talk: 'Just talking, nothing to win.',
        haggle: 'Bargaining over a price.',
        persuade: 'Convincing with reasons or feelings.',
        deceive: 'Making them believe something false.',
        intimidate: 'Threatening or frightening them.',
        seduce: 'Charming or flirting to win them over.',
        beg: 'Pleading for mercy or help.',
        interrogate: 'Pressing them for information they hold back.',
      } satisfies Record<(typeof SOCIAL_GAMES)[number], string>,
    } satisfies ChoiceQuestion,
  };
}
export type MoveQuestions = ReturnType<typeof moveQuestions>;

/** The move's state: named fields, the newest story first trimmed to what matters. */
export function moveState(input: MoveInput): Record<string, unknown> {
  const w = input.world;
  const present = w.scene.present.map((id) => w.npcs[id]?.name).filter(Boolean);
  const place = w.player.placeId ? w.places[w.player.placeId]?.name : undefined;
  const enc = w.mechanics.social.encounter;
  return {
    player_character: input.playerName || 'the player',
    place: place ?? 'unknown',
    people_here: present.length ? present.join(', ') : 'nobody',
    ...(enc ? { talk_going_on: `${enc.game} with ${w.npcs[enc.npcId]?.name ?? 'someone'}` } : {}),
    story_just_before: input.before.trim().slice(-800),
    player_move: input.message.trim().slice(0, 1200),
  };
}

export interface MoveRead {
  kind: MoveKind;
  kindConf: number;
  skill: string | null;
  skillConf: number;
  attribute: string | null;
  difficulty: (typeof DIFFICULTIES)[number] | null;
  /** -2..2 */
  situation: number;
  hands: boolean;
  sight: boolean;
  game: string | null;
  socialGame: string | null;
}

/** Calibration: on the labelled bench Jev rates attempts a little too easy, so its scale is shifted up a touch. */
export const DIFFICULTY_SHIFT = 0.35;

export function readMove(a: Answers<MoveQuestions>): MoveRead | null {
  if (!a.kind) return null;
  const diff = a.difficulty ? DIFFICULTIES[Math.max(0, Math.min(4, Math.round(a.difficulty.score + DIFFICULTY_SHIFT)))]! : null;
  const sit = a.situation ? Math.round(a.situation.score - 2) : 0;
  return {
    kind: a.kind.choice as MoveKind,
    kindConf: a.kind.confidence,
    skill: a.skill?.choice ?? null,
    skillConf: a.skill?.confidence ?? 0,
    attribute: a.attribute?.choice ?? null,
    difficulty: diff,
    situation: Math.max(-2, Math.min(2, sit)),
    hands: (a.hands?.p ?? 0) >= 0.5,
    sight: (a.sight?.p ?? 0) >= 0.5,
    game: a.game && a.game.choice !== 'no_game' ? a.game.choice : null,
    socialGame: a.social_game?.choice ?? null,
  };
}

/** What the engine does with a move read: skip it, resolve it from the answers alone, or ask the language model. */
export type MovePlan = { use: 'skip' } | { use: 'direct'; decision: Decision } | { use: 'model'; hint: string };

export function planMove(r: MoveRead | null, message: string): MovePlan {
  if (!r) return { use: 'model', hint: '' };
  if (r.kind === 'none' && r.kindConf >= NONE_SKIP) return { use: 'skip' };
  const what = firstClause(message);
  if ((r.kind === 'check' || r.kind === 'fight') && r.kindConf >= DIRECT_KIND && r.skill && r.skillConf >= DIRECT_SKILL) {
    const modifiers = r.situation !== 0 ? [{ why: r.situation < 0 ? 'the situation works against it' : 'the situation helps', value: r.situation }] : [];
    return {
      use: 'direct',
      decision: {
        kind: r.kind,
        what,
        skill: r.skill,
        attribute: null,
        difficulty: r.difficulty ?? 'normal',
        modifiers,
        hands: r.hands,
        sight: r.sight,
        game: null,
        dark: false,
        details: null,
        social: null,
        profile: null,
        spell: null,
      },
    };
  }
  const parts = [`A classifier read this move as "${r.kind}"`];
  if (r.kind === 'minigame' && r.game) parts.push(`(game: ${r.game})`);
  if (r.kind === 'social' && r.socialGame) parts.push(`(social game: ${r.socialGame})`);
  if ((r.kind === 'check' || r.kind === 'fight') && r.skill) parts.push(`(skill: ${r.skill})`);
  return { use: 'model', hint: `${parts.join(' ')} with ${Math.round(r.kindConf * 100)}% confidence; overrule it only when the move plainly says otherwise.` };
}

/** "I brush past him and try to lift the purse." -> "brush past him and try to lift the purse" */
export function firstClause(message: string): string {
  const t = message
    .replace(/[*_"“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const s = (t.split(/(?<=[.!?])\s/)[0] ?? t).replace(/^(i|we)\s+/i, '').replace(/[.!?]+$/, '');
  return s.slice(0, 120) || 'the attempt';
}

// ---------------------------------------------------------------- optional tracker modules

/** A module's relevance question: the yes and no sides in the module's own terms. */
export interface ModuleAsk {
  instructions: string;
  true: string;
  false: string;
}

/** Below this, a module is not woken by Jev (its keywords and state can still wake it). */
export const MODULE_WAKE = 0.6;

export function moduleQuestions(asks: Record<string, ModuleAsk>): Record<string, NoulQuestion> {
  return Object.fromEntries(Object.entries(asks).map(([id, q]) => [id, { type: 'noul', instructions: q.instructions, criteria: { true: q.true, false: q.false } } satisfies NoulQuestion]));
}

// ---------------------------------------------------------------- memory

const IMPORTANCE_LEVELS = [
  'Trivial: small talk or routine; nothing changes.',
  'Minor: a small detail that might come up again.',
  'Notable: something the story should keep (a new place, a useful piece of news, a small favour).',
  'Major: a promise, secret, debt, betrayal, discovery or turning point.',
  'Life-changing: a death, a vow, a new enemy, a lost home, a love declared.',
];
const EMOTION_LEVELS = ['Calm, nothing felt strongly.', 'Mild feeling.', 'Clear feeling (anger, joy, fear, shame).', 'Strong feeling.', 'Overwhelming feeling (grief, terror, ecstasy, rage).'];

export function memoryQuestions() {
  return {
    importance: { type: 'score', instructions: 'How important is this moment for the story to remember later?', criteria: IMPORTANCE_LEVELS } satisfies ScoreQuestion,
    emotion: { type: 'score', instructions: 'How strongly do the people in it feel?', criteria: EMOTION_LEVELS } satisfies ScoreQuestion,
    spoken_fact: {
      type: 'noul',
      instructions: 'Does someone SAY something new worth remembering: a name, a promise, a debt, a secret, a plan, a claim about the world?',
      criteria: { true: 'Yes, a fact is spoken.', false: 'Only actions, description or small talk.' },
    } satisfies NoulQuestion,
  };
}
export type MemoryQuestions = ReturnType<typeof memoryQuestions>;

/** Importance and emotion on the memory's 0..10 scale, or null for the writer's own numbers. */
export function readMemory(a: Answers<MemoryQuestions>): { importance: number | null; emotion: number | null; spokenFact: number | null } {
  return {
    importance: a.importance ? Math.round((a.importance.score / 4) * 100) / 10 : null,
    emotion: a.emotion ? Math.round((a.emotion.score / 4) * 100) / 10 : null,
    spokenFact: a.spoken_fact?.p ?? null,
  };
}

/** What a new fact does to what is already held about the same thing. */
export type FactVerdict = { kind: 'add' } | { kind: 'same'; target: string } | { kind: 'update'; target: string };

/**
 * A verdict needs at least this confidence; below it the memory's own word matching decides. With "same" and "changes"
 * options for every held fact the probability splits between near neighbours, so right answers often sit at 0.3-0.45
 * on the bench (and the wrong ones were not lower): the bar is set just under them.
 */
export const FACT_CONF = 0.28;

/** One choice per new fact: new, the same as a held fact, or a change to one. Held facts are listed by number. */
export function factQuestion(newFact: string, held: { id: string; text: string }[]): ChoiceQuestion {
  const criteria: Record<string, string> = { add: 'It adds something none of the held facts says.' };
  held.slice(0, 6).forEach((f, i) => {
    criteria[`same_${i + 1}`] = `It says the same as held fact ${i + 1}: "${f.text}"`;
    criteria[`changes_${i + 1}`] = `It changes, corrects or contradicts held fact ${i + 1}: "${f.text}"`;
  });
  return { type: 'choice', instructions: `New fact: "${newFact}". Compared with the held facts, what is it?`, criteria };
}

export function readFact(a: { choice: string; confidence: number } | undefined, held: { id: string; text: string }[]): FactVerdict | null {
  if (!a || a.confidence < FACT_CONF) return null;
  if (a.choice === 'add') return { kind: 'add' };
  const m = /^(same|changes)_(\d+)$/.exec(a.choice);
  const f = m ? held[Number(m[2]) - 1] : undefined;
  if (!m || !f) return null;
  return m[1] === 'same' ? { kind: 'same', target: f.id } : { kind: 'update', target: f.id };
}

// ---------------------------------------------------------------- recall rerank

const RELEVANCE_LEVELS = ['Unrelated to this scene.', 'Loosely related background.', 'Useful background for this scene.', 'Directly about what is happening now.'];

/** How many recalled candidates Jev re-reads, and how much its verdict counts against the hybrid score. */
export const RERANK_TOP = 16;
export const RERANK_WEIGHT = 0.5;

export function rerankQuestions(items: { text: string }[]): Record<string, ScoreQuestion> {
  return Object.fromEntries(
    items.map((it, i) => [`m${i}`, { type: 'score', instructions: `How relevant is this memory to the scene? Memory: "${it.text.slice(0, 300)}"`, criteria: RELEVANCE_LEVELS } satisfies ScoreQuestion]),
  );
}

/** Jev's relevance per candidate, 0..1 (missing answers stay missing). */
export function readRerank(a: Answers<Record<string, ScoreQuestion>>, count: number): (number | null)[] {
  return Array.from({ length: count }, (_, i) => {
    const s = a[`m${i}`];
    return s ? s.score / (RELEVANCE_LEVELS.length - 1) : null;
  });
}
