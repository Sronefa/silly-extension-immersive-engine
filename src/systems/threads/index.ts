import { z } from 'zod';
import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import { findNpc, findPlace, slug } from '../tracker/delta';
import { activeThreads, deadlineWords, snapshot, STATUS_WORDS, threadsTick, whatChanged } from './engine';
import { THREAD_PATCHES } from './patches';
import type { Thread, ThreadOrigin } from './schema';
import { THREAD_ORIGINS } from './schema';

export * from './schema';
export * from './engine';
export * from './patches';

const DAY = 86400;
const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

export const ThreadsDeltaShape = {
  threads: z
    .array(
      z.object({
        title: Str(120).describe('Short name of the thread; reuse the exact title of an open thread, e.g. "Mira\'s missing brother"'),
        goal: Str(300).default('').describe('What the player means to do, one sentence (only when new or changed)'),
        origin: z.string().default('request').describe(`How it began: ${THREAD_ORIGINS.filter((o) => o !== 'director').join(', ')}`),
        giver: Str(80).nullable().default(null).describe('Who asked for it, if someone did'),
        deadlineDays: z.coerce.number().nullable().default(null).describe('Days until it is too late, if a deadline was named; else null'),
        deadlineText: Str(160).default('').describe('What happens at the deadline, a few words ("the ship sails")'),
        reward: Str(160).nullable().default(null).describe('Pay or reward agreed, in words, if any'),
        progress: Str(300).nullable().default(null).describe('What moved forward or went wrong in this exchange, one sentence; else null'),
        fact: Str(300).nullable().default(null).describe('Something the player learned that matters to it; else null'),
        hidden: Str(300).nullable().default(null).describe('A truth about it the text shows but the player cannot know; else null'),
        lead: Str(300).nullable().default(null).describe('A new lead to follow; else null'),
        leadPlace: Str(120).nullable().default(null).describe('The place the lead points to, if named'),
        leadDone: Str(300).nullable().default(null).describe('A lead that was followed up in this exchange'),
        stakeholder: z.object({ name: Str(80), interest: Str(160).default('') }).nullable().default(null).describe('Someone else with a stake in it who showed up'),
        rival: Str(80).nullable().default(null).describe('Someone else after the same thing, if shown'),
        status: z.string().default('active').describe('active, or done / failed / dropped only when it ends in this exchange'),
        epilogue: Str(400).nullable().default(null).describe('When it ends: one short sentence on how it ended'),
      }),
    )
    .max(4)
    .nullable()
    .default(null)
    .describe('Threads: real situations the player took up or is caught up in (a job, a favour, a mystery, a goal they set); else null'),
};

export const THREADS_INSTRUCTIONS = [
  '- threads: only situations the player has taken up or is clearly drawn into, never mere scenery. Reuse open thread titles; report only what changed. done/failed/dropped only when it ends now.',
];

type ThreadDelta = {
  title: string;
  goal: string;
  origin: string;
  giver: string | null;
  deadlineDays: number | null;
  deadlineText: string;
  reward: string | null;
  progress: string | null;
  fact: string | null;
  hidden: string | null;
  lead: string | null;
  leadPlace: string | null;
  leadDone: string | null;
  stakeholder: { name: string; interest: string } | null;
  rival: string | null;
  status: string;
  epilogue: string | null;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/^(the|a|an)\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The open (or closed) thread a title from the story means. */
export function findThread(world: Readonly<World>, title: string): Thread | undefined {
  const n = norm(title);
  if (!n) return undefined;
  const all = Object.values(world.threads.list).sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || b.lastProgress - a.lastProgress);
  return all.find((t) => norm(t.title) === n) ?? all.find((t) => t.status === 'active' && (norm(t.title).includes(n) || n.includes(norm(t.title))) && n.length >= 6);
}

function originOf(raw: string): ThreadOrigin {
  const k = raw.trim().toLowerCase();
  if ((THREAD_ORIGINS as readonly string[]).includes(k)) return k as ThreadOrigin;
  if (/job|ask|favou?r|contract|hire|task/.test(k)) return 'request';
  if (/rumou?r|heard|gossip/.test(k)) return 'rumour';
  if (/found|discover|clue|map/.test(k)) return 'discovery';
  if (/goal|own|vow|swore|personal/.test(k)) return 'goal';
  return 'event';
}

function endStatus(raw: string): 'done' | 'failed' | 'dropped' | null {
  const k = raw.trim().toLowerCase();
  if (/^(done|complete|completed|success|succeeded|finished|solved)$/.test(k)) return 'done';
  if (/^(failed|fail|lost|too late)$/.test(k)) return 'failed';
  if (/^(dropped|abandoned|given up|gave up|refused)$/.test(k)) return 'dropped';
  return null;
}

/** Threads from one exchange: new ones open with a snapshot of what the player has; ongoing ones move. */
export function threadsAfter(world: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const out: Patch[] = [];
  const at = world.clock.seconds;
  const made = new Map<string, Thread>();
  for (const e of (raw.threads as ThreadDelta[] | null) ?? []) {
    if (!e?.title) continue;
    const end = endStatus(e.status ?? '');
    let t = made.get(norm(e.title)) ?? findThread(world, e.title);
    const giver = e.giver ? findNpc(world, e.giver) : undefined;
    if (!t) {
      if (end && !e.progress) {
        notes.push(`Thread "${e.title}" ended before it was on record; skipped`);
        continue;
      }
      let id = `th-${slug(e.title)}`;
      for (let i = 2; world.threads.list[id]; i++) id = `th-${slug(e.title)}-${i}`;
      const people = [giver?.id, ...world.scene.present].filter((x): x is string => Boolean(x));
      t = {
        id,
        title: e.title,
        goal: e.goal || e.title,
        origin: originOf(e.origin ?? ''),
        giver: e.giver ? { npcId: giver?.id ?? null, name: giver?.name ?? e.giver } : null,
        stakeholders: e.giver ? [{ npcId: giver?.id ?? null, name: giver?.name ?? e.giver, interest: e.goal || 'wants it done' }] : [],
        facts: [],
        hidden: [],
        leads: [],
        deadline: e.deadlineDays !== null && e.deadlineDays > 0 ? at + Math.round(Math.min(3650, e.deadlineDays) * DAY) : null,
        deadlineText: e.deadlineText ?? '',
        reward: e.reward ?? '',
        status: 'active',
        openedAt: at,
        closedAt: null,
        lastProgress: at,
        progress: [],
        notes: '',
        epilogue: '',
        changes: [],
        start: snapshot(world, people),
        rivals: [],
      };
      out.push({ type: 'thread.add', payload: t });
      made.set(norm(e.title), t);
    } else {
      if (t.status !== 'active') {
        if (end || !(e.progress || e.lead || e.fact)) continue;
        out.push({ type: 'thread.reopen', payload: { id: t.id } });
      }
      const changes: Record<string, unknown> = {};
      if (e.goal && e.goal !== t.goal) changes.goal = e.goal;
      if (e.deadlineDays !== null && e.deadlineDays > 0) {
        const d = at + Math.round(Math.min(3650, e.deadlineDays) * DAY);
        if (t.deadline === null || Math.abs(d - t.deadline) > DAY / 2) changes.deadline = d;
      }
      if (e.deadlineText && e.deadlineText !== t.deadlineText) changes.deadlineText = e.deadlineText;
      if (e.reward && e.reward !== t.reward) changes.reward = e.reward;
      if (e.giver && !t.giver) changes.giver = { npcId: giver?.id ?? null, name: giver?.name ?? e.giver };
      if (Object.keys(changes).length > 0) out.push({ type: 'thread.update', payload: { id: t.id, changes } });
    }
    const id = t.id;
    if (e.hidden && !t.hidden.includes(e.hidden)) out.push({ type: 'thread.update', payload: { id, changes: { hidden: [...t.hidden, e.hidden].slice(-8) } } });
    if (e.rival && !t.rivals.includes(e.rival)) out.push({ type: 'thread.update', payload: { id, changes: { rivals: [...t.rivals, e.rival].slice(-4) } } });
    const progress: Record<string, unknown> = { id };
    if (e.progress) progress.text = e.progress;
    if (e.fact) progress.fact = e.fact;
    if (e.lead) {
      const place = e.leadPlace ? findPlace(world, e.leadPlace) : undefined;
      progress.lead = { text: e.lead, placeId: place?.id ?? null };
    }
    if (e.leadDone) progress.leadDone = e.leadDone;
    if (e.stakeholder?.name) {
      const n = findNpc(world, e.stakeholder.name);
      progress.stakeholder = { npcId: n?.id ?? null, name: n?.name ?? e.stakeholder.name, interest: e.stakeholder.interest };
    }
    if (Object.keys(progress).length > 1) out.push({ type: 'thread.progress', payload: progress });
    if (end) {
      const epilogue = e.epilogue || `${t.title}: ${STATUS_WORDS[end]}.`;
      out.push({ type: 'thread.close', payload: { id, status: end, epilogue: epilogue.slice(0, 400), changes: whatChanged(world, t) } });
    }
  }
  return out;
}

/** Threads in words for the narrator: what the player is after, what they know, leads, deadlines; hidden truths marked. */
export function threadLines(world: Readonly<World>, hidden: boolean): string[] {
  const lines: string[] = [];
  for (const t of activeThreads(world).slice(0, 5)) {
    const parts = [`Thread "${t.title}": ${t.goal}`];
    if (t.giver) parts.push(`asked by ${t.giver.name}`);
    if (t.deadline !== null) parts.push(`deadline ${deadlineWords(world, t)}`);
    if (t.reward) parts.push(`agreed: ${t.reward}`);
    const known = t.facts.slice(-3).map((f) => f.text);
    if (known.length > 0) parts.push(`known: ${known.join('; ')}`);
    const leads = t.leads.filter((l) => !l.done).map((l) => l.text);
    if (leads.length > 0) parts.push(`open leads: ${leads.slice(-3).join('; ')}`);
    if (t.rivals.length > 0) parts.push(`others after it: ${t.rivals.join(', ')}`);
    let line = `${parts.join('. ')}.`;
    if (hidden && t.hidden.length > 0) line += ` [Hidden: ${t.hidden.join('; ')}.]`;
    lines.push(line);
  }
  return lines;
}

/** Threads (W4): emergent quests with a light closing. */
export const threadsModule: TrackerModule = {
  id: 'threads',
  label: 'Threads',
  fields: [{ id: 'threads.list', label: 'Threads (quests)', owner: 'story', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  patches: THREAD_PATCHES,
  tickers: [{ id: 'threads.day', lod: 'world', run: (w, at) => threadsTick(w, at) }],
  delta: {
    shape: ThreadsDeltaShape,
    instructions: THREADS_INSTRUCTIONS,
    // The narrator was told of the closings with the reply just read.
    before: (w) => (w.threads.closing.length > 0 ? [{ type: 'thread.told', payload: { ids: [...w.threads.closing] } }] : []),
    after: (w, d, _ctx, notes) => threadsAfter(w, d, notes),
  },
  prompt(world) {
    const lines = threadLines(world, true);
    for (const id of world.threads.closing) {
      const t = world.threads.list[id];
      if (t && t.status !== 'active') lines.push(`[Thread closed (${STATUS_WORDS[t.status]}), touch on it lightly: "${t.title}". ${t.epilogue}]`);
    }
    return lines;
  },
};
