import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AiGateway, BudgetExceededError, JobFailedError } from '../../src/ai/gateway';
import { FakeHost } from '../../src/host/fake';

const Minutes = z.object({ minutes: z.number().int() });

describe('AiGateway', () => {
  it('sends a JSON schema and validates the reply', async () => {
    const host = new FakeHost();
    host.model.replies.push('{"minutes": 15}');
    const gw = new AiGateway(host.model);
    await expect(gw.run({ type: 'extraction', schema: Minutes, prompt: 'How long?' })).resolves.toEqual({ minutes: 15 });
    const req = host.model.requests[0]!;
    expect(req.jsonSchema?.name).toBe('extraction');
    expect(req.jsonSchema?.value).toMatchObject({ type: 'object', properties: { minutes: { type: 'integer' } } });
    expect(gw.history[0]).toMatchObject({ status: 'ok', attempts: 1, modeUsed: 'json' });
  });

  it('falls back to tag mode when the model ignores the schema', async () => {
    const host = new FakeHost();
    host.model.replies.push('About a quarter hour I think.', '<minutes>15</minutes>');
    const gw = new AiGateway(host.model);
    await expect(gw.run({ type: 'extraction', schema: Minutes, prompt: 'How long?' })).resolves.toEqual({ minutes: 15 });
    expect(host.model.requests[1]!.jsonSchema).toBeUndefined();
    expect(host.model.requests[1]!.prompt).toContain('<minutes>');
    expect(gw.history[0]).toMatchObject({ status: 'ok', attempts: 2, modeUsed: 'tags' });
  });

  it('fails after all attempts and records why', async () => {
    const host = new FakeHost();
    host.model.replies.push(new Error('HTTP 500'), 'garbage');
    const gw = new AiGateway(host.model);
    await expect(gw.run({ type: 'x', schema: Minutes, prompt: 'p' })).rejects.toBeInstanceOf(JobFailedError);
    expect(gw.history[0]!.status).toBe('failed');
    expect(gw.history[0]!.error).toMatch(/schema/);
  });

  it('routes job types to connection profiles', async () => {
    const host = new FakeHost();
    host.model.replies.push('{"minutes":1}', '{"minutes":2}');
    const gw = new AiGateway(host.model, { routes: { 'npc-tick': 'cheap' } });
    await gw.run({ type: 'npc-tick', schema: Minutes, prompt: 'p' });
    await gw.run({ type: 'extraction', schema: Minutes, prompt: 'p' });
    expect(host.model.requests.map((r) => r.profileId)).toEqual(['cheap', undefined]);
  });

  it('runs one job at a time, highest priority first', async () => {
    const order: string[] = [];
    let active = 0;
    let maxActive = 0;
    const model = {
      listProfiles: () => [],
      complete: async (req: { prompt: string }) => {
        active++;
        maxActive = Math.max(maxActive, active);
        order.push(req.prompt);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return '{"minutes":1}';
      },
    };
    const gw = new AiGateway(model);
    const jobs = [
      gw.run({ type: 'a', schema: Minutes, prompt: 'first' }),
      gw.run({ type: 'b', schema: Minutes, prompt: 'low', priority: 0 }),
      gw.run({ type: 'c', schema: Minutes, prompt: 'high', priority: 5 }),
    ];
    await Promise.all(jobs);
    expect(order).toEqual(['first', 'high', 'low']);
    expect(maxActive).toBe(1);
  });

  it('skips jobs past the per-turn token budget until the next turn', async () => {
    const host = new FakeHost();
    host.model.replies.push('{"minutes":1}', '{"minutes":1}');
    const gw = new AiGateway(host.model, { turnBudget: 150 });
    await gw.run({ type: 'a', schema: Minutes, prompt: 'x'.repeat(200), maxTokens: 50 });
    await expect(gw.run({ type: 'b', schema: Minutes, prompt: 'x'.repeat(200), maxTokens: 50 })).rejects.toBeInstanceOf(BudgetExceededError);
    expect(gw.history[1]!.status).toBe('skipped');
    gw.startTurn();
    await expect(gw.run({ type: 'c', schema: Minutes, prompt: 'x'.repeat(200), maxTokens: 50 })).resolves.toEqual({ minutes: 1 });
  });
});
