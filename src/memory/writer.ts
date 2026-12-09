import { z } from 'zod';
import type { MemoryDb } from './db';
import type { FactInput } from './db';
import { firstSentences } from './text';
import type { SceneView } from './types';
import type { FactVerdict } from '../ai/jev';

export const MEMORY_MARKER = '[Immersive Engine · memory]';

/** What the memory writer (the decider slot's model) gives back for one exchange. */
export const WriteSchema = z.object({
  beat: z.string().max(400),
  importance: z.number().min(0).max(10).catch(3),
  emotion: z.number().min(0).max(10).catch(0),
  who: z.array(z.string().max(60)).max(12).catch([]),
  facts: z
    .array(
      z.object({
        about: z.string().min(1).max(60),
        text: z.string().min(3).max(300),
        holder: z.string().max(60).optional().catch(undefined),
        replaces: z.string().max(300).nullable().optional().catch(null),
        importance: z.number().min(0).max(10).catch(5),
      }),
    )
    .max(6)
    .catch([]),
});
export type WriteResult = z.infer<typeof WriteSchema>;

export const WRITE_SYSTEM = [
  'You keep the memory of a roleplay story. For the newest exchange, write one beat: a single past-tense sentence of what happened, with names (no "you").',
  'Then list only facts learned from what people SAY: names, promises, debts, secrets, plans, relationships, feelings told, claims about the world. The rules engine already tracks places, time, items, wounds and money, so leave those out unless someone says them.',
  'A fact is one short sentence with the name in it. "holder" is who knows it: "story" when it is plainly true, or the name of the one person who was told or believes it. When it changes an earlier fact, give that fact in "replaces".',
  'importance and emotion are 0-10. Answer with one JSON object and nothing else.',
].join(' ');

export const WRITE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    beat: { type: 'string' },
    importance: { type: 'number' },
    emotion: { type: 'number' },
    who: { type: 'array', items: { type: 'string' } },
    facts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { about: { type: 'string' }, text: { type: 'string' }, holder: { type: 'string' }, replaces: { type: ['string', 'null'] }, importance: { type: 'number' } },
        required: ['about', 'text', 'holder', 'replaces', 'importance'],
        additionalProperties: false,
      },
    },
  },
  required: ['beat', 'importance', 'emotion', 'who', 'facts'],
  additionalProperties: false,
} as const;

export interface Exchange {
  /** The reply's message id. */
  turn: number;
  player: string;
  /** The player's line before the reply ('' when the reply stands alone). */
  said: string;
  reply: string;
  /** What the rules engine decided for this turn (its outcome note to the narrator), if anything. */
  outcome?: string;
}

/** The writer's prompt: the exchange, the scene, and what is already held about the people in it. */
export function writePrompt(db: MemoryDb, x: Exchange, view: SceneView | null): string {
  const lines = [MEMORY_MARKER];
  lines.push(`Player character: ${x.player || 'the player'}.`);
  if (view?.where) lines.push(`Place: ${view.where}.`);
  if (view?.present.length) lines.push(`People here: ${view.present.join(', ')}.`);
  const keys = new Set([...db.mentioned(`${x.said} ${x.reply}`), ...(view?.present ?? []).flatMap((n) => db.mentioned(n))]);
  const held = db
    .current()
    .filter((f) => keys.has(f.about))
    .slice(-14);
  if (held.length) {
    lines.push('Facts already held:');
    for (const f of held) lines.push(`- ${f.text}${f.holder !== 'story' ? ` (${db.name(f.holder)} knows)` : ''}`);
  }
  lines.push('');
  if (x.said.trim()) lines.push(`${x.player || 'Player'}:`, x.said.trim().slice(0, 2000), '');
  lines.push('Narrator:', x.reply.trim().slice(0, 4000), '');
  lines.push('Write the beat and the spoken facts of this exchange.');
  return lines.join('\n');
}

/** Pull the first JSON object out of a reply and check it. */
export function parseWrite(text: string): WriteResult | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const r = WriteSchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    return r.success && r.data.beat.trim() ? r.data : null;
  } catch {
    return null;
  }
}

/** Without a model: the beat is the reply's opening, no facts. */
export function fallbackWrite(x: Exchange): WriteResult {
  return { beat: firstSentences(x.reply, 220), importance: 3, emotion: 0, who: [], facts: [] };
}

/**
 * Write one exchange into the memory: the engine's own records first (a move, new faces, what the rules decided),
 * then the writer's beat and spoken facts.
 */
export function applyWrite(db: MemoryDb, x: Exchange, view: SceneView | null, w: WriteResult, verdicts: (FactVerdict | null)[] = []): void {
  const at = view?.at ?? null;
  const player = view?.player || x.player;
  const last = db.doc.last;
  if (view) {
    if (view.where && last && last.where !== view.where) db.addEvent({ turn: x.turn, at, kind: 'move', text: `${player} went to ${view.where}.`, who: [player], where: view.where, importance: 0.3 });
    const seen = new Set(Object.keys(db.doc.entities));
    for (const n of view.present) {
      const k = db.mentioned(n)[0];
      if (!k || !seen.has(k)) db.addEvent({ turn: x.turn, at, kind: 'meet', text: `${player} met ${n}${view.where ? ` at ${view.where}` : ''}.`, who: [player, n], where: view.where, importance: 0.4 });
    }
    db.doc.last = { where: view.where, present: [...view.present], at };
  }
  if (x.outcome?.trim()) db.addEvent({ turn: x.turn, at, kind: 'engine', text: firstSentences(x.outcome.replace(/^\[[^\]:]*?:\s*/, '').replace(/\]$/, ''), 300), who: [player], where: view?.where ?? null, importance: 0.5 });
  db.addEvent({ turn: x.turn, at, kind: 'beat', text: w.beat, who: [...w.who, ...(view?.present ?? [])], where: view?.where ?? null, importance: w.importance / 10, emotion: w.emotion / 10 });
  w.facts.forEach((f, i) => {
    const input: FactInput = { about: f.about, text: f.text, holder: f.holder ?? 'story', replaces: f.replaces ?? null, importance: f.importance / 10 };
    db.addFact(input, x.turn, at, verdicts[i] ?? null);
  });
}
