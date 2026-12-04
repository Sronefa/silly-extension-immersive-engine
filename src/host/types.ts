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

export type HostEvent =
  | 'chat-changed'
  | 'message-received'
  | 'message-swiped'
  | 'message-edited'
  | 'message-deleted'
  | 'generation-ended'
  | 'generation-started'
  /** A message was (re)drawn in the chat: `(messageId)`. */
  | 'message-rendered'
  /** Older messages were drawn at the top of the chat. */
  | 'more-messages-loaded';

/** One entry of a native lorebook (SillyTavern World Info), as the lorebook agent sees it. */
export interface LoreEntry {
  uid: number;
  /** Primary keywords. */
  key: string[];
  /** Entry title in the World Info editor. */
  comment: string;
  content: string;
  disable: boolean;
}

export interface LoreBook {
  name: string;
  entries: LoreEntry[];
}

/** Native lorebooks. The agent only ever passes names of books in its own per-chat container. */
export interface LorePort {
  /** The book, or null when it does not exist. */
  load(name: string): Promise<LoreBook | null>;
  /** Create or overwrite the book. */
  save(book: LoreBook): Promise<void>;
}

/** One image to generate. Sizes are hints; the host's own image settings may override them. */
export interface ImageRequest {
  prompt: string;
  negative?: string;
  width?: number;
  height?: number;
}

/** The host's image generation (SillyTavern's Image Generation extension and its many backends). */
export interface ImagePort {
  /** True when an image generator looks set up. Generating may still fail; the copy-prompt route always works. */
  available(): boolean;
  /** Generate one image; resolves to a URL or a data URL. Rejects when nothing came back. */
  generate(req: ImageRequest): Promise<string>;
}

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
  /** Container for the settings drawer in the host's Extensions tab, or null when the host has none. */
  settingsRoot?(): HTMLElement | null;
  readonly lore: LorePort;
  /** The drawn message block of message `id` in the chat, or null (not drawn, or no DOM). */
  messageElement(id: number): HTMLElement | null;
  /** Register a slash command (e.g. "iee-lore"); `run` gets the text after the command and returns a reply. */
  registerCommand(name: string, help: string, run: (args: string) => Promise<string> | string): void;
  readonly images: ImagePort;
  /** True when a new chat can be started (a character or group is open). */
  canStartChat(): boolean;
  /** Start a new chat with the open character; resolves with the new chat id once it is open. */
  newChat(): Promise<string | null>;
  /** Add a story message from the character (the opening scene) to the open chat; resolves with its id. */
  appendMessage(text: string): Promise<number>;
  /**
   * A narration from the main model with the character card, the chat and the extension prompts (a quiet
   * generation that is not added to the chat).
   */
  narrate(instruction: string): Promise<string>;
  /** Send a message as the player, as if typed and sent (the reply follows as usual). */
  sendAsPlayer(text: string): Promise<void>;
}
