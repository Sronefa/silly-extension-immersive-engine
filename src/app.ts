import { batch, signal } from '@preact/signals';
import { AiGateway } from './ai/gateway';
import type { Patch, PatchSource } from './core/patch';
import type { LoadOutcome } from './core/persistence';
import { WorldStore } from './core/persistence';
import type { Timeline } from './core/timeline';
import type { World } from './core/world';
import type { HostAdapter, HostKind } from './host/types';
import type { Settings } from './settings';
import { parseSettings } from './settings';

export type AppStatus = 'starting' | 'no-chat' | 'loading' | 'ready' | 'error';

export interface AppOptions {
  /** Debounce for saving after a change, in ms. */
  saveDelay?: number;
}

const LOG = '[Immersive Engine]';

/**
 * Wires host, engine core, AI gateway and UI state together. It owns the one Timeline of the open chat
 * and makes sure a chat switch never writes one chat's world into another chat.
 */
export class EngineApp {
  readonly status = signal<AppStatus>('starting');
  readonly chatId = signal<string | null>(null);
  readonly world = signal<World | null>(null);
  readonly lastLoad = signal<LoadOutcome | null>(null);
  readonly warning = signal<string | null>(null);
  readonly saving = signal(false);
  readonly settings = signal<Settings>(parseSettings(undefined));
  readonly hostKind: HostKind;
  readonly store: WorldStore;
  readonly gateway: AiGateway;

  private timeline: Timeline | null = null;
  private timelineChat: string | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private readonly unsubs: (() => void)[] = [];
  private readonly saveDelay: number;

  constructor(
    readonly host: HostAdapter,
    options: AppOptions = {},
  ) {
    this.hostKind = host.kind;
    this.saveDelay = options.saveDelay ?? 300;
    this.store = new WorldStore(host.header, host.bulk);
    this.settings.value = parseSettings(host.readSettings());
    this.gateway = new AiGateway(host.model, this.settings.value.gateway);
  }

  async start(): Promise<void> {
    await this.host.ready();
    this.host.setInterceptor(async (_chat, _contextSize, _abort, type) => {
      // Phase 0: nothing to inject yet. Phase 1 adds the scene state in words here.
      if (type !== 'quiet') this.gateway.startTurn();
    });
    this.unsubs.push(this.host.on('chat-changed', () => void this.switchChat()));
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
  }

  /** The single way UI and AI services change the world. */
  dispatch(patches: readonly Patch[], meta: { source: PatchSource; messageId?: number | null }): World {
    if (!this.timeline) throw new Error('No world loaded');
    const world = this.timeline.dispatch(patches, meta);
    this.world.value = world;
    this.scheduleSave();
    return world;
  }

  /** Resolves after every queued load/save has finished. */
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
      batch(() => {
        this.chatId.value = chatId;
        this.world.value = null;
        this.warning.value = null;
        this.lastLoad.value = null;
        this.status.value = chatId ? 'loading' : 'no-chat';
      });
      if (!chatId) return;
      try {
        const result = await this.store.load(chatId);
        if (this.host.getChatId() !== chatId) return; // switched again while loading; the next job handles it
        this.timeline = result.timeline;
        this.timelineChat = chatId;
        if (result.outcome !== 'loaded') await this.store.save(chatId, result.timeline);
        batch(() => {
          this.world.value = result.timeline.world;
          this.lastLoad.value = result.outcome;
          this.warning.value = result.warning ?? null;
          this.status.value = 'ready';
        });
        if (result.warning) console.warn(LOG, result.warning);
      } catch (error) {
        console.error(LOG, 'Failed to load world', error);
        batch(() => {
          this.warning.value = error instanceof Error ? error.message : String(error);
          this.status.value = 'error';
        });
      }
    });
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
      await this.store.save(timelineChat, timeline, { header: stillOpen });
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
