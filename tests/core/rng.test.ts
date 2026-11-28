import { describe, expect, it } from 'vitest';
import { randomInt, seededRandom } from '../../src/core';

describe('seededRandom', () => {
  it('repeats exactly for the same seed and stays in range', () => {
    const a = seededRandom(7);
    const b = seededRandom(7);
    const xs = Array.from({ length: 100 }, () => a.next());
    expect(xs).toEqual(Array.from({ length: 100 }, () => b.next()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    const r = seededRandom(1);
    const ints = Array.from({ length: 500 }, () => randomInt(r, 1, 6));
    expect(new Set(ints)).toEqual(new Set([1, 2, 3, 4, 5, 6]));
  });
});
