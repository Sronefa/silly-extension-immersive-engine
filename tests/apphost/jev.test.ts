import { describe, expect, it } from 'vitest';
import { memoryBridge } from '../../src/apphost/bridge';
import { AppHost } from '../../src/apphost/host';
import { buildDecide, buildGenerate, decisionsUrl, parseDecide } from '../../src/apphost/providers';
import { MemoryKV } from '../../src/apphost/store';

describe('decision-model providers', () => {
  it('find the decisions endpoint of each service from a bare address or take a full one as typed', () => {
    expect(decisionsUrl({ baseUrl: '' })).toBe('https://nano-gpt.com/api/v1/decisions');
    expect(decisionsUrl({ baseUrl: 'nano-gpt.com' })).toBe('https://nano-gpt.com/api/v1/decisions');
    expect(decisionsUrl({ baseUrl: 'https://api.nano-gpt.com/api/v1' })).toBe('https://api.nano-gpt.com/api/v1/decisions');
    expect(decisionsUrl({ baseUrl: 'https://openrouter.ai/api/v1' })).toBe('https://openrouter.ai/api/alpha/decisions');
    expect(decisionsUrl({ baseUrl: 'https://api.typesafe.ai' })).toBe('https://api.typesafe.ai/v1/systemone');
    expect(decisionsUrl({ baseUrl: 'https://api.aimlapi.com/v1' })).toBe('https://api.aimlapi.com/v1/decisions');
    expect(decisionsUrl({ baseUrl: 'https://my.proxy/x/decisions' })).toBe('https://my.proxy/x/decisions');
  });

  it('send model, state and questions with a bearer key, and read answers from the reply', () => {
    const call = buildDecide({ baseUrl: '' }, 'typesafe/jev-latest', { a: 1 }, { q: { type: 'noul', instructions: 'x' } });
    expect(call).toMatchObject({ method: 'POST', auth: 'bearer' });
    expect(JSON.parse(call.body!)).toEqual({ model: 'typesafe/jev-latest', state: { a: 1 }, questions: { q: { type: 'noul', instructions: 'x' } } });
    expect(parseDecide(JSON.stringify({ model: 'jev-1.14.0', answers: { q: { type: 'noul', noul: 0.4 } }, usage: { input_tokens: 90 } }))).toEqual({ answers: { q: { type: 'noul', noul: 0.4 } }, model: 'jev-1.14.0', inputTokens: 90 });
    expect(() => buildGenerate({ kind: 'decisions', baseUrl: '' }, [], { model: 'm', maxTokens: 9 })).toThrow(/writes no text/);
  });
});

describe('Jev in the decider slot of the app', () => {
  async function makeHost() {
    const bridge = memoryBridge((call) => {
      if (call.url.endsWith('/decisions')) {
        const q = JSON.parse(call.body!).questions as Record<string, unknown>;
        return { status: 200, body: JSON.stringify({ answers: Object.fromEntries(Object.keys(q).map((k) => [k, { type: 'noul', noul: 0.9 }])) }) };
      }
      return { status: 200, body: JSON.stringify({ choices: [{ message: { content: 'ok' } }] }) };
    });
    const host = await AppHost.create(bridge, { app: new MemoryKV(), bulk: new MemoryKV() });
    host.setAiConfig({
      providers: [
        { id: 'p1', kind: 'openai', name: 'Router', baseUrl: 'http://x/v1', hasKey: true, models: ['story', 'side'] },
        { id: 'j1', kind: 'decisions', name: 'Jev', baseUrl: '', hasKey: true, models: ['typesafe/jev-latest'] },
      ],
      story: 'p1::story',
      side: 'p1::side',
      decider: 'j1::typesafe/jev-latest',
      context: 8000,
      reply: 300,
      stream: false,
    });
    return { host, bridge };
  }

  it('offers a checked decision port through the native side, and keeps the writing on the side model', async () => {
    const { host, bridge } = await makeHost();
    expect(host.ai.profiles().map((p) => p.id)).toEqual(['p1::story', 'p1::side']);
    expect(host.ai.deciderProfiles()[0]!.id).toBe('j1::typesafe/jev-latest');
    expect(host.deciderProfile()).toBe('p1::side');
    const port = host.decisions()!;
    expect(port.label).toBe('typesafe/jev-latest');
    const a = await port.decide({ purpose: 't', state: 's', questions: { served: { type: 'noul', instructions: 'Served?' }, pick: { type: 'choice', instructions: 'x', criteria: { a: 'A' } } } });
    // The noul is kept; the choice came back as a noul and is dropped.
    expect(a).toEqual({ served: { type: 'noul', p: 0.9 } });
    const call = bridge.calls.at(-1)!;
    expect(call).toMatchObject({ url: 'https://nano-gpt.com/api/v1/decisions', secretId: 'provider:j1', auth: 'bearer' });
    expect(await host.ai.test(host.aiConfig.value.providers[1]!, 'typesafe/jev-latest')).toMatch(/90% sure a drink was served/);
    // With a language model in the slot there is no decision port.
    host.setAiConfig({ ...host.aiConfig.value, decider: 'p1::side' });
    expect(host.decisions()).toBeNull();
  });
});

describe('a failing decision service', () => {
  it('rests for a while after 3 failures in a row, so turns are not slowed by a dead service', async () => {
    const bridge = memoryBridge(() => ({ status: 402, body: JSON.stringify({ error: { message: 'Insufficient credits' } }) }));
    const host = await AppHost.create(bridge, { app: new MemoryKV(), bulk: new MemoryKV() });
    host.setAiConfig({ providers: [{ id: 'j1', kind: 'decisions', name: 'Jev', baseUrl: '', hasKey: true, models: ['typesafe/jev-latest'] }], story: '', side: '', decider: 'j1::typesafe/jev-latest', context: 8000, reply: 300, stream: false });
    const q = { x: { type: 'noul' as const, instructions: 'x' } };
    for (let i = 0; i < 3; i++) await expect(host.decisions()!.decide({ purpose: 't', state: 's', questions: q })).rejects.toThrow(/402/);
    expect(host.decisions()).toBeNull();
  });
});
