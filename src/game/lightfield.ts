/**
 * The light field of a place (Play core, look round 1): light worked out per half meter on the ground, so it
 * behaves like light. Lamps, candles, the hearth and a carried torch fall off softly with distance and are
 * stopped by walls, shut doors, tall furniture and rises in the ground (light spills through doorways and
 * corners stay dark). Outdoors the sun casts shadows from houses, rocks and tree crowns, long at dawn and short at
 * noon. The renderer turns the field into a texture laid over the map. Pure: no PixiJS here.
 */
import type { Grid } from './grid';
import { edgeOpen, surfaceAt } from './grid';
import type { RGB } from './sky';

/** Samples per meter (per tile). */
export const SUB = 2;
const LEVEL_M = 0.4;
/** Furniture this tall or taller stops lamplight (shelves, pillars, a tree trunk). */
const TALL_M = 1.5;

export interface FieldLight {
  /** Ground position in meters (tile units) and the flame's height above that ground. */
  x: number;
  y: number;
  hM: number;
  radius: number;
}

/** What one light gives each sample in its reach (0..1, after walls), over its box of samples. */
export interface Reach {
  u0: number;
  v0: number;
  w: number;
  h: number;
  k: Float32Array;
}

export interface LitLight {
  reach: Reach;
  color: RGB;
  /** Brightness now (intensity × how far it has burned down × flicker). */
  level: number;
}

export class LightField {
  readonly w: number;
  readonly h: number;
  /** Ground height per tile, m. */
  private readonly ground: Float32Array;
  /** What stands on each tile: the top of it, and where it starts (above the ground: a tree's crown), m. */
  private readonly top: Float32Array;
  private readonly bottom: Float32Array;
  /** A tall solid thing on the tile (stops lamplight). */
  private readonly tall: Uint8Array;
  /** Tiles with no floor (outside the place). */
  private readonly empty: Uint8Array;
  /** Sun on each sample (0 in shade .. 1 in full sun). */
  sunVis: Float32Array;
  private readonly surf: Float32Array;
  private sunKey = '';

  constructor(
    readonly grid: Grid,
    private readonly backWalls: { top: boolean[]; left: boolean[] },
  ) {
    const { rows, cols } = grid;
    this.w = cols * SUB;
    this.h = rows * SUB;
    const n = rows * cols;
    this.ground = new Float32Array(n);
    this.top = new Float32Array(n);
    this.bottom = new Float32Array(n);
    this.tall = new Uint8Array(n);
    this.empty = new Uint8Array(n);
    this.sunVis = new Float32Array(this.w * this.h).fill(1);
    this.surf = new Float32Array(this.w * this.h);
    this.refresh();
  }

  /** Read the grid again (a prop moved, a door opened). */
  refresh(): void {
    const g = this.grid;
    const n = g.rows * g.cols;
    for (let i = 0; i < n; i++) {
      // Sloped ground counts at its middle height.
      this.ground[i] = (g.level[i]! + (g.slope[i] ? 0.5 : 0)) * LEVEL_M;
      this.top[i] = this.ground[i]!;
      this.bottom[i] = this.ground[i]!;
      this.tall[i] = 0;
      this.empty[i] = g.floor[i] === null ? 1 : 0;
    }
    // The ground's own height at every sample (slopes rise across a tile), for the sun's shadows of the land.
    for (let v = 0; v < this.h; v++) for (let u = 0; u < this.w; u++) this.surf[v * this.w + u] = surfaceAt(g, (u + 0.5) / SUB, (v + 0.5) / SUB) * LEVEL_M;
    for (const p of g.props) {
      if (p.wall || p.hidden) continue;
      const i = p.r * g.cols + p.c;
      const hM = p.def.heightM;
      const solid = g.propAt[i] === p.index;
      const crown = /^tree/.test(p.id) || (p.def.fade && hM >= 4 && !solid);
      if (crown) {
        // A tree: the trunk on its tile, the crown over the tiles around it, from about 40% of its height up.
        this.tall[i] = 1;
        const R = Math.max(1, Math.round(hM * 0.3));
        for (let dr = -R; dr <= R; dr++)
          for (let dc = -R; dc <= R; dc++) {
            if (dr * dr + dc * dc > R * R + 0.5) continue;
            const r = p.r + dr;
            const c = p.c + dc;
            if (r < 0 || c < 0 || r >= g.rows || c >= g.cols) continue;
            const j = r * g.cols + c;
            const t = this.ground[i]! + hM;
            if (t > this.top[j]!) {
              this.top[j] = t;
              this.bottom[j] = j === i ? this.ground[i]! : this.ground[i]! + hM * 0.4;
            }
          }
        continue;
      }
      if (!solid && hM < TALL_M) continue;
      this.top[i] = Math.max(this.top[i]!, this.ground[i]! + hM);
      if (hM >= TALL_M) this.tall[i] = 1;
    }
    this.sunKey = '';
  }

  private wallTop(r: number, c: number): boolean {
    if (r === 0) return this.backWalls.top[c] ?? false;
    const i = r * this.grid.cols + c;
    return this.grid.wallTop[i] !== null && !edgeOpen(this.grid, r, c, 'top');
  }

  private wallLeft(r: number, c: number): boolean {
    if (c === 0) return this.backWalls.left[r] ?? false;
    const i = r * this.grid.cols + c;
    return this.grid.wallLeft[i] !== null && !edgeOpen(this.grid, r, c, 'left');
  }

  /** Does light from (x0, y0) at height z0 reach (x1, y1)? Walk the tiles between (Amanatides-Woo). */
  sees(x0: number, y0: number, z0: number, x1: number, y1: number): boolean {
    const g = this.grid;
    let c = Math.floor(x0);
    let r = Math.floor(y0);
    const c1 = Math.floor(x1);
    const r1 = Math.floor(y1);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const sx = dx > 0 ? 1 : -1;
    const sy = dy > 0 ? 1 : -1;
    const tdx = dx !== 0 ? Math.abs(1 / dx) : Infinity;
    const tdy = dy !== 0 ? Math.abs(1 / dy) : Infinity;
    let tx = dx !== 0 ? (sx > 0 ? c + 1 - x0 : x0 - c) * tdx : Infinity;
    let ty = dy !== 0 ? (sy > 0 ? r + 1 - y0 : y0 - r) * tdy : Infinity;
    for (let guard = 0; guard < 64 && (c !== c1 || r !== r1); guard++) {
      if (tx < ty) {
        if (sx > 0 ? this.wallLeft(r, c + 1) : this.wallLeft(r, c)) return false;
        c += sx;
        tx += tdx;
      } else {
        if (sy > 0 ? this.wallTop(r + 1, c) : this.wallTop(r, c)) return false;
        r += sy;
        ty += tdy;
      }
      if (r < 0 || c < 0 || r >= g.rows || c >= g.cols) return false;
      if (c === c1 && r === r1) break;
      const i = r * g.cols + c;
      if (this.tall[i] && this.top[i]! > z0 - 0.2) return false;
      if (this.ground[i]! > z0) return false;
    }
    return true;
  }

  /** Light from one source over the samples it reaches: a soft fall-off, and nothing behind walls. */
  reach(l: FieldLight): Reach {
    const g = this.grid;
    const r0 = Math.max(0, Math.min(g.rows - 1, Math.floor(l.y)));
    const c0 = Math.max(0, Math.min(g.cols - 1, Math.floor(l.x)));
    const z0 = this.ground[r0 * g.cols + c0]! + l.hM;
    const u0 = Math.max(0, Math.floor((l.x - l.radius) * SUB));
    const v0 = Math.max(0, Math.floor((l.y - l.radius) * SUB));
    const u1 = Math.min(this.w, Math.ceil((l.x + l.radius) * SUB));
    const v1 = Math.min(this.h, Math.ceil((l.y + l.radius) * SUB));
    const w = Math.max(0, u1 - u0);
    const h = Math.max(0, v1 - v0);
    const k = new Float32Array(w * h);
    const r2 = l.radius * l.radius;
    for (let v = 0; v < h; v++) {
      const y = (v0 + v + 0.5) / SUB;
      for (let u = 0; u < w; u++) {
        const x = (u0 + u + 0.5) / SUB;
        const t = Math.floor(y) * g.cols + Math.floor(x);
        if (this.empty[t]) continue;
        const dz = z0 - this.ground[t]!;
        const d2 = (x - l.x) ** 2 + (y - l.y) ** 2 + dz * dz * 0.5;
        if (d2 >= r2) continue;
        const q = d2 / r2;
        const f = ((1 - q) * (1 - q)) / (1 + 2 * q);
        if (f < 0.004) continue;
        if (!this.sees(l.x, l.y, z0, x, y)) continue;
        k[v * w + u] = f;
      }
    }
    return { u0, v0, w, h, k };
  }

  /**
   * Sun (or moon) shadows outdoors: from each sample, walk toward the sun and see whether something stands
   * higher than the ray. Worked out again only when the sun has moved.
   */
  sun(azDeg: number, altDeg: number): Float32Array {
    const key = `${Math.round(azDeg * 2)}:${Math.round(altDeg * 2)}`;
    if (key === this.sunKey) return this.sunVis;
    this.sunKey = key;
    const vis = this.sunVis;
    if (altDeg <= 0.5) {
      vis.fill(0);
      return vis;
    }
    const g = this.grid;
    const az = (azDeg * Math.PI) / 180;
    // North is up the map (row 0), east is along the columns.
    const dx = Math.sin(az);
    const dy = -Math.cos(az);
    const tan = Math.tan((Math.max(2, altDeg) * Math.PI) / 180);
    let maxTop = 0;
    for (let i = 0; i < this.top.length; i++) maxTop = Math.max(maxTop, this.top[i]!);
    const step = 0.5;
    for (let v = 0; v < this.h; v++) {
      const y0 = (v + 0.5) / SUB;
      for (let u = 0; u < this.w; u++) {
        const x0 = (u + 0.5) / SUB;
        const t0 = Math.floor(y0) * g.cols + Math.floor(x0);
        const base = this.surf[v * this.w + u]! + 0.05;
        const L = Math.min(24, (maxTop - base) / tan);
        let lit = 1;
        // Under a crown: in its shade.
        if (this.bottom[t0]! > base && this.top[t0]! > base) lit = 0.15;
        for (let s = step; lit > 0.2 && s <= L; s += step) {
          const x = x0 + dx * s;
          const y = y0 + dy * s;
          if (x < 0 || y < 0 || x >= g.cols || y >= g.rows) break;
          const t = Math.floor(y) * g.cols + Math.floor(x);
          const hRay = base + s * tan;
          // The ground itself: a low step only dims (soft edge), a real bank or ledge shades fully.
          const over = this.surf[Math.floor(y * SUB) * this.w + Math.floor(x * SUB)]! - hRay - 0.05;
          if (over > 0) lit = Math.min(lit, Math.max(0, 1 - over / 0.8));
          else if (this.top[t]! > hRay && this.bottom[t]! <= hRay) lit = this.bottom[t]! > this.ground[t]! ? 0.25 : 0;
        }
        vis[v * this.w + u] = lit;
      }
    }
    return vis;
  }

  /**
   * The field as colors (RGBA, one pixel per sample): the ambient sky, the sun where it reaches, and every
   * light burning. Values cap at white: light only ever lifts the darkness multiplied over the map.
   */
  compose(out: Uint8Array, ambient: RGB, sun: RGB | null, lights: LitLight[]): void {
    const n = this.w * this.h;
    const W = this.w;
    const cols = this.grid.cols;
    const acc = (this.acc ??= new Float32Array(n * 3));
    for (let i = 0, v = 0; v < this.h; v++) {
      const row = Math.floor(v / SUB) * cols;
      for (let u = 0; u < W; u++, i++) {
        const t = row + Math.floor(u / SUB);
        let r = ambient[0];
        let gg = ambient[1];
        let b = ambient[2];
        if (sun && !this.empty[t]) {
          const s = this.sunVis[i]!;
          r += sun[0] * s;
          gg += sun[1] * s;
          b += sun[2] * s;
        }
        acc[i * 3] = r;
        acc[i * 3 + 1] = gg;
        acc[i * 3 + 2] = b;
      }
    }
    for (const l of lights) {
      if (l.level <= 0.01) continue;
      const { u0, v0, w, h, k } = l.reach;
      const cr = l.color[0] * l.level;
      const cg = l.color[1] * l.level;
      const cb = l.color[2] * l.level;
      for (let v = 0; v < h; v++) {
        const base = (v0 + v) * W + u0;
        for (let u = 0; u < w; u++) {
          const f = k[v * w + u]!;
          if (f === 0) continue;
          const j = (base + u) * 3;
          acc[j] = acc[j]! + cr * f;
          acc[j + 1] = acc[j + 1]! + cg * f;
          acc[j + 2] = acc[j + 2]! + cb * f;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      out[i * 4] = Math.min(255, acc[i * 3]!);
      out[i * 4 + 1] = Math.min(255, acc[i * 3 + 1]!);
      out[i * 4 + 2] = Math.min(255, acc[i * 3 + 2]!);
      out[i * 4 + 3] = 255;
    }
  }
  private acc: Float32Array | null = null;
}
