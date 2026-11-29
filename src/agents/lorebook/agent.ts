import { z } from 'zod';
import type { JobSpec } from '../../ai/gateway';
import type { BulkPort } from '../../core/ports';
import type { Npc, World } from '../../core/world';
import type { LoreBook, LoreEntry, LorePort } from '../../host/types';
import { gapWords, holdingBeliefs, subjectName } from '../../systems/people';
import type { CalendarPack } from '../../systems/time';
import { formatDate, timeOfDayWord } from '../../systems/time';
import { findNpc, findPlace } from '../../systems/tracker/delta';
import { placeChain } from '../../systems/tracker/views';
import type { Thread } from '../../systems/threads';
import { deadlineWords, STATUS_WORDS } from '../../systems/threads';
import type { EntryRecord, EntryType, PlaceRecord, SectionChange } from './records';
import { applySections, BOOK_SUFFIX, ENTRY_TYPES, formatEntry, parseEntry, placeRecordOf, SECTIONS } from './records';

/**
 * The lorebook agent: a fully automatic librarian that keeps lasting facts in native SillyTavern lorebooks.
 *
 * - Container: one book per entry type for each chat ("IE · <chat> · NPCs"); the agent only ever reads or writes
 *   books in its own container, so every other lorebook (and the preset world canon) is invisible to it.
 * - Keyring attention: entries are inactive by default. The agent sees the full text of active entries and an
 *   exhaustive index (ref, title, keys) of the rest. The narrator gets the active entries, picked by the tracker
 *   (people present, the place and the places around it) and by keywords, with a max-active cap that drops the oldest.
 * - Scribe on every promotion: a promoted NPC (and every named place visited) gets an entry at once, drafted from
 *   the tracker by code, so it never depends on the model. The model then enriches it on its next pass.
 * - Passes run every N replies (lookback since the last pass) or right after a promotion, as a short tool loop
 *   (read, search, create, update, merge, event) through the AI gateway, with tag mode as the gateway's fallback.
 * - Field risk gating: automatic passes cannot rewrite identity sections; a manual order (/iee-lore) can.
 */

export const LORE_MARKER = '[Immersive Engine · lorebook agent]';
/** Link key of the player character's own entry. */
export const PLAYER_LINK = 'player:self';
export const LORE_PROMPT_HEADER = '[Lorebook: lasting facts about the people and places in view. Sections marked "narrator only" are secrets: let them shape the story, never reveal them.]';

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

const OpSchema = z.object({
  op: z.string().describe('read | search | create | update | merge | event'),
  ref: Str(40).nullable().default(null).describe('Entry ref like "npc#3" for read, update and merge (the entry to keep)'),
  from: Str(40).nullable().default(null).describe('merge only: the duplicate ref to fold into ref'),
  type: Str(20).nullable().default(null).describe(`create only: ${ENTRY_TYPES.filter((t) => t !== 'event').join(', ')}`),
  title: Str(120).nullable().default(null).describe('create and event: the name or title'),
  keys: z.array(Str(60)).max(8).default([]).describe('keywords (names, nicknames) that bring the entry up'),
  sections: z.array(z.object({ name: Str(40), text: Str(700) })).max(8).default([]).describe('section name and its full new text'),
  query: Str(120).nullable().default(null).describe('search only: words to look for'),
});
const StepSchema = z.object({
  actions: z.array(OpSchema).max(10).default([]),
  done: z.boolean().default(true).describe('true when nothing else needs doing'),
});
type Step = z.infer<typeof StepSchema>;
type Op = z.infer<typeof OpSchema>;

const IndexSchema = z.object({
  books: z.partialRecord(z.enum(ENTRY_TYPES), z.string()).default({}),
  /** "npc:<npcId>" / "place:<placeId>" -> entry ref ("npc#3"). */
  links: z.record(z.string(), z.string()).default({}),
  /** Story message id the last pass read up to. */
  lastRunMessage: z.number().int().default(-1),
  /** Activation order of entries (refs), oldest first: the keyring's FIFO. */
  recent: z.array(z.string()).default([]),
  log: z.array(z.object({ at: z.number(), text: z.string() })).default([]),
});
export type LoreIndex = z.infer<typeof IndexSchema>;

export interface LoreOptions {
  /** Story messages between automatic passes. */
  every: number;
  /** Max active entries (pinned ones included). */
  maxActive: number;
  /** Tool-loop rounds per pass. */
  maxSteps: number;
}

export interface LoreMessage {
  id: number;
  name: string;
  isUser: boolean;
  text: string;
}

type RunJob = <T>(spec: JobSpec<T>) => Promise<T>;

export interface ActiveEntry {
  ref: string;
  type: EntryType;
  title: string;
  content: string;
  pinned: boolean;
}

/** A thread's quest entry: summary, status and leads in words (hidden truths stay in the engine). */
export function questSections(world: Readonly<World>, t: Thread, calendar: CalendarPack): Record<string, string> {
  const summary = `${t.goal}${t.giver ? ` Asked by ${t.giver.name}.` : ''}${t.reward ? ` Agreed: ${t.reward}.` : ''} Taken up ${formatDate(t.openedAt, calendar)}.`;
  const word = STATUS_WORDS[t.status];
  const status = t.status === 'active' ? `Under way${t.deadline !== null ? `; deadline ${deadlineWords(world, t)}` : ''}.` : `${word[0]!.toUpperCase()}${word.slice(1)} on ${formatDate(t.closedAt ?? t.openedAt, calendar)}. ${t.epilogue}`;
  const leads = [...t.facts.slice(-4).map((f) => `Known: ${f.text}`), ...t.leads.filter((l) => !l.done).map((l) => `Lead: ${l.text}`)].join('\n');
  return { Summary: summary.trim(), Status: status.trim(), Leads: leads };
}

function bookName(chatId: string, type: EntryType): string {
  const safe = chatId.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return `IE · ${safe} · ${BOOK_SUFFIX[type]}`;
}

function refOf(type: EntryType, uid: number): string {
  return `${type}#${uid}`;
}

function parseRef(ref: string | null): { type: EntryType; uid: number } | null {
  const m = /^([a-z]+)#(\d+)$/.exec((ref ?? '').trim().toLowerCase());
  if (!m || !(ENTRY_TYPES as readonly string[]).includes(m[1]!)) return null;
  return { type: m[1] as EntryType, uid: Number(m[2]) };
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class LoreService {
  private chatId: string | null = null;
  private index: LoreIndex = IndexSchema.parse({});
  private readonly books = new Map<EntryType, LoreBook>();
  private chain: Promise<unknown> = Promise.resolve();
  /** A promotion or a new place asks for an enrichment pass soon. */
  private dirty = false;

  constructor(
    private readonly port: LorePort,
    private readonly bulk: BulkPort,
    private readonly runJob: RunJob,
    public options: LoreOptions,
    private readonly onChange: () => void = () => {},
  ) {}

  get openChat(): string | null {
    return this.chatId;
  }

  get state(): Readonly<LoreIndex> {
    return this.index;
  }

  private key(chatId: string): string {
    return `iee:lore:${chatId}`;
  }

  /** Load the container of a chat (books that exist, and the agent's bookkeeping). */
  open(chatId: string | null): Promise<void> {
    return this.serial(async () => {
      this.chatId = chatId;
      this.books.clear();
      this.index = IndexSchema.parse({});
      this.dirty = false;
      if (!chatId) return;
      const raw = await this.bulk.get(this.key(chatId));
      const parsed = IndexSchema.safeParse(raw ?? {});
      if (this.chatId !== chatId) return;
      this.index = parsed.success ? parsed.data : IndexSchema.parse({});
      for (const type of ENTRY_TYPES) {
        const name = this.index.books[type] ?? bookName(chatId, type);
        const book = await this.port.load(name);
        if (this.chatId !== chatId) return;
        if (book) {
          this.books.set(type, book);
          this.index.books[type] = name;
        }
      }
      // Links to entries deleted by hand are dropped, so the Scribe recreates them.
      for (const [k, ref] of Object.entries(this.index.links)) if (!this.entry(ref)) delete this.index.links[k];
      this.onChange();
    });
  }

  /** Every entry in the container. */
  entries(): { ref: string; type: EntryType; entry: LoreEntry }[] {
    const out: { ref: string; type: EntryType; entry: LoreEntry }[] = [];
    for (const [type, book] of this.books) for (const e of book.entries) out.push({ ref: refOf(type, e.uid), type, entry: e });
    return out;
  }

  entry(ref: string): LoreEntry | undefined {
    const r = parseRef(ref);
    return r ? this.books.get(r.type)?.entries.find((e) => e.uid === r.uid) : undefined;
  }

  linkOf(kind: 'npc' | 'place', id: string): string | undefined {
    return this.index.links[`${kind}:${id}`];
  }

  /** The shared place record of a place, for the map agent. */
  placeRecord(placeId: string): PlaceRecord | null {
    const ref = this.linkOf('place', placeId);
    const e = ref ? this.entry(ref) : undefined;
    return e ? placeRecordOf(parseEntry(e.content, 'place', e.comment)) : null;
  }

  /** The map agent writes back what it built into the place record, and adds the secrets it placed (narrator only). */
  writeBuilt(placeId: string, text: string, stamp: string, secrets = ''): Promise<boolean> {
    return this.serial(async () => {
      const ref = this.linkOf('place', placeId);
      if (!ref) return false;
      const ok = await this.commit(ref, [{ name: 'Built', text }], true, stamp);
      if (secrets.trim()) await this.commit(ref, [{ name: 'Secrets', text: secrets }], false, stamp);
      return ok;
    });
  }

  // -------------------------------------------------------------------------------------------------------
  // Activation (the keyring)

  /**
   * The entries the narrator gets this turn: pinned by the tracker (present people, the place and the places
   * around it), then keyword hits in the latest text, under the max-active cap (oldest activation dropped first).
   */
  active(world: Readonly<World>, text: string): ActiveEntry[] {
    if (!this.chatId) return [];
    const pinned: string[] = [];
    // The player character's own entry is always in view once the creator wrote it.
    const self = this.index.links[PLAYER_LINK];
    if (self && this.entry(self)) pinned.push(self);
    for (const id of world.scene.present) {
      const ref = this.linkOf('npc', id);
      if (ref) pinned.push(ref);
    }
    for (const p of placeChain(world, world.player.placeId)) {
      const ref = this.linkOf('place', p.id);
      if (ref) pinned.push(ref);
    }
    const t = text.toLowerCase();
    const hits: string[] = [];
    for (const { ref, entry } of this.entries()) {
      if (entry.disable || pinned.includes(ref)) continue;
      const keys = [...entry.key, entry.comment].map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 3);
      if (keys.some((k) => new RegExp(`\\b${escapeRe(k)}\\b`).test(t))) hits.push(ref);
    }
    // FIFO: newly activated refs go to the end; the oldest fall off past the cap.
    const touched = [...pinned, ...hits];
    const recent = [...this.index.recent.filter((r) => !touched.includes(r) && this.entry(r)), ...touched];
    const cap = Math.max(1, this.options.maxActive);
    const kept = new Set(pinned);
    for (let i = recent.length - 1; i >= 0 && kept.size < cap; i--) kept.add(recent[i]!);
    this.index.recent = recent.filter((r) => kept.has(r)).slice(-cap * 2);
    return [...kept].flatMap((ref) => {
      const e = this.entry(ref);
      const r = parseRef(ref)!;
      return e ? [{ ref, type: r.type, title: e.comment, content: e.content, pinned: pinned.includes(ref) }] : [];
    });
  }

  promptText(world: Readonly<World>, text: string): string {
    const active = this.active(world, text);
    return active.length === 0 ? '' : [LORE_PROMPT_HEADER, ...active.map((a) => a.content)].join('\n\n');
  }

  // -------------------------------------------------------------------------------------------------------
  // Scribe: entries drafted by code on promotion and for visited places

  /** Create missing entries for important people and visited named places. Returns how many were made. */
  ensureEntries(world: Readonly<World>, calendar: CalendarPack): Promise<number> {
    return this.serial(async () => {
      if (!this.chatId) return 0;
      const chatId = this.chatId;
      const stamp = stampOf(world, calendar);
      let made = 0;
      for (const n of Object.values(world.npcs)) {
        if (n.importance === 'background' || this.linkOf('npc', n.id)) continue;
        await this.create('npc', npcDraft(world, n, calendar, stamp), `npc:${n.id}`);
        if (this.chatId !== chatId) return made;
        this.log(`Scribe: new entry for ${n.name} (${n.importance})`);
        made++;
      }
      for (const p of Object.values(world.places)) {
        if (p.firstVisited === null || !p.nameKnown || p.kind === 'region' || this.linkOf('place', p.id)) continue;
        const parent = p.parentId ? world.places[p.parentId] : undefined;
        const draft: EntryRecord = {
          type: 'place',
          title: p.name,
          aliases: p.knownAs ? [p.knownAs] : [],
          updated: stamp,
          sections: { Identity: `${p.name}, a ${p.kind}${parent ? ` in ${parent.name}` : ''}. First visited ${formatDate(p.firstVisited, calendar)}.`, Atmosphere: p.description },
        };
        await this.create('place', draft, `place:${p.id}`);
        if (this.chatId !== chatId) return made;
        this.log(`Scribe: new place record for ${p.name}`);
        made++;
      }
      // Quests: one entry per thread, its Status and Leads kept in step with the engine.
      for (const t of Object.values(world.threads.list)) {
        const link = `quest:${t.id}`;
        const sections = questSections(world, t, calendar);
        const ref = this.index.links[link];
        if (!ref || !this.entry(ref)) {
          await this.create('quest', { type: 'quest', title: t.title, aliases: [], updated: stamp, sections }, link);
          if (this.chatId !== chatId) return made;
          this.log(`Scribe: new quest entry for ${t.title}`);
          made++;
        } else if (await this.commit(ref, Object.entries(sections).map(([name, text]) => ({ name, text })), false, stamp)) made++;
      }
      if (made > 0) {
        this.dirty = true;
        await this.persist();
        this.onChange();
      }
      return made;
    });
  }

  /**
   * The player character's entry, written by the creator when the story begins (and rewritten if the creator runs
   * again in this chat). It is a person entry linked to the player and always active.
   */
  writePlayer(record: EntryRecord): Promise<string | null> {
    return this.serial(async () => {
      if (!this.chatId) return null;
      const existing = this.index.links[PLAYER_LINK];
      if (existing && this.entry(existing)) {
        const changes = SECTIONS.npc.map((name) => ({ name, text: record.sections[name] ?? '' }));
        this.entry(existing)!.comment = record.title;
        await this.commit(existing, changes, true, record.updated, [record.title]);
        this.log(`Creator: rewrote the entry for ${record.title}`);
        await this.persist();
        this.onChange();
        return existing;
      }
      const ref = await this.create('npc', record, PLAYER_LINK);
      this.log(`Creator: new entry for ${record.title} (the player character)`);
      await this.persist();
      this.onChange();
      return ref;
    });
  }

  /** Decider check: is an automatic pass due after this many story messages? */
  due(lastStoryId: number): boolean {
    if (!this.chatId) return false;
    return this.dirty || lastStoryId - this.index.lastRunMessage >= Math.max(1, this.options.every);
  }

  // -------------------------------------------------------------------------------------------------------
  // Passes (the tool loop)

  /**
   * One pass over the story since the last pass. `order` makes it a manual pass (a direct order from the
   * player), which may also rewrite identity sections.
   */
  run(world: Readonly<World>, calendar: CalendarPack, messages: readonly LoreMessage[], order?: string): Promise<string> {
    return this.serial(async () => {
      if (!this.chatId) return 'No chat open.';
      const chatId = this.chatId;
      const manual = !!order;
      const lookback = messages.filter((m) => manual || m.id > this.index.lastRunMessage).slice(-12);
      const stamp = stampOf(world, calendar);
      const results: string[] = [];
      const summary: string[] = [];
      for (let step = 0; step < Math.max(1, this.options.maxSteps); step++) {
        const prompt = this.passPrompt(world, calendar, lookback, results, order);
        let reply: Step;
        try {
          reply = await this.runJob({ type: 'lorebook', schema: StepSchema, system: LIBRARIAN, prompt, maxTokens: 1400, priority: 0, attempts: 2 });
        } catch (error) {
          this.log(`Pass failed: ${error instanceof Error ? error.message : String(error)}`);
          break;
        }
        if (this.chatId !== chatId) return 'Chat changed during the pass.';
        results.length = 0;
        let wrote = false;
        for (const op of reply.actions) {
          const r = await this.execute(world, op, manual, stamp);
          if (this.chatId !== chatId) return 'Chat changed during the pass.';
          if (r.result) results.push(r.result);
          if (r.wrote) {
            wrote = true;
            summary.push(r.wrote);
          }
        }
        const reads = reply.actions.some((a) => /^(read|search)/i.test(a.op));
        if (reply.done && !reads) break;
        if (!reads && !wrote) break;
      }
      const last = messages[messages.length - 1];
      if (last) this.index.lastRunMessage = Math.max(this.index.lastRunMessage, last.id);
      this.dirty = false;
      const text = summary.length > 0 ? summary.join('; ') : 'nothing to change';
      this.log(`${manual ? 'Manual' : 'Automatic'} pass: ${text}`);
      await this.persist();
      this.onChange();
      return text;
    });
  }

  private passPrompt(world: Readonly<World>, calendar: CalendarPack, lookback: readonly LoreMessage[], results: readonly string[], order?: string): string {
    const indexLines = this.entries().map(({ ref, entry }) => `- ${ref}: ${entry.comment} [${entry.key.join(', ')}]`);
    const activeRefs = new Set<string>();
    for (const id of world.scene.present) {
      const r = this.linkOf('npc', id);
      if (r) activeRefs.add(r);
    }
    for (const p of placeChain(world, world.player.placeId)) {
      const r = this.linkOf('place', p.id);
      if (r) activeRefs.add(r);
    }
    for (const n of Object.values(world.npcs)) {
      const mind = world.people.minds[n.id];
      const r = this.linkOf('npc', n.id);
      if (r && mind?.promotedAt != null && mind.promotedAt >= world.clock.seconds - 86400) activeRefs.add(r);
    }
    const active = [...activeRefs].slice(0, 6).flatMap((ref) => {
      const e = this.entry(ref);
      return e ? [`### ${ref}\n${e.content}`] : [];
    });
    const who = world.player.name.trim() || 'the player';
    const people = Object.values(world.npcs)
      .filter((n) => n.importance !== 'background')
      .slice(0, 12)
      .map((n) => {
        const mind = world.people.minds[n.id];
        const beliefs = mind ? holdingBeliefs(mind).slice(0, 2).map((b) => b.text) : [];
        const place = placeChain(world, n.placeId)[0]?.name;
        return `- ${n.name}${n.nameKnown ? '' : ` (${who} knows them as "${n.knownAs}")`}, ${n.importance}, ${n.status}${place ? `, last at ${place}` : ''}. ${n.description}${n.secret ? ` Secret: ${n.secret}` : ''}${mind?.traits.length ? ` Traits: ${mind.traits.join(', ')}.` : ''}${beliefs.length ? ` Believes: ${beliefs.join('; ')}` : ''}`;
      });
    const here = placeChain(world, world.player.placeId)
      .map((p) => `${p.name} (${p.kind})${p.description ? `: ${p.description}` : ''}`)
      .join(' / ');
    const pledges = world.people.pledges.filter((p) => p.status === 'open').map((p) => `- ${p.kind}: ${subjectName(world, p.from)} to ${subjectName(world, p.to)}: ${p.text}`);
    const story = lookback.map((m) => `${m.name}${m.isUser ? ' (player)' : ''}: ${clip(m.text, 1800)}`).join('\n\n');
    return [
      LORE_MARKER,
      `In-world now: ${stampOf(world, calendar)}. The player character is ${who}.`,
      '',
      `Container index (every entry you may touch; ${indexLines.length} in all):`,
      ...(indexLines.length > 0 ? indexLines : ['(empty)']),
      '',
      'Active entries (full text):',
      ...(active.length > 0 ? active : ['(none)']),
      '',
      'Tracker facts (the engine owns current state: who is where, wounds, items; do not copy it into lore):',
      `Place now: ${here || 'unknown'}`,
      'Important people:',
      ...(people.length > 0 ? people : ['(none yet)']),
      ...(pledges.length > 0 ? ['Open pledges:', ...pledges] : []),
      '',
      order ? `DIRECT ORDER from the player (do it; you may rewrite identity sections): ${order}` : 'Story since your last pass:',
      ...(order ? ['', 'Recent story:'] : []),
      story || '(no new story)',
      ...(results.length > 0 ? ['', 'Results of your last actions:', ...results] : []),
      '',
      `Entry sections: ${ENTRY_TYPES.map((t) => `${t}: ${SECTIONS[t].join(', ')}`).join(' | ')}.`,
      'Actions: read {ref} / search {query} / create {type, title, keys, sections} / update {ref, sections, keys} / merge {ref, from} / event {title, keys, sections}.',
      'Reply with {"actions": [...], "done": true|false}. Use done=false only after read or search, to see the results.',
    ].join('\n');
  }

  private async execute(world: Readonly<World>, op: Op, manual: boolean, stamp: string): Promise<{ result?: string; wrote?: string }> {
    const kind = op.op.trim().toLowerCase();
    if (kind.startsWith('read')) {
      const e = op.ref ? this.entry(op.ref) : undefined;
      return { result: e ? `### ${op.ref}\n${e.content}` : `${op.ref}: no such entry` };
    }
    if (kind.startsWith('search')) {
      const q = (op.query ?? op.title ?? '').toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
      const hits = this.entries().filter(({ entry }) => q.some((w) => `${entry.comment} ${entry.key.join(' ')} ${entry.content}`.toLowerCase().includes(w)));
      return { result: `search "${op.query ?? ''}": ${hits.map((h) => `${h.ref} ${h.entry.comment}`).join('; ') || 'nothing'}` };
    }
    const changes: SectionChange[] = op.sections.map((s) => ({ name: s.name, text: s.text }));
    if (kind.startsWith('update')) {
      if (!op.ref || !this.entry(op.ref)) return { result: `${op.ref}: no such entry` };
      const ok = await this.commit(op.ref, changes, manual, stamp, op.keys);
      return ok ? { wrote: `updated ${this.entry(op.ref)!.comment}` } : {};
    }
    if (kind.startsWith('create') || kind.startsWith('event')) {
      const type: EntryType = kind.startsWith('event') ? 'event' : ((ENTRY_TYPES as readonly string[]).includes((op.type ?? '').toLowerCase()) ? (op.type!.toLowerCase() as EntryType) : 'world');
      const title = (op.title ?? '').trim();
      if (!title) return { result: 'create needs a title' };
      // An entry with the same title (or for the same person or place) is updated instead of duplicated.
      const linkKey = type === 'npc' ? linkFor('npc', findNpc(world, title, title)?.id) : type === 'place' ? linkFor('place', findPlace(world, title)?.id) : undefined;
      const existing = (linkKey ? this.index.links[linkKey] : undefined) ?? this.entries().find((x) => x.type === type && x.entry.comment.toLowerCase() === title.toLowerCase())?.ref;
      if (existing) {
        const ok = await this.commit(existing, changes, manual, stamp, op.keys);
        return ok ? { wrote: `updated ${title}` } : {};
      }
      const sections: Record<string, string> = {};
      for (const c of changes) {
        const name = SECTIONS[type].find((s) => s.toLowerCase() === c.name.toLowerCase());
        if (name && c.text.trim()) sections[name] = c.text.trim();
      }
      if (type === 'event' && !sections.When) sections.When = stamp;
      await this.create(type, { type, title, aliases: [], updated: stamp, sections }, linkKey, op.keys);
      return { wrote: `${type === 'event' ? 'chronicled' : 'created'} ${title}` };
    }
    if (kind.startsWith('merge')) {
      const keep = op.ref ? this.entry(op.ref) : undefined;
      const drop = op.from ? this.entry(op.from) : undefined;
      if (!keep || !drop || op.ref === op.from) return { result: 'merge needs two existing refs' };
      const a = parseEntry(keep.content, parseRef(op.ref)!.type, keep.comment);
      const b = parseEntry(drop.content, parseRef(op.from)!.type, drop.comment);
      const merged: SectionChange[] = [];
      for (const [name, text] of Object.entries(b.sections)) {
        const old = a.sections[name] ?? '';
        if (text && !old.includes(text)) merged.push({ name, text: old ? `${old}\n${text}` : text });
      }
      await this.commit(op.ref!, merged, true, stamp, [...drop.key, drop.comment]);
      const r = parseRef(op.from)!;
      const book = this.books.get(r.type)!;
      book.entries = book.entries.filter((e) => e.uid !== r.uid);
      for (const [k, v] of Object.entries(this.index.links)) if (v === op.from) this.index.links[k] = op.ref!;
      await this.port.save(book);
      return { wrote: `merged ${drop.comment} into ${keep.comment}` };
    }
    return { result: `unknown action ${op.op}` };
  }

  private async create(type: EntryType, record: EntryRecord, link?: string, extraKeys: string[] = []): Promise<string> {
    const chatId = this.chatId!;
    let book = this.books.get(type);
    if (!book) {
      book = { name: this.index.books[type] ?? bookName(chatId, type), entries: [] };
      this.books.set(type, book);
      this.index.books[type] = book.name;
    }
    const uid = book.entries.reduce((m, e) => Math.max(m, e.uid), -1) + 1;
    const keys = uniqueKeys([record.title, ...record.aliases, ...(type === 'npc' ? [record.title.split(/\s+/)[0]!] : []), ...extraKeys]);
    book.entries.push({ uid, key: keys, comment: record.title, content: formatEntry(record), disable: false });
    const ref = refOf(type, uid);
    if (link) this.index.links[link] = ref;
    await this.port.save(book);
    return ref;
  }

  private async commit(ref: string, changes: readonly SectionChange[], manual: boolean, stamp: string, keys: string[] = []): Promise<boolean> {
    const r = parseRef(ref);
    const book = r ? this.books.get(r.type) : undefined;
    const e = book?.entries.find((x) => x.uid === r!.uid);
    if (!r || !book || !e) return false;
    const before = parseEntry(e.content, r.type, e.comment);
    const { record, refused } = applySections(before, changes, manual);
    for (const x of refused) this.log(`Gated: ${x}`);
    const content = formatEntry({ ...record, updated: stamp });
    const newKeys = uniqueKeys([...e.key, ...keys]);
    if (formatEntry({ ...before, updated: stamp }) === content && newKeys.length === e.key.length) return false;
    e.content = content;
    e.key = newKeys;
    await this.port.save(book);
    return true;
  }

  private log(text: string): void {
    this.index.log = [...this.index.log.slice(-39), { at: Date.now(), text }];
  }

  private async persist(): Promise<void> {
    if (this.chatId) await this.bulk.set(this.key(this.chatId), structuredClone(this.index));
  }

  private serial<T>(job: () => Promise<T>): Promise<T> {
    const next = this.chain.then(job, job);
    this.chain = next.catch(() => {});
    return next;
  }
}

const LIBRARIAN = [
  'You are the librarian of a roleplay world: you keep its lorebook of LASTING facts (who people are, their nature and history, what places are like, factions, quests, and dated events that matter).',
  'Jobs: Scribe (new lasting people, places and facts; every important person needs an entry), Editor (update facts that truly changed), Librarian (merge duplicates, fix keywords), Chronicler (an event entry for major moments, with the in-world date).',
  'Write in plain, compact prose. Keep secrets in the Secrets section. Never record passing details (what someone is doing right now, moods, wounds, items): the tracker owns those.',
  'Identity, Personality and Background of people are frozen once written; on automatic passes only fill them while empty.',
  'Answer with one JSON object and nothing else.',
].join(' ');

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max / 2)}\n[...]\n${t.slice(-max / 2)}`;
}

function uniqueKeys(keys: string[]): string[] {
  const out: string[] = [];
  for (const k of keys.map((x) => x.trim()).filter((x) => x.length >= 2)) if (!out.some((o) => o.toLowerCase() === k.toLowerCase())) out.push(k);
  return out.slice(0, 10);
}

function linkFor(kind: 'npc' | 'place', id: string | undefined): string | undefined {
  return id ? `${kind}:${id}` : undefined;
}

export function stampOf(world: Readonly<World>, calendar: CalendarPack): string {
  return `${formatDate(world.clock.seconds, calendar)}, ${timeOfDayWord(world.clock.seconds, world.settings.latitude)}`;
}

/** The Scribe's first draft of a person, from what the tracker knows. */
export function npcDraft(world: Readonly<World>, n: Npc, calendar: CalendarPack, stamp: string): EntryRecord {
  const mind = world.people.minds[n.id];
  const who = world.player.name.trim() || 'the player';
  const firstPlace = mind?.episodes.find((e) => e.core)?.placeId ?? n.placeId;
  const where = placeChain(world, firstPlace)[0]?.name;
  const sections: Record<string, string> = {
    Identity: `${n.name}${n.nameKnown ? '' : ` (${who} knows them only as "${n.knownAs}")`}. First met ${formatDate(n.firstSeen, calendar)}${where ? ` at ${where}` : ''}.`,
    Appearance: n.description,
    Current: `${n.status === 'alive' ? 'Alive' : n.status}; last seen ${gapWords(Math.max(0, world.clock.seconds - n.lastSeen))} before this entry was written.`,
  };
  if (mind?.traits.length) sections.Personality = `${mind.traits.join(', ')}.`;
  if (n.secret) sections.Secrets = n.secret;
  return { type: 'npc', title: n.name, aliases: n.knownAs ? [n.knownAs] : [], updated: stamp, sections };
}
