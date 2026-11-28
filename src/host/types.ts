import type { ModelPort } from '../ai/ports';
import type { BulkPort, HeaderPort } from '../core/ports';

export type HostKind = 'sillytavern' | 'tauritavern' | 'fake';

/** Where an extension prompt is inserted. Mirrors SillyTavern's extension_prompt_types. */
export type PromptPosition = 'in-prompt' | 'in-chat' | 'before-prompt';

export interface ExtensionPromptOptions {
  position?: PromptPosition;
  /** Messages from the end, for `in-chat`. */
  depth?: number;
  /** Let World Info scan this text. */
  scan?: boolean;
  role?: 'system' | 'user' | 'assistant';
}

/** Interceptor signature SillyTavern calls before every generation (manifest `generate_interceptor`). */
export type GenerateInterceptor = (chat: unknown[], contextSize: number, abort: (immediately?: boolean) => void, type: string) => void | Promise<void>;

/** One chat message, as the engine needs it. `id` is the message's index in the chat. */
export interface ChatMessage {
  id: number;
  isUser: boolean;
  /** System or hidden messages the tracker skips. */
  isSystem: boolean;
  name: string;
  text: string;
}

export type HostEvent = 'chat-changed' | 'message-received' | 'message-swiped' | 'message-edited' | 'message-deleted' | 'generation-ended';

/**
 * Everything the extension needs from the host app. `src/host` is the only place that imports
 * SillyTavern; the rest of the code talks to this interface, and tests use `FakeHost`.
 */
export interface HostAdapter {
  readonly kind: HostKind;
  /** Current chat id, or null when no chat is open (welcome screen). */
  getChatId(): string | null;
  /** The open chat's messages (empty with no chat). */
  getChat(): ChatMessage[];
  /** Persona (player) name and the character's name in the open chat. */
  getNames(): { user: string; character: string };
  /** Per-chat header in chat metadata. Always targets the chat that is open right now. */
  readonly header: HeaderPort;
  readonly bulk: BulkPort;
  readonly model: ModelPort;
  readSettings(): unknown;
  writeSettings(settings: unknown): void;
  /** Subscribe to a host event; returns an unsubscribe function. */
  on(event: HostEvent, handler: (...args: unknown[]) => void): () => void;
  /** Resolves once the host app has finished starting. */
  ready(): Promise<void>;
  setExtensionPrompt(key: string, text: string, options?: ExtensionPromptOptions): void;
  setInterceptor(fn: GenerateInterceptor): void;
  /** Container element the UI renders into (created once, outside the host's own markup). */
  uiRoot(): HTMLElement;
}
