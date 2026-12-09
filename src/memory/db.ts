import { entityKey, jaccard, wordSet } from './text';
import type { Entity, EventKind, Fact, MemEvent, MemoryDoc, StoryNode } from './types';
import { emptyDoc } from './types';

/** A fact as the writer proposes it. */
export interface FactInput {
  about: string;
  text: string;
  /** "story" or the name of the person who holds it. */
  holder?: string;
  /** The text of the fact it replaces, when the writer says so. */
  replaces?: string | null;
  importance?: number;
}

const linkKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const NEGATION = /\b(not|no|never|no longer|isn't|wasn't|aren't|don't|doesn't|didn't|cannot|can't|won't|nobody|nothing)\b/i;
const clamp = (n: number) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));

/**
 * The memory of one story, as plain data with the rules that keep it straight: events are only appended, facts are
 * superseded (dated) rather than overwritten, entities and links grow as things are mentioned together, and
 * everything made by a reply can be taken back when that reply is swiped, edited or deleted.
 */
export class MemoryDb {
  doc: MemoryDoc;

  constructor(doc?: MemoryDoc | null) {
    this.doc = doc && doc.format === 'immersive-engine-memory' ? doc : emptyDoc();
  }

  private id(prefix: string): string {
    return `${prefix}${(++this.doc.seq).toString(36)}`;
  }

  /** The entity for a name (made on first mention). */
  entity(name: string, turn: number, kind: Entity['kind'] = 'person'): Entity | null {
    const key = entityKey(name);
    if (!key || key.length > 60) return null;
    let e = this.doc.entities[key];
    if (!e) e = this.doc.entities[key] = { key, name: name.trim(), kind, first: turn, last: turn, mentions: 0 };
    e.last = Math.max(e.last, turn);
    e.mentions++;
    if (kind === 'place' && e.kind !== 'place') e.kind = 'place';
    return e;
  }

  /** Known entities named in a text (whole words, any case). */
  mentioned(text: string): string[] {
    const t = ` ${entityKey(text)} `;
    return Object.keys(this.doc.entities).filter((k) => k.length >= 3 && t.includes(` ${k} `));
  }

  link(keys: string[], turn: number): void {
    const uniq = [...new Set(keys)].filter(Boolean);
    for (let i = 0; i < uniq.length; i++)
      for (let j = i + 1; j < uniq.length; j++) {
        const k = linkKey(uniq[i]!, uniq[j]!);
        const l = (this.doc.links[k] ??= { a: uniq[i]!, b: uniq[j]!, weight: 0, last: turn });
        l.weight++;
        l.last = Math.max(l.last, turn);
      }
  }

  addEvent(e: { turn: number; at: number | null; kind: EventKind; text: string; who?: string[]; where?: string | null; importance?: number; emotion?: number }): MemEvent | null {
    const text = e.text.trim();
    if (!text) return null;
    const who = new Set<string>();
    for (const n of e.who ?? []) {
      const ent = this.entity(n, e.turn);
      if (ent) who.add(ent.key);
    }
    for (const k of this.mentioned(text)) who.add(k);
    const where = e.where ? this.entity(e.where, e.turn, 'place')?.key ?? null : null;
    const ev: MemEvent = { id: this.id('e'), turn: e.turn, at: e.at, kind: e.kind, text, who: [...who], where, importance: clamp(e.importance ?? 0.3), emotion: clamp(e.emotion ?? 0) };
    this.doc.events.push(ev);
    this.link([...ev.who, ...(where ? [where] : [])], e.turn);
    return ev;
  }

  /** Facts holding now (not superseded), optionally about one entity. */
  current(about?: string): Fact[] {
    return this.doc.facts.filter((f) => f.until === null && (about === undefined || f.about === about));
  }

  /** The holder key a fact would get ("story" or a known person's key), without making anything. */
  private holderKey(holder: string | undefined): string {
    const name = holder?.trim();
    if (!name || /^(story|world|narrator|everyone)$/i.test(name)) return 'story';
    const key = entityKey(name);
    return this.doc.entities[key] ? key : 'story';
  }

  /** Facts held now about the same subject by the same holder as this proposed fact (read only). */
  heldFor(input: Pick<FactInput, 'about' | 'holder'>): Fact[] {
    const about = entityKey(input.about);
    if (!about || !this.doc.entities[about]) return [];
    const holder = this.holderKey(input.holder);
    return this.doc.facts.filter((f) => f.until === null && f.about === about && f.holder === holder);
  }

  /**
   * Add a fact, Mem0-style against what is held about the same subject by the same holder: a restatement reinforces
   * the old fact, a named or contradicting one supersedes it (dated, kept), anything else is added. A verdict from the
   * decision model (add, same as fact X, changes fact X) takes the place of the word matching when there is one.
   */
  addFact(input: FactInput, turn: number, at: number | null, verdict?: { kind: 'add' } | { kind: 'same' | 'update'; target: string } | null): { kind: 'add' | 'reinforce' | 'supersede'; fact: Fact } | null {
    const text = input.text.trim();
    const aboutEnt = this.entity(input.about, turn);
    if (!text || !aboutEnt) return null;
    const holderName = input.holder?.trim();
    const holder = !holderName || /^(story|world|narrator|everyone)$/i.test(holderName) ? 'story' : (this.entity(holderName, turn)?.key ?? 'story');
    const holding = this.doc.facts.filter((f) => f.until === null && f.about === aboutEnt.key && f.holder === holder);
    const target = verdict && verdict.kind !== 'add' ? holding.find((f) => f.id === verdict.target) : undefined;
    const reinforce = (f: Fact) => {
      f.seen++;
      f.importance = Math.max(f.importance, clamp(input.importance ?? 0));
      return { kind: 'reinforce' as const, fact: f };
    };
    const t = wordSet(text);
    let best: { f: Fact; s: number } | null = null;
    for (const f of holding) {
      const s = jaccard(t, wordSet(f.text));
      if (!best || s > best.s) best = { f, s };
    }
    let old: Fact | null = null;
    if (verdict && (verdict.kind === 'add' || target)) {
      if (verdict.kind === 'same' && target) return reinforce(target);
      // Even on "add", a word-for-word repeat is the same fact.
      if (verdict.kind === 'add' && best && best.s >= 0.9) return reinforce(best.f);
      if (verdict.kind === 'update' && target) old = target;
    } else {
      if (best && best.s >= 0.75 && NEGATION.test(text) === NEGATION.test(best.f.text)) return reinforce(best.f);
      if (input.replaces?.trim()) {
        const r = wordSet(input.replaces);
        let m: { f: Fact; s: number } | null = null;
        for (const f of holding) {
          const s = jaccard(r, wordSet(f.text));
          if (!m || s > m.s) m = { f, s };
        }
        if (m && m.s >= 0.3) old = m.f;
      }
      if (!old && best && best.s >= 0.45 && NEGATION.test(text) !== NEGATION.test(best.f.text)) old = best.f;
    }
    const fact: Fact = { id: this.id('f'), about: aboutEnt.key, text, holder, turn, at, until: null, supersededBy: null, importance: clamp(input.importance ?? 0.5), seen: 1 };
    if (old) {
      old.until = turn;
      old.supersededBy = fact.id;
    }
    this.doc.facts.push(fact);
    for (const k of this.mentioned(text)) if (k !== aboutEnt.key) this.link([aboutEnt.key, k], turn);
    if (holder !== 'story') this.link([holder, aboutEnt.key], turn);
    return { kind: old ? 'supersede' : 'add', fact };
  }

  forgetFact(id: string): void {
    const f = this.doc.facts.find((x) => x.id === id);
    if (!f) return;
    this.doc.facts = this.doc.facts.filter((x) => x.id !== id);
    for (const o of this.doc.facts) if (o.supersededBy === id) Object.assign(o, { until: null, supersededBy: null });
  }

  /** Take back everything made by replies from `turn` on (a swipe, an edit or a delete). */
  rewind(turn: number): void {
    const d = this.doc;
    if (!d.events.some((e) => e.turn >= turn) && !d.facts.some((f) => f.turn >= turn || (f.until ?? -1) >= turn) && !d.story.some((s) => s.toTurn >= turn)) return;
    d.events = d.events.filter((e) => e.turn < turn);
    const gone = new Set(d.facts.filter((f) => f.turn >= turn).map((f) => f.id));
    d.facts = d.facts.filter((f) => !gone.has(f.id));
    for (const f of d.facts) if (f.until !== null && (f.until >= turn || (f.supersededBy && gone.has(f.supersededBy)))) Object.assign(f, { until: null, supersededBy: null });
    // A node that reached into the taken-back turns is unmade (its children go back to being loose).
    d.story = d.story.filter((s) => s.toTurn < turn);
    // Entities and links are counts; rebuild them from what is left.
    this.reindex();
    d.last = null;
  }

  /** Rebuild entity counts and links from events and facts. */
  reindex(): void {
    const d = this.doc;
    const names = Object.fromEntries(Object.values(d.entities).map((e) => [e.key, e]));
    d.entities = {};
    d.links = {};
    const touch = (key: string, turn: number) => {
      const old = names[key];
      if (!old) return;
      const e = (d.entities[key] ??= { ...old, first: turn, last: turn, mentions: 0 });
      e.first = Math.min(e.first, turn);
      e.last = Math.max(e.last, turn);
      e.mentions++;
    };
    for (const e of d.events) {
      for (const k of e.who) touch(k, e.turn);
      if (e.where) touch(e.where, e.turn);
      this.link([...e.who, ...(e.where ? [e.where] : [])], e.turn);
    }
    for (const f of d.facts) {
      touch(f.about, f.turn);
      if (f.holder !== 'story') {
        touch(f.holder, f.turn);
        this.link([f.holder, f.about], f.turn);
      }
    }
  }

  addNode(n: Omit<StoryNode, 'id'>): StoryNode {
    const node: StoryNode = { ...n, id: this.id(n.level[0]!) };
    this.doc.story.push(node);
    return node;
  }

  /** Beats not yet inside a scene, scenes not in a chapter, chapters not in an arc. */
  loose(level: 'beat' | 'scene' | 'chapter'): { id: string; fromTurn: number; toTurn: number; text: string; where?: string | null; at?: number | null }[] {
    const parent = level === 'beat' ? 'scene' : level === 'scene' ? 'chapter' : 'arc';
    const inside = new Set(this.doc.story.filter((s) => s.level === parent).flatMap((s) => s.children));
    if (level === 'beat') return this.doc.events.filter((e) => e.kind === 'beat' && !inside.has(e.id)).map((e) => ({ id: e.id, fromTurn: e.turn, toTurn: e.turn, text: e.text, where: e.where, at: e.at }));
    return this.doc.story.filter((s) => s.level === level && !inside.has(s.id)).map((s) => ({ id: s.id, fromTurn: s.fromTurn, toTurn: s.toTurn, text: s.text }));
  }

  /** Entity display name. */
  name(key: string): string {
    return this.doc.entities[key]?.name ?? key;
  }
}
