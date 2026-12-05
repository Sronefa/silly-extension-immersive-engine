import type { Grid } from './grid';
import { cornerSplit, corners } from './grid';
import { toScreen } from './iso';
import type { Pack } from './pack';
import { paintSkirt, paintTop } from './paint/terrain';
import type { Edges } from './paint/tiles';
import { EDGE_FLOORS, FLOORS, SIDES } from './paint/tiles';
import type { Painted } from './paint/util';
import { hashString } from './paint/util';

/**
 * The ground outdoors as pieces to draw: each tile's (maybe sloped) top and the faces where the ground drops
 * toward the viewer, and whether the tile must be depth sorted with people and things (it rises in front of
 * something lower behind it, so it can hide them) or can lie flat underneath everything. Pure: paint
 * functions are only called by the renderer when a key is new.
 */

export interface GroundPiece {
  key: string;
  paint: () => Painted;
  /** Where the painting's origin goes, in world pixels. */
  x: number;
  y: number;
}

export interface GroundTile {
  r: number;
  c: number;
  /** Faces first, then the top (the top overlaps the faces' top edge). */
  pieces: GroundPiece[];
  sorted: boolean;
}

/** Tiles drawn as nothing (a building's footprint, painted by its building). */
export function hiddenFloor(pack: Pack, id: string | null): boolean {
  if (!id) return true;
  const art = pack.tiles[id]?.art;
  return !!art && 'paint' in art && art.paint === 'none';
}

/** Ground that grass creeps over, and the grass that does. */
const BARE = new Set(['dirt', 'cobble', 'field', 'garden', 'mud', 'sand']);
const GRASSY = new Set(['grass', 'grass-dry', 'jungle']);
/** Ground people keep: a bank under it is walled. */
const SETTLED = new Set(['dirt', 'cobble', 'garden', 'field', 'field-green', 'field-fallow', 'path', 'mud']);

export function planGround(g: Grid, pack: Pack): GroundTile[] {
  const { rows, cols } = g;
  const hidden = new Uint8Array(rows * cols);
  for (let i = 0; i < rows * cols; i++) hidden[i] = hiddenFloor(pack, g.floor[i] ?? null) ? 1 : 0;
  // Corner heights: [north, east, south, west].
  const cornerH = (r: number, c: number): [number, number, number, number] => {
    const i = r * cols + c;
    const L = g.level[i]!;
    const [n, e, s, w] = corners(g.slope[i]!);
    return [L + n, L + e, L + s, L + w];
  };
  const out: GroundTile[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const id = g.floor[i];
      if (!id || hidden[i]) continue;
      const def = pack.tiles[id]!;
      const L = g.level[i]!;
      const sl = g.slope[i]!;
      const [, e, s, w] = cornerH(r, c);
      const base = toScreen(c + 0.5, r + 0.5, L);
      const pieces: GroundPiece[] = [];
      const side = def.sideArt && 'paint' in def.sideArt ? def.sideArt : null;
      const sideP0 = (side && SIDES[side.paint]) || SIDES.earthSide!;
      const sideParams = side?.params ?? {};
      const sideName0 = side?.paint ?? 'earthSide';
      const face = (which: 'L' | 'R', a0: number, a1: number, b0: number, b1: number, below: string | null = null) => {
        const d0 = Math.max(0, a0 - b0);
        const d1 = Math.max(0, a1 - b1);
        if (d0 <= 0 && d1 <= 0) return;
        // Earth does not stand tall on its own: settled ground is held up by dry-stone walls, and a
        // high bank in grass shows rock under its turf.
        let sideP = sideP0;
        let sideName = sideName0;
        if (id.startsWith('water') && below?.startsWith('water')) [sideP, sideName] = [SIDES.fallsSide!, 'fallsSide'];
        else if (id === 'flagstone' && below?.startsWith('water')) [sideP, sideName] = [SIDES.archSide!, 'archSide'];
        else if (sideName0 === 'earthSide') {
          const drop = Math.max(d0, d1);
          if (drop >= 2 && SETTLED.has(id)) [sideP, sideName] = [SIDES.terraceSide!, 'terraceSide'];
          else if (drop >= 4) [sideP, sideName] = [SIDES.cliffSide!, 'cliffSide'];
        }
        const tilt = a1 - a0;
        const v = (r * 7 + c * 3) % 3;
        const key = `skirt:${sideName}:${JSON.stringify(sideParams)}:${which}:${tilt}:${Math.min(40, d0)}:${Math.min(40, d1)}:${v}`;
        // The face starts at the west corner (left face) or the south corner (right face), at its top.
        const at = which === 'L' ? toScreen(c, r + 1, a0) : toScreen(c + 1, r + 1, a0);
        pieces.push({ key, x: at.x, y: at.y, paint: () => paintSkirt({ side: sideP, sideParams, face: which, tilt, d0: Math.min(40, d0), d1: Math.min(40, d1), seed: hashString(key) }) });
      };
      // The face toward +y (lower left): this tile's west and south corners against the tile in front.
      if (r + 1 < rows) {
        const j = (r + 1) * cols + c;
        if (!hidden[j] && g.floor[j]) {
          const [fn, fe] = cornerH(r + 1, c);
          face('L', w, s, fn, fe, g.floor[j] ?? null);
        }
      } else face('L', w, s, w - 1, s - 1);
      // The face toward +x (lower right): south and east corners against the tile to the right.
      if (c + 1 < cols) {
        const j = r * cols + c + 1;
        if (!hidden[j] && g.floor[j]) {
          const [rn, , , rw] = cornerH(r, c + 1);
          face('R', s, e, rw, rn, g.floor[j] ?? null);
        }
      } else face('R', s, e, s - 1, e - 1);
      // The top.
      const art = def.art;
      const painter = ('paint' in art ? FLOORS[art.paint] : undefined) ?? FLOORS.grass!;
      const params = 'paint' in art ? art.params : {};
      const edged = 'paint' in art && EDGE_FLOORS.has(art.paint);
      const same = (rr: number, cc: number) => rr >= 0 && cc >= 0 && rr < rows && cc < cols && g.floor[rr * cols + cc] === id;
      const edges: Edges = edged ? { n: !same(r - 1, c), s: !same(r + 1, c), w: !same(r, c - 1), e: !same(r, c + 1) } : { n: false, s: false, w: false, e: false };
      const variant = hashString(`${r},${c}`) % 4;
      // Grass creeps over the edges of bare ground next to it.
      let fr: { floor: typeof painter; params: Record<string, unknown>; edges: Edges } | null = null;
      let frKey = '';
      if (BARE.has(id)) {
        const grassAt = (rr: number, cc: number) => {
          const nid = rr >= 0 && cc >= 0 && rr < rows && cc < cols ? g.floor[rr * cols + cc] : null;
          return nid && GRASSY.has(nid) ? nid : null;
        };
        const ns = [grassAt(r - 1, c), grassAt(r + 1, c), grassAt(r, c - 1), grassAt(r, c + 1)];
        const gid = ns.find((x) => x);
        if (gid) {
          const ga = pack.tiles[gid]!.art;
          fr = { floor: ('paint' in ga ? FLOORS[ga.paint] : undefined) ?? FLOORS.grass!, params: 'paint' in ga ? ga.params : {}, edges: { n: !!ns[0], s: !!ns[1], w: !!ns[2], e: !!ns[3] } };
          frKey = `:${gid}:${+!!ns[0]}${+!!ns[1]}${+!!ns[2]}${+!!ns[3]}`;
        }
      }
      const k = `top:${id}:${variant}:${sl}:${+edges.n}${+edges.s}${+edges.w}${+edges.e}${frKey}`;
      const cs = corners(sl);
      pieces.push({ key: k, x: base.x, y: base.y, paint: () => paintTop({ floor: painter, floorParams: params, edges, corners: cs, split: cornerSplit(...cs), seed: hashString(k), fringe: fr }) });
      out.push({ r, c, pieces, sorted: false });
    }
  }
  // A tile must be sorted with people when it rises above something behind it enough to hide it.
  const lowAt = (r: number, c: number) => (r < 0 || c < 0 || r >= rows || c >= cols ? Infinity : hidden[r * cols + c] ? Infinity : g.level[r * cols + c]!);
  let floorMin = Infinity;
  for (const t of out) floorMin = Math.min(floorMin, g.level[t.r * cols + t.c]!);
  for (const t of out) {
    const i = t.r * cols + t.c;
    const top = g.level[i]! + (g.slope[i] ? 1 : 0);
    // It hides the feet of someone k tiles behind when it rises more than k - 1 levels above their ground.
    const reach = Math.min(64, top - floorMin);
    for (let k = 1; k <= reach && !t.sorted; k++) {
      // Tiles k steps behind along the screen's vertical (i + j = k, |i - j| <= 1).
      const cand: [number, number][] = k % 2 === 0 ? [[k / 2, k / 2]] : [[(k + 1) / 2, (k - 1) / 2], [(k - 1) / 2, (k + 1) / 2]];
      for (const [di, dj] of cand) {
        if (top - lowAt(t.r - di, t.c - dj) > k - 1) {
          t.sorted = true;
          break;
        }
      }
    }
  }
  return out;
}
