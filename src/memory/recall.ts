import type { MemoryDb } from './db';
import { cosine } from './embed';
import type { VectorIndex } from './embed';
import { estimateTokens, jaccard, words, wordSet } from './text';
import type { Fact, MemEvent, StoryNode } from './types';

/** One thing the memory can bring back. */
export interface MemItem {
  id: string;
  kind: 'event' | 'fact' | 'old-fact' | 'scene' | 'chapter' | 'arc';
  text: string;
  turn: number;
  /** Entity keys it is about. */
  keys: string[];
  importance: number;
  emotion: number;
  at: number | null;
  /** For facts: who holds it ("story" or an entity key). */
  holder?: string;
}

export interface RecallWeights {
  relevance: number;
  entities: number;
  importance: number;
  recency: number;
  emotion: number;
}

export interface RecallOptions {
  /** What the scene is about: the newest messages, mostly. */
  query: string;
  /** Entity names in the scene now (pinned: their important facts come first). */
  present?: string[];
  where?: string | null;
  /** The newest turn (for recency). */
  now: number;
  /** Turns from here on are in the prompt already: their events are not recalled. */
  visibleFrom?: number;
  /** Token budget for the recalled text. */
  budget: number;
  weights?: Partial<RecallWeights>;
  /** Recency half-life in turns. */
  halfLife?: number;
  /** Meaning search (optional). */
  vectors?: VectorIndex | null;
  queryVector?: Float32Array | null;
  /** Use the entity link graph (default true). */
  links?: boolean;
}

export interface Recalled {
  item: MemItem;
  score: number;
  parts: { rel: number; ent: number; rec: number; pinned: boolean };
}

export interface RecallResult {
  items: Recalled[];
  text: string;
  tokens: number;
}

export const DEFAULT_WEIGHTS: RecallWeights = { relevance: 0.45, entities: 0.2, importance: 0.15, recency: 0.1, emotion: 0.1 };

/** Everything recallable in the memory, as items. */
export function itemsOf(db: MemoryDb): MemItem[] {
  const d = db.doc;
  const ev = (e: MemEvent): MemItem => ({ id: e.id, kind: 'event', text: e.text, turn: e.turn, keys: [...e.who, ...(e.where ? [e.where] : [])], importance: e.importance, emotion: e.emotion, at: e.at });
  const fact = (f: Fact): MemItem => ({
    id: f.id,
    kind: f.until === null ? 'fact' : 'old-fact',
    text: f.text,
    turn: f.until ?? f.turn,
    keys: [f.about, ...(f.holder !== 'story' ? [f.holder] : [])],
    importance: f.importance,
    emotion: 0,
    at: f.at,
    holder: f.holder,
  });
  const node = (s: StoryNode): MemItem => ({ id: s.id, kind: s.level, text: s.title ? `${s.title}: ${s.text}` : s.text, turn: s.toTurn, keys: db.mentioned(s.text), importance: s.level === 'scene' ? 0.4 : 0.5, emotion: 0, at: null });
  return [...d.events.map(ev), ...d.facts.map(fact), ...d.story.map(node)];
}

/** BM25 scores of the items for the query words, scaled to 0..1. */
function bm25(items: MemItem[], query: string[]): number[] {
  const docs = items.map((i) => words(i.text));
  const N = docs.length || 1;
  const avg = docs.reduce((n, d) => n + d.length, 0) / N || 1;
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) ?? 0) + 1);
  const q = [...new Set(query)];
  const raw = docs.map((d) => {
    const tf = new Map<string, number>();
    for (const w of d) tf.set(w, (tf.get(w) ?? 0) + 1);
    let s = 0;
    for (const w of q) {
      const f = tf.get(w);
      if (!f) continue;
      const idf = Math.log(1 + (N - (df.get(w) ?? 0) + 0.5) / ((df.get(w) ?? 0) + 0.5));
      s += (idf * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (d.length / avg)));
    }
    return s;
  });
  const max = Math.max(0, ...raw);
  return raw.map((s) => (max > 0 ? s / max : 0));
}

/** Spreading activation over the link graph: the scene's entities, then one hop to what is linked to them. */
function activation(db: MemoryDb, seeds: Map<string, number>, useLinks: boolean): Map<string, number> {
  const act = new Map(seeds);
  if (!useLinks) return act;
  const links = Object.values(db.doc.links);
  const maxW = Math.max(1, ...links.map((l) => l.weight));
  for (const l of links) {
    const w = 0.5 * Math.sqrt(l.weight / maxW);
    const a = seeds.get(l.a) ?? 0;
    const b = seeds.get(l.b) ?? 0;
    if (a) act.set(l.b, Math.max(act.get(l.b) ?? 0, a * w));
    if (b) act.set(l.a, Math.max(act.get(l.a) ?? 0, b * w));
  }
  return act;
}

/** Every recallable item scored for this moment (the first half of recall). */
export function scoreItems(db: MemoryDb, o: RecallOptions): Recalled[] {
  const w = { ...DEFAULT_WEIGHTS, ...o.weights };
  const halfLife = o.halfLife ?? 40;
  const visibleFrom = o.visibleFrom ?? Infinity;
  const all = itemsOf(db).filter((i) => (i.kind === 'event' ? i.turn < visibleFrom : i.kind === 'fact' || i.kind === 'old-fact' ? true : i.turn < visibleFrom));
  if (all.length === 0 || o.budget <= 0) return [];

  const seeds = new Map<string, number>();
  for (const k of db.mentioned(o.query)) seeds.set(k, 1);
  for (const n of o.present ?? []) {
    const k = db.mentioned(n)[0];
    if (k) seeds.set(k, Math.max(seeds.get(k) ?? 0, 0.8));
  }
  if (o.where) for (const k of db.mentioned(o.where)) seeds.set(k, Math.max(seeds.get(k) ?? 0, 0.6));
  const act = activation(db, seeds, o.links !== false);
  const presentKeys = new Set([...(o.present ?? []).flatMap((n) => db.mentioned(n))]);

  const kw = bm25(all, words(o.query));
  return all.map((item, i) => {
    let rel = kw[i]!;
    if (o.vectors && o.queryVector) {
      const v = o.vectors.get(item.id, item.text);
      if (v) rel = 0.4 * rel + 0.6 * Math.max(0, cosine(v, o.queryVector));
    }
    const ent = item.keys.length ? Math.max(0, ...item.keys.map((k) => act.get(k) ?? 0)) : 0;
    const rec = Math.pow(0.5, Math.max(0, o.now - item.turn) / halfLife);
    let score = w.relevance * rel + w.entities * ent + w.importance * item.importance + w.recency * rec + w.emotion * item.emotion;
    if (item.kind === 'old-fact') score *= 0.6;
    if (item.kind === 'scene' || item.kind === 'chapter' || item.kind === 'arc') score *= 0.8;
    const pinned = item.kind === 'fact' && item.importance >= 0.7 && item.keys.some((k) => presentKeys.has(k));
    return { item, score, parts: { rel, ent, rec, pinned } };
  });
}

/** Pack scored items into the budget: pinned facts first (up to 40%), then the best of the rest (the second half). */
export function pack(db: MemoryDb, scored: Recalled[], budget: number): RecallResult {
  if (scored.length === 0 || budget <= 0) return { items: [], text: '', tokens: 0 };
  // Pinned facts first (up to 40% of the budget), then the best of the rest.
  const chosen: Recalled[] = [];
  const sets: Set<string>[] = [];
  let used = 0;
  const take = (r: Recalled, cap: number) => {
    const cost = estimateTokens(r.item.text) + 6;
    if (used + cost > cap) return;
    const ws = wordSet(r.item.text);
    if (sets.some((s) => jaccard(s, ws) > 0.6)) return;
    chosen.push(r);
    sets.push(ws);
    used += cost;
  };
  const byScore = [...scored].sort((a, b) => b.score - a.score);
  for (const r of byScore.filter((r) => r.parts.pinned)) take(r, budget * 0.4);
  const floor = 0.18;
  for (const r of byScore) if (!chosen.includes(r) && r.score >= floor) take(r, budget);
  return { items: chosen, text: formatRecall(db, chosen), tokens: used };
}

/**
 * Hybrid recall: keyword (BM25), meaning (vectors, when there are any) and the entity graph give relevance; importance,
 * recency and emotional weight add to it. Important facts about who is in the scene are pinned first. Results are
 * packed into the token budget, near-duplicates skipped.
 */
export function recall(db: MemoryDb, o: RecallOptions): RecallResult {
  return pack(db, scoreItems(db, o), o.budget);
}

/** Day label of game seconds, counted from the story's first known time. */
function dayOf(db: MemoryDb, at: number | null): string {
  if (at === null) return '';
  const first = db.doc.events.find((e) => e.at !== null)?.at ?? at;
  return `day ${Math.floor(at / 86400) - Math.floor(first / 86400) + 1}`;
}

/** The recalled memories as the narrator reads them. */
export function formatRecall(db: MemoryDb, items: Recalled[]): string {
  if (items.length === 0) return '';
  const facts = items.filter((r) => r.item.kind === 'fact' || r.item.kind === 'old-fact');
  const moments = items.filter((r) => r.item.kind === 'event').sort((a, b) => a.item.turn - b.item.turn);
  const story = items.filter((r) => r.item.kind === 'scene' || r.item.kind === 'chapter' || r.item.kind === 'arc').sort((a, b) => a.item.turn - b.item.turn);
  const lines: string[] = ['[Memory: what the story remembers that is relevant now. Stay consistent with it.]'];
  if (facts.length) {
    lines.push('Facts:');
    for (const r of facts) {
      const who = r.item.holder && r.item.holder !== 'story' ? ` (as ${db.name(r.item.holder)} knows it)` : '';
      lines.push(`- ${r.item.text}${who}${r.item.kind === 'old-fact' ? ' (no longer true)' : ''}`);
    }
  }
  if (story.length) {
    lines.push('Earlier in the story:');
    for (const r of story) lines.push(`- ${r.item.text}`);
  }
  if (moments.length) {
    lines.push('Moments:');
    for (const r of moments) {
      const d = dayOf(db, r.item.at);
      lines.push(`- ${d ? `(${d}) ` : ''}${r.item.text}`);
    }
  }
  return lines.join('\n');
}
