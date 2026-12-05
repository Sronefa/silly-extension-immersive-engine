import type { CompletionRequest, ConnectionProfile, ModelPort } from '../ai/ports';
import type { BulkPort, HeaderPort } from '../core/ports';
import { StContent, WI_ENTRY_DEFAULTS, type StContentContext } from './stContent';
import type { ChatMessage, ExtensionPromptOptions, GenerateInterceptor, HostAdapter, HostEvent, HostKind, ImagePort, ImageRequest, LoreBook, LoreEntry, LorePort } from './types';

export const MODULE = 'immersive_engine';
export const INTERCEPTOR_NAME = 'immersiveEngineInterceptor';
const ROOT_ID = 'iee-root';
const SETTINGS_ID = 'iee-settings';

/* Minimal typing of the parts of SillyTavern.getContext() we use. Everything is optional on purpose:
   TauriTavern tracks an older ST frontend and some fields may be missing. */
interface StEventSource {
  on(event: string, handler: (...args: unknown[]) => void): void;
  removeListener(event: string, handler: (...args: unknown[]) => void): void;
}
interface StContext {
  chatMetadata?: Record<string, unknown>;
  chat?: { name?: string; is_user?: boolean; is_system?: boolean; mes?: string; extra?: Record<string, unknown> & { type?: string } }[];
  characterId?: string | number;
  groupId?: string | null;
  addOneMessage?: (message: unknown, options?: Record<string, unknown>) => void;
  saveChat?: () => Promise<void>;
  generateQuietPrompt?: (args: { quietPrompt: string; skipWIAN?: boolean; responseLength?: number }) => Promise<string>;
  executeSlashCommandsWithOptions?: (text: string, options?: Record<string, unknown>) => Promise<{ pipe?: string; isError?: boolean; errorMessage?: string }>;
  name1?: string;
  name2?: string;
  getCurrentChatId?: () => string | undefined;
  chatId?: string;
  saveMetadata?: () => Promise<void>;
  loadWorldInfo?: (name: string) => Promise<{ entries?: Record<string, Record<string, unknown>> } | null | undefined>;
  saveWorldInfo?: (name: string, data: unknown, immediately?: boolean) => Promise<void>;
  updateWorldInfoList?: () => Promise<void>;
  registerSlashCommand?: (command: string, callback: (args: unknown, value: string) => unknown, aliases: string[], helpString: string) => void;
  extensionSettings: Record<string, unknown> & { connectionManager?: { profiles?: ConnectionProfile[] } };
  saveSettingsDebounced: () => void;
  eventSource: StEventSource;
  eventTypes?: Record<string, string>;
  event_types?: Record<string, string>;
  setExtensionPrompt?: (key: string, value: string, position: number, depth: number, scan?: boolean, role?: number) => void;
  generateRaw?: (args: { prompt: string; systemPrompt?: string; responseLength?: number; jsonSchema?: unknown }) => Promise<string>;
  ConnectionManagerRequestService?: {
    sendRequest(
      profileId: string,
      prompt: string | { role: string; content: string }[],
      maxTokens: number,
      custom?: Record<string, unknown>,
      overridePayload?: Record<string, unknown>,
    ): Promise<unknown>;
  };
}
interface StGlobal {
  getContext(): StContext;
  libs?: { localforage?: LocalForageLike };
}
interface LocalForageLike {
  createInstance(options: { name: string; storeName?: string }): LocalForageLike;
  getItem(key: string): Promise<unknown>;
  setItem(key: string, value: unknown): Promise<unknown>;
  removeItem(key: string): Promise<void>;
}

declare global {
   
  var SillyTavern: StGlobal | undefined;
}

const POSITION = { 'in-prompt': 0, 'in-chat': 1, 'before-prompt': 2 } as const;
const ROLE = { system: 0, user: 1, assistant: 2 } as const;

const EVENT_MAP: Record<HostEvent, string[]> = {
  'chat-changed': ['CHAT_CHANGED'],
  'message-received': ['MESSAGE_RECEIVED'],
  'message-swiped': ['MESSAGE_SWIPED'],
  'message-edited': ['MESSAGE_EDITED'],
  'message-deleted': ['MESSAGE_DELETED'],
  'generation-ended': ['GENERATION_ENDED', 'GENERATION_STOPPED'],
  'generation-started': ['GENERATION_STARTED'],
  'stream-token': ['STREAM_TOKEN_RECEIVED'],
  'message-rendered': ['CHARACTER_MESSAGE_RENDERED', 'USER_MESSAGE_RENDERED', 'MESSAGE_UPDATED'],
  'more-messages-loaded': ['MORE_MESSAGES_LOADED'],
};


export function isSillyTavernAvailable(): boolean {
  return typeof globalThis.SillyTavern?.getContext === 'function';
}

export function detectHostKind(): HostKind {
  const w = globalThis as { __TAURI__?: unknown; __TAURI_INTERNALS__?: unknown };
  return w.__TAURI__ !== undefined || w.__TAURI_INTERNALS__ !== undefined ? 'tauritavern' : 'sillytavern';
}

export class SillyTavernHost implements HostAdapter {
  readonly kind = detectHostKind();
  readonly header: HeaderPort;
  readonly bulk: BulkPort;
  readonly model: ModelPort;
  readonly lore: LorePort;
  readonly images: ImagePort;
  readonly content: StContent;
  /** Raw World Info entries last loaded, so fields the engine does not use survive a save. */
  private readonly rawBooks = new Map<string, Record<string, Record<string, unknown>>>();

  constructor(private readonly st: StGlobal = globalThis.SillyTavern as StGlobal) {
    if (!st) throw new Error('SillyTavern global not found');
    this.header = {
      read: () => this.ctx().chatMetadata?.[MODULE],
      write: async (value) => {
        const ctx = this.ctx();
        if (!ctx.chatMetadata) return;
        ctx.chatMetadata[MODULE] = value;
        await ctx.saveMetadata?.();
      },
    };
    this.bulk = createBulk(st);
    this.model = {
      listProfiles: () => this.ctx().extensionSettings.connectionManager?.profiles?.map((p) => ({ id: p.id, name: p.name, api: p.api, model: p.model })) ?? [],
      complete: (req) => this.complete(req),
    };
    this.lore = { load: (name) => this.loadBook(name), save: (book) => this.saveBook(book) };
    this.content = new StContent(() => this.ctx() as unknown as StContentContext);
    this.images = {
      available: () => {
        const sd = this.ctx().extensionSettings.sd as { source?: string } | undefined;
        // 'extras' is SillyTavern's default source and the old, mostly retired Extras server: treat it as not set up.
        return !!sd?.source && sd.source !== 'extras' && typeof this.ctx().executeSlashCommandsWithOptions === 'function';
      },
      generate: (req) => this.generateImage(req),
    };
  }

  /** Through the Image Generation extension's /sd command (quiet: not posted to the chat, not in a gallery). */
  private async generateImage(req: ImageRequest): Promise<string> {
    const run = this.ctx().executeSlashCommandsWithOptions;
    if (!run) throw new Error('This SillyTavern version cannot run slash commands');
    const clean = (t: string) => t.replace(/[|]/g, '/').replace(/\{\{|\}\}/g, '').replace(/\s+/g, ' ').trim();
    const args = ['quiet=true', 'gallery=false'];
    if (req.negative) args.push(`negative="${clean(req.negative).replace(/"/g, "'")}"`);
    if (req.width) args.push(`width=${Math.round(req.width)}`);
    if (req.height) args.push(`height=${Math.round(req.height)}`);
    const result = await run(`/sd ${args.join(' ')} ${clean(req.prompt)}`, { handleParserErrors: true, handleExecutionErrors: true });
    const url = String(result?.pipe ?? '').trim();
    if (!url || result?.isError) throw new Error(result?.errorMessage || 'Image generation returned nothing. Check the Image Generation settings, or copy the prompt instead.');
    return url;
  }

  /** Through the TTS extension's /speak command (quiet when TTS is off or has no voice for them). */
  async speak(voice: string, text: string): Promise<void> {
    const run = this.ctx().executeSlashCommandsWithOptions;
    if (!run) return;
    const clean = (t: string) => t.replace(/[|"]/g, ' ').replace(/\{\{|\}\}/g, '').replace(/\s+/g, ' ').trim();
    await run(`/speak voice="${clean(voice)}" ${clean(text)}`, { handleParserErrors: true, handleExecutionErrors: true });
  }

  canStartChat(): boolean {
    const ctx = this.ctx();
    return (ctx.characterId !== undefined && ctx.characterId !== null) || !!ctx.groupId;
  }

  async newChat(): Promise<string | null> {
    const run = this.ctx().executeSlashCommandsWithOptions;
    if (!run) throw new Error('This SillyTavern version cannot start a chat from an extension');
    const before = this.getChatId();
    await run('/newchat', { handleParserErrors: true, handleExecutionErrors: true });
    for (let i = 0; i < 100; i++) {
      const id = this.getChatId();
      if (id && id !== before) return id;
      await new Promise((r) => setTimeout(r, 100));
    }
    return this.getChatId();
  }

  async appendMessage(text: string): Promise<number> {
    const ctx = this.ctx();
    if (!ctx.chat) throw new Error('No chat open');
    const now = new Date();
    const sendDate = now.toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    const extra = { api: 'manual', model: 'Immersive Engine', gen_id: now.getTime() };
    const message = {
      name: String(ctx.name2 ?? ''),
      is_user: false,
      is_system: false,
      send_date: sendDate,
      mes: text,
      extra,
      swipe_id: 0,
      swipes: [text],
      swipe_info: [{ send_date: sendDate, gen_started: null, gen_finished: null, extra }],
    };
    ctx.chat.push(message);
    const id = ctx.chat.length - 1;
    const types = ctx.eventTypes ?? ctx.event_types ?? {};
    ctx.addOneMessage?.(message);
    if (types.CHARACTER_MESSAGE_RENDERED) await (ctx.eventSource as unknown as { emit(e: string, ...a: unknown[]): Promise<void> }).emit(types.CHARACTER_MESSAGE_RENDERED, id, 'extension');
    await ctx.saveChat?.();
    return id;
  }

  async narrate(instruction: string): Promise<string> {
    const ctx = this.ctx();
    if (ctx.generateQuietPrompt) return String(await ctx.generateQuietPrompt({ quietPrompt: instruction }));
    if (ctx.generateRaw) return String(await ctx.generateRaw({ prompt: instruction }));
    throw new Error('This SillyTavern version cannot generate text for extensions');
  }

  private async loadBook(name: string): Promise<LoreBook | null> {
    const ctx = this.ctx();
    if (!ctx.loadWorldInfo) return null;
    let data;
    try {
      data = await ctx.loadWorldInfo(name);
    } catch {
      return null;
    }
    if (!data || typeof data !== 'object' || !data.entries) return null;
    const raw = structuredClone(data.entries);
    this.rawBooks.set(name, raw);
    const entries: LoreEntry[] = Object.values(raw).map((e) => ({
      uid: Number(e.uid),
      key: Array.isArray(e.key) ? e.key.map(String) : [],
      comment: String(e.comment ?? ''),
      content: String(e.content ?? ''),
      disable: e.disable === true,
    }));
    return { name, entries };
  }

  private async saveBook(book: LoreBook): Promise<void> {
    const ctx = this.ctx();
    if (!ctx.saveWorldInfo) throw new Error('This SillyTavern version cannot save lorebooks');
    const raw = this.rawBooks.get(book.name) ?? {};
    const entries: Record<string, Record<string, unknown>> = {};
    book.entries.forEach((e, i) => {
      entries[String(e.uid)] = { ...WI_ENTRY_DEFAULTS, ...raw[String(e.uid)], uid: e.uid, key: e.key, comment: e.comment, content: e.content, disable: e.disable, displayIndex: i };
    });
    const isNew = !this.rawBooks.has(book.name);
    await ctx.saveWorldInfo(book.name, { entries }, true);
    this.rawBooks.set(book.name, structuredClone(entries));
    if (isNew) await ctx.updateWorldInfoList?.();
  }

  async sendAsPlayer(text: string): Promise<void> {
    const area = document.querySelector<HTMLTextAreaElement>('#send_textarea');
    const button = document.querySelector<HTMLElement>('#send_but');
    if (!area || !button) throw new Error('No send box');
    // While SillyTavern is still writing (a beat, a side call), a click on Send is ignored: wait for it to finish.
    for (let waited = 0; document.body.dataset.generating === 'true' && waited < 60_000; waited += 250) await new Promise((r) => setTimeout(r, 250));
    area.value = text;
    area.dispatchEvent(new Event('input', { bubbles: true }));
    button.click();
  }

  messageElement(id: number): HTMLElement | null {
    return document.querySelector<HTMLElement>(`#chat .mes[mesid="${id}"]`);
  }

  registerCommand(name: string, help: string, run: (args: string) => Promise<string> | string): void {
    const ctx = this.ctx();
    try {
      ctx.registerSlashCommand?.(name, async (_args, value) => run(String(value ?? '')), [], help);
    } catch (error) {
      console.warn('[Immersive Engine] could not register /' + name, error);
    }
  }

  /** Always fetch a fresh context: SillyTavern swaps chatMetadata objects on every chat load. */
  private ctx(): StContext {
    return this.st.getContext();
  }

  getChatId(): string | null {
    const ctx = this.ctx();
    const id = ctx.getCurrentChatId?.() ?? ctx.chatId;
    return id ? String(id) : null;
  }

  getChat(): ChatMessage[] {
    const chat = this.ctx().chat ?? [];
    return chat.map((m, id) => ({
      id,
      isUser: m.is_user === true,
      // Narrator and other system notes (e.g. /sys) are not story turns the tracker reads.
      isSystem: m.is_system === true || m.extra?.type === 'narrator' || m.extra?.type === 'comment',
      name: String(m.name ?? ''),
      text: String(m.mes ?? ''),
    }));
  }

  getNames(): { user: string; character: string } {
    const ctx = this.ctx();
    return { user: String(ctx.name1 ?? ''), character: String(ctx.name2 ?? '') };
  }

  readSettings(): unknown {
    return this.ctx().extensionSettings[MODULE];
  }

  writeSettings(settings: unknown): void {
    const ctx = this.ctx();
    ctx.extensionSettings[MODULE] = settings;
    ctx.saveSettingsDebounced();
  }

  on(event: HostEvent, handler: (...args: unknown[]) => void): () => void {
    const ctx = this.ctx();
    const types = ctx.eventTypes ?? ctx.event_types ?? {};
    const names = EVENT_MAP[event].map((e) => types[e]).filter((n): n is string => !!n);
    for (const name of names) ctx.eventSource.on(name, handler);
    return () => {
      for (const name of names) ctx.eventSource.removeListener(name, handler);
    };
  }

  ready(): Promise<void> {
    const ctx = this.ctx();
    const types = ctx.eventTypes ?? ctx.event_types ?? {};
    const name = types.APP_READY;
    // APP_READY is an "auto-fire" event in ST: late listeners are called immediately.
    if (!name) return Promise.resolve();
    return new Promise((resolve) => ctx.eventSource.on(name, () => resolve()));
  }

  setExtensionPrompt(key: string, text: string, options: ExtensionPromptOptions = {}): void {
    this.ctx().setExtensionPrompt?.(
      `${MODULE}_${key}`,
      text,
      POSITION[options.position ?? 'in-chat'],
      options.depth ?? 0,
      options.scan ?? false,
      ROLE[options.role ?? 'system'],
    );
  }

  setInterceptor(fn: GenerateInterceptor): void {
    (globalThis as Record<string, unknown>)[INTERCEPTOR_NAME] = fn;
  }

  uiRoot(): HTMLElement {
    let root = document.getElementById(ROOT_ID);
    if (!root) {
      root = document.createElement('div');
      root.id = ROOT_ID;
      document.body.appendChild(root);
    }
    return root;
  }

  /** Our block in the Extensions tab (SillyTavern and TauriTavern both have these two columns). */
  settingsRoot(): HTMLElement | null {
    const existing = document.getElementById(SETTINGS_ID);
    if (existing) return existing;
    const column = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    if (!column) return null;
    const root = document.createElement('div');
    root.id = SETTINGS_ID;
    column.appendChild(root);
    return root;
  }

  private async complete(req: CompletionRequest): Promise<string> {
    const ctx = this.ctx();
    if (req.profileId && ctx.ConnectionManagerRequestService) {
      const messages = [...(req.system ? [{ role: 'system', content: req.system }] : []), { role: 'user', content: req.prompt }];
      const result = await ctx.ConnectionManagerRequestService.sendRequest(
        req.profileId,
        messages,
        req.maxTokens,
        { stream: false, signal: req.signal, extractData: true, includePreset: true },
        req.jsonSchema ? { json_schema: req.jsonSchema } : {},
      );
      return typeof result === 'string' ? result : String((result as { content?: unknown })?.content ?? '');
    }
    if (!ctx.generateRaw) throw new Error('This SillyTavern version has no generateRaw');
    const result = await ctx.generateRaw({ prompt: req.prompt, systemPrompt: req.system, responseLength: req.maxTokens, jsonSchema: req.jsonSchema });
    return typeof result === 'string' ? result : JSON.stringify(result);
  }
}

function createBulk(st: StGlobal): BulkPort {
  const lf = st.libs?.localforage;
  if (lf) {
    const store = lf.createInstance({ name: 'ImmersiveEngine', storeName: 'worlds' });
    return {
      get: (key) => store.getItem(key),
      set: async (key, value) => {
        await store.setItem(key, value);
      },
      remove: (key) => store.removeItem(key),
    };
  }
  // Last resort for hosts without localforage: an in-memory store (data does not survive a reload).
  console.warn('[Immersive Engine] localforage not found; world data will not persist.');
  const mem = new Map<string, unknown>();
  return {
    get: async (key) => mem.get(key),
    set: async (key, value) => {
      mem.set(key, structuredClone(value));
    },
    remove: async (key) => {
      mem.delete(key);
    },
  };
}
