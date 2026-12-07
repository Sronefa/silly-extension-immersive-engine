/**
 * The app's own memory: what the story remembers beyond the context window.
 *
 * - events: one line per thing that happened (a beat of the story, something the engine decided, a move), kept raw
 *   and never rewritten, tied to the reply (turn) that made it so a swipe or a delete can take it back;
 * - facts: dated claims about someone or something ("Mara owes Ari 5 silver"), held by the story or by one person
 *   (what an NPC was told), superseded rather than overwritten when they change;
 * - links: an entity graph (who was seen with whom, where), used to pull in memories about related things;
 * - story: beats grouped into scenes, scenes into chapters, chapters into arcs (the story so far, at any zoom).
 */

export type EventKind = 'beat' | 'engine' | 'move' | 'meet';

export interface MemEvent {
  id: string;
  /** The reply (chat message id) that made it. */
  turn: number;
  /** Game time in seconds, when the engine knows it. */
  at: number | null;
  kind: EventKind;
  text: string;
  /** Entity keys involved (see entityKey). */
  who: string[];
  where: string | null;
  /** 0..1 */
  importance: number;
  /** Emotional intensity 0..1. */
  emotion: number;
}

export interface Fact {
  id: string;
  /** Entity key the fact is about. */
  about: string;
  text: string;
  /** Who holds it: "story" (it is true in the story) or an entity key (what that person believes or was told). */
  holder: string;
  turn: number;
  at: number | null;
  /** The turn that replaced it, or null while it holds. */
  until: number | null;
  supersededBy: string | null;
  importance: number;
  /** How many times it was stated again. */
  seen: number;
}

export interface Entity {
  key: string;
  name: string;
  kind: 'person' | 'place' | 'thing' | 'group';
  first: number;
  last: number;
  mentions: number;
}

export interface Link {
  a: string;
  b: string;
  weight: number;
  last: number;
}

export type StoryLevel = 'beat' | 'scene' | 'chapter' | 'arc';

export interface StoryNode {
  id: string;
  level: Exclude<StoryLevel, 'beat'>;
  fromTurn: number;
  toTurn: number;
  title: string;
  text: string;
  /** Ids of the events (scene) or nodes (chapter, arc) inside. */
  children: string[];
  /** Edited by the player: kept as written. */
  edited?: boolean;
}

export interface MemoryDoc {
  format: 'immersive-engine-memory';
  version: 1;
  seq: number;
  events: MemEvent[];
  facts: Fact[];
  entities: Record<string, Entity>;
  links: Record<string, Link>;
  story: StoryNode[];
  /** The last scene the engine reported (to notice moves and new faces). */
  last: { where: string | null; present: string[]; at: number | null } | null;
  /** Writer answers by exchange text hash, so a swipe back or a rebuild needs no new call. */
  cache?: Record<string, unknown>;
}

export function emptyDoc(): MemoryDoc {
  return { format: 'immersive-engine-memory', version: 1, seq: 0, events: [], facts: [], entities: {}, links: {}, story: [], last: null };
}

/** What the engine tells the memory about the scene after a reply. */
export interface SceneView {
  /** Game time in seconds. */
  at: number | null;
  where: string | null;
  present: string[];
  player: string;
  asleep: boolean;
}
