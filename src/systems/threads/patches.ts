import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import { StakeholderSchema, ThreadSchema } from './schema';
import type { Thread , THREAD_STATUSES} from './schema';

/** Patch types for Threads. */

const Id = z.string().min(1).max(80);
const Text = z.string().min(1).max(300);

const known = (w: { threads: { list: Record<string, Thread> } }, id: string) => (w.threads.list[id] ? null : `Unknown thread ${id}`);

export const threadAdd: PatchDefinition<Thread> = {
  type: 'thread.add',
  payload: ThreadSchema,
  apply: (d, p) => {
    if (d.threads.list[p.id]) return;
    d.threads.list[p.id] = p;
    d.threads.seq++;
  },
};

export const threadUpdate: PatchDefinition<{ id: string; changes: Partial<Pick<Thread, 'title' | 'goal' | 'giver' | 'deadline' | 'deadlineText' | 'reward' | 'hidden' | 'rivals'>> }> = {
  type: 'thread.update',
  payload: z.object({
    id: Id,
    changes: ThreadSchema.pick({ title: true, goal: true, giver: true, deadline: true, deadlineText: true, reward: true, hidden: true, rivals: true }).partial(),
  }),
  validate: (w, p) => known(w, p.id),
  apply: (d, p) => {
    Object.assign(d.threads.list[p.id]!, p.changes);
  },
};

/** Something happened in the thread: a step forward, a setback, a fact learned, a lead found or followed. */
export const threadProgress: PatchDefinition<{ id: string; text?: string; fact?: string; lead?: { text: string; placeId: string | null }; leadDone?: string; stakeholder?: z.infer<typeof StakeholderSchema> }> = {
  type: 'thread.progress',
  payload: z.object({
    id: Id,
    text: Text.optional(),
    fact: Text.optional(),
    lead: z.object({ text: Text, placeId: Id.nullable() }).optional(),
    /** Lead id, or the lead's text. */
    leadDone: z.string().min(1).max(300).optional(),
    stakeholder: StakeholderSchema.optional(),
  }),
  validate: (w, p) => known(w, p.id) ?? (w.threads.list[p.id]!.status !== 'active' ? 'The thread is closed' : null),
  apply: (d, p) => {
    const t = d.threads.list[p.id]!;
    const at = d.clock.seconds;
    if (p.text) t.progress = [...t.progress, { at, text: p.text }].slice(-30);
    if (p.fact && !t.facts.some((f) => f.text.toLowerCase() === p.fact!.toLowerCase())) t.facts = [...t.facts, { at, text: p.fact }].slice(-20);
    if (p.lead && !t.leads.some((l) => l.text.toLowerCase() === p.lead!.text.toLowerCase())) {
      t.leads = [...t.leads, { id: `${t.id}-l${t.leads.length + 1}`, text: p.lead.text, placeId: p.lead.placeId, done: false, at }].slice(-12);
    }
    if (p.leadDone) {
      const key = p.leadDone.toLowerCase();
      const l = t.leads.find((x) => x.id === p.leadDone || x.text.toLowerCase() === key) ?? t.leads.find((x) => !x.done && (x.text.toLowerCase().includes(key) || key.includes(x.text.toLowerCase())));
      if (l) l.done = true;
    }
    if (p.stakeholder && !t.stakeholders.some((s) => s.name.toLowerCase() === p.stakeholder!.name.toLowerCase())) t.stakeholders = [...t.stakeholders, p.stakeholder].slice(-8);
    t.lastProgress = at;
  },
};

/** The thread ends: done, failed (the world did not wait) or dropped. */
export const threadClose: PatchDefinition<{ id: string; status: Exclude<(typeof THREAD_STATUSES)[number], 'active'>; epilogue: string; changes: string[] }> = {
  type: 'thread.close',
  payload: z.object({ id: Id, status: z.enum(['done', 'failed', 'dropped']), epilogue: z.string().max(400), changes: z.array(z.string().max(160)).max(12) }),
  validate: (w, p) => known(w, p.id) ?? (w.threads.list[p.id]!.status !== 'active' ? 'The thread is already closed' : null),
  apply: (d, p) => {
    const t = d.threads.list[p.id]!;
    t.status = p.status;
    t.closedAt = d.clock.seconds;
    t.epilogue = p.epilogue;
    t.changes = p.changes;
    t.lastProgress = d.clock.seconds;
    d.threads.closing = [...d.threads.closing.filter((x) => x !== p.id), p.id].slice(-12);
  },
};

/** Taken up again after it was dropped or failed (the player keeps at it). */
export const threadReopen: PatchDefinition<{ id: string }> = {
  type: 'thread.reopen',
  payload: z.object({ id: Id }),
  validate: (w, p) => known(w, p.id),
  apply: (d, p) => {
    const t = d.threads.list[p.id]!;
    t.status = 'active';
    t.closedAt = null;
    t.lastProgress = d.clock.seconds;
  },
};

/** The player's own notes on a thread. */
export const threadNote: PatchDefinition<{ id: string; notes: string }> = {
  type: 'thread.note',
  payload: z.object({ id: Id, notes: z.string().max(2000) }),
  validate: (w, p) => known(w, p.id),
  apply: (d, p) => {
    d.threads.list[p.id]!.notes = p.notes;
  },
};

/** The narrator was told these threads closed. */
export const threadsTold: PatchDefinition<{ ids: string[] }> = {
  type: 'thread.told',
  payload: z.object({ ids: z.array(Id).max(12) }),
  apply: (d, p) => {
    d.threads.closing = d.threads.closing.filter((x) => !p.ids.includes(x));
  },
};

export const THREAD_PATCHES = [threadAdd, threadUpdate, threadProgress, threadClose, threadReopen, threadNote, threadsTold];
