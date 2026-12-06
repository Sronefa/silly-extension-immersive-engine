import { MemoryDb } from './db';
import { VectorIndex } from './embed';
import type { Embedder, VectorFile } from './embed';
import { itemsOf, recall } from './recall';
import type { RecallResult } from './recall';
import { consolidate, plainSummary, storySoFar } from './story';
import type { Summarize } from './story';
import { hash } from './text';
import type { MemoryDoc, SceneView, StoryNode } from './types';
import { applyWrite, fallbackWrite, parseWrite, WRITE_JSON_SCHEMA, WRITE_SYSTEM, writePrompt } from './writer';
import type { Exchange, WriteResult } from './writer';

export interface MemoryStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface MemoryJob {
  type: 'memory' | 'memory-summary';
  system: string;
  prompt: string;
  maxTokens: number;
  jsonSchema?: { name: string; value: Record<string, unknown> };
}

export interface MemoryDeps {
  storage: MemoryStorage;
  /** A call to the decider-slot model; null = no model (plain beats, no spoken facts). */
  complete: ((job: MemoryJob) => Promise<string>) | null;
  /** The scene as the engine sees it now (after it has taken the reply in). */
  view?: () => Promise<SceneView | null> | SceneView | null;
  embedder?: () => Embedder | null;
  log?: (msg: string, error?: unknown) => void;
}

/** One chat message as the memory reads it. */
export interface MemMessage {
  id: number;
  isUser: boolean;
  isSystem: boolean;
  text: string;
}

export interface StoryMemory {
  recall: RecallResult;
  story: { text: string; tokens: number };
}

export const memKey = (chatId: string) => `iee:mem:${chatId}`;
export const vecKey = (chatId: string) => `iee:memvec:${chatId}`;

const SUMMARY_SYSTEM =
  'You condense parts of a roleplay story for its long-term memory. Write in past tense with names (no "you"). Keep who did what, where, what was promised or learned, and what changed. Answer with JSON: {"title": a few words, "text": the summary}.';
const SUMMARY_WORDS = { scene: 60, chapter: 90, arc: 120 } as const;

/**
 * The memory of the open story: writes each reply in (through the decider slot), takes replies back when they are
 * swiped, edited or deleted, rolls beats up into scenes, chapters and arcs, and answers what the next prompt should
 * remember. All work runs one job after another; storage writes follow each change.
 */
export class MemoryService {
  db = new MemoryDb();
  chatId: string | null = null;
  private vectors: VectorIndex | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  /** Messages the memory has written (by id), so a changed text is noticed. */
  private written = new Map<number, string>();

  constructor(private readonly deps: MemoryDeps) {}

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const fn of this.listeners) fn();
  }

  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch((e) => this.deps.log?.('memory job failed', e));
    return next;
  }

  /** Wait for queued work. */
  idle(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  open(chatId: string | null): Promise<void> {
    return this.run(async () => {
      this.chatId = chatId;
      this.written.clear();
      this.db = new MemoryDb(chatId ? ((await this.deps.storage.get(memKey(chatId))) as MemoryDoc | undefined) : null);
      const emb = this.deps.embedder?.() ?? null;
      this.vectors = emb && chatId ? new VectorIndex(emb, (await this.deps.storage.get(vecKey(chatId))) as VectorFile | undefined) : null;
      this.changed();
    });
  }

  private async save(): Promise<void> {
    if (!this.chatId) return;
    await this.deps.storage.set(memKey(this.chatId), this.db.doc);
    if (this.vectors?.dirty) {
      await this.deps.storage.set(vecKey(this.chatId), this.vectors.toFile());
      this.vectors.dirty = false;
    }
  }

  /** The exchange that ends at reply `id`: the player's line before it (if any) and the reply. */
  static exchangeOf(chat: MemMessage[], id: number, player: string): Exchange | null {
    const reply = chat[id];
    if (!reply || reply.isUser || reply.isSystem || !reply.text.trim()) return null;
    const prev = chat[id - 1];
    return { turn: id, player, said: prev?.isUser ? prev.text : '', reply: reply.text };
  }

  private async writeOne(x: Exchange, view: SceneView | null): Promise<void> {
    const key = hash(`${x.said}\u0000${x.reply}`);
    const cache = (this.db.doc.cache ??= {});
    let w = cache[key] ? (cache[key] as WriteResult) : null;
    if (!w && this.deps.complete) {
      try {
        const text = await this.deps.complete({ type: 'memory', system: WRITE_SYSTEM, prompt: writePrompt(this.db, x, view), maxTokens: 500, jsonSchema: { name: 'memory', value: WRITE_JSON_SCHEMA as unknown as Record<string, unknown> } });
        w = parseWrite(text);
        if (w) {
          cache[key] = w;
          const keys = Object.keys(cache);
          if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete cache[k];
        }
      } catch (error) {
        this.deps.log?.('memory writer failed', error);
      }
    }
    applyWrite(this.db, x, view, w ?? fallbackWrite(x));
    this.written.set(x.turn, x.reply);
  }

  private summarize: Summarize = async (level, parts) => {
    if (!this.deps.complete) return plainSummary(level, parts);
    try {
      const text = await this.deps.complete({
        type: 'memory-summary',
        system: SUMMARY_SYSTEM,
        prompt: `Condense these ${level === 'scene' ? 'beats into one scene' : level === 'chapter' ? 'scenes into one chapter' : 'chapters into one arc'} (at most ${SUMMARY_WORDS[level]} words):\n${parts.map((p) => `- ${p}`).join('\n')}`,
        maxTokens: 400,
        jsonSchema: { name: 'summary', value: { type: 'object', properties: { title: { type: 'string' }, text: { type: 'string' } }, required: ['title', 'text'], additionalProperties: false } },
      });
      const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as { title?: unknown; text?: unknown };
      if (typeof j.text === 'string' && j.text.trim()) return { title: typeof j.title === 'string' ? j.title.trim().slice(0, 80) : '', text: j.text.trim() };
    } catch (error) {
      this.deps.log?.('memory summary failed', error);
    }
    return plainSummary(level, parts);
  };

  private async after(force: boolean): Promise<void> {
    await consolidate(this.db, { summarize: this.summarize, force });
    if (this.vectors) {
      try {
        await this.vectors.update(itemsOf(this.db).map((i) => ({ id: i.id, text: i.text })));
      } catch (error) {
        this.deps.log?.('memory embeddings failed', error);
      }
    }
    await this.save();
    this.changed();
  }

  /**
   * Bring the memory in line with the chat: take back replies that changed or are gone, then write the replies that
   * are not in yet (normally just the newest one).
   */
  sync(chat: MemMessage[], player: string, extra: { outcome?: Record<number, string> } = {}): Promise<void> {
    const chatId = this.chatId;
    return this.run(async () => {
      if (!chatId || chatId !== this.chatId) return;
      // Replies already in the memory but not tracked this session are taken as written.
      for (const e of this.db.doc.events) if (!this.written.has(e.turn) && chat[e.turn]) this.written.set(e.turn, chat[e.turn]!.text);
      let from = Infinity;
      for (const [id, text] of this.written) if (chat[id]?.text !== text) from = Math.min(from, id);
      for (const e of this.db.doc.events) if (e.turn >= chat.length) from = Math.min(from, e.turn);
      if (from < Infinity) {
        this.db.rewind(from);
        for (const id of [...this.written.keys()]) if (id >= from) this.written.delete(id);
      }
      const todo = chat.filter((m) => !m.isUser && !m.isSystem && m.text.trim() && !this.written.has(m.id));
      if (todo.length === 0) {
        if (from < Infinity) await this.after(false);
        return;
      }
      const view = (await this.deps.view?.()) ?? null;
      for (const m of todo) {
        const x = MemoryService.exchangeOf(chat, m.id, player);
        if (!x) continue;
        // Only the newest reply gets the engine's scene; older ones (a rebuild) get the text alone.
        await this.writeOne({ ...x, ...(extra.outcome?.[m.id] ? { outcome: extra.outcome[m.id] } : {}) }, m === todo.at(-1) ? view : null);
      }
      await this.after(!!view?.asleep);
    });
  }

  /** Close the open scene now (the player sleeps, or the story rests a while). */
  rest(): Promise<void> {
    return this.run(() => this.after(true));
  }

  /** Forget everything and write the whole chat again (after an import, or from the Journal). */
  rebuild(chat: MemMessage[], player: string): Promise<void> {
    return this.run(async () => {
      const cache = this.db.doc.cache;
      this.db = new MemoryDb();
      if (cache) this.db.doc.cache = cache;
      this.written.clear();
      if (this.vectors) {
        this.vectors = new VectorIndex(this.vectors.embedder);
        this.vectors.dirty = true;
      }
    }).then(() => this.sync(chat, player));
  }

  /** What the next prompt should hold: recalled memories and the story before the messages that fit. */
  async forPrompt(o: { query: string; present: string[]; where: string | null; now: number; visibleFrom: number; recallBudget: number; storyBudget: number }): Promise<StoryMemory> {
    await this.idle();
    let queryVector: Float32Array | null = null;
    if (this.vectors) {
      try {
        const v = await Promise.race([this.vectors.embedder.embed([o.query], 'query'), new Promise<null>((r) => setTimeout(() => r(null), 2500))]);
        queryVector = v?.[0] ?? null;
      } catch (error) {
        this.deps.log?.('memory query embedding failed', error);
      }
    }
    const r = recall(this.db, { query: o.query, present: o.present, where: o.where, now: o.now, visibleFrom: o.visibleFrom, budget: o.recallBudget, vectors: this.vectors, queryVector });
    const s = storySoFar(this.db, o.visibleFrom, o.storyBudget);
    return { recall: r, story: { text: s.text, tokens: s.tokens } };
  }

  // ---------- Journal edits ----------

  editNode(id: string, text: string): Promise<void> {
    return this.run(async () => {
      const n = this.db.doc.story.find((s) => s.id === id);
      const e = this.db.doc.events.find((x) => x.id === id);
      if (n) Object.assign(n, { text: text.trim(), edited: true });
      else if (e) e.text = text.trim();
      else return;
      await this.after(false);
    });
  }

  /** Write a scene, chapter or arc summary again from its parts. */
  resummarize(id: string): Promise<void> {
    return this.run(async () => {
      const n = this.db.doc.story.find((s) => s.id === id);
      if (!n) return;
      const parts = n.children.map((c) => this.db.doc.story.find((s) => s.id === c)?.text ?? this.db.doc.events.find((e) => e.id === c)?.text ?? '').filter(Boolean);
      const s = await this.summarize(n.level, parts);
      Object.assign(n, { title: s.title, text: s.text, edited: false } satisfies Partial<StoryNode>);
      await this.after(false);
    });
  }

  forgetFact(id: string): Promise<void> {
    return this.run(async () => {
      this.db.forgetFact(id);
      await this.after(false);
    });
  }

  /** Drop the memory of a deleted story. */
  async drop(chatId: string): Promise<void> {
    await this.deps.storage.remove(memKey(chatId));
    await this.deps.storage.remove(vecKey(chatId));
  }
}
