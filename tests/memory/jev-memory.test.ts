import { describe, expect, it } from 'vitest';
import { validateAnswers } from '../../src/ai/decisions';
import type { Question } from '../../src/ai/decisions';
import { MemoryService } from '../../src/memory/service';
import type { MemMessage } from '../../src/memory/service';

function storage() {
  const m = new Map<string, unknown>();
  return { get: async (k: string) => structuredClone(m.get(k)), set: async (k: string, v: unknown) => void m.set(k, structuredClone(v)), remove: async (k: string) => void m.delete(k) };
}
const chatOf = (...texts: string[]): MemMessage[] => texts.map((text, id) => ({ id, isUser: id % 2 === 1, isSystem: false, text }));

/** A scripted decision model: `answer(purpose, questions)` returns raw answers, checked like the real ones. */
function jev(answer: (purpose: string, questions: Record<string, Question>, state: unknown) => Record<string, unknown>) {
  const calls: { purpose: string; questions: Record<string, Question> }[] = [];
  const ask = async <Q extends Record<string, Question>>(purpose: string, state: unknown, questions: Q) => {
    calls.push({ purpose, questions });
    return validateAnswers(questions, answer(purpose, questions, state));
  };
  return { ask, calls };
}

describe('memory with a decision model', () => {
  it('takes importance and feeling from Jev, and lets it judge a reworded change to a held fact', async () => {
    const facts: Record<number, { about: string; text: string }[]> = {
      2: [{ about: 'Mara', text: 'Mara owes Ari five silver.' }],
      4: [{ about: 'Mara', text: 'Mara settled her debt with Ari in full.' }],
    };
    let turn = 0;
    const j = jev((purpose, questions) => {
      if (purpose === 'memory') return { importance: { type: 'score', score: 3, confidence: 0.9 }, emotion: { type: 'score', score: 2, confidence: 0.8 }, spoken_fact: { type: 'noul', noul: 0.9 } };
      if (purpose === 'memory-facts') {
        const q = questions.f0 as { instructions: string };
        // "settled her debt" changes the held debt.
        if (q.instructions.includes('settled')) return { f0: { type: 'choice', choice: 'changes_1', confidence: 0.92 } };
        return { f0: { type: 'choice', choice: 'same_1', confidence: 0.9 } };
      }
      return {};
    });
    const svc = new MemoryService({
      storage: storage(),
      complete: async (job) => {
        const reply = job.prompt.split('Narrator:\n')[1]!.split('\n')[0]!;
        turn += 2;
        return JSON.stringify({ beat: `Beat: ${reply}`, importance: 1, emotion: 9, who: ['Mara'], facts: (facts[turn] ?? []).map((f) => ({ ...f, holder: 'story', replaces: null, importance: 8 })) });
      },
      ask: j.ask,
    });
    await svc.open('c1');
    // Turn 0 has no player line; the first fact comes with turn 2.
    turn = 0;
    await svc.sync(chatOf('The inn is warm.'), 'Ari');
    turn = 0;
    await svc.sync(chatOf('The inn is warm.', 'Hello Mara.', 'Mara says she owes you five silver.'), 'Ari');
    const beat = svc.db.doc.events.filter((e) => e.kind === 'beat').at(-1)!;
    // Jev's 3 of 4 and 2 of 4 replace the writer's 1 and 9.
    expect(beat.importance).toBeCloseTo(0.75);
    expect(beat.emotion).toBeCloseTo(0.5);
    expect(svc.db.current().map((f) => f.text)).toEqual(['Mara owes Ari five silver.']);
    await svc.sync(chatOf('The inn is warm.', 'Hello Mara.', 'Mara says she owes you five silver.', 'Here.', 'Mara counts the coins into your palm.'), 'Ari');
    // Word matching alone would keep both; Jev saw that the debt was settled.
    expect(svc.db.current().map((f) => f.text)).toEqual(['Mara settled her debt with Ari in full.']);
    const old = svc.db.doc.facts.find((f) => f.text === 'Mara owes Ari five silver.')!;
    expect(old.until).toBe(4);
    expect(j.calls.some((c) => c.purpose === 'memory-facts')).toBe(true);
  });

  it('re-reads the best recall candidates with Jev and lets its verdict reorder them', async () => {
    const j = jev((purpose, questions, state) => {
      if (purpose !== 'recall') return {};
      // Jev knows the ford matters for crossing the river; the bread is unrelated.
      const out: Record<string, unknown> = {};
      for (const [k, q] of Object.entries(questions)) out[k] = { type: 'score', score: (q as { instructions: string }).instructions.includes('ford') ? 3 : 0, confidence: 0.9 };
      expect(JSON.stringify(state)).toContain('cross');
      return out;
    });
    const beats = ['You bought river bread from the river baker for the river crossing.', 'The hermit says the bridge washed out; travellers use the old ford downstream.'];
    let i = 0;
    const svc = new MemoryService({
      storage: storage(),
      complete: async () => JSON.stringify({ beat: beats[i++] ?? 'Beat.', importance: 3, emotion: 0, who: [], facts: [] }),
      ask: j.ask,
    });
    await svc.open('c2');
    await svc.sync(chatOf('a', 'b', 'c'), 'Ari');
    const without = await new MemoryService({ storage: storage(), complete: null }).forPrompt({ query: 'x', present: [], where: null, now: 0, visibleFrom: 0, recallBudget: 0, storyBudget: 0 });
    expect(without.recall.items).toEqual([]);
    const m = await svc.forPrompt({ query: 'We must cross the river before night.', present: [], where: null, now: 40, visibleFrom: 40, recallBudget: 400, storyBudget: 0 });
    expect(m.recall.items[0]!.item.text).toContain('ford');
    expect(j.calls.some((c) => c.purpose === 'recall')).toBe(true);
  });

  it('works on without answers: the writer numbers and word matching stay', async () => {
    const svc = new MemoryService({
      storage: storage(),
      complete: async () => JSON.stringify({ beat: 'Mara pours ale.', importance: 2, emotion: 1, who: ['Mara'], facts: [] }),
      ask: async () => ({}),
    });
    await svc.open('c3');
    await svc.sync(chatOf('Mara pours ale.'), 'Ari');
    expect(svc.db.doc.events.find((e) => e.kind === 'beat')!.importance).toBeCloseTo(0.2);
  });
});
