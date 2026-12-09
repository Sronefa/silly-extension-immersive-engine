// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { DECIDER_MARKER } from '../../src/ai/decider';
import { validateAnswers } from '../../src/ai/decisions';
import type { DecisionPort, Question } from '../../src/ai/decisions';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { FakeHost } from '../../src/host/fake';

type Raw = Record<string, unknown>;
const choice = (c: string, confidence = 0.97) => ({ type: 'choice', choice: c, confidence });
const score = (s: number) => ({ type: 'score', score: s, confidence: 0.8 });
const noul = (p: number) => ({ type: 'noul', noul: p });

const inn = { name: 'The Crooked Mug', kind: 'inn', within: 'Harrowford', nameKnown: true, knownAs: '', description: 'A low inn.' };
const mira = { name: 'Mira', knownAs: '', nameKnown: true, description: 'a barmaid', secret: '' };

/** The engine with a scripted Jev: `moves` maps a word in the player's line to Jev's answers for it. */
function setup(moves: Record<string, Raw>, failing = false) {
  const host = new FakeHost();
  host.names = { user: 'Ari', character: 'Narrator' };
  const deciderPrompts: string[] = [];
  host.responder = (req) => {
    if (req.prompt.startsWith(EXTRACTION_MARKER)) return JSON.stringify(req.prompt.includes('⟦open⟧') ? { activity: 'talk', minutes: 2, location: inn, present: [mira] } : { activity: 'talk', minutes: 1 });
    if (req.prompt.startsWith(DECIDER_MARKER)) {
      deciderPrompts.push(req.prompt);
      return JSON.stringify({ kind: 'none' });
    }
    return '{}';
  };
  const asked: { purpose: string; state: unknown }[] = [];
  const port: DecisionPort = {
    label: 'jev-test',
    async decide<Q extends Record<string, Question>>(r: { purpose: string; state: unknown; questions: Q }) {
      asked.push({ purpose: r.purpose, state: r.state });
      if (failing) throw new Error('503: overloaded');
      if (r.purpose !== 'move') return validateAnswers(r.questions, {});
      const line = String((r.state as { player_move?: string }).player_move ?? '');
      const key = Object.keys(moves).find((k) => line.includes(k));
      return validateAnswers(r.questions, key ? moves[key] : {});
    },
  };
  host.decisionsPort = port;
  return { host, deciderPrompts, asked };
}

async function turn(host: FakeHost, app: EngineApp, player: string, reply: string): Promise<string> {
  host.send(player);
  await host.interceptor!([], 8192, () => {}, 'normal');
  const outcome = host.prompts.get('outcome')?.text ?? '';
  host.receive(reply);
  host.emit('generation-ended');
  await app.idle();
  return outcome;
}

async function start(host: FakeHost) {
  host.openChat('c-jev');
  const app = new EngineApp(host, { saveDelay: 0 });
  await app.start();
  await app.idle();
  host.receive('The Crooked Mug is warm. Mira wipes the counter. ⟦open⟧');
  await app.idle();
  return app;
}

describe('Jev as the decision model of a classic-chat turn', () => {
  const MOVES: Record<string, Raw> = {
    'order an ale': { kind: choice('none', 0.95) },
    climb: { kind: choice('check', 1), skill: choice('climbing', 0.9), difficulty: score(2.8), situation: score(1), hands: noul(0.95), sight: noul(0.9) },
    courier: { kind: choice('social', 1), social_game: choice('deceive', 0.8) },
  };

  it('skips the language model for a plain move, settles a clear check itself, and passes its reading on for a social move', async () => {
    const { host, deciderPrompts, asked } = setup(MOVES);
    const app = await start(host);

    const o1 = await turn(host, app, 'I sit at the bar and order an ale.', 'Mira slides a mug over.');
    expect(o1).toBe('');
    expect(deciderPrompts).toHaveLength(0);

    const o2 = await turn(host, app, 'I climb the wet back wall to the open window.', 'You haul yourself up.');
    expect(deciderPrompts).toHaveLength(0);
    expect(o2).toMatch(/ENGINE RESULT for the player's attempt \(climb the wet back wall to the open window\)/);
    const out = app.world.value!.mechanics.outcomes.at(-1)!;
    expect(out.kind).toBe('check');
    expect(out.factors.join(' ')).toMatch(/situation works against it/);

    await turn(host, app, '"I am the baron\'s courier," I tell Mira.', 'Mira narrows her eyes.');
    expect(deciderPrompts).toHaveLength(1);
    expect(deciderPrompts[0]).toMatch(/A classifier read this move as "social" \(social game: deceive\)/);
    expect(asked.filter((a) => a.purpose === 'move')).toHaveLength(3);
    // Every call shows in the side-job list.
    expect(app.gateway.history.filter((r) => r.type === 'jev:move' && r.status === 'ok')).toHaveLength(3);
  });

  it('falls back to the language model when Jev fails, and logs the failure', async () => {
    const { host, deciderPrompts } = setup(MOVES, true);
    const app = await start(host);
    await turn(host, app, 'I sit at the bar and order an ale.', 'Mira slides a mug over.');
    expect(deciderPrompts).toHaveLength(1);
    expect(deciderPrompts[0]).not.toMatch(/classifier/);
    expect(app.gateway.history.find((r) => r.type === 'jev:move')).toMatchObject({ status: 'failed', error: '503: overloaded' });
  });

  it('a line with a tapped approach chip goes straight to the language model', async () => {
    const { host, deciderPrompts, asked } = setup(MOVES);
    const app = await start(host);
    app.approachHint.value = 'flattery';
    await turn(host, app, 'I sit at the bar and order an ale.', 'Mira nods.');
    expect(asked.filter((a) => a.purpose === 'move')).toHaveLength(0);
    expect(deciderPrompts).toHaveLength(1);
  });
});
