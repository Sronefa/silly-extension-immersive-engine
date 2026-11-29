import type { World } from '../../core/world';
import type { Condition } from '../body/schema';
import type { Moodlet } from './schema';

/**
 * Moodlets: small lasting feelings ("slept in my own bed", "soaked to the skin", "Mira said yes") that stack into
 * a mood, for the player and for the people around. Mood colors how people talk (told to the narrator), willpower
 * (a body condition while it is very low or high) and learning (skill practice teaches more in good spirits).
 */

export const PLAYER_SUBJECT = 'player';
export const SPIRITS_ID = 'c-spirits';
const HOUR = 3600;

export function liveMoodlets(world: Readonly<World>, subject: string, at = world.clock.seconds): Moodlet[] {
  return (world.life?.moodlets ?? []).filter((m) => m.subject === subject && m.until > at);
}

/** -60 .. 60: the sum of what is weighing on someone or lifting them. */
export function moodOf(world: Readonly<World>, subject: string, at = world.clock.seconds): number {
  const sum = liveMoodlets(world, subject, at).reduce((s, m) => s + m.weight * m.stacks, 0);
  return Math.max(-60, Math.min(60, sum));
}

export function moodWord(v: number): string {
  if (v <= -30) return 'miserable';
  if (v <= -15) return 'low';
  if (v <= -5) return 'glum';
  if (v < 5) return 'even';
  if (v < 15) return 'content';
  if (v < 30) return 'cheerful';
  return 'elated';
}

/** The feelings that weigh most, strongest first. */
export function moodReasons(world: Readonly<World>, subject: string, count = 3): string[] {
  return liveMoodlets(world, subject)
    .sort((a, b) => Math.abs(b.weight * b.stacks) - Math.abs(a.weight * a.stacks))
    .slice(0, count)
    .map((m) => (m.stacks > 1 ? `${m.label} ×${m.stacks}` : m.label));
}

/** Practice teaches up to 15% more in good spirits and up to 20% less when miserable. */
export function learnFactor(world: Readonly<World>): number {
  const m = moodOf(world, PLAYER_SUBJECT);
  return 1 + Math.max(-0.2, Math.min(0.15, m / 150));
}

/** The body condition a strong mood gives (low spirits sap willpower; high spirits lift it), or null. */
export function spiritsFor(mood: number, at: number): Condition | null {
  if (mood > -15 && mood < 15) return null;
  const low = mood <= -15;
  const deep = mood <= -30;
  return {
    id: SPIRITS_ID,
    name: low ? (deep ? 'in black spirits' : 'in low spirits') : 'in high spirits',
    kind: 'trait',
    about: low ? 'Everything feels heavier; it is hard to make yourself do things.' : 'You feel you could take on the world.',
    since: at,
    until: null,
    permanent: false,
    known: true,
    effects: { attributes: low ? { willpower: deep ? 0.75 : 0.87, intellect: deep ? 0.9 : 0.96 } : { willpower: 1.08, presence: 1.05 } },
  };
}

/** Keep the spirits condition in step with the player's mood (called inside patches, on the draft). */
export function syncSpirits(d: World): void {
  const want = spiritsFor(moodOf(d, PLAYER_SUBJECT), d.clock.seconds);
  const have = d.body.conditions.find((c) => c.id === SPIRITS_ID);
  if (!want) {
    if (have) d.body.conditions = d.body.conditions.filter((c) => c.id !== SPIRITS_ID);
    return;
  }
  if (have && have.name === want.name) return;
  d.body.conditions = [...d.body.conditions.filter((c) => c.id !== SPIRITS_ID), want];
}

export interface MoodletInput {
  subject: string;
  key: string;
  label: string;
  weight: number;
  hours: number;
  cause?: string;
  /** Add a stack when it is already felt (up to 3), instead of only refreshing it. */
  stack?: boolean;
}

/** Add or refresh a moodlet on the draft. */
export function addMoodlet(d: World, p: MoodletInput): void {
  const now = d.clock.seconds;
  const until = now + Math.round(Math.max(0.25, p.hours) * HOUR);
  const have = d.life.moodlets.find((m) => m.subject === p.subject && m.key === p.key && m.until > now);
  if (have) {
    have.until = Math.max(have.until, until);
    have.weight = p.weight;
    have.label = p.label;
    if (p.stack) have.stacks = Math.min(3, have.stacks + 1);
  } else {
    d.life.moodlets = d.life.moodlets.filter((m) => !(m.subject === p.subject && m.key === p.key));
    d.life.moodlets.push({ key: p.key, subject: p.subject, label: p.label, weight: Math.max(-20, Math.min(20, p.weight)), stacks: 1, at: now, until, cause: (p.cause ?? '').slice(0, 160) });
    if (d.life.moodlets.length > 200) {
      d.life.moodlets.sort((a, b) => a.until - b.until);
      d.life.moodlets.splice(0, d.life.moodlets.length - 200);
    }
  }
  if (p.subject === PLAYER_SUBJECT) syncSpirits(d);
}

/** Turn a felt word from the story into a stable key. */
export function moodKey(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'feeling'
  );
}
