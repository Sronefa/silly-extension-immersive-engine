import { describe, expect, it } from 'vitest';
import { applyPatches, createCoreRegistry, createWorld, MAX_CLOCK_ADVANCE_SECONDS, PatchError } from '../../src/core';

const registry = createCoreRegistry();

describe('applyPatches', () => {
  it('applies a batch without touching the input world', () => {
    const world = createWorld('w1', 0);
    const result = applyPatches(world, [
      { type: 'clock.advance', payload: { seconds: 60 } },
      { type: 'flag.set', payload: { key: 'met.innkeeper', value: true } },
    ], registry);
    expect(result.ok).toBe(true);
    expect(result.world.clock.seconds).toBe(60);
    expect(result.world.flags['met.innkeeper']).toBe(true);
    expect(world.clock.seconds).toBe(0);
    expect(world.flags).toEqual({});
  });

  it('is all-or-nothing when one patch is refused', () => {
    const world = createWorld('w1', 0);
    const result = applyPatches(world, [
      { type: 'clock.advance', payload: { seconds: 60 } },
      { type: 'clock.advance', payload: { seconds: MAX_CLOCK_ADVANCE_SECONDS + 1 } },
    ], registry);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(PatchError);
      expect(result.error.index).toBe(1);
    }
    expect(result.world).toBe(world);
  });

  it('rejects unknown types and invalid payloads', () => {
    const world = createWorld('w1', 0);
    expect(applyPatches(world, [{ type: 'nope', payload: {} }], registry).ok).toBe(false);
    expect(applyPatches(world, [{ type: 'clock.advance', payload: { seconds: -5 } }], registry).ok).toBe(false);
    expect(applyPatches(world, [{ type: 'clock.advance', payload: { seconds: 1.5 } }], registry).ok).toBe(false);
  });

  it('refuses double registration', () => {
    expect(() => createCoreRegistry().register({ type: 'flag.set', payload: registry.get('flag.set')!.payload, apply: () => {} })).toThrow();
  });
});
