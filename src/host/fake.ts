import type { CompletionRequest, ConnectionProfile, ModelPort } from '../ai/ports';
import type { BulkPort, HeaderPort } from '../core/ports';
import type { ExtensionPromptOptions, GenerateInterceptor, HostAdapter, HostEvent } from './types';

/**
 * In-memory host for tests and the browser harness. It behaves like SillyTavern where it matters:
 * metadata is per chat and copied on branch, bulk storage outlives a "reload", and the model is scripted.
 */
export class FakeHost implements HostAdapter {
  readonly kind = 'fake' as const;
  readonly header: HeaderPort;
  readonly bulk: BulkPort;
  readonly model: ModelPort & { requests: CompletionRequest[]; replies: (string | Error)[] };

  /** chat id -> chat metadata, like chat files on disk. */
  readonly chats = new Map<string, Record<string, unknown>>();
  /** Shared IndexedDB stand-in. Pass the same map to a new FakeHost to simulate a page reload. */
  readonly storage: Map<string, unknown>;
  readonly prompts = new Map<string, { text: string; options: ExtensionPromptOptions }>();
  interceptor: GenerateInterceptor | undefined;
  settings: unknown = undefined;
  metadataSaves = 0;

  private chatId: string | null = null;
  private readonly handlers = new Map<HostEvent, Set<(...args: unknown[]) => void>>();
  private root: HTMLElement | undefined;

  constructor(options: { storage?: Map<string, unknown>; chats?: Map<string, Record<string, unknown>>; profiles?: ConnectionProfile[] } = {}) {
    this.storage = options.storage ?? new Map();
    if (options.chats) for (const [k, v] of options.chats) this.chats.set(k, v);
    this.header = {
      read: () => (this.chatId ? structuredClone(this.chats.get(this.chatId)?.immersive_engine) : undefined),
      write: async (value) => {
        if (!this.chatId) return;
        const meta = this.chats.get(this.chatId) ?? {};
        meta.immersive_engine = structuredClone(value);
        this.chats.set(this.chatId, meta);
        this.metadataSaves++;
      },
    };
    this.bulk = {
      get: async (key) => structuredClone(this.storage.get(key)),
      set: async (key, value) => {
        this.storage.set(key, structuredClone(value));
      },
      remove: async (key) => {
        this.storage.delete(key);
      },
    };
    const requests: CompletionRequest[] = [];
    const replies: (string | Error)[] = [];
    const profiles = options.profiles ?? [];
    this.model = {
      requests,
      replies,
      listProfiles: () => profiles,
      complete: async (req) => {
        requests.push(req);
        const next = replies.shift();
        if (next === undefined) throw new Error('FakeHost: no scripted reply left');
        if (next instanceof Error) throw next;
        return next;
      },
    };
  }

  getChatId(): string | null {
    return this.chatId;
  }

  /** Open a chat (creating it if needed) and fire chat-changed, like SillyTavern does. */
  openChat(chatId: string | null): void {
    if (chatId && !this.chats.has(chatId)) this.chats.set(chatId, {});
    this.chatId = chatId;
    this.emit('chat-changed', chatId);
  }

  /** Copy a chat with its metadata, like SillyTavern's "branch" or a rename. */
  branchChat(fromId: string, toId: string): void {
    this.chats.set(toId, structuredClone(this.chats.get(fromId) ?? {}));
  }

  emit(event: HostEvent, ...args: unknown[]): void {
    for (const h of this.handlers.get(event) ?? []) h(...args);
  }

  readSettings(): unknown {
    return this.settings;
  }

  writeSettings(settings: unknown): void {
    this.settings = structuredClone(settings);
  }

  on(event: HostEvent, handler: (...args: unknown[]) => void): () => void {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(handler);
    return () => set.delete(handler);
  }

  ready(): Promise<void> {
    return Promise.resolve();
  }

  setExtensionPrompt(key: string, text: string, options: ExtensionPromptOptions = {}): void {
    this.prompts.set(key, { text, options });
  }

  setInterceptor(fn: GenerateInterceptor): void {
    this.interceptor = fn;
  }

  uiRoot(): HTMLElement {
    if (!this.root) {
      if (typeof document === 'undefined') throw new Error('FakeHost.uiRoot needs a DOM');
      this.root = document.createElement('div');
      this.root.id = 'iee-root';
      document.body.appendChild(this.root);
    }
    return this.root;
  }
}
