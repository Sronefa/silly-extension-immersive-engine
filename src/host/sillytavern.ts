import type { CompletionRequest, ConnectionProfile, ModelPort } from '../ai/ports';
import type { BulkPort, HeaderPort } from '../core/ports';
import type { ChatMessage, ExtensionPromptOptions, GenerateInterceptor, HostAdapter, HostEvent, HostKind } from './types';

export const MODULE = 'immersive_engine';
export const INTERCEPTOR_NAME = 'immersiveEngineInterceptor';
const ROOT_ID = 'iee-root';

/* Minimal typing of the parts of SillyTavern.getContext() we use. Everything is optional on purpose:
   TauriTavern tracks an older ST frontend and some fields may be missing. */
interface StEventSource {
  on(event: string, handler: (...args: unknown[]) => void): void;
  removeListener(event: string, handler: (...args: unknown[]) => void): void;
}
interface StContext {
  chatMetadata?: Record<string, unknown>;
  chat?: { name?: string; is_user?: boolean; is_system?: boolean; mes?: string; extra?: { type?: string } }[];
  name1?: string;
  name2?: string;
  getCurrentChatId?: () => string | undefined;
  chatId?: string;
  saveMetadata?: () => Promise<void>;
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

const EVENT_MAP: Record<HostEvent, string> = {
  'chat-changed': 'CHAT_CHANGED',
  'message-received': 'MESSAGE_RECEIVED',
  'message-swiped': 'MESSAGE_SWIPED',
  'message-edited': 'MESSAGE_EDITED',
  'message-deleted': 'MESSAGE_DELETED',
  'generation-ended': 'GENERATION_ENDED',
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
    const name = types[EVENT_MAP[event]];
    if (!name) return () => {};
    ctx.eventSource.on(name, handler);
    return () => ctx.eventSource.removeListener(name, handler);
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
