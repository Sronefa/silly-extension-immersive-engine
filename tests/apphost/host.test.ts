import { describe, expect, it } from 'vitest';
import { memoryBridge } from '../../src/apphost/bridge';
import { AppHost } from '../../src/apphost/host';
import { MemoryKV } from '../../src/apphost/store';

const reply = (text: string) => ({ status: 200, body: JSON.stringify({ choices: [{ message: { content: text } }] }) });

async function makeHost(answer: (body: { messages: { role: string; content: string }[] }) => string) {
  const bridge = memoryBridge((call) => reply(answer(JSON.parse(call.body ?? '{}'))));
  const app = new MemoryKV();
  const host = await AppHost.create(bridge, { app, bulk: new MemoryKV() });
  host.setAiConfig({ providers: [{ id: 'p1', kind: 'openai', name: 'Test', baseUrl: 'http://x/v1', hasKey: true, models: ['m'] }], story: 'p1::m', side: '', context: 8000, reply: 300, stream: false });
  return { host, bridge, app };
}

describe('AppHost', () => {
  it('runs the generate cycle like SillyTavern: interceptor, prompt with extension prompts, events in order', async () => {
    const { host, bridge } = await makeHost((b) => `Echo: ${b.messages.at(-1)!.content.slice(0, 20)}`);
    const events: string[] = [];
    for (const e of ['chat-changed', 'generation-started', 'message-received', 'message-rendered', 'generation-ended'] as const) host.on(e, (...a) => events.push(`${e}:${a[0] ?? ''}`));
    host.setInterceptor(async (_c, _s, _a, type) => {
      events.push(`intercept:${type}`);
      host.setExtensionPrompt('state', 'STATE NOTE', { position: 'in-chat', depth: 0, role: 'system' });
    });
    await host.newChat();
    expect(host.getChat()).toHaveLength(1);
    await host.sendAsPlayer('I look around.');
    const chat = host.getChat();
    expect(chat.map((m) => m.isUser)).toEqual([false, true, false]);
    expect(chat[2]!.text).toContain('Echo:');
    const sent = JSON.parse(bridge.calls.at(-1)!.body!);
    expect(sent.messages.map((m: { content: string }) => m.content)).toContain('STATE NOTE');
    expect(bridge.calls.at(-1)!.secretId).toBe('provider:p1');
    expect(events).toEqual(expect.arrayContaining(['intercept:normal', 'message-received:2', 'generation-ended:']));
    expect(events.indexOf('intercept:normal')).toBeLessThan(events.indexOf('message-received:2'));
  });

  it('regenerates as a new version, swipes between versions and rewinds on delete', async () => {
    let n = 0;
    const { host } = await makeHost(() => `Version ${++n}`);
    await host.newChat();
    await host.sendAsPlayer('Hello');
    const swiped: number[] = [];
    host.on('message-swiped', (id) => swiped.push(id as number));
    await host.regenerate();
    expect(host.getChat()[2]!.text).toBe('Version 2');
    expect(host.chat.value!.messages[2]!.swipes).toEqual(['Version 1', 'Version 2']);
    await host.swipe(2, -1);
    expect(host.getChat()[2]!.text).toBe('Version 1');
    expect(swiped).toEqual([2, 2]);
    await host.deleteFrom(1);
    expect(host.getChat()).toHaveLength(1);
  });

  it('keeps chats, settings and the header across a restart', async () => {
    const { host, app, bridge } = await makeHost(() => 'ok');
    await host.newChat();
    await host.header.write({ v: 1 });
    host.writeSettings({ enabled: true });
    await host.sendAsPlayer('hi');
    const id = host.getChatId()!;
    const again = await AppHost.create(bridge, { app, bulk: new MemoryKV() });
    expect(again.readSettings()).toEqual({ enabled: true });
    expect(again.chats.value[0]!.id).toBe(id);
    await again.openChat(id);
    expect(again.getChat()).toHaveLength(3);
    expect(again.header.read()).toEqual({ v: 1 });
  });

  it('reports a failed generation without adding a message', async () => {
    const bridge = memoryBridge(() => ({ status: 401, body: JSON.stringify({ error: { message: 'bad key' } }) }));
    const host = await AppHost.create(bridge, { app: new MemoryKV(), bulk: new MemoryKV() });
    host.setAiConfig({ providers: [{ id: 'p1', kind: 'openai', name: 'T', baseUrl: '', hasKey: false, models: ['m'] }], story: 'p1::m', side: '', context: 8000, reply: 300, stream: false });
    await host.newChat();
    await host.sendAsPlayer('hi');
    expect(host.getChat()).toHaveLength(2);
    expect(host.toasts.value[0]!.text).toContain('401: bad key (check the API key)');
    expect(host.generating.value).toBe(false);
  });
});
