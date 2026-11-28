import { describe, expect, it } from 'vitest';
import { bulkKey, WorldStore } from '../../src/core';
import { FakeHost } from '../../src/host/fake';

function setup() {
  const host = new FakeHost();
  let n = 0;
  const store = new WorldStore(host.header, host.bulk, { newId: () => `world-${++n}`, now: () => 42 });
  return { host, store };
}

describe('WorldStore', () => {
  it('creates a new world, saves header and bulk, and loads it back', async () => {
    const { host, store } = setup();
    host.openChat('chat-a');
    const first = await store.load('chat-a');
    expect(first.outcome).toBe('new');
    first.timeline.dispatch([{ type: 'clock.advance', payload: { seconds: 90 } }], { source: 'engine' });
    await store.save('chat-a', first.timeline);

    expect(host.chats.get('chat-a')?.immersive_engine).toMatchObject({ worldId: 'world-1', chatId: 'chat-a', lastSeq: 1, clock: 90, schemaVersion: 1 });
    expect(host.storage.has(bulkKey('chat-a'))).toBe(true);

    const again = await store.load('chat-a');
    expect(again.outcome).toBe('loaded');
    expect(again.timeline.world).toEqual(first.timeline.world);
  });

  it('forks the world when a chat is branched', async () => {
    const { host, store } = setup();
    host.openChat('main');
    const a = await store.load('main');
    a.timeline.dispatch([{ type: 'flag.set', payload: { key: 'k', value: 1 } }], { source: 'engine' });
    await store.save('main', a.timeline);

    host.branchChat('main', 'branch');
    host.openChat('branch');
    const b = await store.load('branch');
    expect(b.outcome).toBe('forked');
    expect(b.timeline.world.flags.k).toBe(1);
    await store.save('branch', b.timeline);
    b.timeline.dispatch([{ type: 'flag.set', payload: { key: 'k', value: 2 } }], { source: 'engine' });
    await store.save('branch', b.timeline);

    host.openChat('main');
    expect((await store.load('main')).timeline.world.flags.k).toBe(1);
  });

  it('keeps the bulk when the header save was lost', async () => {
    const { host, store } = setup();
    host.openChat('c');
    const a = await store.load('c');
    a.timeline.dispatch([{ type: 'clock.advance', payload: { seconds: 5 } }], { source: 'engine' });
    await store.save('c', a.timeline);
    delete host.chats.get('c')!.immersive_engine;
    const b = await store.load('c');
    expect(b.outcome).toBe('restored');
    expect(b.timeline.world.clock.seconds).toBe(5);
  });

  it('recovers with a warning from missing or corrupted bulk', async () => {
    const { host, store } = setup();
    host.openChat('c');
    const a = await store.load('c');
    await store.save('c', a.timeline);
    host.storage.delete(bulkKey('c'));
    const missing = await store.load('c');
    expect(missing.outcome).toBe('recovered');
    expect(missing.warning).toMatch(/missing/);
    expect(missing.timeline.world.id).toBe('world-1');

    host.storage.set(bulkKey('c'), { garbage: true });
    expect((await store.load('c')).warning).toMatch(/corrupted/);
  });

  it('can save only the bulk', async () => {
    const { host, store } = setup();
    host.openChat('c');
    const a = await store.load('c');
    await store.save('c', a.timeline, { header: false });
    expect(host.chats.get('c')?.immersive_engine).toBeUndefined();
    expect(host.storage.has(bulkKey('c'))).toBe(true);
  });
});
