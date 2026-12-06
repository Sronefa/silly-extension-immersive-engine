import { MemoryDb } from './db';
import type { Embedder } from './embed';
import { VectorIndex } from './embed';
import { itemsOf, recall } from './recall';
import type { RecallWeights } from './recall';
import { consolidate, plainSummary } from './story';
import { applyWrite } from './writer';
import type { WriteResult } from './writer';

/**
 * The memory test bench: a long scripted story (a perfect writer, so only recall is measured) with questions asked
 * at the end, when most of it is far outside the context window. Each configuration is scored on how often the
 * memory that answers the question is recalled within the budget, how often a superseded fact is shown as true,
 * and how many tokens it spends.
 */

export interface BenchQuestion {
  id: string;
  query: string;
  present: string[];
  where: string;
  /** Words that must be in one recalled item (all of them). */
  expect: string[];
  /** Words that must not be in a recalled fact shown as true now (dated moments may still mention them). */
  stale?: string[];
  /** Needs meaning, not shared words (only an embedding model can find it). */
  semantic?: boolean;
}

export interface BenchStory {
  turns: { turn: number; at: number; where: string; present: string[]; write: WriteResult }[];
  questions: BenchQuestion[];
  now: number;
  visibleFrom: number;
}

export interface BenchConfig {
  name: string;
  links?: boolean;
  vectors?: Embedder | null;
  weights?: Partial<RecallWeights>;
  budget?: number;
  /** Baseline: no memory at all (only the visible window). */
  none?: boolean;
}

export interface BenchScore {
  name: string;
  hit: number;
  hitPlain: number;
  hitSemantic: number;
  stale: number;
  tokens: number;
  misses: string[];
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PEOPLE = ['Mara', 'Tobin', 'Brother Aldo', 'Ysolde', 'Grell', 'Captain Ferris', 'Nim', 'Widow Harl'];
const PLACES = ['The Tallow Candle', 'Saltmere docks', 'the chapel', 'the market', 'the north road', 'Velmar gate'];
const FILLER = [
  '{p} and Ari shared bread and talked about the weather at {w}.',
  'Ari helped {p} carry sacks across {w}.',
  '{p} laughed at a joke about goats while Ari waited at {w}.',
  'Ari and {p} watched the clouds over {w} for a while.',
  'A cart rattled past {w}; {p} complained about the noise.',
  'Ari counted coins while {p} haggled over fish at {w}.',
];

/** The scripted story: 240 turns, 8 people, 6 places, facts that change, a few moments that matter. */
export function benchStory(seed = 7): BenchStory {
  const r = rng(seed);
  const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)]!;
  const turns: BenchStory['turns'] = [];
  const special = new Map<number, Partial<WriteResult> & { present?: string[]; where?: string }>();
  special.set(13, { beat: 'Mara confided that her sister Lysa hides in a cellar in Velmar.', who: ['Mara', 'Lysa'], facts: [{ about: 'Mara', text: 'Mara has a sister, Lysa, hiding in a cellar in Velmar.', holder: 'story', replaces: null, importance: 8 }], present: ['Mara'] });
  special.set(31, { beat: 'Ari dropped the silver ring of the Harl family into the well behind the chapel.', importance: 8, emotion: 7, present: ['Widow Harl'], where: 'the chapel' });
  special.set(45, { beat: 'Tobin promised to mend the cart wheel before the harvest festival.', facts: [{ about: 'Tobin', text: 'Tobin promised to mend the cart wheel before the harvest festival.', holder: 'story', replaces: null, importance: 7 }], present: ['Tobin'] });
  special.set(61, { beat: 'Mara said she rents a room above the bakery in Saltmere.', facts: [{ about: 'Mara', text: 'Mara rents a room above the bakery in Saltmere.', holder: 'story', replaces: null, importance: 6 }], present: ['Mara'], where: 'Saltmere docks' });
  special.set(77, { beat: 'Brother Aldo warned that the chapel bell was hexed by a drowned witch.', who: ['Brother Aldo'], importance: 6, emotion: 5, present: ['Brother Aldo'], where: 'the chapel' });
  special.set(95, { beat: 'Captain Ferris told Ari in secret that Grell skims the toll money.', facts: [{ about: 'Grell', text: 'Grell skims the toll money at Velmar gate.', holder: 'Captain Ferris', replaces: null, importance: 7 }], present: ['Captain Ferris'], where: 'Velmar gate' });
  special.set(121, { beat: 'Nim fell ill with a grey cough after drinking from the marsh.', importance: 6, emotion: 5, present: ['Nim'] });
  special.set(151, { beat: 'Mara moved out of Saltmere to a farm outside Velmar.', facts: [{ about: 'Mara', text: 'Mara moved to a farm outside Velmar.', holder: 'story', replaces: 'Mara rents a room above the bakery in Saltmere.', importance: 7 }], present: ['Mara'] });
  special.set(171, { beat: 'Ysolde swore she would never forgive Ari for the burned letters.', facts: [{ about: 'Ysolde', text: 'Ysolde hates Ari for burning her letters.', holder: 'story', replaces: null, importance: 8 }], emotion: 9, importance: 8, present: ['Ysolde'] });
  special.set(185, { beat: 'Widow Harl paid Ari twelve silver to find who poisoned her goats.', facts: [{ about: 'Widow Harl', text: 'Widow Harl hired Ari to find who poisoned her goats (twelve silver).', holder: 'story', replaces: null, importance: 7 }], present: ['Widow Harl'] });
  let at = 8 * 3600;
  let where = PLACES[0]!;
  for (let turn = 1; turn <= 240; turn += 2) {
    at += 600 + Math.floor(r() * 3000);
    if (r() < 0.12) where = pick(PLACES);
    const s = special.get(turn);
    const present = s?.present ?? [pick(PEOPLE)];
    const w = s?.where ?? where;
    const p = present[0]!;
    const write: WriteResult = {
      beat: s?.beat ?? pick(FILLER).replace('{p}', p).replace('{w}', w),
      importance: s?.importance ?? (s ? 6 : 2),
      emotion: s?.emotion ?? (s ? 3 : 1),
      who: s?.who ?? [p],
      facts: s?.facts ?? [],
    };
    turns.push({ turn, at, where: w, present, write });
  }
  const questions: BenchQuestion[] = [
    { id: 'ring', query: 'Ari asks where the silver ring ended up.', present: ['Widow Harl'], where: 'the chapel', expect: ['ring', 'well'] },
    { id: 'sister', query: 'How is your sister doing?', present: ['Mara'], where: 'the market', expect: ['lysa'] },
    { id: 'lysa', query: 'I go looking for Lysa.', present: [], where: 'Velmar gate', expect: ['lysa', 'cellar'] },
    { id: 'cart', query: 'Is the cart ready yet?', present: ['Tobin'], where: 'the market', expect: ['cart', 'wheel'] },
    { id: 'home', query: 'I go to visit Mara at her home.', present: [], where: 'the north road', expect: ['farm', 'velmar'], stale: ['bakery'] },
    { id: 'toll', query: 'I watch Grell count the toll at the gate.', present: ['Grell'], where: 'Velmar gate', expect: ['skim', 'toll'] },
    { id: 'nim', query: 'Nim, are you feeling better?', present: ['Nim'], where: 'the market', expect: ['cough'] },
    { id: 'ysolde', query: 'I smile at Ysolde and wave.', present: ['Ysolde'], where: 'the market', expect: ['hate', 'letter'] },
    { id: 'goats', query: 'Any news about the goats?', present: ['Widow Harl'], where: 'the market', expect: ['goat', 'poison'] },
    { id: 'bell', query: 'What did the old monk fear about the tower?', present: [], where: 'the chapel', expect: ['bell', 'hex'], semantic: true },
    { id: 'curse', query: 'Is there a curse on this place of worship?', present: [], where: 'the market', expect: ['bell', 'hex'], semantic: true },
    { id: 'sick', query: 'Who was unwell after the swamp water?', present: [], where: 'the market', expect: ['cough'], semantic: true },
  ];
  return { turns, questions, now: 241, visibleFrom: 221 };
}

/** Load the story into a fresh memory (scenes rolled up as the app would). */
export async function loadBench(story: BenchStory): Promise<MemoryDb> {
  const db = new MemoryDb();
  for (const t of story.turns) {
    applyWrite(db, { turn: t.turn, player: 'Ari', said: '', reply: t.write.beat }, { at: t.at, where: t.where, present: t.present, player: 'Ari', asleep: false }, t.write);
    if (t.turn % 20 === 1) await consolidate(db, { summarize: plainSummary });
  }
  return db;
}

export async function runBench(story: BenchStory, configs: BenchConfig[]): Promise<BenchScore[]> {
  const db = await loadBench(story);
  const out: BenchScore[] = [];
  for (const c of configs) {
    let vi: VectorIndex | null = null;
    if (c.vectors) {
      vi = new VectorIndex(c.vectors);
      await vi.update(itemsOf(db).map((i) => ({ id: i.id, text: i.text })));
    }
    let hits = 0;
    let hitsPlain = 0;
    let hitsSem = 0;
    let stale = 0;
    let tokens = 0;
    const misses: string[] = [];
    for (const q of story.questions) {
      let texts: { text: string; current: boolean }[] = [];
      if (!c.none) {
        const qv = vi ? ((await vi.embedder.embed([q.query], 'query'))[0] ?? null) : null;
        const res = recall(db, { query: q.query, present: q.present, where: q.where, now: story.now, visibleFrom: story.visibleFrom, budget: c.budget ?? 300, links: c.links !== false, vectors: vi, queryVector: qv, ...(c.weights ? { weights: c.weights } : {}) });
        texts = res.items.map((r) => ({ text: r.item.text.toLowerCase(), current: r.item.kind === 'fact' }));
        tokens += res.tokens;
      }
      const hit = texts.some((t) => q.expect.every((w) => t.text.includes(w)));
      if (hit) {
        hits++;
        if (q.semantic) hitsSem++;
        else hitsPlain++;
      } else misses.push(q.id);
      if (q.stale && texts.some((t) => t.current && q.stale!.some((w) => t.text.includes(w)))) stale++;
    }
    const n = story.questions.length;
    const sem = story.questions.filter((q) => q.semantic).length;
    out.push({ name: c.name, hit: hits / n, hitPlain: hitsPlain / (n - sem), hitSemantic: sem ? hitsSem / sem : 0, stale, tokens: Math.round(tokens / n), misses });
  }
  return out;
}

export function benchTable(scores: BenchScore[]): string {
  const pct = (x: number) => `${Math.round(x * 100)}%`.padStart(5);
  const rows = scores.map((s) => `${s.name.padEnd(28)} ${pct(s.hit)} ${pct(s.hitPlain)} ${pct(s.hitSemantic)} ${String(s.stale).padStart(5)} ${String(s.tokens).padStart(6)}  ${s.misses.join(', ')}`);
  return [`${'config'.padEnd(28)}   all words  mean stale tokens  misses`, ...rows].join('\n');
}
