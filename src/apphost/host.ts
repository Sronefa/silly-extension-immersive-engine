import { signal } from '@preact/signals';
import type { CompletionRequest, ModelPort } from '../ai/ports';
import { CONTENT_VERSION, narratorCard, NARRATOR_AVATAR, PERSONA_AVATAR, PERSONA_DESCRIPTION, PERSONA_NAME, WORLD_ENTRIES } from '../content/card';
import type { BulkPort, HeaderPort } from '../core/ports';
import type { ChatMessage, ContentPort, ExtensionPromptOptions, GenerateInterceptor, HostAdapter, HostEvent, ImagePort, LoreBook, LorePort } from '../host/types';
import { AiClient, DEFAULT_CONFIG } from './ai';
import type { AiConfig } from './ai';
import type { Bridge } from './bridge';
import { AppImages, DEFAULT_IMAGES } from './images';
import type { ImageConfig } from './images';
import { buildPromptReport, macros } from './prompt';
import type { BuiltPrompt, NarratorCard, Persona, PromptTemplates } from './prompt';
import type { KV } from './store';

/** One message as the app stores it: the engine's view plus the other versions (swipes) of a reply. */
export interface StoredMessage extends ChatMessage {
  /** Every version of this reply; `swipe` is the one shown. */
  swipes?: string[];
  swipe?: number;
  /** When it was written (ms). */
  at: number;
}

export interface StoredChat {
  id: string;
  title: string;
  created: number;
  updated: number;
  messages: StoredMessage[];
  /** Chat metadata (the engine's header lives under "immersive_engine"). */
  meta: Record<string, unknown>;
}

export interface ChatSummary {
  id: string;
  title: string;
  created: number;
  updated: number;
  messages: number;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'warning';
}

const HEADER_KEY = 'immersive_engine';
const LOG = '[Immersive Engine app]';

/** The narrator the app ships: the engine's own Chronicler card. */
export function builtinNarrator(): NarratorCard {
  const d = narratorCard().json.data as Record<string, string>;
  return {
    name: d.name ?? 'The Chronicler',
    description: d.description ?? '',
    personality: d.personality ?? '',
    scenario: d.scenario ?? '',
    firstMessage: d.first_mes ?? '',
    example: d.mes_example ?? '',
    systemPrompt: d.system_prompt ?? '',
    postHistory: d.post_history_instructions ?? '',
    lore: WORLD_ENTRIES.map((e) => ({ keys: e.keys, content: e.content, constant: !!e.constant, order: e.order })),
  };
}

const newId = () => `${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}`;
const strip = (m: StoredMessage): ChatMessage => ({ id: m.id, isUser: m.isUser, isSystem: m.isSystem, name: m.name, text: m.text });

/**
 * The standalone app as the engine's host. It does what SillyTavern did for the extension: keeps chats, settings and
 * lorebooks, builds the prompt, talks to the AI providers and runs the generate cycle with the engine's interceptor.
 */
export class AppHost implements HostAdapter {
  readonly kind = 'app' as const;
  readonly header: HeaderPort;
  readonly bulk: BulkPort;
  readonly model: ModelPort;
  readonly lore: LorePort;
  readonly images: ImagePort;
  readonly content: ContentPort;
  readonly ai: AiClient;

  /** UI state. */
  readonly chat = signal<StoredChat | null>(null);
  readonly chats = signal<ChatSummary[]>([]);
  readonly generating = signal(false);
  /** The reply being written (streamed), and the message it will replace on a regenerate. */
  readonly streaming = signal<{ text: string; replaces: number | null } | null>(null);
  readonly toasts = signal<Toast[]>([]);
  readonly aiConfig = signal<AiConfig>(DEFAULT_CONFIG);
  readonly imageConfig = signal<ImageConfig>(DEFAULT_IMAGES);
  readonly persona = signal<Persona>({ name: PERSONA_NAME, description: PERSONA_DESCRIPTION });
  /** The expert editor's prompt changes. */
  readonly templates = signal<PromptTemplates>({});
  /** The last prompt sent, for Backstage. */
  readonly lastPrompt = signal<(BuiltPrompt & { kind: 'reply' | 'regenerate' | 'narration'; at: number }) | null>(null);

  readonly card: NarratorCard = builtinNarrator();
  readonly prompts = new Map<string, { text: string; options: ExtensionPromptOptions }>();
  readonly commands = new Map<string, { help: string; run: (args: string) => Promise<string> | string }>();

  private settings: unknown;
  private interceptor: GenerateInterceptor | undefined;
  private readonly handlers = new Map<HostEvent, Set<(...args: unknown[]) => void>>();
  private root: HTMLElement | undefined;
  private settingsEl: HTMLElement | undefined;
  private abort: AbortController | null = null;
  private toastSeq = 0;
  /** A story opened only because there was none yet (see newChat). */
  private freshChat: string | null = null;
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    readonly bridge: Bridge,
    readonly store: KV,
    readonly bulkStore: KV,
  ) {
    const bulk = bulkStore;
    this.ai = new AiClient(bridge, DEFAULT_CONFIG);
    this.header = {
      read: () => structuredClone(this.chat.value?.meta[HEADER_KEY]),
      write: async (value) => {
        const c = this.chat.value;
        if (!c) return;
        c.meta[HEADER_KEY] = structuredClone(value);
        await this.saveChat(c);
      },
    };
    this.bulk = { get: (k) => bulk.get(k), set: (k, v) => bulk.set(k, v), remove: (k) => bulk.remove(k) };
    this.model = {
      listProfiles: () => this.ai.profiles(),
      complete: (req: CompletionRequest) =>
        this.ai.generate(
          req.profileId,
          [...(req.system ? [{ role: 'system' as const, content: req.system }] : []), { role: 'user' as const, content: req.prompt }],
          { maxTokens: req.maxTokens, jsonSchema: req.jsonSchema ? { name: req.jsonSchema.name, value: req.jsonSchema.value } : undefined },
          undefined,
          req.signal,
        ),
    };
    this.lore = {
      load: async (name) => ((await store.get(`lore:${name}`)) as LoreBook | undefined) ?? null,
      save: async (book) => store.set(`lore:${book.name}`, book),
    };
    this.images = new AppImages(bridge, () => this.imageConfig.value);
    this.content = this.makeContent();
  }

  /** Open the stores and load what the engine reads synchronously (settings, AI setup, persona, chat list). */
  static async create(bridge: Bridge, stores: { app: KV; bulk: KV }): Promise<AppHost> {
    const host = new AppHost(bridge, stores.app, stores.bulk);
    host.settings = await stores.app.get('engine-settings');
    const config = (await stores.app.get('ai-config')) as Partial<AiConfig> | undefined;
    host.setAiConfig({ ...DEFAULT_CONFIG, ...config }, false);
    const persona = (await stores.app.get('persona')) as Persona | undefined;
    if (persona) host.persona.value = persona;
    host.chats.value = ((await stores.app.get('chats')) as ChatSummary[] | undefined) ?? [];
    host.imageConfig.value = { ...DEFAULT_IMAGES, ...((await stores.app.get('image-config')) as Partial<ImageConfig> | undefined) };
    host.templates.value = ((await stores.app.get('prompt-templates')) as PromptTemplates | undefined) ?? {};
    return host;
  }

  // ---------- AI setup ----------

  setAiConfig(config: AiConfig, save = true): void {
    this.aiConfig.value = config;
    this.ai.config = config;
    if (save) void this.store.set('ai-config', config);
  }

  setImageConfig(c: ImageConfig): void {
    this.imageConfig.value = c;
    void this.store.set('image-config', c);
  }

  setTemplates(t: PromptTemplates): void {
    this.templates.value = t;
    void this.store.set('prompt-templates', t);
  }

  /** Build the story prompt from the chat (up to `upTo`, exclusive) and remember it for Backstage. */
  private prompt(kind: 'reply' | 'regenerate' | 'narration', chat: ChatMessage[], instruction?: string) {
    const built = buildPromptReport({ card: this.card, persona: this.persona.value, chat, extensions: this.prompts, budget: this.aiConfig.value.context, instruction, templates: this.templates.value });
    this.lastPrompt.value = { ...built, kind, at: Date.now() };
    return built.turns;
  }

  /** The prompt the next reply would get, as it stands (Backstage preview). */
  previewPrompt(): BuiltPrompt {
    return buildPromptReport({ card: this.card, persona: this.persona.value, chat: this.getChat(), extensions: this.prompts, budget: this.aiConfig.value.context, templates: this.templates.value });
  }

  /** True once a story model is picked. */
  isSetUp(): boolean {
    return !!this.aiConfig.value.story && this.ai.profiles().some((p) => p.id === this.aiConfig.value.story);
  }

  // ---------- HostAdapter ----------

  getChatId(): string | null {
    return this.chat.value?.id ?? null;
  }

  getChat(): ChatMessage[] {
    return (this.chat.value?.messages ?? []).map(strip);
  }

  getNames(): { user: string; character: string } {
    return { user: this.persona.value.name, character: this.card.name };
  }

  readSettings(): unknown {
    return structuredClone(this.settings);
  }

  writeSettings(settings: unknown): void {
    this.settings = structuredClone(settings);
    void this.store.set('engine-settings', this.settings);
  }

  on(event: HostEvent, handler: (...args: unknown[]) => void): () => void {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(handler);
    return () => set.delete(handler);
  }

  emit(event: HostEvent, ...args: unknown[]): void {
    for (const h of [...(this.handlers.get(event) ?? [])]) {
      try {
        h(...args);
      } catch (error) {
        console.error(LOG, `handler for ${event} failed`, error);
      }
    }
  }

  ready(): Promise<void> {
    return Promise.resolve();
  }

  setExtensionPrompt(key: string, text: string, options: ExtensionPromptOptions = {}): void {
    if (text.trim()) this.prompts.set(key, { text, options });
    else this.prompts.delete(key);
  }

  setInterceptor(fn: GenerateInterceptor): void {
    this.interceptor = fn;
  }

  uiRoot(): HTMLElement {
    if (!this.root) {
      this.root = document.getElementById('iee-root') ?? document.createElement('div');
      this.root.id = 'iee-root';
      if (!this.root.isConnected) document.body.appendChild(this.root);
    }
    return this.root;
  }

  /** The engine's settings panel renders here; the app's settings screen shows it. */
  settingsRoot(): HTMLElement {
    if (!this.settingsEl) {
      this.settingsEl = document.createElement('div');
      this.settingsEl.id = 'iee-engine-settings';
    }
    return this.settingsEl;
  }

  messageElement(id: number): HTMLElement | null {
    return typeof document === 'undefined' ? null : document.querySelector<HTMLElement>(`#chat .mes[mesid="${id}"]`);
  }

  registerCommand(name: string, help: string, run: (args: string) => Promise<string> | string): void {
    this.commands.set(name, { help, run });
  }

  canStartChat(): boolean {
    return true;
  }

  async newChat(): Promise<string | null> {
    // The title screen opens the narrator first (which makes the first story when there is none) and then asks for
    // a new one: that untouched first story is the new one.
    const fresh = this.freshChat;
    this.freshChat = null;
    if (fresh && this.chat.value?.id === fresh && this.chat.value.messages.length <= 1) return fresh;
    const now = Date.now();
    const names = { user: this.persona.value.name, char: this.card.name };
    const chat: StoredChat = {
      id: newId(),
      title: `Story of ${new Date(now).toLocaleDateString()}`,
      created: now,
      updated: now,
      messages: this.card.firstMessage ? [{ id: 0, isUser: false, isSystem: false, name: this.card.name, text: macros(this.card.firstMessage, names), at: now }] : [],
      meta: {},
    };
    await this.saveChat(chat);
    this.open(chat);
    return chat.id;
  }

  async appendMessage(text: string): Promise<number> {
    const c = this.need();
    const id = c.messages.length;
    c.messages.push({ id, isUser: false, isSystem: false, name: this.card.name, text, at: Date.now() });
    this.touch(c);
    const saved = this.saveChat(c);
    this.emit('message-rendered', id);
    await saved;
    return id;
  }

  async narrate(instruction: string): Promise<string> {
    await this.interceptor?.([], this.aiConfig.value.context, () => undefined, 'quiet');
    const turns = this.prompt('narration', this.getChat(), instruction);
    return this.ai.generate(undefined, turns, { maxTokens: this.aiConfig.value.reply });
  }

  async sendAsPlayer(text: string): Promise<void> {
    // Wait for a reply that is still being written (a click on Send is ignored while it is in ST too).
    for (let waited = 0; this.generating.value && waited < 120_000; waited += 200) await new Promise((r) => setTimeout(r, 200));
    const c = this.need();
    if (text.trim()) {
      c.messages.push({ id: c.messages.length, isUser: true, isSystem: false, name: this.persona.value.name, text, at: Date.now() });
      this.touch(c);
      await this.saveChat(c);
      this.emit('message-rendered', c.messages.length - 1);
    }
    await this.generate('normal');
  }

  // ---------- chats ----------

  private need(): StoredChat {
    const c = this.chat.value;
    if (!c) throw new Error('No story is open');
    return c;
  }

  private touch(c: StoredChat): void {
    c.updated = Date.now();
    this.chat.value = { ...c };
  }

  private open(chat: StoredChat | null): void {
    this.abort?.abort();
    this.chat.value = chat;
    this.emit('chat-changed', chat?.id ?? null);
  }

  /** Open a saved story (or none: back to the title screen). */
  async openChat(id: string | null): Promise<boolean> {
    if (!id) {
      this.open(null);
      return true;
    }
    const chat = (await this.store.get(`chat:${id}`)) as StoredChat | undefined;
    if (!chat) return false;
    this.open(chat);
    return true;
  }

  async deleteChat(id: string): Promise<void> {
    if (this.chat.value?.id === id) this.open(null);
    await this.store.remove(`chat:${id}`);
    this.chats.value = this.chats.value.filter((c) => c.id !== id);
    await this.store.set('chats', this.chats.value);
  }

  async renameChat(id: string, title: string): Promise<void> {
    const chat = this.chat.value?.id === id ? this.chat.value : ((await this.store.get(`chat:${id}`)) as StoredChat | undefined);
    if (!chat) return;
    chat.title = title.trim() || chat.title;
    if (this.chat.value?.id === id) this.chat.value = { ...chat };
    await this.saveChat(chat);
  }

  /** Writes run one after another, so a later state never lands under an earlier one. */
  saveChat(chat: StoredChat): Promise<void> {
    const copy = structuredClone(chat);
    this.saving = this.saving
      .catch(() => undefined)
      .then(async () => {
        await this.store.set(`chat:${copy.id}`, copy);
        const summary: ChatSummary = { id: copy.id, title: copy.title, created: copy.created, updated: copy.updated, messages: copy.messages.length };
        this.chats.value = [summary, ...this.chats.value.filter((c) => c.id !== copy.id)].sort((a, b) => b.updated - a.updated);
        await this.store.set('chats', this.chats.value);
      });
    return this.saving;
  }

  // ---------- the generate cycle ----------

  /** Stop the reply being written. */
  stop(): void {
    this.abort?.abort();
  }

  /**
   * Write the narrator's next reply: run the engine's interceptor, build the prompt, stream the answer and store it.
   * "swipe" writes another version of the last reply instead of a new message.
   */
  async generate(type: 'normal' | 'swipe'): Promise<void> {
    const c = this.need();
    if (this.generating.value) return;
    const target = type === 'swipe' ? c.messages.length - 1 : null;
    if (target !== null && (target < 0 || c.messages[target]!.isUser)) return;
    const abort = (this.abort = new AbortController());
    this.generating.value = true;
    this.streaming.value = { text: '', replaces: target };
    this.emit('generation-started', type);
    try {
      await this.interceptor?.([], this.aiConfig.value.context, () => abort.abort(), type);
      if (abort.signal.aborted) return;
      const history = this.getChat();
      if (target !== null) history.splice(target);
      const turns = this.prompt(target === null ? 'reply' : 'regenerate', history);
      let sofar = '';
      const text = (
        await this.ai.generate(
          undefined,
          turns,
          { maxTokens: this.aiConfig.value.reply },
          (d) => {
            sofar += d;
            this.streaming.value = { text: sofar, replaces: target };
            this.emit('stream-token', sofar);
          },
          abort.signal,
        )
      ).trim();
      if (this.chat.value?.id !== c.id || abort.signal.aborted) return;
      if (!text) throw new Error('The model sent back an empty reply.');
      const now = Date.now();
      let id: number;
      if (target !== null) {
        // A new object, so the screen sees the change.
        const m = c.messages[target]!;
        const swipes = [...(m.swipes ?? [m.text]), text];
        c.messages[target] = { ...m, swipes, swipe: swipes.length - 1, text, at: now };
        id = target;
      } else {
        id = c.messages.length;
        c.messages.push({ id, isUser: false, isSystem: false, name: this.card.name, text, at: now });
      }
      this.streaming.value = null;
      this.touch(c);
      // Tell the engine first (the state is in memory already), then wait for the write.
      const saved = this.saveChat(c);
      this.emit('message-received', id, type);
      this.emit('message-rendered', id);
      await saved;
    } catch (error) {
      if ((error as { name?: string }).name !== 'AbortError' && !abort.signal.aborted) {
        console.error(LOG, 'generation failed', error);
        this.notify(error instanceof Error ? error.message : String(error), 'warning');
      }
    } finally {
      if (this.abort === abort) this.abort = null;
      this.streaming.value = null;
      this.generating.value = false;
      this.emit('generation-ended');
    }
  }

  /** Another version of the last reply (the old ones stay as swipes). */
  async regenerate(): Promise<void> {
    const c = this.need();
    const last = c.messages.length - 1;
    if (last < 0 || c.messages[last]!.isUser || this.generating.value) return;
    this.emit('message-swiped', last);
    await this.generate('swipe');
  }

  /** Show another stored version of message `id` (dir -1 / +1). */
  async swipe(id: number, dir: -1 | 1): Promise<void> {
    const c = this.need();
    const m = c.messages[id];
    if (!m?.swipes || m.swipes.length < 2) return;
    const next = (m.swipe ?? 0) + dir;
    if (next < 0 || next >= m.swipes.length) return;
    c.messages[id] = { ...m, swipe: next, text: m.swipes[next]! };
    this.touch(c);
    const saved = this.saveChat(c);
    this.emit('message-swiped', id);
    await saved;
  }

  async edit(id: number, text: string): Promise<void> {
    const c = this.need();
    const m = c.messages[id];
    if (!m) return;
    const swipes = m.swipes ? m.swipes.map((t, i) => (i === (m.swipe ?? 0) ? text : t)) : undefined;
    c.messages[id] = { ...m, text, ...(swipes ? { swipes } : {}) };
    this.touch(c);
    const saved = this.saveChat(c);
    this.emit('message-edited', id);
    await saved;
  }

  /** Delete message `id` and everything after it. */
  async deleteFrom(id: number): Promise<void> {
    const c = this.need();
    c.messages.splice(id);
    this.touch(c);
    const saved = this.saveChat(c);
    this.emit('message-deleted', c.messages.length);
    await saved;
  }

  /** Run a typed slash command ("/iee-lore ..."); resolves with its answer, or null when it is not a command. */
  async command(input: string): Promise<string | null> {
    const m = /^\/(\S+)\s*([\s\S]*)$/.exec(input.trim());
    if (!m) return null;
    const cmd = this.commands.get(m[1]!);
    if (!cmd) return `Unknown command /${m[1]}. Known: ${[...this.commands.keys()].map((k) => `/${k}`).join(', ') || 'none'}.`;
    return String(await cmd.run(m[2] ?? ''));
  }

  // ---------- notes to the player ----------

  notify(text: string, kind: Toast['kind'] = 'info'): void {
    const t = { id: ++this.toastSeq, text, kind };
    this.toasts.value = [...this.toasts.value, t];
    setTimeout(() => (this.toasts.value = this.toasts.value.filter((x) => x.id !== t.id)), kind === 'warning' ? 9000 : 4500);
  }

  // ---------- the engine's content (narrator, persona, world book): built into the app ----------

  private makeContent(): ContentPort {
    const savePersona = (p: Persona) => {
      this.persona.value = p;
      void this.store.set('persona', p);
    };
    return {
      findCard: (avatar) => (avatar === NARRATOR_AVATAR ? { avatar, version: CONTENT_VERSION } : null),
      importCard: async (_png, fileName) => fileName,
      hasLorebook: async () => true,
      saveLorebook: async () => undefined,
      personaName: (avatar) => (avatar === PERSONA_AVATAR ? this.persona.value.name : null),
      personaVersion: (avatar) => (avatar === PERSONA_AVATAR ? CONTENT_VERSION : 0),
      savePersona: async (p) => savePersona({ name: p.name, description: p.description }),
      renamePersona: async (_avatar, name) => savePersona({ ...this.persona.value, name }),
      personaActive: (avatar) => avatar === PERSONA_AVATAR,
      openCardAvatar: () => (this.chat.value ? NARRATOR_AVATAR : null),
      openCard: async (avatar) => {
        if (avatar !== NARRATOR_AVATAR) return false;
        const latest = this.chats.value[0];
        if (latest && (await this.openChat(latest.id))) return true;
        const id = await this.newChat();
        this.freshChat = id;
        return id !== null;
      },
      notify: (text, kind) => this.notify(text, kind),
    };
  }
}
