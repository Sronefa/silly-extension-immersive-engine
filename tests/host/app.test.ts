import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { DEFAULT_START_SECONDS as S } from '../../src/core';
import { FakeHost } from '../../src/host/fake';

async function started(host: FakeHost) {
  const app = new EngineApp(host, { saveDelay: 0 });
  await app.start();
  await app.idle();
  return app;
}

describe('EngineApp on a fake host', () => {
  it('shows no world until a chat opens, then creates and saves one', async () => {
    const host = new FakeHost();
    const app = await started(host);
    expect(app.status.value).toBe('no-chat');
    host.openChat('a');
    await app.idle();
    expect(app.status.value).toBe('ready');
    expect(app.lastLoad.value).toBe('new');
    expect(host.chats.get('a')?.immersive_engine).toBeDefined();
  });

  it('survives chat switches without mixing worlds', async () => {
    const host = new FakeHost();
    const app = await started(host);
    host.openChat('a');
    await app.idle();
    app.dispatch([{ type: 'clock.advance', payload: { seconds: 100 } }], { source: 'engine' });
    const worldA = app.world.value!.id;

    host.openChat('b'); // switch before the debounced save fires
    await app.idle();
    expect(app.world.value!.clock.seconds).toBe(S);
    expect(app.world.value!.id).not.toBe(worldA);
    app.dispatch([{ type: 'clock.advance', payload: { seconds: 7 } }], { source: 'engine' });
    await app.flush();

    host.openChat('a');
    await app.idle();
    expect(app.world.value!.id).toBe(worldA);
    expect(app.world.value!.clock.seconds).toBe(S + 100);
    // The header of chat b was never overwritten with chat a's world.
    expect((host.chats.get('b')!.immersive_engine as { worldId: string }).worldId).not.toBe(worldA);
  });

  it('survives a reload (new app, same storage and chat files)', async () => {
    const host = new FakeHost();
    const app = await started(host);
    host.openChat('a');
    await app.idle();
    app.dispatch([{ type: 'clock.advance', payload: { seconds: 3600 } }], { source: 'engine' });
    await app.flush();
    const id = app.world.value!.id;
    app.stop();

    const reloaded = new FakeHost({ storage: host.storage, chats: host.chats });
    reloaded.openChat('a');
    const app2 = await started(reloaded);
    expect(app2.lastLoad.value).toBe('loaded');
    expect(app2.world.value).toMatchObject({ id, clock: { seconds: S + 3600 } });
  });

  it('registers the generate interceptor', async () => {
    const host = new FakeHost();
    await started(host);
    expect(typeof host.interceptor).toBe('function');
    await host.interceptor!([], 4096, () => {}, 'normal');
  });

  it('persists HUD settings', async () => {
    const host = new FakeHost();
    const app = await started(host);
    app.updateSettings((s) => ({ ...s, hud: { collapsed: true } }));
    expect(host.settings).toMatchObject({ hud: { collapsed: true }, enabled: true });
  });
});
