import type { MemoryDb } from './db';
import { estimateTokens, firstSentences } from './text';
import type { StoryNode } from './types';

/** Writes the summary of a group (scene from beats, chapter from scenes, arc from chapters). */
export type Summarize = (level: StoryNode['level'], parts: string[]) => Promise<{ title: string; text: string }>;

/** Without a model: the parts joined and cut. */
export const plainSummary: Summarize = (level, parts) => {
  const max = level === 'scene' ? 360 : level === 'chapter' ? 480 : 600;
  const text = firstSentences(parts.join(' '), max);
  return Promise.resolve({ title: firstSentences(parts[0] ?? '', 48), text });
};

export interface ConsolidateOptions {
  summarize: Summarize;
  /** Close the open scene too (the player sleeps, or the story rests). */
  force?: boolean;
  sceneBeats?: number;
  chapterScenes?: number;
  arcChapters?: number;
  /** A gap of game time that ends a scene (seconds). */
  sceneGap?: number;
}

/**
 * Group loose beats into scenes (a new place, a long gap, or enough beats end a scene), scenes into chapters and
 * chapters into arcs. Returns the nodes made. Safe to call after every reply: it only acts when a group is complete.
 */
export async function consolidate(db: MemoryDb, o: ConsolidateOptions): Promise<StoryNode[]> {
  const made: StoryNode[] = [];
  const sceneBeats = o.sceneBeats ?? 8;
  const gap = o.sceneGap ?? 4 * 3600;
  const beats = db.loose('beat').sort((a, b) => a.fromTurn - b.fromTurn);
  const groups: (typeof beats)[] = [];
  let cur: typeof beats = [];
  for (const b of beats) {
    const prev = cur.at(-1);
    const breaks = prev && ((b.where && prev.where && b.where !== prev.where) || (b.at != null && prev.at != null && b.at - prev.at > gap) || cur.length >= sceneBeats);
    // A lone beat at a place is not a scene of its own: it joins the next one.
    if (breaks && cur.length >= 2) {
      groups.push(cur);
      cur = [];
    }
    cur.push(b);
  }
  if (cur.length >= sceneBeats || (o.force && cur.length >= 3)) groups.push(cur);
  for (const g of groups) {
    if (g.length === 0) continue;
    const s = await o.summarize(
      'scene',
      g.map((b) => b.text),
    );
    made.push(db.addNode({ level: 'scene', fromTurn: g[0]!.fromTurn, toTurn: g.at(-1)!.toTurn, title: s.title, text: s.text, children: g.map((b) => b.id) }));
  }
  const up = async (level: 'chapter' | 'arc', from: 'scene' | 'chapter', size: number) => {
    const loose = db.loose(from).sort((a, b) => a.fromTurn - b.fromTurn);
    while (loose.length >= size) {
      const g = loose.splice(0, size);
      const s = await o.summarize(
        level,
        g.map((n) => n.text),
      );
      made.push(db.addNode({ level, fromTurn: g[0]!.fromTurn, toTurn: g.at(-1)!.toTurn, title: s.title, text: s.text, children: g.map((n) => n.id) }));
    }
  };
  await up('chapter', 'scene', o.chapterScenes ?? 6);
  await up('arc', 'chapter', o.arcChapters ?? 5);
  return made;
}

/**
 * The story before `beforeTurn` at the coarsest zoom that exists: arcs, then chapters and scenes not yet in an arc
 * or chapter, then loose beats, oldest first; the oldest pieces go first when the budget is short.
 */
export function storySoFar(db: MemoryDb, beforeTurn: number, budget: number): { text: string; tokens: number; covered: number } {
  const d = db.doc;
  const inArc = new Set(d.story.filter((s) => s.level === 'arc').flatMap((s) => s.children));
  const inChapter = new Set(d.story.filter((s) => s.level === 'chapter').flatMap((s) => s.children));
  const inScene = new Set(d.story.filter((s) => s.level === 'scene').flatMap((s) => s.children));
  const parts: { from: number; to: number; text: string }[] = [];
  for (const s of d.story) {
    if (s.toTurn >= beforeTurn) continue;
    if (s.level === 'arc' || (s.level === 'chapter' && !inArc.has(s.id)) || (s.level === 'scene' && !inChapter.has(s.id))) parts.push({ from: s.fromTurn, to: s.toTurn, text: s.text });
  }
  for (const e of d.events) if (e.kind === 'beat' && e.turn < beforeTurn && !inScene.has(e.id)) parts.push({ from: e.turn, to: e.turn, text: e.text });
  parts.sort((a, b) => a.from - b.from);
  const head = '[The story so far, before the messages below:]';
  let tokens = estimateTokens(head);
  const kept: typeof parts = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    const cost = estimateTokens(parts[i]!.text) + 3;
    if (tokens + cost > budget) break;
    tokens += cost;
    kept.unshift(parts[i]!);
  }
  if (kept.length === 0) return { text: '', tokens: 0, covered: 0 };
  return { text: [head, ...kept.map((p) => `- ${p.text}`)].join('\n'), tokens, covered: kept.length };
}
