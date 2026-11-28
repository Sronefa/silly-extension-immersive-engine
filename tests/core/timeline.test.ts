import { describe, expect, it } from 'vitest';
import { createCoreRegistry, createWorld, PatchError, Timeline } from '../../src/core';

const registry = createCoreRegistry();
const tick = (seconds: number) => ({ type: 'clock.advance', payload: { seconds } });

describe('Timeline', () => {
  it('logs every patch with message id and clock', () => {
    const t = Timeline.fresh(registry, createWorld('w', 0), { now: () => 1000 });
    t.dispatch([tick(10), tick(5)], { source: 'extraction', messageId: 3 });
    expect(t.entries().map((e) => [e.seq, e.messageId, e.clock, e.source])).toEqual([
      [1, 3, 15, 'extraction'],
      [2, 3, 15, 'extraction'],
    ]);
  });

  it('throws and keeps state when a batch is refused', () => {
    const t = Timeline.fresh(registry, createWorld('w', 0));
    t.dispatch([tick(10)], { source: 'engine' });
    expect(() => t.dispatch([tick(1), { type: 'bad', payload: null }], { source: 'engine' })).toThrow(PatchError);
    expect(t.world.clock.seconds).toBe(10);
    expect(t.entries()).toHaveLength(1);
  });

  it('rewinds exactly to the state before a message (swipe)', () => {
    const t = Timeline.fresh(registry, createWorld('w', 0), { checkpointEvery: 3 });
    for (let msg = 1; msg <= 10; msg++) t.dispatch([tick(60), { type: 'flag.set', payload: { key: `m${msg}`, value: msg } }], { source: 'extraction', messageId: msg });
    const before = structuredClone(t.world);
    t.dispatch([tick(999)], { source: 'extraction', messageId: 11 });
    expect(t.rewindToBefore(11)).toEqual(before);

    t.rewindToBefore(5);
    expect(t.world.clock.seconds).toBe(4 * 60);
    expect(Object.keys(t.world.flags)).toEqual(['m1', 'm2', 'm3', 'm4']);
    // New messages continue cleanly after a rewind.
    t.dispatch([tick(1)], { source: 'extraction', messageId: 5 });
    expect(t.world.clock.seconds).toBe(241);
  });

  it('round-trips through toData with checkpoints', () => {
    const t = Timeline.fresh(registry, createWorld('w', 0), { checkpointEvery: 4, maxCheckpoints: 3 });
    for (let i = 0; i < 30; i++) t.dispatch([tick(1)], { source: 'engine', messageId: i });
    const data = structuredClone(t.toData());
    expect(data.checkpoints.length).toBeLessThanOrEqual(3);
    expect(data.checkpoints[0]!.seq).toBe(0);
    const restored = new Timeline(registry, data);
    expect(restored.world).toEqual(t.world);
    expect(restored.lastSeq()).toBe(30);
  });

  it('compact keeps the world and drops the log', () => {
    const t = Timeline.fresh(registry, createWorld('w', 0));
    t.dispatch([tick(7)], { source: 'engine' });
    t.compact();
    expect(t.entries()).toHaveLength(0);
    expect(t.world.clock.seconds).toBe(7);
    t.dispatch([tick(1)], { source: 'engine' });
    expect(t.lastSeq()).toBe(2);
  });
});
