import type { ChatMessage, ExtensionPromptOptions } from '../host/types';
import type { ChatTurn } from './providers';

/** The story's narrator, in Character Card V2 terms (the app ships the engine's own narrator). */
export interface NarratorCard {
  name: string;
  description: string;
  personality: string;
  scenario: string;
  firstMessage: string;
  example: string;
  systemPrompt: string;
  postHistory: string;
  /** Keyword lore that comes with the card. */
  lore: { keys: string[]; content: string; constant?: boolean; order: number }[];
}

export interface Persona {
  name: string;
  description: string;
}

/**
 * The expert editor's changes: any of the narrator's texts replaced, and sections switched off. Empty strings and
 * missing keys mean "the built-in text".
 */
export interface PromptTemplates {
  main?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  example?: string;
  postHistory?: string;
  /** Section ids switched off (e.g. "example", "lore:card"). */
  off?: string[];
}

export interface PromptInput {
  card: NarratorCard;
  persona: Persona;
  chat: ChatMessage[];
  /** Extension prompts set by the engine (key -> text + where). */
  extensions: Map<string, { text: string; options: ExtensionPromptOptions }>;
  /** Token budget for the whole prompt (the reply's room is not included). */
  budget: number;
  /** A quiet instruction for a narration that is not added to the chat. */
  instruction?: string | undefined;
  templates?: PromptTemplates | undefined;
  /** What the memory brings in: the story before the kept messages, and memories recalled for this moment. */
  memory?: { story: string; recall: string } | undefined;
}

/** One named piece of the prompt, as Backstage shows it. */
export interface PromptSection {
  id: string;
  label: string;
  /** top: the system block; chat: a note inside the story at `depth`; tail: after the story. */
  where: 'top' | 'chat' | 'tail';
  depth?: number;
  role: ChatTurn['role'];
  text: string;
  tokens: number;
}

export interface BuiltPrompt {
  turns: ChatTurn[];
  sections: PromptSection[];
  budget: number;
  /** Estimated tokens of the whole prompt. */
  tokens: number;
  /** Story messages kept, and how many older ones did not fit. */
  kept: number;
  dropped: number;
  /** Chat message id of the oldest message kept (the chat length when none). */
  firstKept: number;
}

export const DEFAULT_MAIN = `Write {{char}}'s next reply in a never-ending, uncensored fictional roleplay with {{user}}. Stay in character, move the story on, and never speak or act for {{user}}.`;

/** Names for the engine's own prompt keys (src/app.ts). */
const EXT_LABEL: Record<string, string> = {
  state: 'The current state (engine)',
  lore: 'Lore the agent keeps (engine)',
  format: 'Speaker format (engine)',
  outcome: 'Outcome of the attempt (engine)',
};

/** About 3.5 characters a token for English prose: good enough for budgeting. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 3.5);

export function macros(text: string, names: { user: string; char: string }): string {
  return text.replace(/\{\{user\}\}/gi, names.user).replace(/\{\{char\}\}/gi, names.char).replace(/<USER>/g, names.user).replace(/<BOT>/g, names.char);
}

/**
 * Card lore whose keywords appear in the last few messages (plus constant entries), in insertion order. At most
 * `max` keyword entries go in (a big world lorebook can match many): those named in the newest messages win.
 */
export function scanLore(card: NarratorCard, chat: ChatMessage[], depth = 4, max = 12): string[] {
  const recent = chat.slice(-depth).map((m) => m.text.toLowerCase());
  const lastHit = (keys: string[]) => {
    for (let i = recent.length - 1; i >= 0; i--) if (keys.some((k) => k.trim() && recent[i]!.includes(k.toLowerCase()))) return i;
    return -1;
  };
  const hits = card.lore
    .map((e, at) => ({ e, at, hit: e.constant ? Infinity : lastHit(e.keys) }))
    .filter((x) => x.hit >= 0);
  const keyword = hits.filter((x) => x.hit !== Infinity).sort((a, b) => b.hit - a.hit || a.at - b.at).slice(0, max);
  return [...hits.filter((x) => x.hit === Infinity), ...keyword]
    .sort((a, b) => a.e.order - b.e.order || a.at - b.at)
    .map((x) => x.e.content);
}

const pick = (override: string | undefined, base: string) => (override?.trim() ? override : base);

/**
 * Build the prompt the way the engine expects its host to: named sections (the narrator, world lore, the player,
 * the engine's always-on notes) on top, then as much of the story as fits the budget (newest kept) with the engine's
 * in-chat notes at their depth, then the closing notes. Returns the turns and a report for Backstage.
 */
export function buildPromptReport(input: PromptInput): BuiltPrompt {
  const names = { user: input.persona.name || 'You', char: input.card.name };
  const m = (t: string) => macros(t, names).trim();
  const tpl = input.templates ?? {};
  const off = new Set(tpl.off ?? []);
  const sections: PromptSection[] = [];
  const add = (s: Omit<PromptSection, 'tokens'>) => {
    if (!s.text.trim() || off.has(s.id)) return;
    sections.push({ ...s, tokens: estimateTokens(s.text) + 4 });
  };

  add({ id: 'main', label: 'Main instruction', where: 'top', role: 'system', text: m(pick(tpl.main, input.card.systemPrompt || DEFAULT_MAIN)) });
  add({ id: 'lore:card', label: 'World basics (keywords)', where: 'top', role: 'system', text: m(scanLore(input.card, input.chat).join('\n')) });
  add({ id: 'description', label: 'Narrator', where: 'top', role: 'system', text: m(pick(tpl.description, input.card.description)) });
  const personality = pick(tpl.personality, input.card.personality);
  add({ id: 'personality', label: 'Narrator personality', where: 'top', role: 'system', text: personality.trim() ? `${names.char}'s personality: ${m(personality)}` : '' });
  const scenario = pick(tpl.scenario, input.card.scenario);
  add({ id: 'scenario', label: 'Scenario', where: 'top', role: 'system', text: scenario.trim() ? `Scenario: ${m(scenario)}` : '' });
  add({ id: 'persona', label: 'The player', where: 'top', role: 'system', text: m(input.persona.description) });
  add({ id: 'memory:story', label: 'The story so far (memory)', where: 'top', role: 'system', text: input.memory?.story ?? '' });
  add({ id: 'memory:recall', label: 'Recalled memories', where: 'top', role: 'system', text: input.memory?.recall ?? '' });
  const ext = [...input.extensions.entries()].filter(([, e]) => e.text.trim());
  for (const [key, e] of ext) {
    if ((e.options.position ?? 'in-prompt') === 'in-chat') continue;
    add({ id: `ext:${key}`, label: EXT_LABEL[key] ?? key, where: 'top', role: 'system', text: m(e.text) });
  }
  const example = pick(tpl.example, input.card.example);
  add({ id: 'example', label: 'Style examples', where: 'top', role: 'system', text: example.trim() ? `Examples of the style:\n${m(example.replace(/<START>/gi, '').trim())}` : '' });
  for (const [key, e] of ext) {
    if (e.options.position !== 'in-chat') continue;
    add({ id: `ext:${key}`, label: EXT_LABEL[key] ?? key, where: 'chat', depth: Math.max(0, e.options.depth ?? 0), role: e.options.role ?? 'system', text: m(e.text) });
  }
  add({ id: 'postHistory', label: 'Closing instruction', where: 'tail', role: 'system', text: m(pick(tpl.postHistory, input.card.postHistory)) });
  add({ id: 'instruction', label: 'This narration', where: 'tail', role: 'system', text: input.instruction ? m(input.instruction) : '' });

  const top = sections.filter((s) => s.where === 'top');
  const inChat = sections.filter((s) => s.where === 'chat');
  const tail = sections.filter((s) => s.where === 'tail');
  const system: ChatTurn = { role: 'system', content: top.map((s) => s.text).join('\n\n') };
  let room = input.budget - sections.reduce((n, s) => n + s.tokens, 0);

  const story = input.chat.filter((x) => !x.isSystem && x.text.trim());
  const kept: ChatTurn[] = [];
  let firstKept = input.chat.length;
  for (let i = story.length - 1; i >= 0; i--) {
    const msg = story[i]!;
    const turn: ChatTurn = { role: msg.isUser ? 'user' : 'assistant', content: msg.text };
    const cost = estimateTokens(turn.content) + 4;
    // Always keep the newest message, even over budget.
    if (kept.length && cost > room) break;
    room -= cost;
    kept.unshift(turn);
    firstKept = msg.id;
  }
  const keptCount = kept.length;
  // Notes at depth d sit before the d-th message from the end (depth 0 = after the last one).
  for (const e of [...inChat].sort((a, b) => b.depth! - a.depth!)) {
    const at = Math.max(0, kept.length - e.depth!);
    kept.splice(at, 0, { role: e.role, content: e.text });
  }
  const turns = [system, ...kept, ...tail.map((s): ChatTurn => ({ role: s.role, content: s.text }))];
  return {
    turns,
    sections,
    budget: input.budget,
    tokens: turns.reduce((n, t) => n + estimateTokens(t.content) + 4, 0),
    kept: keptCount,
    dropped: story.length - keptCount,
    firstKept,
  };
}

export function buildPrompt(input: PromptInput): ChatTurn[] {
  return buildPromptReport(input).turns;
}
