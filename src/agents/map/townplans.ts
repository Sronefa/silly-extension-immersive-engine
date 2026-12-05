import type { Place, World } from "../../core/world";
import type { HouseUse, TownPlan } from "../../systems/townlife/schema";
import { hashSeed } from "./build";

/**
 * TEMPORARY: the settlements' street plans as the living-town engine reads them. The map generator's thread adds
 * the real `townPlans(world)` to outdoor.ts (with house uses, the square and the well); until it lands this
 * repeats the current layout rules of outdoor.ts (`townOf`) so walkers and the drawn houses agree.
 */

function hash2(seed: number, x: number, y: number): number {
  let h =
    (seed ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function townPlansStub(world: Readonly<World>): TownPlan[] {
  const seed = hashSeed(`lands:${world.id}`);
  const out: TownPlan[] = [];
  for (const site of Object.values(world.geo.sites)) {
    const place: Place | undefined = world.places[site.placeId];
    if (!(place?.kind === "settlement" || site.terrain === "town")) continue;
    const big = site.terrain === "town" || site.walled;
    const R = big ? 64 : 40;
    const street = big ? 3 : 2;
    const block = 16;
    const row = Math.round(-site.y * 1000);
    const col = Math.round(site.x * 1000);
    const houses: TownPlan["houses"] = [];
    const k = Math.ceil(R / block);
    const ts = hashSeed(`${seed}:${site.placeId}`);
    for (let bi = -k; bi < k; bi++) {
      for (let bj = -k; bj < k; bj++) {
        const r0 = row + bi * block + street;
        const r1 = row + (bi + 1) * block - 1;
        const c0 = col + bj * block + street;
        const c1 = col + (bj + 1) * block - 1;
        const rnd = (n: number) => hash2(ts, bi * 31 + n, bj * 17 - n);
        const add = (h: Omit<TownPlan["houses"][number], "n">, n: number) => {
          if (rnd(n + 40) < (big ? 0.08 : 0.2)) return;
          const corners = [
            [h.r0, h.c0],
            [h.r0, h.c1],
            [h.r1, h.c0],
            [h.r1, h.c1],
          ] as const;
          if (corners.some(([r, c]) => Math.hypot(r - row, c - col) > R - 1))
            return;
          if (corners.some(([r, c]) => Math.hypot(r - row, c - col) < 8))
            return;
          rnd(n + 50);
          houses.push({ ...h, n: 0 });
        };
        const wA = 4 + Math.floor(rnd(1) * 3);
        const hA = 4 + Math.floor(rnd(2) * 2);
        add(
          {
            r0: r1 - hA,
            c0: c0 + 1,
            r1: r1 - 1,
            c1: c0 + wA,
            door: [r1, c0 + 1 + Math.floor(wA / 2)],
            side: "-y",
          },
          1,
        );
        const bc0 = c0 + wA + 3;
        const wB = c1 - 1 - bc0 + 1;
        if (wB >= 4) {
          const hB = 4 + Math.floor(rnd(3) * 2);
          add(
            {
              r0: r1 - hB,
              c0: bc0,
              r1: r1 - 1,
              c1: c1 - 1,
              door: [r1, bc0 + Math.floor(wB / 2)],
              side: "-y",
            },
            2,
          );
        }
        const wC = 4 + Math.floor(rnd(4) * 3);
        const hC = 4;
        add(
          {
            r0: r0 + 1,
            c0: c1 - wC,
            r1: r0 + hC,
            c1: c1 - 1,
            door: [r0 + 1 + Math.floor(hC / 2), c1],
            side: "-x",
          },
          3,
        );
      }
    }
    houses.sort(
      (a, b) =>
        Math.hypot(a.door[0] - row, a.door[1] - col) -
          Math.hypot(b.door[0] - row, b.door[1] - col) ||
        a.door[0] - b.door[0] ||
        a.door[1] - b.door[1],
    );
    houses.forEach((h, i) => (h.n = i));
    out.push({
      id: site.placeId,
      name: place?.name ?? "a village",
      row,
      col,
      R,
      big: !!big,
      houses,
      square: { row, col, r: 7 },
      well: [row + 3, col + 3],
    });
  }
  return out;
}

const USES: ReadonlySet<string> = new Set([
  "home",
  "tavern",
  "smithy",
  "bakery",
  "shop",
  "temple",
  "stable",
  "farm",
  "workshop",
  "warehouse",
]);
/** The map generator's words for a house that the town engine knows by another. */
const USE_ALIASES: Record<string, HouseUse> = {
  mill: "workshop",
  hall: "home",
  inn: "tavern",
  forge: "smithy",
  chapel: "temple",
  store: "shop",
  barn: "farm",
};

/**
 * The map generator's plans (outdoor.ts `townPlans`, once it lands) as the town engine reads them: its house uses
 * mapped onto the engine's, unknown ones left for the engine to choose.
 */
export function fromMapPlans(
  plans: readonly {
    id: string;
    name: string;
    row: number;
    col: number;
    R: number;
    big: boolean;
    square?: TownPlan["square"];
    well?: [number, number];
    houses: readonly {
      n: number;
      door: [number, number];
      side: "-y" | "-x";
      r0: number;
      c0: number;
      r1: number;
      c1: number;
      use?: string;
      storeys?: number;
    }[];
  }[],
): TownPlan[] {
  return plans.map((p) => ({
    id: p.id,
    name: p.name,
    row: p.row,
    col: p.col,
    R: p.R,
    big: p.big,
    ...(p.square ? { square: p.square } : {}),
    ...(p.well ? { well: p.well } : {}),
    houses: p.houses.map((h) => {
      const use = h.use
        ? USES.has(h.use)
          ? (h.use as HouseUse)
          : USE_ALIASES[h.use]
        : undefined;
      return {
        n: h.n,
        door: h.door,
        side: h.side,
        r0: h.r0,
        c0: h.c0,
        r1: h.r1,
        c1: h.c1,
        ...(use ? { use } : {}),
        ...(h.storeys ? { storeys: h.storeys } : {}),
      };
    }),
  }));
}
