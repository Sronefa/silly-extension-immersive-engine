import { batch, signal } from '@preact/signals';
import type { TurnMessage } from './ai/extraction';
import { extractionJob, fixJob } from './ai/extraction';
import { AiGateway } from './ai/gateway';
import type { Patch, PatchLogEntry, PatchSource } from './core/patch';
import { PatchError } from './core/patch';
import type { LoadOutcome } from './core/persistence';
import { WorldStore } from './core/persistence';
import type { Timeline } from './core/timeline';
import type { World } from './core/world';
import type { ChatMessage, HostAdapter, HostKind } from './host/types';
import type { Settings } from './settings';
import { parseSettings } from './settings';
import type { SyncData } from './sync';
import { deltaKey, emptySync, firstDivergence, hashText, isPending, isStory, parseSync, pruneSync } from './sync';
import { calendarFor } from './systems/time';
import type { ModuleRegistry, TrackerContext, Visibility } from './systems/tracker';
import { createTracker, stateInWords, turnPatches } from './systems/tracker';
import type { Delta, Fix } from './systems/tracker/delta';

export type AppStatus = 'starting' | 'no-chat' | 'loading' | 'ready' | 'error';

export interface AppOptions {
  /** Debounce for saving after a change, in ms. */
  saveDelay?: number;
  /** How long a generation waits for the tracker to catch up, in ms. */
  interceptorWait?: number;
}

/** A proposed correction from the "ask the AI to fix it" button, shown before it is applied. */
export interface FixProposal {
  explanation: string;
  patches: Patch[];
  notes: string[];
}

const LOG = '[Immersive Engine]';
const STATE_PROMPT_KEY = 'state';

/**
 * Wires host, engine core, AI gateway and UI state together. It owns the one Timeline of the open chat,
 * keeps it in step with the chat (new replies, swipes, edits, deletes) and makes sure a chat switch never
 * writes one chat's world into another chat.
 */
export class EngineApp {
  readonly status = signal<AppStatus>('starting');
  readonly chatId = signal<string | null>(null);
  readonly world = signal<World | null>(null);
  readonly lastLoad = signal<LoadOutcome | null>(null);
  readonly warning = signal<string | null>(null);
  readonly saving = signal(false);
  /** What the tracker is doing right now, for the HUD ("Reading the reply"), or null when idle. */
  readonly activity = signal<string | null>(null);
  /** Bumped whenever the patch log changes, so Backstage re-renders. */
  readonly logVersion = signal(0);
  readonly settings = signal<Settings>(parseSettings(undefined));
  readonly hostKind: HostKind;
  readonly tracker: ModuleRegistry;
  readonly store: WorldStore;
  readonly gateway: AiGateway;
  /** Notes from the last extractions (clamped times, refused patches), newest last. */
  readonly notes = signal<string[]>([]);

  private timeline: Timeline | null = null;
  private timelineChat: string | null = null;
  private sync: SyncData = emptySync();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  /**
   * The reply SillyTavern is writing a new swipe for. ST keeps the old text in the message while the swipe
   * generates, so the tracker treats that text as pending until it changes or the generation ends.
   */
  private regenerating: { id: number; hash: string } | null = null;
  private readonly unsubs: (() => void)[] = [];
  private readonly saveDelay: number;
  private readonly interceptorWait: number;

  constructor(
    readonly host: HostAdapter,
    options: AppOptions = {},
  ) {
    this.hostKind = host.kind;
    this.saveDelay = options.saveDelay ?? 300;
    this.interceptorWait = options.interceptorWait ?? 45_000;
    this.tracker = createTracker();
    this.store = new WorldStore(host.header, host.bulk, { registry: this.tracker.patches });
    this.settings.value = parseSettings(host.readSettings());
    this.gateway = new AiGateway(host.model, this.settings.value.gateway);
  }

  async start(): Promise<void> {
    await this.host.ready();
    this.host.setInterceptor(async (_chat, _contextSize, _abort, type) => {
      if (type === 'quiet') return;
      this.gateway.startTurn();
      if (type === 'swipe') {
        const chat = this.host.getChat();
        const last = chat[chat.length - 1];
        if (last && isStory(last)) this.regenerating = { id: last.id, hash: hashText(last.text) };
      }
      // Catch up first (a swipe or a reply the events missed), so the reply is written from the right state.
      const caughtUp = this.reconcile();
      await Promise.race([caughtUp, new Promise((r) => setTimeout(r, this.interceptorWait))]);
      this.updatePrompt();
    });
    this.unsubs.push(this.host.on('chat-changed', () => void this.switchChat()));
    for (const e of ['message-received', 'message-swiped', 'message-edited', 'message-deleted'] as const) {
      this.unsubs.push(this.host.on(e, () => void this.reconcile()));
    }
    // A swipe that ended without a new text (stopped or failed) leaves the old reply in place: read it again.
    this.unsubs.push(
      this.host.on('generation-ended', () => {
        if (!this.regenerating) return;
        this.regenerating = null;
        void this.reconcile();
      }),
    );
    await this.switchChat();
  }

  stop(): void {
    for (const u of this.unsubs.splice(0)) u();
  }

  updateSettings(change: (s: Settings) => Settings): void {
    const next = parseSettings(change(structuredClone(this.settings.value)));
    this.settings.value = next;
    this.gateway.configure(next.gateway);
    this.host.writeSettings(next);
    this.updatePrompt();
  }

  setVisibility(fieldId: string, visibility: Visibility): void {
    this.updateSettings((s) => ({ ...s, tracker: { ...s.tracker, visibility: { ...s.tracker.visibility, [fieldId]: visibility } } }));
  }

  /** Tracker context (calendar, visibility, word scales) for the current world. */
  context(world: Readonly<World> | null = this.world.value): TrackerContext {
    const fallback = { settings: { calendarId: 'fantasy' } } as World;
    return this.tracker.context(calendarFor(world ?? fallback), this.settings.value.tracker.visibility);
  }

  /** Engine-level change (not tied to the story). UI corrections use `correct()` instead. */
  dispatch(patches: readonly Patch[], meta: { source: PatchSource; messageId?: number | null }): World {
    if (!this.timeline) throw new Error('No world loaded');
    const world = this.timeline.dispatch(patches, meta);
    this.publish();
    this.scheduleSave();
    return world;
  }

  /**
   * A correction from the edit panel or the AI fix. It is tied to the latest tracked reply and kept with
   * it, so it survives swipes of that reply and is undone only when that reply is deleted.
   */
  correct(patches: readonly Patch[], source: 'user' | 'ai-fix'): World {
    if (!this.timeline) throw new Error('No world loaded');
    if (patches.length === 0) return this.timeline.world;
    const anchor = this.lastTrackedMessage();
    // Time in a correction (a treatment takes 20 minutes) acts on the body like story time. The raw patches are
    // kept, so a replay after a swipe expands them again against the state it replays onto.
    const world = this.timeline.dispatch(this.tracker.expandTime(this.timeline.world, patches), { source, messageId: anchor });
    if (anchor !== null) (this.sync.fixes[anchor] ??= []).push({ source, patches: structuredClone([...patches]) });
    this.publish();
    this.scheduleSave();
    return world;
  }

  /**
   * A menu action from the Self or Inventory screen (treat a wound, put on a cloak). Kept with the latest
   * reply like a correction, and told to the narrator once. Returns the reason when it cannot be done.
   */
  act(patches: readonly Patch[]): string | null {
    try {
      this.correct(patches, 'user');
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** Switch an optional module on (with its initial state) or off for this chat. */
  setModule(id: string, enabled: boolean): void {
    const world = this.timeline?.world;
    const m = this.tracker.list().find((x) => x.id === id);
    if (!world || !m) return;
    const patches: Patch[] = [{ type: 'tracker.module', payload: { id, enabled } }];
    if (enabled && world.tracker.modules[id]?.state == null && m.defaultState) patches.push({ type: 'tracker.moduleState', payload: { id, state: m.defaultState(world) } });
    this.correct(patches, 'user');
    this.updatePrompt();
  }

  /** Ask the model to fix the state, given what the player says is wrong. Nothing is applied yet. */
  async proposeFix(complaint: string): Promise<FixProposal> {
    const world = this.timeline?.world;
    if (!world) throw new Error('No world loaded');
    const chat = this.host.getChat();
    const ctx = this.context(world);
    const fix: Fix = await this.gateway.run(
      fixJob({ world, registry: this.tracker, ctx, playerName: this.playerName(), messages: this.recent(chat, chat.length - 1, 6), complaint }),
    );
    const { patches, notes } = turnPatches(world, fix, this.tracker, ctx, { playerNames: this.playerNames(), visibility: ctx.visibility, fix: true });
    return { explanation: fix.explanation || 'No explanation given.', patches, notes };
  }

  /** Forget what was read from the latest reply and read it again. */
  rereadLast(): Promise<void> {
    const last = this.lastTrackedMessage();
    if (last !== null) {
      const msg = this.host.getChat()[last];
      if (msg) delete this.sync.deltas[deltaKey(last, msg.text)];
      delete this.sync.applied[last];
    }
    return this.reconcile();
  }

  log(): readonly PatchLogEntry[] {
    return this.timeline?.entries() ?? [];
  }

  /** Resolves after every queued load/save/sync has finished. */
  idle(): Promise<void> {
    return this.queue;
  }

  /** Save now instead of waiting for the debounce. */
  flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      return this.enqueue(() => this.saveCurrent());
    }
    return this.queue;
  }

  switchChat(): Promise<void> {
    // Save the previous chat's pending changes under its own id before anything else.
    void this.flush();
    return this.enqueue(async () => {
      const chatId = this.host.getChatId();
      if (chatId === this.timelineChat && this.timeline) return;
      this.timeline = null;
      this.timelineChat = null;
      this.sync = emptySync();
      batch(() => {
        this.chatId.value = chatId;
        this.world.value = null;
        this.warning.value = null;
        this.lastLoad.value = null;
        this.status.value = chatId ? 'loading' : 'no-chat';
      });
      this.updatePrompt();
      if (!chatId) return;
      try {
        const result = await this.store.load(chatId);
        if (this.host.getChatId() !== chatId) return; // switched again while loading; the next job handles it
        this.timeline = result.timeline;
        this.timelineChat = chatId;
        this.sync = result.outcome === 'migrated' ? emptySync() : parseSync(result.sync);
        if (result.outcome !== 'loaded') await this.store.save(chatId, result.timeline, { sync: this.sync });
        batch(() => {
          this.world.value = result.timeline.world;
          this.lastLoad.value = result.outcome;
          this.warning.value = result.warning ?? null;
          this.status.value = 'ready';
        });
        if (result.warning) console.warn(LOG, result.warning);
        await this.syncNow(chatId);
      } catch (error) {
        console.error(LOG, 'Failed to load world', error);
        batch(() => {
          this.warning.value = error instanceof Error ? error.message : String(error);
          this.status.value = 'error';
        });
      }
    });
  }

  /** Bring the world in step with the open chat. Cheap when nothing changed. */
  reconcile(): Promise<void> {
    return this.enqueue(async () => {
      const chatId = this.host.getChatId();
      if (!chatId || chatId !== this.timelineChat || !this.timeline) return;
      await this.syncNow(chatId);
    });
  }

  private async syncNow(chatId: string): Promise<void> {
    const timeline = this.timeline;
    if (!timeline) return;
    const chat = this.chatView();

    if (timeline.world.tracker.trackingFrom === null) {
      // First time this world sees the chat: start from the latest reply; older history is not re-read.
      let start = chat.length;
      for (let i = chat.length - 1; i >= 0; i--) if (isStory(chat[i]!)) {
        start = i;
        break;
      }
      const patches: Patch[] = [{ type: 'tracker.trackingFrom', payload: { messageId: start } }];
      const persona = this.host.getNames().user.trim();
      if (persona && !timeline.world.player.name) patches.push({ type: 'player.set', payload: { name: persona.slice(0, 200) } });
      timeline.dispatch(patches, { source: 'engine' });
    }
    const from = timeline.world.tracker.trackingFrom ?? 0;
    const diverge = firstDivergence(chat, this.sync, from);
    if (diverge === null) {
      this.publish();
      this.updatePrompt();
      return;
    }

    try {
      timeline.rewindToBefore(diverge);
    } catch (error) {
      // The rewind would pass the oldest checkpoint (very old edit): keep the state and track from here.
      console.warn(LOG, 'Rewind failed, keeping state', error);
    }
    for (const key of Object.keys(this.sync.applied)) if (Number(key) >= diverge) delete this.sync.applied[key];
    pruneSync(this.sync, chat.length);
    this.publish();

    for (let id = Math.max(diverge, from); id < chat.length; id++) {
      const msg = chat[id]!;
      if (!isStory(msg)) continue;
      const pending = isPending(msg);
      const key = deltaKey(id, msg.text);
      let delta: Delta | null | undefined = pending ? null : this.sync.deltas[key];
      if (delta === undefined) {
        if (!this.settings.value.tracker.extraction) continue;
        delta = await this.extract(chat, id, id === from);
        if (this.host.getChatId() !== chatId || this.timeline !== timeline) return; // chat switched meanwhile
        this.sync.deltas[key] = delta;
      }
      if (delta) this.applyDelta(timeline, delta, id);
      for (const fix of this.sync.fixes[id] ?? []) {
        try {
          timeline.dispatch(this.tracker.expandTime(timeline.world, fix.patches as Patch[]), { source: fix.source, messageId: id });
        } catch (error) {
          this.note(`A correction no longer fits after message ${id} and was skipped: ${(error as Error).message}`);
        }
      }
      // A reply still generating gets its corrections (so the new swipe is written from them) but no read yet.
      if (!pending) this.sync.applied[id] = hashText(msg.text);
      this.publish();
    }
    this.updatePrompt();
    this.scheduleSave();
  }

  /** The chat as the tracker should read it: a reply being re-generated for a swipe counts as pending. */
  private chatView(): ChatMessage[] {
    const chat = this.host.getChat();
    const r = this.regenerating;
    if (!r) return chat;
    const m = chat[r.id];
    if (!m || hashText(m.text) !== r.hash || r.id !== chat.length - 1) {
      this.regenerating = null;
      return chat;
    }
    return chat.map((x) => (x.id === r.id ? { ...x, text: '' } : x));
  }

  private applyDelta(timeline: Timeline, delta: Delta, messageId: number): void {
    const ctx = this.context(timeline.world);
    const { patches, notes } = turnPatches(timeline.world, delta, this.tracker, ctx, { playerNames: this.playerNames(), visibility: ctx.visibility });
    for (const n of notes) this.note(`#${messageId}: ${n}`);
    try {
      timeline.dispatch(patches, { source: 'extraction', messageId });
    } catch (error) {
      // One bad patch should not lose the whole reply: apply what still fits, one by one.
      if (!(error instanceof PatchError)) throw error;
      this.note(`#${messageId}: ${error.message}`);
      for (const p of patches) {
        try {
          timeline.dispatch([p], { source: 'extraction', messageId });
        } catch (e) {
          this.note(`#${messageId}: refused ${p.type}: ${(e as Error).message}`);
        }
      }
    }
  }

  private async extract(chat: readonly ChatMessage[], id: number, bootstrap: boolean): Promise<Delta | null> {
    const world = this.timeline!.world;
    const ctx = this.context(world);
    const count = this.settings.value.tracker.contextMessages * (bootstrap ? 2 : 1);
    this.activity.value = 'Reading the reply';
    try {
      return await this.gateway.run(extractionJob({ world, registry: this.tracker, ctx, playerName: this.playerName(), messages: this.recent(chat, id, count) }));
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.warn(LOG, 'Extraction failed', msg);
      this.warning.value = `Could not read message ${id}: ${msg}`;
      return null;
    } finally {
      this.activity.value = null;
    }
  }

  private recent(chat: readonly ChatMessage[], uptoId: number, count: number): TurnMessage[] {
    const out: TurnMessage[] = [];
    for (let i = uptoId; i >= 0 && out.length < count; i--) {
      const m = chat[i]!;
      if (m.isSystem || isPending(m)) continue;
      out.unshift({ id: m.id, isUser: m.isUser, name: m.name || (m.isUser ? 'Player' : 'Narrator'), text: m.text });
    }
    return out;
  }

  private lastTrackedMessage(): number | null {
    const ids = Object.keys(this.sync.applied).map(Number);
    return ids.length > 0 ? Math.max(...ids) : null;
  }

  private playerName(): string {
    return this.timeline?.world.player.name || this.host.getNames().user;
  }

  private playerNames(): string[] {
    const names = [this.host.getNames().user, this.timeline?.world.player.name ?? ''];
    return [...names, 'you', 'player', 'user', '{{user}}'].filter(Boolean);
  }

  private note(text: string): void {
    console.info(LOG, text);
    this.notes.value = [...this.notes.value.slice(-49), text];
  }

  private publish(): void {
    batch(() => {
      this.world.value = this.timeline?.world ?? null;
      this.logVersion.value++;
    });
  }

  /** The state in words the narrator gets (empty when injection is off). */
  promptText(): string {
    const world = this.timeline?.world;
    const s = this.settings.value;
    return world && s.enabled && s.tracker.inject ? stateInWords(world, this.tracker, this.context(world), this.latestText()) : '';
  }

  /** The latest player message and reply, for the relevance gate of optional modules. */
  latestText(): string {
    return this.host
      .getChat()
      .slice(-2)
      .map((m) => m.text)
      .join('\n');
  }

  /** Put the state in words into the prompt (or clear it). */
  updatePrompt(): void {
    const s = this.settings.value;
    const text = this.promptText();
    this.host.setExtensionPrompt(STATE_PROMPT_KEY, text, { position: 'in-chat', depth: s.tracker.depth, role: 'system' });
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.enqueue(() => this.saveCurrent());
    }, this.saveDelay);
  }

  private async saveCurrent(): Promise<void> {
    const { timeline, timelineChat } = this;
    if (!timeline || !timelineChat) return;
    // Header writes go to whatever chat is open, so after a switch only the bulk (keyed by chat id) is saved.
    const stillOpen = this.host.getChatId() === timelineChat;
    this.saving.value = true;
    try {
      await this.store.save(timelineChat, timeline, { header: stillOpen, sync: this.sync });
    } catch (error) {
      console.error(LOG, 'Failed to save world', error);
      this.warning.value = 'Saving failed; see the console.';
    } finally {
      this.saving.value = false;
    }
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(job, job);
    return this.queue;
  }
}

