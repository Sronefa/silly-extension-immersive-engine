import { MeshSimple } from 'pixi.js';
import type { Texture } from 'pixi.js';
import type { Grid } from './grid';
import { corners } from './grid';
import { LEVEL_M, toScreen } from './iso';
import type { PlaceDef } from './pack';

const WALL_M = 3.4;
const INNER_WALL_M = 2.6;

/**
 * The mesh the light field is drawn on: every floor tile at its own height, the fronts of steps, ledges and
 * roofs, and the walls, each taking the light of the ground in front of it. Back to front, so nearer faces win.
 */
export function lightMesh(g: Grid, place: PlaceDef, texture: Texture): MeshSimple {
  const quads: { key: number; p: [number, number, number][]; uv: [number, number][] }[] = [];
  const { rows, cols } = g;
  const lv = (r: number, c: number) => (r < 0 || c < 0 || r >= rows || c >= cols || g.floor[r * cols + c] === null ? -1 : g.level[r * cols + c]!);
  const cornersOf = (r: number, c: number): [number, number, number, number] => {
    const L = g.level[r * cols + c]!;
    const [n, e, s, w] = corners(g.slope[r * cols + c]!);
    return [L + n, L + e, L + s, L + w];
  };
  const clampX = (x: number) => Math.max(0.01, Math.min(cols - 0.01, x));
  const clampY = (y: number) => Math.max(0.01, Math.min(rows - 0.01, y));
  const uvOf = (x: number, y: number): [number, number] => [clampX(x) / cols, clampY(y) / rows];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const L = lv(r, c);
      if (L < 0) continue;
      const d = r + c;
      // Corner heights (sloped ground outdoors): north, east, south, west.
      const [n, e, so, w] = cornersOf(r, c);
      quads.push({
        key: d,
        p: [
          [c, r, n],
          [c + 1, r, e],
          [c + 1, r + 1, so],
          [c, r + 1, w],
        ],
        uv: [uvOf(c, r), uvOf(c + 1, r), uvOf(c + 1, r + 1), uvOf(c, r + 1)],
      });
      // Faces toward the viewer where the ground drops: lit like the ground in front of them.
      const right = lv(r, c + 1) < 0 ? null : cornersOf(r, c + 1);
      const ex0 = right ? right[0] : 0;
      const ex1 = right ? right[3] : 0;
      if (ex0 < e || ex1 < so)
        quads.push({
          key: d + 0.9,
          p: [
            [c + 1, r, e],
            [c + 1, r + 1, so],
            [c + 1, r + 1, Math.min(so, ex1)],
            [c + 1, r, Math.min(e, ex0)],
          ],
          uv: [uvOf(c + 1.2, r), uvOf(c + 1.2, r + 1), uvOf(c + 1.2, r + 1), uvOf(c + 1.2, r)],
        });
      const front = lv(r + 1, c) < 0 ? null : cornersOf(r + 1, c);
      const ey0 = front ? front[0] : 0;
      const ey1 = front ? front[1] : 0;
      if (ey0 < w || ey1 < so)
        quads.push({
          key: d + 0.9,
          p: [
            [c, r + 1, w],
            [c + 1, r + 1, so],
            [c + 1, r + 1, Math.min(so, ey1)],
            [c, r + 1, Math.min(w, ey0)],
          ],
          uv: [uvOf(c, r + 1.2), uvOf(c + 1, r + 1.2), uvOf(c + 1, r + 1.2), uvOf(c, r + 1.2)],
        });
      const i = r * cols + c;
      if (g.wallTop[i] !== null && r > 0) {
        const h = L + INNER_WALL_M / LEVEL_M;
        quads.push({ key: d + 0.5, p: [[c, r, h], [c + 1, r, h], [c + 1, r, L], [c, r, L]], uv: [uvOf(c, r + 0.2), uvOf(c + 1, r + 0.2), uvOf(c + 1, r + 0.2), uvOf(c, r + 0.2)] });
      }
      if (g.wallLeft[i] !== null && c > 0) {
        const h = L + INNER_WALL_M / LEVEL_M;
        quads.push({ key: d + 0.5, p: [[c, r, h], [c, r + 1, h], [c, r + 1, L], [c, r, L]], uv: [uvOf(c + 0.2, r), uvOf(c + 0.2, r + 1), uvOf(c + 0.2, r + 1), uvOf(c + 0.2, r)] });
      }
    }
  }
  // The back walls, behind everything.
  place.walls.top.forEach((id, c) => {
    if (id === '-') return;
    const L = Math.max(0, lv(0, c));
    const h = L + WALL_M / LEVEL_M;
    quads.push({ key: -2, p: [[c, 0, h], [c + 1, 0, h], [c + 1, 0, L], [c, 0, L]], uv: [uvOf(c, 0.2), uvOf(c + 1, 0.2), uvOf(c + 1, 0.2), uvOf(c, 0.2)] });
  });
  place.walls.left.forEach((id, r) => {
    if (id === '-') return;
    const L = Math.max(0, lv(r, 0));
    const h = L + WALL_M / LEVEL_M;
    quads.push({ key: -2, p: [[0, r, h], [0, r + 1, h], [0, r + 1, L], [0, r, L]], uv: [uvOf(0.2, r), uvOf(0.2, r + 1), uvOf(0.2, r + 1), uvOf(0.2, r)] });
  });
  quads.sort((a, b) => a.key - b.key);
  const vertices = new Float32Array(quads.length * 8);
  const uvs = new Float32Array(quads.length * 8);
  const indices = new Uint32Array(quads.length * 6);
  quads.forEach((q, n) => {
    for (let k = 0; k < 4; k++) {
      const [x, y, z] = q.p[k]!;
      const s = toScreen(x, y, z);
      vertices[n * 8 + k * 2] = s.x;
      vertices[n * 8 + k * 2 + 1] = s.y;
      uvs[n * 8 + k * 2] = q.uv[k]![0];
      uvs[n * 8 + k * 2 + 1] = q.uv[k]![1];
    }
    const b = n * 4;
    indices.set([b, b + 1, b + 2, b, b + 2, b + 3], n * 6);
  });
  return new MeshSimple({ texture, vertices, uvs, indices });
}
