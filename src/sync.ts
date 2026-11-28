import { z } from 'zod';
import type { Patch } from './core/patch';
import type { Delta } from './systems/tracker/delta';
import { DeltaSchema } from './systems/tracker/delta';
import type { ChatMessage } from './host/types';

/**
 * Chat sync bookkeeping, saved next to the timeline. It is what lets every swipe, edit and delete
 * restore the exact state: the world is always "state before message m" plus, for every later story
 * message, the delta read from its current text (cached per text, so swiping back never calls the model).
 */

const PatchSchema = z.object({ type: z.string(), payload: z.unknown() });

export const SyncDataSchema = z.object({
  /** "<messageId>:<text hash>" -> the delta the extraction read from that text (null = extraction failed). */
  deltas: z.record(z.string(), DeltaSchema.nullable()).default({}),
  /** messageId -> text hash currently applied to the world. */
  applied: z.record(z.string(), z.string()).default({}),
  /** messageId -> corrections (manual edits, AI fixes) made after that message; they survive swipes. */
  fixes: z.record(z.string(), z.array(z.object({ source: z.enum(['user', 'ai-fix']), patches: z.array(PatchSchema) }))).default({}),
  /** "<deltaKey>#<n>" -> what the batched world tick after that reply answered (null = failed or skipped). */
  ticks: z.record(z.string(), z.unknown()).default({}),
  /**
   * "<player messageId>:<text hash>" -> what the engine resolved for that player message (null = nothing to resolve).
   * Cached so every swipe of the reply is written from the same outcome.
   */
  resolutions: z.record(z.string(), z.object({ kind: z.string(), text: z.string(), patches: z.array(PatchSchema) }).nullable()).default({}),
});
export type SyncData = z.infer<typeof SyncDataSchema>;

export function emptySync(): SyncData {
  return { deltas: {}, applied: {}, fixes: {}, ticks: {}, resolutions: {} };
}

export function parseSync(raw: unknown): SyncData {
  const r = SyncDataSchema.safeParse(raw ?? {});
  return r.success ? r.data : emptySync();
}

/** FNV-1a, 32 bit, hex. Only used to tell message texts apart. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function deltaKey(id: number, text: string): string {
  return `${id}:${hashText(text)}`;
}

/** A message the tracker reads: a reply from the story side (character or narrator), not the player. */
export function isStory(m: ChatMessage): boolean {
  return !m.isUser && !m.isSystem;
}

/** A reply that is still being generated (or was cleared for a new swipe). */
export function isPending(m: ChatMessage): boolean {
  const t = m.text.trim();
  return t === '' || t === '...';
}

/** The hash that should be applied for a message, or undefined when nothing should be. */
export function wantedHash(m: ChatMessage): string | undefined {
  return isStory(m) && !isPending(m) ? hashText(m.text) : undefined;
}

/**
 * First message id where the world no longer matches the chat (a swipe, edit, delete or a reply the
 * tracker has not read yet), or null when everything matches.
 */
export function firstDivergence(chat: readonly ChatMessage[], sync: SyncData, trackingFrom: number): number | null {
  let first = Infinity;
  for (const key of Object.keys(sync.applied)) {
    const id = Number(key);
    if (id >= chat.length) first = Math.min(first, id);
  }
  for (let id = trackingFrom; id < chat.length && id < first; id++) {
    if (sync.applied[id] !== wantedHash(chat[id]!)) {
      first = id;
      break;
    }
  }
  return Number.isFinite(first) ? Math.max(first, trackingFrom) : null;
}

/** Keep the delta cache bounded: drop entries for messages that no longer exist, then the oldest ones. */
export function pruneSync(sync: SyncData, chatLength: number, maxDeltas = 600): void {
  for (const key of Object.keys(sync.deltas)) if (Number(key.split(':')[0]) >= chatLength + 1) delete sync.deltas[key];
  for (const key of Object.keys(sync.fixes)) if (Number(key) >= chatLength) delete sync.fixes[key];
  for (const key of Object.keys(sync.ticks)) if (Number(key.split(':')[0]) >= chatLength + 1 || !(key.split('#')[0]! in sync.deltas)) delete sync.ticks[key];
  for (const key of Object.keys(sync.resolutions)) if (Number(key.split(':')[0]) >= chatLength) delete sync.resolutions[key];
  const keys = Object.keys(sync.deltas);
  if (keys.length > maxDeltas) {
    keys.sort((a, b) => Number(a.split(':')[0]) - Number(b.split(':')[0]));
    for (const k of keys.slice(0, keys.length - maxDeltas)) delete sync.deltas[k];
  }
}

export type { Delta, Patch };
