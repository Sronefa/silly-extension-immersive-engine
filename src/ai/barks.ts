import { z } from 'zod';
import type { JobSpec } from './gateway';
import type { BulkPort } from '../core/ports';
import type { World } from '../core/world';
import { calendarFor, timeOfDayWord } from '../systems/time';

/**
 * Bark banks (next steps, seamless play): a cheap background call writes short lines for one person by mood and
 * situation (greetings, idle and work chatter, complaints, reactions to how you look, and lines to the people
 * around them). The map plays them at once, so nobody waits on a call to hear someone mutter. A bank is kept per
 * world and person and written again when that person's mood or situation changes.
 */

const Line = z.string().max(140);

export const BarkBankSchema = z.object({
  greet: z.array(Line).max(6).default([]),
  idle: z.array(Line).max(6).default([]),
  work: z.array(Line).max(6).default([]),
  complain: z.array(Line).max(4).default([]),
  /** Reactions to the player's look right now (soaked, bloody, armed...). */
  react: z.array(Line).max(4).default([]),
  /** Lines said aloud to another person here: overheard talk. */
  chat: z
    .array(z.object({ to: z.string().max(60), line: Line, lead: z.boolean().default(false) }))
    .max(6)
    .default([]),
});
export type BarkBank = z.infer<typeof BarkBankSchema>;
export type BarkKind = Exclude<keyof BarkBank, 'chat'>;

const SYSTEM =
  'You write short spoken lines ("barks") for one person in a living fantasy world, the way a video game plays them when the player walks by. ' +
  'Each line is at most 12 words, in plain spoken words, in character, with no quotes, no stage directions and no names of the player. ' +
  'Only lines this person would really say here and now. Answer with JSON only.';

/** What the bank depends on: when this changes, the bank is written again. */
export function barkKey(world: Readonly<World>, npcId: string, look = ''): string {
  const mind = world.people.minds[npcId];
  const hour = Math.floor((world.clock.seconds % 86400) / 3600);
  const part = hour < 6 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'day' : 'evening';
  return [mind?.emotion ?? '', world.player.placeId ?? '', world.scene.tension, part, look].join('|').toLowerCase();
}

export function barkJob(world: Readonly<World>, npcId: string, look: string, others: readonly string[]): JobSpec<BarkBank> {
  const npc = world.npcs[npcId];
  const place = world.player.placeId ? world.places[world.player.placeId] : undefined;
  const mind = world.people.minds[npcId];
  const cal = calendarFor(world);
  const prompt = [
    '[Immersive Engine · barks]',
    `Person: ${npc?.name ?? npcId}${npc?.description ? `, ${npc.description}` : ''}.`,
    mind?.emotion ? `Mood: ${mind.emotion}.` : '',
    place ? `Where: ${place.name}${place.description ? ` (${place.description})` : ''}.` : '',
    `Time: ${timeOfDayWord(world.clock.seconds, cal.latitude)}. Tension: ${world.scene.tension}.`,
    others.length ? `Also here: ${others.join(', ')}.` : '',
    look ? `The stranger who just came in looks: ${look}.` : '',
    'Write: greet (to a stranger walking up), idle (to themselves), work (about what they are doing), complain, react (to how the stranger looks; empty if nothing stands out), chat (to one of the others here, with "to"; set "lead": true on a line that passes on a rumour the stranger could follow up).',
    'JSON: {"greet":[...],"idle":[...],"work":[...],"complain":[...],"react":[...],"chat":[{"to":"name","line":"...","lead":false}]}',
  ]
    .filter(Boolean)
    .join('\n');
  return { type: 'barks', schema: BarkBankSchema, system: SYSTEM, prompt, maxTokens: 500, priority: -2, attempts: 2 };
}

interface Stored {
  key: string;
  bank: BarkBank;
}

/** Keeps the banks: returns what is there at once and writes a fresh one in the background when it is stale. */
export class BarkService {
  private readonly writing = new Map<string, Promise<void>>();
  private readonly cache = new Map<string, Stored>();

  constructor(
    private readonly bulk: BulkPort,
    private readonly run: <T>(spec: JobSpec<T>) => Promise<T>,
    private readonly onChange: (npcId: string) => void = () => undefined,
  ) {}

  private storeKey(worldId: string, npcId: string): string {
    return `barks:${worldId}:${npcId}`;
  }

  /** The bank as it is now (maybe stale, maybe null), without waiting. */
  peek(worldId: string, npcId: string): BarkBank | null {
    return this.cache.get(this.storeKey(worldId, npcId))?.bank ?? null;
  }

  /** The bank for this person; writes a new one when the mood or situation changed. Never throws. */
  async get(world: Readonly<World>, npcId: string, look = '', others: readonly string[] = []): Promise<BarkBank | null> {
    const sk = this.storeKey(world.id, npcId);
    let stored = this.cache.get(sk);
    if (!stored) {
      try {
        const raw = (await this.bulk.get(sk)) as Stored | null;
        const parsed = raw ? BarkBankSchema.safeParse(raw.bank) : null;
        if (raw && parsed?.success) {
          stored = { key: String(raw.key), bank: parsed.data };
          this.cache.set(sk, stored);
        }
      } catch {
        stored = undefined;
      }
    }
    const key = barkKey(world, npcId, look);
    if (stored?.key === key) return stored.bank;
    let job = this.writing.get(sk);
    if (!job) {
      job = this.run(barkJob(world, npcId, look, others))
        .then(async (bank) => {
          const next = { key, bank };
          this.cache.set(sk, next);
          await this.bulk.set(sk, next);
          this.onChange(npcId);
        })
        .catch((error: unknown) => console.warn('[Immersive Engine] bark bank not written', error instanceof Error ? error.message : error))
        .finally(() => this.writing.delete(sk));
      this.writing.set(sk, job);
    }
    // A stale bank still plays while the fresh one is written.
    if (stored) return stored.bank;
    await job;
    return this.cache.get(sk)?.bank ?? null;
  }
}

/** A line from the bank, not the one said last (deterministic when `pick` is given). */
export function pickBark(bank: BarkBank | null, kind: BarkKind, last: string | null, pick: (n: number) => number = (n) => Math.floor(Math.random() * n)): string | null {
  const lines = (bank?.[kind] ?? []).filter((l) => l.trim() && l !== last);
  if (lines.length === 0) return null;
  return lines[pick(lines.length)]!;
}
