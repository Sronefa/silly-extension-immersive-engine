/**
 * Injectable random source. The game rolls live (no pre-rolled dice queue); tests inject a seeded
 * source so simulations repeat exactly.
 */
export interface RandomSource {
  /** Float in [0, 1). */
  next(): number;
}

export const mathRandom: RandomSource = { next: () => Math.random() };

/** Small fast seeded generator (mulberry32) for tests and replays. */
export function seededRandom(seed: number): RandomSource {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

export function randomInt(rng: RandomSource, min: number, max: number): number {
  return min + Math.floor(rng.next() * (max - min + 1));
}

export function randomId(rng: RandomSource = mathRandom): string {
  let s = '';
  for (let i = 0; i < 16; i++) s += Math.floor(rng.next() * 36).toString(36);
  return s;
}

/**
 * A stable roll in [0, 1) from any key. Rules that need chance inside a patch (does this wound fester,
 * does this chill turn into lung fever) use it, so replaying the same patches always gives the same world.
 */
export function stableRoll(...parts: (string | number)[]): number {
  let h = 0x811c9dc5;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // One mulberry32 step to spread the bits.
  let t = (h + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
