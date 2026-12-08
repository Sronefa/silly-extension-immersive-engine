import { describe, expect, it } from 'vitest';
import { buildGenerate, buildListModels, errorOf, foldTurns, parseGenerate, parseListModels, StreamParser } from '../../src/apphost/providers';
import type { ChatTurn } from '../../src/apphost/providers';

const turns: ChatTurn[] = [
  { role: 'system', content: 'You narrate.' },
  { role: 'system', content: 'World facts.' },
  { role: 'assistant', content: 'The fire burns low.' },
  { role: 'user', content: 'I sit down.' },
  { role: 'system', content: 'State: evening.' },
];

describe('folding a chat for strict providers', () => {
  it('lifts leading system turns, opens with the user and turns later system notes into bracketed user text', () => {
    const f = foldTurns(turns);
    expect(f.system).toBe('You narrate.\n\nWorld facts.');
    expect(f.turns).toEqual([
      { role: 'user', content: '[Begin.]' },
      { role: 'assistant', content: 'The fire burns low.' },
      { role: 'user', content: 'I sit down.\n\n[State: evening.]' },
    ]);
  });
  it('ends on a user turn', () => {
    expect(foldTurns([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]).turns.at(-1)).toEqual({ role: 'user', content: '[Continue.]' });
  });
});

describe('requests', () => {
  it('OpenAI-compatible: messages as written, bearer key, JSON schema as response_format', () => {
    const c = buildGenerate({ kind: 'openai', baseUrl: 'http://localhost:1234/v1/' }, turns, { model: 'm', maxTokens: 50, jsonSchema: { name: 'x', value: { type: 'object' } } });
    expect(c.url).toBe('http://localhost:1234/v1/chat/completions');
    expect(c.auth).toBe('bearer');
    const body = JSON.parse(c.body!);
    expect(body.messages).toHaveLength(5);
    expect(body.response_format.json_schema.schema).toEqual({ type: 'object' });
    expect(body.temperature).toBeUndefined();
  });
  it('Anthropic: system on top, x-api-key, output_config for JSON, no temperature', () => {
    const c = buildGenerate({ kind: 'anthropic', baseUrl: '' }, turns, { model: 'claude-opus-5-5', maxTokens: 900, jsonSchema: { name: 'x', value: { type: 'object' } }, stream: true });
    expect(c.url).toBe('https://api.anthropic.com/v1/messages');
    expect(c.auth).toBe('x-api-key');
    expect(c.headers['anthropic-version']).toBe('2023-06-01');
    const body = JSON.parse(c.body!);
    expect(body.system).toBe('You narrate.\n\nWorld facts.');
    expect(body.messages[0].role).toBe('user');
    expect(body.output_config).toEqual({ format: { type: 'json_schema', schema: { type: 'object' } } });
    expect(body.stream).toBe(true);
    expect('temperature' in body).toBe(false);
  });
  it('Gemini: contents with model role, systemInstruction, SSE url when streaming', () => {
    const c = buildGenerate({ kind: 'gemini', baseUrl: '' }, turns, { model: 'models/gemini-2.5-flash', maxTokens: 100, stream: true });
    expect(c.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
    expect(c.auth).toBe('x-goog-api-key');
    const body = JSON.parse(c.body!);
    expect(body.systemInstruction.parts[0].text).toContain('You narrate.');
    expect(body.contents[1]).toEqual({ role: 'model', parts: [{ text: 'The fire burns low.' }] });
  });
  it('model lists', () => {
    expect(buildListModels({ kind: 'anthropic', baseUrl: '' }).url).toBe('https://api.anthropic.com/v1/models?limit=1000');
    expect(parseListModels('openai', JSON.stringify({ data: [{ id: 'b' }, { id: 'a' }] }))).toEqual(['a', 'b']);
    expect(parseListModels('gemini', JSON.stringify({ models: [{ name: 'models/g1', supportedGenerationMethods: ['generateContent'] }, { name: 'models/e', supportedGenerationMethods: ['embedContent'] }] }))).toEqual(['g1']);
  });
});

describe('answers', () => {
  it('reads whole answers from each provider', () => {
    expect(parseGenerate('openai', JSON.stringify({ choices: [{ message: { content: 'hi' } }] }))).toBe('hi');
    expect(parseGenerate('anthropic', JSON.stringify({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'hi' }], stop_reason: 'end_turn' }))).toBe('hi');
    expect(() => parseGenerate('anthropic', JSON.stringify({ content: [], stop_reason: 'refusal' }))).toThrow(/declined/);
    expect(parseGenerate('gemini', JSON.stringify({ candidates: [{ content: { parts: [{ text: 'th', thought: true }, { text: 'hi' }] } }] }))).toBe('hi');
  });
  it('streams split across chunk borders', () => {
    const p = new StreamParser('anthropic');
    const ev = (d: unknown) => `event: x\ndata: ${JSON.stringify(d)}\n\n`;
    const whole = ev({ type: 'message_start' }) + ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } }) + ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } });
    let out = '';
    for (let i = 0; i < whole.length; i += 7) out += p.push(whole.slice(i, i + 7));
    out += p.end();
    expect(out).toBe('Hello');
    const o = new StreamParser('openai');
    expect(o.push('data: {"choices":[{"delta":{"content":"a"}}]}\n\ndata: [DONE]\n')).toBe('a');
  });
  it('turns errors into readable messages', () => {
    expect(errorOf(401, JSON.stringify({ error: { message: 'invalid x-api-key' } })).message).toBe('401: invalid x-api-key (check the API key)');
  });
});

describe('addresses typed without http', () => {
  it('local servers get http, the rest https; full addresses stay as typed', async () => {
    const { withScheme, baseOf } = await import('../../src/apphost/providers');
    expect(withScheme('192.168.1.20:1234/v1')).toBe('http://192.168.1.20:1234/v1');
    expect(withScheme('localhost:11434/v1')).toBe('http://localhost:11434/v1');
    expect(withScheme('my-pc.local:5001/v1')).toBe('http://my-pc.local:5001/v1');
    expect(withScheme('openrouter.ai/api/v1')).toBe('https://openrouter.ai/api/v1');
    expect(withScheme('https://api.openai.com/v1')).toBe('https://api.openai.com/v1');
    expect(withScheme('http://10.0.0.2:8080')).toBe('http://10.0.0.2:8080');
    expect(withScheme('')).toBe('');
    expect(baseOf({ kind: 'openai', baseUrl: ' 192.168.1.20:1234/v1/ ' })).toBe('http://192.168.1.20:1234/v1');
    expect(baseOf({ kind: 'anthropic', baseUrl: '' })).toBe('https://api.anthropic.com');
  });
});
