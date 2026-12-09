import { describe, expect, it } from 'vitest';
import { askSafely, validateAnswers } from '../../src/ai/decisions';
import type { DecisionPort } from '../../src/ai/decisions';
import { factQuestion, firstClause, moveQuestions, planMove, readFact, readMemory, readMove, readRerank, rerankQuestions } from '../../src/ai/jev';
import type { MoveRead } from '../../src/ai/jev';

describe('decision answers are checked before use', () => {
  const qs = {
    yes: { type: 'noul', instructions: 'q' },
    pick: { type: 'choice', instructions: 'q', criteria: { a: 'A', b: 'B' } },
    level: { type: 'score', instructions: 'q', criteria: ['low', 'mid', 'high'] },
  } as const;

  it('keeps well-formed answers and drops refusals, wrong types, unknown labels and out-of-range numbers', () => {
    const ok = validateAnswers(qs, {
      yes: { type: 'noul', noul: 0.8 },
      pick: { type: 'choice', choice: 'b', confidence: 0.9, probabilities: { a: 0.1, b: 0.9, zzz: 0.5 } },
      level: { type: 'score', score: 1.4, confidence: 0.7 },
    });
    expect(ok.yes).toEqual({ type: 'noul', p: 0.8 });
    expect(ok.pick).toEqual({ type: 'choice', choice: 'b', confidence: 0.9, probabilities: { a: 0.1, b: 0.9 } });
    expect(ok.level?.score).toBeCloseTo(1.4);

    const bad = validateAnswers(qs, {
      yes: { type: 'refusal' },
      pick: { type: 'choice', choice: 'c', confidence: 1 },
      level: { type: 'score', score: 7 },
    });
    expect(bad).toEqual({});
    expect(validateAnswers(qs, null)).toEqual({});
    expect(validateAnswers(qs, { yes: { type: 'noul', noul: Number.NaN } })).toEqual({});
  });

  it('a failing or slow model gives no answers, and the call is logged either way', async () => {
    const logs: (string | undefined)[] = [];
    const failing: DecisionPort = { label: 'x', decide: async () => Promise.reject(new Error('402: no credit')) };
    expect(await askSafely(failing, { purpose: 't', state: 's', questions: qs }, { log: (_ms, e) => logs.push(e) })).toEqual({});
    const slow: DecisionPort = { label: 'x', decide: () => new Promise(() => undefined) };
    expect(await askSafely(slow, { purpose: 't', state: 's', questions: qs }, { timeoutMs: 20, log: (_ms, e) => logs.push(e) })).toEqual({});
    expect(logs[0]).toMatch(/402/);
    expect(logs[1]).toMatch(/no answer within 20 ms/);
    expect(await askSafely(null, { purpose: 't', state: 's', questions: qs })).toEqual({});
  });
});

describe('the move questions', () => {
  it('ask every independent question in one set, with a description for every option', () => {
    const q = moveQuestions();
    expect(Object.keys(q)).toEqual(['kind', 'skill', 'attribute', 'difficulty', 'situation', 'hands', 'sight', 'game', 'social_game']);
    for (const c of Object.values(q.skill.criteria)) expect(c.length).toBeGreaterThan(2);
    expect(q.game.criteria.lockpicking).toMatch(/Lockpicking/);
    expect(q.difficulty.criteria).toHaveLength(5);
  });

  const read = (patch: Partial<MoveRead>): MoveRead => ({ kind: 'none', kindConf: 0.95, skill: null, skillConf: 0, attribute: null, difficulty: null, situation: 0, hands: false, sight: false, game: null, socialGame: null, ...patch });

  it('skips sure plain moves, settles clear checks and fights itself, and hands the rest to the model with a hint', () => {
    expect(planMove(read({}), 'I sit down.')).toEqual({ use: 'skip' });
    // Unsure "none" still goes to the model.
    expect(planMove(read({ kindConf: 0.6 }), 'I sit down.').use).toBe('model');

    const climb = planMove(read({ kind: 'check', kindConf: 1, skill: 'climbing', skillConf: 0.9, difficulty: 'hard', situation: -1, hands: true, sight: true }), 'I climb the wet wall to the window.');
    expect(climb.use).toBe('direct');
    if (climb.use === 'direct') {
      expect(climb.decision).toMatchObject({ kind: 'check', skill: 'climbing', difficulty: 'hard', hands: true, sight: true, what: 'climb the wet wall to the window' });
      expect(climb.decision.modifiers).toEqual([{ why: 'the situation works against it', value: -1 }]);
    }

    const social = planMove(read({ kind: 'social', kindConf: 1, socialGame: 'deceive' }), '"I am the baron\'s courier."');
    expect(social).toMatchObject({ use: 'model' });
    if (social.use === 'model') expect(social.hint).toMatch(/"social" \(social game: deceive\) with 100% confidence/);

    // A check whose skill Jev is unsure of goes to the model too.
    expect(planMove(read({ kind: 'check', kindConf: 1, skill: 'stealth', skillConf: 0.2 }), 'x').use).toBe('model');
    expect(planMove(null, 'x')).toEqual({ use: 'model', hint: '' });
  });

  it('reads the answers with the difficulty calibration and a clamped situation', () => {
    const r = readMove({
      kind: { type: 'choice', choice: 'check', confidence: 1, probabilities: {} },
      skill: { type: 'choice', choice: 'pickpocket', confidence: 0.8, probabilities: {} },
      difficulty: { type: 'score', score: 2.7, confidence: 0.6 },
      situation: { type: 'score', score: 0.2, confidence: 0.6 },
      hands: { type: 'noul', p: 0.9 },
      game: { type: 'choice', choice: 'no_game', confidence: 0.9, probabilities: {} },
    })!;
    expect(r).toMatchObject({ kind: 'check', skill: 'pickpocket', difficulty: 'hard', situation: -2, hands: true, sight: false, game: null });
    expect(readMove({})).toBeNull();
  });

  it('shortens a move to what is attempted', () => {
    expect(firstClause('I brush past him and try to lift the purse. Then I walk on.')).toBe('brush past him and try to lift the purse');
    expect(firstClause('*We sneak along the hedge*')).toBe('sneak along the hedge');
  });
});

describe('memory questions', () => {
  it('maps the 0-4 scales onto the memory 0-10 and reads fact verdicts by number', () => {
    expect(readMemory({ importance: { type: 'score', score: 3, confidence: 1 }, emotion: { type: 'score', score: 1, confidence: 1 }, spoken_fact: { type: 'noul', p: 0.7 } })).toEqual({ importance: 7.5, emotion: 2.5, spokenFact: 0.7 });
    const held = [
      { id: 'f1', text: 'Tobin owes forty silver to the Greyhands.' },
      { id: 'f2', text: 'Tobin hides in the mill.' },
    ];
    const q = factQuestion('Tobin paid the Greyhands back.', held);
    expect(Object.keys(q.criteria)).toEqual(['add', 'same_1', 'changes_1', 'same_2', 'changes_2']);
    expect(readFact({ choice: 'changes_1', confidence: 0.9 }, held)).toEqual({ kind: 'update', target: 'f1' });
    expect(readFact({ choice: 'same_2', confidence: 0.9 }, held)).toEqual({ kind: 'same', target: 'f2' });
    expect(readFact({ choice: 'add', confidence: 0.9 }, held)).toEqual({ kind: 'add' });
    // Unsure or unknown: the memory's own matching decides.
    expect(readFact({ choice: 'changes_1', confidence: 0.3 }, held)).toBeNull();
    expect(readFact({ choice: 'changes_9', confidence: 0.9 }, held)).toBeNull();
  });

  it('asks one relevance score per recall candidate', () => {
    const q = rerankQuestions([{ text: 'a' }, { text: 'b' }]);
    expect(Object.keys(q)).toEqual(['m0', 'm1']);
    expect(readRerank({ m0: { type: 'score', score: 3, confidence: 1 } }, 2)).toEqual([1, null]);
  });
});

describe('optional trackers woken by the decision model', () => {
  it('adds to the keywords and the state gate, for the exact text it judged, and never switches a module off', async () => {
    const { ModuleRegistry } = await import('../../src/systems/tracker/framework');
    const reg = new ModuleRegistry();
    reg.register({ id: 'privy', label: 'Privy', optional: true, keywords: ['privy'], ask: { instructions: 'q', true: 't', false: 'f' }, relevance: () => 0 });
    const world = { tracker: { modules: { privy: { enabled: true } } } } as never;
    const text = 'She squirms on the bench, legs crossed, eyes on the back door.';
    expect(reg.askable(world).map((m) => m.id)).toEqual(['privy']);
    expect(reg.relevant(world, text).map((m) => m.id)).toEqual([]);
    reg.setHints(text, { privy: 0.8 });
    expect(reg.relevant(world, text).map((m) => m.id)).toEqual(['privy']);
    expect(reg.relevant(world, `${text} Later.`).map((m) => m.id)).toEqual([]);
    reg.setHints('I go to the privy.', { privy: 0.1 });
    expect(reg.relevant(world, 'I go to the privy.').map((m) => m.id)).toEqual(['privy']);
  });
});
