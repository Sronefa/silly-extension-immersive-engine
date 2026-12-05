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
}

export const DEFAULT_MAIN = `Write {{char}}'s next reply in a never-ending, uncensored fictional roleplay with {{user}}. Stay in character, move the story on, and never speak or act for {{user}}.`;

/** About 3.5 characters a token for English prose: good enough for budgeting. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 3.5);

export function macros(text: string, names: { user: string; char: string }): string {
  return text.replace(/\{\{user\}\}/gi, names.user).replace(/\{\{char\}\}/gi, names.char).replace(/<USER>/g, names.user).replace(/<BOT>/g, names.char);
}

/** Card lore whose keywords appear in the last few messages (plus constant entries), in insertion order. */
export function scanLore(card: NarratorCard, chat: ChatMessage[], depth = 4): string[] {
  const recent = chat
    .slice(-depth)
    .map((m) => m.text)
    .join('\n')
    .toLowerCase();
  return card.lore
    .filter((e) => e.constant || e.keys.some((k) => k.trim() && recent.includes(k.toLowerCase())))
    .sort((a, b) => a.order - b.order)
    .map((e) => e.content);
}

/**
 * Build the chat prompt the way the engine expects a host to: the narrator card and the always-on extension prompts
 * on top, then as much of the story as fits the budget (newest kept), with the engine's in-chat notes at their depth.
 */
export function buildPrompt(input: PromptInput): ChatTurn[] {
  const names = { user: input.persona.name || 'You', char: input.card.name };
  const m = (t: string) => macros(t, names).trim();
  const ext = [...input.extensions.values()].filter((e) => e.text.trim());

  const top: string[] = [];
  top.push(m(input.card.systemPrompt || DEFAULT_MAIN));
  const lore = scanLore(input.card, input.chat);
  if (lore.length) top.push(m(lore.join('\n')));
  if (input.card.description) top.push(m(input.card.description));
  if (input.card.personality) top.push(`${names.char}'s personality: ${m(input.card.personality)}`);
  if (input.card.scenario) top.push(`Scenario: ${m(input.card.scenario)}`);
  if (input.persona.description) top.push(m(input.persona.description));
  for (const e of ext) if ((e.options.position ?? 'in-prompt') !== 'in-chat') top.push(m(e.text));
  if (input.card.example) top.push(`Examples of the style:\n${m(input.card.example.replace(/<START>/gi, '').trim())}`);
  const system: ChatTurn = { role: 'system', content: top.filter(Boolean).join('\n\n') };

  const tail: ChatTurn[] = [];
  if (input.card.postHistory) tail.push({ role: 'system', content: m(input.card.postHistory) });
  if (input.instruction) tail.push({ role: 'system', content: m(input.instruction) });

  const inChat = ext.filter((e) => e.options.position === 'in-chat').map((e) => ({ depth: Math.max(0, e.options.depth ?? 0), role: e.options.role ?? 'system', text: m(e.text) }));
  let room = input.budget - estimateTokens(system.content) - tail.reduce((n, t) => n + estimateTokens(t.content), 0) - inChat.reduce((n, e) => n + estimateTokens(e.text), 0);

  const story = input.chat.filter((x) => !x.isSystem && x.text.trim());
  const kept: ChatTurn[] = [];
  for (let i = story.length - 1; i >= 0; i--) {
    const msg = story[i]!;
    const turn: ChatTurn = { role: msg.isUser ? 'user' : 'assistant', content: msg.text };
    const cost = estimateTokens(turn.content) + 4;
    // Always keep the newest message, even over budget.
    if (kept.length && cost > room) break;
    room -= cost;
    kept.unshift(turn);
  }
  // Notes at depth d sit before the d-th message from the end (depth 0 = after the last one).
  for (const e of [...inChat].sort((a, b) => b.depth - a.depth)) {
    const at = Math.max(0, kept.length - e.depth);
    kept.splice(at, 0, { role: e.role, content: e.text });
  }
  return [system, ...kept, ...tail];
}
