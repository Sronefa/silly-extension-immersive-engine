import { describe, expect, it } from 'vitest';
import { MemoryDb } from '../../src/memory/db';
import { HashEmbedder, VectorIndex } from '../../src/memory/embed';
import { recall } from '../../src/memory/recall';
import { MemoryService } from '../../src/memory/service';
import type { MemMessage, MemoryJob } from '../../src/memory/service';
import { consolidate, plainSummary, storySoFar } from '../../src/memory/story';
import { parseWrite } from '../../src/memory/writer';

function storage() {
  const m = new Map<string, unknown>();
  return { m, get: async (k: string) => structuredClone(m.get(k)), set: async (k: string, v: unknown) => void m.set(k, structuredClone(v)), remove: async (k: string) => void m.delete(k) };
}

describe('memory db', () => {
  it('supersedes a changed fact (dated, kept) and reinforces a repeated one', () => {
    const db = new MemoryDb();
    db.addFact({ about: 'Mara', text: 'Mara lives above the bakery in Saltmere.' }, 2, 1000);
    expect(db.addFact({ about: 'Mara', text: 'Mara lives above the bakery in Saltmere.' }, 3, 1100)!.kind).toBe('reinforce');
    const r = db.addFact({ about: 'Mara', text: 'Mara moved to a farm outside Velmar.', replaces: 'Mara lives above the bakery in Saltmere' }, 9, 5000)!;
    expect(r.kind).toBe('supersede');
    expect(db.current('mara').map((f) => f.text)).toEqual(['Mara moved to a farm outside Velmar.']);
    const old = db.doc.facts.find((f) => f.text.includes('bakery'))!;
    expect(old.until).toBe(9);
    // A negation flips a held fact without being told.
    db.addFact({ about: 'Tobin', text: 'Tobin trusts Ari.' }, 4, null);
    expect(db.addFact({ about: 'Tobin', text: 'Tobin no longer trusts Ari.' }, 6, null)!.kind).toBe('supersede');
  });

  it('takes back what a reply made when it is swiped or deleted', () => {
    const db = new MemoryDb();
    db.addEvent({ turn: 1, at: 0, kind: 'beat', text: 'Ari met Mara at the docks.', who: ['Ari', 'Mara'], where: 'Saltmere' });
    db.addFact({ about: 'Mara', text: 'Mara is a smuggler.' }, 1, 0);
    db.addEvent({ turn: 3, at: 0, kind: 'beat', text: 'Mara asked Ari to carry a crate to Velmar.', who: ['Mara'] });
    db.addFact({ about: 'Mara', text: 'Mara is an honest fishmonger.', replaces: 'Mara is a smuggler' }, 3, 0);
    db.rewind(3);
    expect(db.doc.events.map((e) => e.turn)).toEqual([1]);
    expect(db.current('mara').map((f) => f.text)).toEqual(['Mara is a smuggler.']);
    expect(db.doc.links['ari|mara']?.weight).toBe(1);
  });
});

describe('recall', () => {
  it('finds the relevant memory by words, by who is here and by links; pins important facts about who is here', async () => {
    const db = new MemoryDb();
    db.addEvent({ turn: 1, at: 0, kind: 'beat', text: 'Ari bought a lantern from Old Brannoc.', who: ['Ari', 'Old Brannoc'], where: 'Saltmere', importance: 0.2 });
    db.addEvent({ turn: 3, at: 0, kind: 'beat', text: 'Mara whispered that the harbour master takes bribes.', who: ['Mara', 'Harbour master'], where: 'Saltmere', importance: 0.6, emotion: 0.4 });
    db.addFact({ about: 'Mara', text: 'Mara owes Ari five silver.', importance: 0.8 }, 3, 0);
    for (let t = 5; t < 60; t += 2) db.addEvent({ turn: t, at: 0, kind: 'beat', text: `Ari walked the road and watched the fields, step ${t}.`, who: ['Ari'], importance: 0.1 });
    const r = recall(db, { query: 'I ask about the harbour master.', present: ['Mara'], where: 'Saltmere', now: 60, visibleFrom: 55, budget: 120 });
    const texts = r.items.map((i) => i.item.text);
    expect(texts[0]).toBe('Mara owes Ari five silver.');
    expect(texts).toContain('Mara whispered that the harbour master takes bribes.');
    expect(r.text).toContain('Facts:');
    expect(r.tokens).toBeLessThanOrEqual(120);
    // Nothing from the turns the prompt shows already.
    expect(r.items.every((i) => i.item.kind !== 'event' || i.item.turn < 55)).toBe(true);
  });

  it('uses vectors when there are some', async () => {
    const db = new MemoryDb();
    db.addEvent({ turn: 1, at: 0, kind: 'beat', text: 'The blacksmith forged a sword with a crooked hilt.', who: [], importance: 0.2 });
    db.addEvent({ turn: 2, at: 0, kind: 'beat', text: 'Rain fell on the market.', who: [], importance: 0.2 });
    const vi = new VectorIndex(new HashEmbedder());
    await vi.update([...db.doc.events.map((e) => ({ id: e.id, text: e.text }))]);
    const [q] = await vi.embedder.embed(['swords and blacksmiths'], 'query');
    const r = recall(db, { query: 'swords and blacksmiths', now: 3, budget: 30, vectors: vi, queryVector: q! });
    expect(r.items[0]!.item.text).toContain('sword');
  });
});

describe('story tree', () => {
  it('rolls beats into scenes at a new place and tells the story so far at the coarsest zoom', async () => {
    const db = new MemoryDb();
    for (let t = 1; t <= 10; t++) db.addEvent({ turn: t, at: t * 600, kind: 'beat', text: `Beat ${t} in the inn.`, where: 'Inn' });
    for (let t = 11; t <= 13; t++) db.addEvent({ turn: t, at: t * 600, kind: 'beat', text: `Beat ${t} on the road.`, where: 'Road' });
    const made = await consolidate(db, { summarize: plainSummary });
    expect(made.map((n) => [n.level, n.fromTurn, n.toTurn])).toEqual([
      ['scene', 1, 8],
      ['scene', 9, 10],
    ]);
    const s = storySoFar(db, 13, 400);
    expect(s.text).toContain('Beat 1 in the inn.');
    expect(s.text).toContain('Beat 11 on the road.');
    expect(s.text).not.toContain('Beat 13');
  });
});

describe('memory service', () => {
  const chatOf = (...texts: string[]): MemMessage[] => texts.map((text, id) => ({ id, isUser: id % 2 === 1, isSystem: false, text }));

  it('writes each reply through the decider slot, rewrites a swiped one from its cache, and keeps it all in storage', async () => {
    const st = storage();
    const jobs: MemoryJob[] = [];
    const svc = new MemoryService({
      storage: st,
      complete: async (job) => {
        jobs.push(job);
        if (job.type === 'memory-summary') return '{"title":"t","text":"summary"}';
        const reply = job.prompt.split('Narrator:\n')[1]!.split('\n')[0]!;
        return JSON.stringify({ beat: `Beat: ${reply}`, importance: 5, emotion: 2, who: ['Mara'], facts: reply.includes('owe') ? [{ about: 'Mara', text: 'Mara owes Ari five silver.', holder: 'story', replaces: null, importance: 8 }] : [] });
      },
      view: () => ({ at: 3600, where: 'The Tallow Candle', present: ['Mara'], player: 'Ari', asleep: false }),
    });
    await svc.open('c1');
    let chat = chatOf('The inn is warm.', 'Hello Mara.', 'Mara says you owe me nothing, I owe you five silver.');
    await svc.sync(chat, 'Ari');
    expect(svc.db.current().map((f) => f.text)).toEqual(['Mara owes Ari five silver.']);
    expect(svc.db.doc.events.filter((e) => e.kind === 'beat').map((e) => e.turn)).toEqual([0, 2]);
    const calls = jobs.length;
    // Swipe: another text for reply 2, then back to the first one (cached, no call).
    chat = chatOf('The inn is warm.', 'Hello Mara.', 'Mara shrugs.');
    await svc.sync(chat, 'Ari');
    expect(svc.db.current()).toEqual([]);
    chat = chatOf('The inn is warm.', 'Hello Mara.', 'Mara says you owe me nothing, I owe you five silver.');
    await svc.sync(chat, 'Ari');
    expect(jobs.length).toBe(calls + 1);
    expect(svc.db.current().map((f) => f.text)).toEqual(['Mara owes Ari five silver.']);
    // A fresh service reads it back.
    const again = new MemoryService({ storage: st, complete: null });
    await again.open('c1');
    expect(again.db.doc.events.length).toBe(svc.db.doc.events.length);
    const m = await again.forPrompt({ query: 'Mara, the silver', present: ['Mara'], where: 'The Tallow Candle', now: 3, visibleFrom: 3, recallBudget: 200, storyBudget: 200 });
    expect(m.recall.text).toContain('Mara owes Ari five silver.');
    expect(m.story.text).toContain('Beat: The inn is warm.');
    // Delete back to the start.
    await again.sync(chatOf('The inn is warm.'), 'Ari');
    expect(again.db.doc.events.every((e) => e.turn === 0)).toBe(true);
  });

  it('falls back to plain beats when the writer fails', async () => {
    const svc = new MemoryService({ storage: storage(), complete: async () => 'not json' });
    await svc.open('c2');
    await svc.sync(chatOf('A long road runs east. Wind moves the grass.'), 'Ari');
    expect(svc.db.doc.events[0]!.text).toBe('A long road runs east. Wind moves the grass.');
    expect(parseWrite('```json\n{"beat":"x","importance":3,"emotion":1,"who":[],"facts":[]}\n```')!.beat).toBe('x');
  });
});
