import { describe, expect, it } from 'vitest';
import { memoryBridge } from '../../src/apphost/bridge';
import { AppHost } from '../../src/apphost/host';
import { AppImages, comfyWorkflow, DEFAULT_IMAGES, openAiSize } from '../../src/apphost/images';
import { exportSave, importSave } from '../../src/apphost/saves';
import { MemoryKV } from '../../src/apphost/store';

const reply = (text: string) => ({ status: 200, body: JSON.stringify({ choices: [{ message: { content: text } }] }) });

describe('save files', () => {
  it('carry a story with its world, pictures and lorebooks to another device', async () => {
    const bridge = memoryBridge(() => reply('ok'));
    const a = await AppHost.create(bridge, { app: new MemoryKV(), bulk: new MemoryKV() });
    a.setAiConfig({ providers: [{ id: 'p', kind: 'openai', name: 'T', baseUrl: '', hasKey: false, models: ['m'] }], story: 'p::m', side: '', decider: '', context: 8000, reply: 300, stream: false });
    const id = (await a.newChat())!;
    await a.sendAsPlayer('hello');
    await a.header.write({ chatId: id, worldId: 'w1' });
    await a.bulk.set(`iee:world:${id}`, { worldId: 'w1', checkpoints: [] });
    await a.bulk.set('iee:img:w1:portrait', 'data:image/png;base64,AAAA');
    await a.bulk.set('iee:img:other:portrait', 'not mine');
    await a.lore.save({ name: `IE ${id} people`, entries: [] });
    await a.memory.idle();
    const file = await exportSave(a, id);
    expect(file.name).toMatch(/\.iesave\.json$/);
    const parsed = JSON.parse(file.text);
    // The story's memory travels with it.
    expect(Object.keys(parsed.bulk).sort()).toEqual([`iee:world:${id}`, 'iee:img:w1:portrait', `iee:mem:${id}`].sort());

    const b = await AppHost.create(bridge, { app: new MemoryKV(), bulk: new MemoryKV() });
    const got = await importSave(b, file.text);
    expect(got).toBe(id);
    expect(b.chats.value.map((c) => c.id)).toEqual([id]);
    await b.openChat(id);
    expect(b.getChat()).toHaveLength(3);
    expect(b.header.read()).toEqual({ chatId: id, worldId: 'w1' });
    await b.memory.idle();
    expect(b.memory.db.doc.events.length).toBeGreaterThan(0);
    expect(await b.bulk.get('iee:img:w1:portrait')).toBe('data:image/png;base64,AAAA');
    expect(await b.lore.load(`IE ${id} people`)).toEqual({ name: `IE ${id} people`, entries: [] });
    await expect(importSave(b, '{"hello":1}')).rejects.toThrow(/not an Immersive Engine save/);
  });
});

describe('picture makers', () => {
  it('A1111/Forge: txt2img with sizes snapped to 64', async () => {
    const bridge = memoryBridge(() => ({ status: 200, body: JSON.stringify({ images: ['QUJD'] }) }));
    const img = new AppImages(bridge, () => ({ ...DEFAULT_IMAGES, kind: 'a1111', baseUrl: 'http://pc:7860/' }));
    expect(img.available()).toBe(true);
    expect(await img.generate({ prompt: 'a cat', negative: 'dog', width: 500, height: 700 })).toBe('data:image/png;base64,QUJD');
    const call = bridge.calls[0]!;
    expect(call.url).toBe('http://pc:7860/sdapi/v1/txt2img');
    expect(JSON.parse(call.body!)).toMatchObject({ prompt: 'a cat', negative_prompt: 'dog', width: 512, height: 704 });
  });
  it('OpenAI-compatible: nearest allowed size, key from the store', async () => {
    const bridge = memoryBridge(() => ({ status: 200, body: JSON.stringify({ data: [{ b64_json: 'WFla' }] }) }));
    const img = new AppImages(bridge, () => ({ ...DEFAULT_IMAGES, kind: 'openai', hasKey: true, model: 'gpt-image-1' }));
    expect(await img.generate({ prompt: 'p', width: 832, height: 1216 })).toBe('data:image/png;base64,WFla');
    expect(bridge.calls[0]!.secretId).toBe('images');
    expect(JSON.parse(bridge.calls[0]!.body!).size).toBe('1024x1536');
    expect(openAiSize(1600, 900)).toBe('1536x1024');
  });
  it('ComfyUI: queues a text-to-image graph, waits for it and fetches the picture', async () => {
    let polls = 0;
    const bridge = memoryBridge((call) => {
      if (call.url.endsWith('/prompt')) return { status: 200, body: JSON.stringify({ prompt_id: 'abc' }) };
      if (call.url.includes('/history/')) return { status: 200, body: JSON.stringify(++polls < 2 ? {} : { abc: { outputs: { '9': { images: [{ filename: 'x.png', subfolder: '', type: 'output' }] } } } }) };
      return { status: 200, body: 'UE5H' };
    });
    const img = new AppImages(bridge, () => ({ ...DEFAULT_IMAGES, kind: 'comfyui', model: 'sdxl.safetensors' }));
    expect(await img.generate({ prompt: 'p' })).toBe('data:image/png;base64,UE5H');
    const wf = comfyWorkflow({ ...DEFAULT_IMAGES, kind: 'comfyui', model: 'm.safetensors' }, { prompt: 'p', width: 1000 }, 1);
    expect((wf['4'] as { inputs: { ckpt_name: string } }).inputs.ckpt_name).toBe('m.safetensors');
    expect((wf['5'] as { inputs: { width: number } }).inputs.width).toBe(1024);
  }, 10_000);
});

describe('file dialogs', () => {
  it("a cancelled Android picker (it rejects with 'File picker cancelled') is no pick, not an error", async () => {
    const { dialog } = await import('../../src/apphost/saves');
    await expect(dialog(() => Promise.reject('File picker cancelled'))).resolves.toBeNull();
    await expect(dialog(() => Promise.resolve('content://x'))).resolves.toBe('content://x');
    await expect(dialog(() => Promise.reject(new Error('Permission denied')))).rejects.toThrow('Permission denied');
  });
});
