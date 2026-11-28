import type { World } from '../core/world';
import type { Delta, Fix } from '../systems/tracker/delta';
import type { DeltaSchema, FixSchema } from '../systems/tracker/delta';
import type { ModuleRegistry, TrackerContext } from '../systems/tracker/framework';
import { deltaInstructions, deltaSchemaFor, stateInWords } from '../systems/tracker';
import type { JobSpec } from './gateway';

/** A chat message as the AI layer sees it. */
export interface TurnMessage {
  id: number;
  isUser: boolean;
  name: string;
  text: string;
}

/** Markers at the top of every hidden prompt, so logs and test stubs can tell the jobs apart. */
export const EXTRACTION_MARKER = '[Immersive Engine · state extraction]';
export const FIX_MARKER = '[Immersive Engine · state fix]';

const MAX_MESSAGE_CHARS = 2500;

function clip(text: string, max = MAX_MESSAGE_CHARS): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max / 2)}\n[...]\n${t.slice(-max / 2)}`;
}

function transcript(messages: readonly TurnMessage[]): string {
  return messages.map((m) => `${m.name}${m.isUser ? ' (player)' : ''}: ${clip(m.text)}`).join('\n\n');
}

const SYSTEM = [
  'You are the state tracker of a roleplay engine. You read the story and report facts; you never write story.',
  'Report only what the text says or clearly implies. When something is unclear, keep the current state (use null).',
  'Answer with one JSON object and nothing else.',
].join(' ');

export interface ExtractionInput {
  world: Readonly<World>;
  registry: ModuleRegistry;
  ctx: TrackerContext;
  playerName: string;
  /** Recent messages, oldest first; the last one is the reply being tracked. */
  messages: readonly TurnMessage[];
}

/** The latest exchange as plain text, for the relevance gate of optional modules. */
export function gateText(messages: readonly TurnMessage[]): string {
  return messages
    .slice(-2)
    .map((m) => m.text)
    .join('\n');
}

export function extractionJob(input: ExtractionInput): JobSpec<Delta> {
  const { world, registry, ctx, playerName, messages } = input;
  const text = gateText(messages);
  const prompt = [
    EXTRACTION_MARKER,
    `The player character is ${playerName || 'the user'}.`,
    '',
    'State BEFORE the latest exchange:',
    stateInWords(world, registry, ctx, text),
    '',
    'Recent story (the last message is the one to track):',
    transcript(messages),
    '',
    'Report the state AFTER the last message:',
    '- activity and minutes: what took up the time and how many in-world minutes passed during the latest exchange (the player action plus the reply). A few lines of talk are 1 to 3 minutes; do not count time that was only mentioned in the past.',
    '- location: where the player is now, with the bigger place it is inside; null if they did not move.',
    '- present: everyone with the player right now, by true name when the text gives one. nameKnown is false when the player character has not learned the name; then give knownAs as they would think of the person. Leave out people who left or are only mentioned.',
    '- playerActivity, mood, tension: short words, or null when unchanged.',
    ...deltaInstructions(world, registry, text),
    'Every other field: null when the exchange does not show it.',
  ].join('\n');
  const schema = deltaSchemaFor(world, registry, text) as unknown as typeof DeltaSchema;
  return { type: 'extraction', schema, system: SYSTEM, prompt, maxTokens: 900, priority: 10 };
}

export interface FixInput extends ExtractionInput {
  /** What the player says is wrong. */
  complaint: string;
}

export function fixJob(input: FixInput): JobSpec<Fix> {
  const { world, registry, ctx, playerName, messages, complaint } = input;
  const text = `${gateText(messages)}\n${complaint}`;
  const prompt = [
    FIX_MARKER,
    `The player character is ${playerName || 'the user'}.`,
    '',
    'Current tracked state:',
    stateInWords(world, registry, ctx, text),
    '',
    'Recent story:',
    transcript(messages),
    '',
    `The player says the tracked state is wrong: "${clip(complaint, 600)}"`,
    '',
    'Correct ONLY what the player complains about, using the story as evidence. Use null for every field you do not change.',
    'minutes is a signed clock correction (for example -30 moves the clock back half an hour). present, when given, must list everyone present.',
    'Put a one-sentence summary of your change in explanation.',
  ].join('\n');
  const schema = deltaSchemaFor(world, registry, text, true) as unknown as typeof FixSchema;
  return { type: 'fix', schema, system: SYSTEM, prompt, maxTokens: 900, priority: 20, attempts: 2 };
}
