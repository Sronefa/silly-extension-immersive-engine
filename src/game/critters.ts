import { PX_PER_M, TILE_H, TILE_W } from './iso';
import { findPath, moveWithCollision, nearestWalkable } from './nav';
import type { Vec2 } from './iso';
import type { Painted } from './paint/util';
import { isoBox, rgba, shade, surface } from './paint/util';
import type { PlaceSession } from './session';
import { surfaceAt } from './grid';

/**
 * Animals of a town: dogs that bark at strangers and trot after them a little way, cats that keep their distance
 * and sit on doorsteps, hens scratching in the yards, a pig or geese at a farm. They live near their household's
 * door (the same ones every visit), wander, react to the player and to trouble, and go quiet at night.
 */

export type CritterKind = 'dog' | 'cat' | 'hen' | 'pig' | 'goose';

export interface Critter {
  id: string;
  kind: CritterKind;
  /** Where it belongs (window coordinates): its household's door. */
  home: Vec2;
  x: number;
  y: number;
  z: number;
  dir: Vec2;
  moving: boolean;
  stride: number;
  path: Vec2[] | null;
  speed: number;
  /** Seconds until it decides something new. */
  idle: number;
  /** Has barked or hissed at the player this visit. */
  noticed: boolean;
  /** Asleep (night) or lying down. */
  rest: boolean;
  color: string;
}

interface Body {
  lengthM: number;
  widthM: number;
  heightM: number;
  walk: number;
  run: number;
  /** How far from home it roams, m. */
  roam: number;
}

export const CRITTER_BODY: Record<CritterKind, Body> = {
  dog: { lengthM: 0.75, widthM: 0.24, heightM: 0.55, walk: 1.1, run: 3.4, roam: 9 },
  cat: { lengthM: 0.45, widthM: 0.16, heightM: 0.25, walk: 0.7, run: 3, roam: 7 },
  hen: { lengthM: 0.3, widthM: 0.2, heightM: 0.32, walk: 0.35, run: 1.4, roam: 4 },
  pig: { lengthM: 0.95, widthM: 0.42, heightM: 0.6, walk: 0.5, run: 1.6, roam: 5 },
  goose: { lengthM: 0.5, widthM: 0.24, heightM: 0.6, walk: 0.45, run: 1.6, roam: 6 },
};

const COLORS: Record<CritterKind, string[]> = {
  dog: ['#6b4a2b', '#2b2420', '#a8865a', '#d8c8a8', '#7a6a5a'],
  cat: ['#3a3430', '#c88a48', '#8a8a8a', '#e8e0d0', '#5a4030'],
  hen: ['#c8743a', '#f0e8d8', '#3a2a20', '#8a5a2a'],
  pig: ['#e8b0a0', '#d89a8a', '#6a4a3a'],
  goose: ['#f4f0e8', '#9a9a90'],
};

export interface CritterHome {
  /** Window coordinates of the household's door, and a stable key for the household. */
  at: Vec2;
  key: string;
  farm: boolean;
}

/** The animals that live at these doors, the same for the same households: chosen by a hash of each key. */
export function crittersFor(homes: CritterHome[], limit: number): Critter[] {
  const out: Critter[] = [];
  for (const h of homes) {
    const r = (n: number) => hash(`${h.key}:${n}`);
    const kinds: CritterKind[] = [];
    if (r(1) < 0.28) kinds.push('dog');
    if (r(2) < 0.22) kinds.push('cat');
    if (r(3) < (h.farm ? 0.9 : 0.3)) {
      const hens = 2 + Math.floor(r(4) * (h.farm ? 4 : 2));
      for (let i = 0; i < hens; i++) kinds.push('hen');
    }
    if (h.farm && r(5) < 0.5) kinds.push('pig');
    if (h.farm && r(6) < 0.35) kinds.push('goose', 'goose');
    kinds.forEach((kind, i) => {
      const a = r(10 + i) * Math.PI * 2;
      const d = 0.8 + r(20 + i) * 1.6;
      const colors = COLORS[kind];
      out.push({
        id: `${h.key}:${kind}:${i}`,
        kind,
        home: h.at,
        x: h.at.x + Math.cos(a) * d,
        y: h.at.y + Math.sin(a) * d,
        z: 0,
        dir: { x: 1, y: 0 },
        moving: false,
        stride: 0,
        path: null,
        speed: 0,
        idle: r(30 + i) * 3,
        noticed: false,
        rest: false,
        color: colors[Math.floor(r(40 + i) * colors.length)]!,
      });
    });
  }
  return out.slice(0, limit);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export interface CritterEvents {
  /** A sound the screen plays (bark, cluck, hiss, honk, oink), at a distance from the player in m. */
  sound(kind: 'bark' | 'cluck' | 'hiss' | 'honk' | 'oink', distanceM: number): void;
  /** A short line in a bubble over the animal ("Woof! Woof!"). */
  say?(text: string, at: Vec2): void;
}

/**
 * Moves the animals: wandering near home, a dog trotting to bark at a stranger, cats slinking off, hens scattering
 * from running feet, everyone bolting home at trouble, and lying down at night.
 */
export class Herd {
  critters: Critter[] = [];
  rand: () => number = Math.random;
  private nextCluck = 0;

  constructor(
    private readonly session: PlaceSession,
    private readonly events: CritterEvents,
  ) {}

  set(list: Critter[]): void {
    const g = this.session.grid;
    // Only where an animal can stand.
    this.critters = list
      .map((c) => {
        const at = nearestWalkable(g, c.x, c.y, 0.15, 3);
        return at ? { ...c, x: at.x, y: at.y, z: surfaceAt(g, at.x, at.y) } : null;
      })
      .filter((c): c is Critter => !!c);
    this.session.critters = this.critters;
    this.session.crittersVersion++;
  }

  private goTo(c: Critter, to: Vec2, speed: number): void {
    const g = this.session.grid;
    const t = nearestWalkable(g, to.x, to.y, 0.15, 2);
    if (!t) return;
    c.path = findPath(g, c, t, 0.15);
    c.speed = speed;
  }

  /** Night (sleep), trouble (bolt home) and the player's running, from the screen. */
  update(dt: number, ctx: { night: boolean; alarm: boolean; stranger: boolean; playerRunning: boolean }): void {
    const p = this.session.player;
    const g = this.session.grid;
    for (const c of this.critters) {
      const body = CRITTER_BODY[c.kind];
      const d = Math.hypot(p.x - c.x, p.y - c.y);
      if (ctx.night && c.kind !== 'cat') {
        if (!c.rest && !c.path) {
          c.rest = true;
          this.goTo(c, c.home, body.walk);
        }
        // A sleeping dog still wakes to a stranger close by.
        if (c.kind === 'dog' && d < 3 && !c.noticed && ctx.stranger) {
          c.noticed = true;
          this.events.sound('bark', d);
          this.events.say?.('Grrr... woof!', c);
        }
      } else c.rest = false;
      if (ctx.alarm && !c.path && Math.hypot(c.x - c.home.x, c.y - c.home.y) > 1) this.goTo(c, c.home, body.run);
      // Stranger reactions.
      if (!ctx.alarm && !c.rest) {
        if (c.kind === 'dog' && ctx.stranger && !c.noticed && d < 7) {
          c.noticed = true;
          this.events.sound('bark', d);
          this.events.say?.('Woof! Woof!', c);
          // Trots up to the stranger, stops short, keeps barking a while.
          const k = Math.max(0, d - 1.6) / Math.max(d, 1e-6);
          this.goTo(c, { x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k }, body.run * 0.6);
          c.idle = 4;
        } else if (c.kind === 'cat' && d < 2.2 && !c.path) {
          if (!c.noticed && this.rand() < 0.5) this.events.sound('hiss', d);
          c.noticed = true;
          this.goTo(c, { x: c.x + (c.x - p.x) * 2.5, y: c.y + (c.y - p.y) * 2.5 }, body.run);
        } else if ((c.kind === 'hen' || c.kind === 'goose') && d < (ctx.playerRunning ? 2.6 : 1.2) && !c.path) {
          // Hens scatter flapping; geese honk.
          this.events.sound(c.kind === 'goose' ? 'honk' : 'cluck', d);
          this.goTo(c, { x: c.x + (c.x - p.x) * 2 + (this.rand() - 0.5), y: c.y + (c.y - p.y) * 2 + (this.rand() - 0.5) }, body.run);
        }
      }
      // Walking along a path.
      if (c.path?.length) {
        let budget = c.speed * dt;
        while (c.path?.length && budget > 1e-6) {
          const n = c.path[0]!;
          const dx = n.x - c.x;
          const dy = n.y - c.y;
          const dd = Math.hypot(dx, dy);
          const step = Math.min(dd, budget);
          if (dd > 1e-6) {
            const next = moveWithCollision(g, c, (dx / dd) * step, (dy / dd) * step, 0.12);
            c.dir = { x: dx / dd, y: dy / dd };
            c.stride += Math.hypot(next.x - c.x, next.y - c.y);
            c.x = next.x;
            c.y = next.y;
          }
          budget -= step;
          if (dd <= step + 1e-3) c.path.shift();
          else break;
        }
        if (!c.path?.length) c.path = null;
        c.moving = true;
        c.z = surfaceAt(g, c.x, c.y);
        continue;
      }
      c.moving = false;
      c.idle -= dt;
      if (c.idle > 0) continue;
      c.idle = 2 + this.rand() * (c.kind === 'cat' ? 12 : c.kind === 'pig' ? 9 : 5);
      if (c.rest) continue;
      // A dog that barked keeps an eye on the stranger, then wanders back.
      if (c.kind === 'dog' && c.noticed && d < 5 && this.rand() < 0.4) {
        this.events.sound('bark', d);
        c.dir = { x: (p.x - c.x) / Math.max(d, 1e-6), y: (p.y - c.y) / Math.max(d, 1e-6) };
        continue;
      }
      if (c.kind === 'cat' && this.rand() < 0.5) continue;
      const a = this.rand() * Math.PI * 2;
      const r = this.rand() * body.roam;
      this.goTo(c, { x: c.home.x + Math.cos(a) * r, y: c.home.y + Math.sin(a) * r }, body.walk);
    }
    // The yard's background clucking now and then.
    const now = performance.now();
    if (!ctx.night && now >= this.nextCluck) {
      this.nextCluck = now + 6000 + this.rand() * 9000;
      let near = Infinity;
      for (const c of this.critters) if (c.kind === 'hen') near = Math.min(near, Math.hypot(p.x - c.x, p.y - c.y));
      if (near < 12) this.events.sound('cluck', near);
    }
  }
}

/* ---------------- placeholder art ---------------- */

/** A small animal as iso boxes: body, legs, head (and a tail, a comb, a beak), facing along x or y. */
export function paintCritter(kind: CritterKind, color: string, alongX: boolean, sign: number, rest: boolean): Painted {
  const b = CRITTER_BODY[kind];
  const L = b.lengthM;
  const W = b.widthM;
  const span = (L + W) * (TILE_W / 2) + 18;
  const up = b.heightM * PX_PER_M + 24;
  const { ctx, out } = surface(span * 2, up + (L + W) * (TILE_H / 2) + 16, span, up);
  const { ox, oy } = out;
  const fwd = (a: number, side: number): [number, number] => (alongX ? [a * sign, side] : [side, a * sign]);
  ctx.fillStyle = rgba('#000000', 0.22);
  ctx.beginPath();
  ctx.ellipse(ox, oy, ((L + W) * TILE_W) / 4 + 2, ((L + W) * TILE_H) / 4 + 1, 0, 0, Math.PI * 2);
  ctx.fill();
  const box = (a: number, s: number, la: number, ls: number, z: number, h: number, c: string) => {
    const [x, y] = fwd(a, s);
    const [lx, ly] = alongX ? [la, ls] : [ls, la];
    // Facing the other way, the box grows back from its anchor.
    const ax = alongX && sign < 0 ? x - lx : x;
    const ay = !alongX && sign < 0 ? y - ly : y;
    isoBox(ctx, ox, oy, ax, ay, lx, ly, z, h, { top: c });
  };
  const legH = rest ? 0 : kind === 'hen' || kind === 'goose' ? b.heightM * 0.3 : b.heightM * 0.45;
  if (kind === 'hen' || kind === 'goose') {
    if (!rest) {
      box(-0.02, -0.04, 0.02, 0.02, 0, legH, '#d8a040');
      box(-0.02, 0.03, 0.02, 0.02, 0, legH, '#d8a040');
    }
    box(-L * 0.5, -W / 2, L * 0.75, W, legH, b.heightM * 0.35, color);
    const neckH = kind === 'goose' ? b.heightM * 0.35 : b.heightM * 0.18;
    box(L * 0.18, -0.04, 0.08, 0.08, legH + b.heightM * 0.25, neckH, shade(color, 0.08));
    box(L * 0.26, -0.015, 0.06, 0.03, legH + b.heightM * 0.25 + neckH * 0.8, 0.03, kind === 'goose' ? '#e88a20' : '#e0a030');
    if (kind === 'hen') box(L * 0.18, -0.015, 0.05, 0.03, legH + b.heightM * 0.25 + neckH, 0.04, '#c82020');
    return out;
  }
  if (!rest) {
    for (const [a, s] of [
      [-L * 0.38, -W * 0.4],
      [-L * 0.38, W * 0.25],
      [L * 0.25, -W * 0.4],
      [L * 0.25, W * 0.25],
    ] as const)
      box(a, s, 0.06, 0.06, 0, legH, shade(color, -0.2));
  }
  const bodyH = b.heightM * (kind === 'pig' ? 0.5 : 0.32);
  box(-L * 0.45, -W / 2, L * 0.8, W, legH, bodyH, color);
  // Head toward the front, a little higher; ears for dogs and cats.
  const headZ = legH + bodyH * (kind === 'pig' ? 0.2 : 0.6);
  const head = kind === 'pig' ? 0.22 : kind === 'cat' ? 0.12 : 0.18;
  box(L * 0.32, -head / 2, head, head, headZ, head * 0.9, shade(color, 0.06));
  if (kind === 'dog' || kind === 'cat') {
    box(L * 0.34, -head / 2, 0.04, 0.04, headZ + head * 0.9, 0.06, shade(color, -0.15));
    box(L * 0.34, head / 2 - 0.04, 0.04, 0.04, headZ + head * 0.9, 0.06, shade(color, -0.15));
    // The tail up behind.
    box(-L * 0.55, -0.02, 0.1, 0.04, legH + bodyH * 0.7, kind === 'cat' ? 0.2 : 0.12, shade(color, -0.1));
  }
  if (kind === 'pig') box(L * 0.32 + head, -0.05, 0.04, 0.1, headZ + 0.04, 0.08, '#d88a8a');
  return out;
}
