import type { DecisionPort } from '../ai/decisions';
import type { CompletionRequest, ConnectionProfile, ModelPort } from '../ai/ports';
import type { BulkPort, HeaderPort } from '../core/ports';
import type { ChatMessage, ExtensionPromptOptions, GenerateInterceptor, HostAdapter, HostEvent, ImagePort, ImageRequest, LoreBook, LorePort } from './types';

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
  /** chat id -> messages, like the chat file's message list. */
  readonly messages = new Map<string, ChatMessage[]>();
  names = { user: 'Ari', character: 'Narrator' };
  interceptor: GenerateInterceptor | undefined;
  /** The decision model (Jev) tests script; null = none set up. */
  decisionsPort: DecisionPort | null = null;
  decisions(): DecisionPort | null {
    return this.decisionsPort;
  }
  /** When set, answers every model request instead of the scripted `replies` queue. */
  responder: ((req: CompletionRequest) => string | Promise<string>) | undefined;
  settings: unknown = undefined;
  metadataSaves = 0;
  /** Lorebooks by name, like World Info files on disk. */
  readonly books: Map<string, LoreBook>;
  readonly lore: LorePort;
  /** Slash commands registered by the extension. */
  readonly commands = new Map<string, { help: string; run: (args: string) => Promise<string> | string }>();
  /** Message elements for chat view tests (message id -> element). */
  readonly messageEls = new Map<number, HTMLElement>();
  /** Image requests made, and whether a generator is "set up". */
  readonly imageRequests: ImageRequest[] = [];
  imagesReady = true;
  readonly images: ImagePort;
  /** Ids given to chats made by `newChat()`. */
  private chatSeq = 0;

  private chatId: string | null = null;
  private readonly handlers = new Map<HostEvent, Set<(...args: unknown[]) => void>>();
  private root: HTMLElement | undefined;

  constructor(
    options: { storage?: Map<string, unknown>; chats?: Map<string, Record<string, unknown>>; profiles?: ConnectionProfile[]; books?: Map<string, LoreBook> } = {},
  ) {
    this.storage = options.storage ?? new Map();
    this.books = options.books ?? new Map();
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
    this.lore = {
      load: async (name) => structuredClone(this.books.get(name) ?? null),
      save: async (book) => {
        this.books.set(book.name, structuredClone(book));
      },
    };
    this.images = {
      available: () => this.imagesReady,
      generate: async (req) => {
        this.imageRequests.push(req);
        if (!this.imagesReady) throw new Error('No image generator');
        // A 1x1 PNG, different per request so tests can tell images apart.
        return `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==#${this.imageRequests.length}`;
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
        if (this.responder) return this.responder(req);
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

  getChat(): ChatMessage[] {
    return structuredClone(this.chatId ? (this.messages.get(this.chatId) ?? []) : []);
  }

  getNames(): { user: string; character: string } {
    return { ...this.names };
  }

  private list(): ChatMessage[] {
    if (!this.chatId) throw new Error('FakeHost: no chat open');
    let l = this.messages.get(this.chatId);
    if (!l) this.messages.set(this.chatId, (l = []));
    return l;
  }

  /** Messages sent from the UI as the player (tests answer them). */
  readonly sentAsPlayer: string[] = [];

  async sendAsPlayer(text: string): Promise<void> {
    this.sentAsPlayer.push(text);
    this.send(text);
  }

  /** The player sends a message (no event; the reply's message-received drives the tracker, as in ST). */
  send(text: string): number {
    const l = this.list();
    l.push({ id: l.length, isUser: true, isSystem: false, name: this.names.user, text });
    return l.length - 1;
  }

  /** A reply arrives: append it and fire message-received(id). */
  receive(text: string, name = this.names.character): number {
    const l = this.list();
    l.push({ id: l.length, isUser: false, isSystem: false, name, text });
    this.emit('message-received', l.length - 1, 'normal');
    return l.length - 1;
  }

  /** Swipe message `id` to another text and fire message-swiped(id). An empty text means "generating". */
  swipe(id: number, text: string): void {
    const m = this.list()[id];
    if (!m) throw new Error(`FakeHost: no message ${id}`);
    m.text = text;
    this.emit('message-swiped', id);
  }

  /**
   * Swipe the last reply to a new, not yet generated swipe the way SillyTavern does: the message keeps its old
   * text while the swipe generates, and the generate interceptor runs with type "swipe".
   */
  async regenerate(id: number): Promise<void> {
    if (!this.list()[id]) throw new Error(`FakeHost: no message ${id}`);
    this.emit('message-swiped', id);
    await this.interceptor?.([], 8192, () => {}, 'swipe');
  }

  /** The swiped-in reply finished generating. */
  finishSwipe(id: number, text: string): void {
    const m = this.list()[id];
    if (!m) throw new Error(`FakeHost: no message ${id}`);
    m.text = text;
    this.emit('message-received', id, 'swipe');
  }

  edit(id: number, text: string): void {
    const m = this.list()[id];
    if (!m) throw new Error(`FakeHost: no message ${id}`);
    m.text = text;
    this.emit('message-edited', id);
  }

  /** Delete message `id` and everything after it; fires message-deleted(new length) like ST. */
  deleteFrom(id: number): void {
    const l = this.list();
    l.splice(id);
    this.emit('message-deleted', l.length);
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
    this.messages.set(toId, structuredClone(this.messages.get(fromId) ?? []));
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

  messageElement(id: number): HTMLElement | null {
    return this.messageEls.get(id) ?? null;
  }

  registerCommand(name: string, help: string, run: (args: string) => Promise<string> | string): void {
    this.commands.set(name, { help, run });
  }

  canStartChat(): boolean {
    return true;
  }

  async newChat(): Promise<string | null> {
    const id = `chat-new-${++this.chatSeq}`;
    this.messages.set(id, [{ id: 0, isUser: false, isSystem: false, name: this.names.character, text: 'A greeting from the character card.' }]);
    this.openChat(id);
    return id;
  }

  async appendMessage(text: string): Promise<number> {
    const l = this.list();
    l.push({ id: l.length, isUser: false, isSystem: false, name: this.names.character, text });
    this.emit('message-rendered', l.length - 1);
    return l.length - 1;
  }

  async narrate(instruction: string): Promise<string> {
    return this.model.complete({ prompt: instruction, maxTokens: 600 });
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
