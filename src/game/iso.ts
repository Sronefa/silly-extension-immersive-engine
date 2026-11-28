/**
 * Isometric projection. World coordinates are in meters on the ground plane: x runs along a tile row
 * (screen right and down), y along a column (screen left and down), z is height in levels. One tile is
 * one meter. The view is a fixed 2:1 dimetric angle (no camera rotation, as agreed).
 */

/** Width and height of one tile's top diamond, in world pixels. */
export const TILE_W = 64;
export const TILE_H = 32;
/** One height level, in world pixels. */
export const LEVEL_PX = 16;
/** One height level, in meters (a 2:1 dimetric meter is about 39 px tall, so 16 px is about 0.4 m). */
export const LEVEL_M = 0.4;
/** Vertical world pixels per meter of height. */
export const PX_PER_M = LEVEL_PX / LEVEL_M;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 extends Vec2 {
  z: number;
}

/** Ground position (and height in levels) to world pixels. */
export function toScreen(x: number, y: number, z = 0): Vec2 {
  return { x: ((x - y) * TILE_W) / 2, y: ((x + y) * TILE_H) / 2 - z * LEVEL_PX };
}

/** World pixels back to the ground position on the plane at height `z` (levels). */
export function toWorld(sx: number, sy: number, z = 0): Vec2 {
  const a = sx / (TILE_W / 2);
  const b = (sy + z * LEVEL_PX) / (TILE_H / 2);
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

/**
 * A direction on screen (right, down) to the ground direction that moves the same way on screen,
 * keeping its length. Used by the joystick and the keyboard, so "up" always walks up the screen.
 */
export function screenDirToWorld(dx: number, dy: number): Vec2 {
  const len = Math.hypot(dx, dy);
  if (len === 0) return { x: 0, y: 0 };
  const a = dx / (TILE_W / 2);
  const b = dy / (TILE_H / 2);
  const x = (a + b) / 2;
  const y = (b - a) / 2;
  const l = Math.hypot(x, y);
  return { x: (x / l) * len, y: (y / l) * len };
}

/** Depth used to sort everything drawn on the map: further back (smaller x + y) draws first. */
export function depthOf(x: number, y: number): number {
  return x + y;
}

/** Facing on screen from a ground velocity: which way the sprite looks and whether it is mirrored. */
export function facingOf(vx: number, vy: number): { back: boolean; flip: boolean } | null {
  if (Math.abs(vx) + Math.abs(vy) < 1e-6) return null;
  const s = toScreen(vx, vy);
  // Front art looks down and to the right; mirrored it looks down and left. Back art looks up and left.
  const back = s.y < -1e-6;
  return back ? { back: true, flip: s.x > 0 } : { back: false, flip: s.x < 0 };
}
