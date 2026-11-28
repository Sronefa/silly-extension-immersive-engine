import { z } from 'zod';

/**
 * Threads (W4): the quests of this world. Every one is emergent: a real situation that came out of an NPC's need, a
 * world event, an overheard rumour, a discovery or a goal the player set themselves. The engine keeps the skeleton as
 * data (goal, stakeholders, what is known and what is hidden, leads, a deadline) and no fixed path; the narrator
 * writes the scenes and the extraction reads the progress. The world does not wait: deadlines pass and threads fail.
 * Closing is light: a one-sentence epilogue and a small "what changed" list, kept in the chronicle.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();
const Text = z.string().max(300);

export const THREAD_ORIGINS = ['request', 'event', 'rumour', 'discovery', 'goal', 'director'] as const;
export type ThreadOrigin = (typeof THREAD_ORIGINS)[number];

export const THREAD_STATUSES = ['active', 'done', 'failed', 'dropped'] as const;
export type ThreadStatus = (typeof THREAD_STATUSES)[number];

export const StakeholderSchema = z.object({
  npcId: Id.nullable(),
  name: z.string().min(1).max(80),
  /** What they want out of it, in a few words. */
  interest: z.string().max(160),
});
export type Stakeholder = z.infer<typeof StakeholderSchema>;

export const LeadSchema = z.object({
  id: Id,
  text: Text.min(1),
  /** The place it points to; a map marker shows only once the place is known. */
  placeId: Id.nullable(),
  done: z.boolean(),
  at: Time,
});
export type Lead = z.infer<typeof LeadSchema>;

/** What the player had when the thread opened, so closing can say what changed. */
export const ThreadStartSchema = z.object({
  /** Purse worth in grams of silver. */
  purseSg: z.number(),
  /** Item ids carried (coins left out). */
  items: z.array(Id).max(200),
  /** NPC id -> how they stood with the player (trust + affection + respect). */
  bonds: z.record(Id, z.number()),
  /** Faction id -> standing. */
  standing: z.record(Id, z.number()),
  marks: z.number().int().nonnegative(),
});
export type ThreadStart = z.infer<typeof ThreadStartSchema>;

export const ThreadSchema = z.object({
  id: Id,
  title: z.string().min(1).max(120),
  goal: Text,
  origin: z.enum(THREAD_ORIGINS),
  /** Who asked, if someone did. */
  giver: z.object({ npcId: Id.nullable(), name: z.string().min(1).max(80) }).nullable(),
  stakeholders: z.array(StakeholderSchema).max(8),
  /** What the player knows, dated. */
  facts: z.array(z.object({ at: Time, text: Text.min(1) })).max(20),
  /** What is true but not known to the player (the narrator only). */
  hidden: z.array(Text.min(1)).max(8),
  leads: z.array(LeadSchema).max(12),
  deadline: Time.nullable(),
  /** What happens at the deadline, in words ("the ship sails"). */
  deadlineText: z.string().max(160),
  /** Agreed pay or reward, in words (negotiated in the story). */
  reward: z.string().max(160),
  status: z.enum(THREAD_STATUSES),
  openedAt: Time,
  closedAt: Time.nullable(),
  lastProgress: Time,
  progress: z.array(z.object({ at: Time, text: Text.min(1) })).max(30),
  /** The player's own notes. */
  notes: z.string().max(2000),
  epilogue: z.string().max(400),
  /** The small "what changed" summary at closing. */
  changes: z.array(z.string().max(160)).max(12),
  start: ThreadStartSchema,
  /** Rivals after the same thing (names). */
  rivals: z.array(z.string().max(80)).max(4),
});
export type Thread = z.infer<typeof ThreadSchema>;

export const ThreadsSchema = z.object({
  list: z.record(Id, ThreadSchema),
  seq: z.number().int().nonnegative(),
  /** Threads that closed and the narrator has not been told yet. */
  closing: z.array(Id).max(12),
});
export type Threads = z.infer<typeof ThreadsSchema>;

export function defaultThreads(): Threads {
  return { list: {}, seq: 0, closing: [] };
}
