import { visitorDay, withHappenings } from './happenings';
import { stableRoll } from '../../core/rng';
import { houseUses, populate } from './population';
import type { TownSetting } from './population';
import type { Activity, DayContext, HouseUse, JobId, Resident, Tile, TownPlan } from './schema';

/**
 * Everyone's day, hour by hour: sleep, work, the market, the well, the tavern, prayers, a talk with a friend,
 * children at play, the watch at night. Built from the person, the town and the day (weekday, market day, rest day,
 * festival, season, light and weather), the same every time, so where someone is can be worked out for any hour
 * without simulating the hours between: a town far away costs nothing.
 */

/** Walking pace in meters per GAME second (1.25 m/s on screen while the clock runs six times faster on the map). */
export const GAME_PACE = 1.25 / 6;

export interface TownView {
  plan: TownPlan;
  setting: TownSetting;
  uses: HouseUse[];
  people: Resident[];
  byId: Map<string, Resident>;
  /** Day agendas already worked out (cleared when the day or the weather changes). */
  cache: Map<string, Activity[]>;
}

export function townView(plan: TownPlan, setting: TownSetting, extra: Resident[] = []): TownView {
  const people = [...populate(plan, setting), ...extra];
  return { plan, setting, uses: houseUses(plan, setting), people, byId: new Map(people.map((p) => [p.id, p])), cache: new Map() };
}

/* ---------- places in town ---------- */

export function doorOf(v: TownView, n: number): Tile {
  const h = v.plan.houses[n];
  return h ? [h.door[0] + 0.5, h.door[1] + 0.5] : [v.plan.row, v.plan.col];
}

/** Just outside a door, on the street side. */
export function doorstep(v: TownView, n: number): Tile {
  const h = v.plan.houses[n];
  if (!h) return [v.plan.row + 2, v.plan.col + 2];
  return h.side === '-y' ? [h.door[0] + 1.5, h.door[1] + 0.5] : [h.door[0] + 0.5, h.door[1] + 1.5];
}

function square(v: TownView): { row: number; col: number; r: number } {
  return v.plan.square ?? { row: v.plan.row, col: v.plan.col, r: 7 };
}

/** A spot in the square, the same for the same key. */
export function squareSpot(v: TownView, ...key: (string | number)[]): Tile {
  const s = square(v);
  const a = stableRoll(v.setting.worldId, 'sq', v.plan.id, ...key) * Math.PI * 2;
  const d = 1.5 + stableRoll(v.setting.worldId, 'sqd', v.plan.id, ...key) * Math.max(1, s.r - 2.5);
  return [s.row + 0.5 + Math.sin(a) * d, s.col + 0.5 + Math.cos(a) * d];
}

/** The farm household that always brings its produce on market day, so even a hamlet has one stall. */
const marketKeepers = new WeakMap<TownView, number | null>();
function keepsMarket(v: TownView): number | null {
  if (marketKeepers.has(v)) return marketKeepers.get(v)!;
  let best: number | null = null;
  let low = Infinity;
  for (const r of v.people) {
    if (r.job !== 'farmer' || r.stage !== 'adult') continue;
    const k = stableRoll(v.setting.worldId, 'sell', r.household);
    if (k < low) [low, best] = [k, r.household];
  }
  marketKeepers.set(v, best);
  return best;
}

/** The town's guards in a fixed order (for an even split of shifts and posts). */
const guardLists = new WeakMap<TownView, string[]>();
function guardsOf(v: TownView): string[] {
  let g = guardLists.get(v);
  if (!g) guardLists.set(v, (g = v.people.filter((r) => r.job === 'guard').map((r) => r.id).sort()));
  return g;
}

/** Market stalls stand around the edge of the square. */
export function stallSpot(v: TownView, r: Resident): Tile {
  const s = square(v);
  const a = stableRoll(v.setting.worldId, 'stall', r.id) * Math.PI * 2;
  return [s.row + 0.5 + Math.sin(a) * (s.r - 1.2), s.col + 0.5 + Math.cos(a) * (s.r - 1.2)];
}

export function wellSpot(v: TownView, k: number): Tile {
  const w = v.plan.well ?? [v.plan.row + 3, v.plan.col + 3];
  const a = (k % 4) * (Math.PI / 2) + 0.4;
  return [w[0] + 0.5 + Math.sin(a) * 1.2, w[1] + 0.5 + Math.cos(a) * 1.2];
}

/** A household's field or work spot out of town: farm plots, the woods, the shore, the pasture. */
export function fieldSpot(v: TownView, r: Resident, far = 0): Tile {
  const a = stableRoll(v.setting.worldId, 'field', v.plan.id, r.household) * Math.PI * 2;
  const d = v.plan.R + 8 + far + stableRoll(v.setting.worldId, 'fieldd', v.plan.id, r.household) * 26;
  return [v.plan.row + Math.sin(a) * d, v.plan.col + Math.cos(a) * d];
}

/** A walk around town: a ring of spots at some fraction of the radius, starting at a turn of its own. */
export function ringLoop(v: TownView, key: string, frac: number, n = 6): Tile[] {
  const phase = stableRoll(v.setting.worldId, 'ring', key) * Math.PI * 2;
  const R = v.plan.R * frac;
  const out: Tile[] = [];
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * Math.PI * 2;
    out.push([v.plan.row + Math.sin(a) * R, v.plan.col + Math.cos(a) * R]);
  }
  return out;
}

export function nearestOf(v: TownView, use: HouseUse, from: number): number | null {
  let best: number | null = null;
  let bd = Infinity;
  const f = v.plan.houses[from]?.door ?? [v.plan.row, v.plan.col];
  for (const h of v.plan.houses) {
    if (v.uses[h.n] !== use) continue;
    const d = Math.hypot(h.door[0] - f[0], h.door[1] - f[1]);
    if (d < bd) {
      bd = d;
      best = h.n;
    }
  }
  return best;
}

/* ---------- work ---------- */

const DOING: Partial<Record<JobId, string>> = {
  farmer: 'working the fields',
  farmhand: 'working the fields',
  baker: 'baking',
  smith: 'at the forge',
  innkeeper: 'keeping the inn',
  server: 'serving at the inn',
  shopkeeper: 'minding the shop',
  carpenter: 'at the workbench',
  weaver: 'at the loom',
  cooper: 'making barrels',
  guard: 'on duty',
  watchman: 'walking the night watch',
  priest: 'at the temple',
  porter: 'carrying loads',
  fisher: 'fishing',
  woodcutter: 'cutting wood',
  herder: 'minding the flock',
  laundress: 'washing at the well',
  stablehand: 'at the stable',
  apprentice: 'learning the trade',
};

const OUTDOOR_JOBS = new Set<JobId>(['farmer', 'farmhand', 'fisher', 'woodcutter', 'herder']);

/** The hours someone works today, or null on a day off. */
export function workSpan(r: Resident, c: DayContext, parent?: Resident): [number, number] | null {
  let job = r.job;
  if (job === 'apprentice' && parent) job = parent.job;
  if (r.stage === 'child' && job === 'none') return null;
  const always = job === 'innkeeper' || job === 'server' || job === 'guard' || job === 'watchman' || job === 'priest' || job === 'stablehand' || job === 'beggar' || job === 'crier';
  // A market that falls on the rest day still opens: those who sell keep their hours.
  const sells = c.marketDay && (job === 'baker' || job === 'shopkeeper' || job === 'farmer');
  if (c.restDay && !always && !sells) return null;
  const light: [number, number] = [Math.max(5, Math.min(8, c.dawn + 0.3)), Math.min(19, Math.max(15.5, c.dusk - 0.5))];
  switch (job) {
    case 'farmer':
    case 'farmhand':
    case 'herder':
    case 'woodcutter':
      return c.season === 'winter' && job !== 'herder' && job !== 'woodcutter' ? [light[0] + 1, Math.min(light[1], 15)] : light;
    case 'fisher':
      return [Math.max(4.5, c.dawn - 0.5), 13];
    case 'baker':
      return [3.5, 13];
    case 'smith':
    case 'carpenter':
    case 'weaver':
    case 'cooper':
    case 'apprentice':
      return [7, 18];
    case 'shopkeeper':
      return [8, 18];
    case 'porter':
      return [7, 17];
    case 'laundress':
      return [8, 15];
    case 'innkeeper':
      return [8, 23.9];
    case 'server':
      return [11, 23.9];
    case 'priest':
      return [6, 20];
    case 'stablehand':
      return [6, 19];
    case 'beggar':
      return [8, 18];
    case 'crier':
      return [7, 18];
    default:
      return null;
  }
}

/* ---------- the day ---------- */

function key(c: DayContext): string {
  const wet = c.rain >= 0.65 ? 2 : c.rain >= 0.35 || c.snow >= 0.35 ? 1 : 0;
  return `${c.day}|${wet}|${c.festival ?? ''}|${c.cold ? 1 : 0}|${c.marketDay ? 1 : 0}|${c.restDay ? 1 : 0}|${c.sick ? Math.round(c.sick.share * 100) : 0}`;
}

/** A person's whole day, as back-to-back blocks from midnight to midnight. */
export function dayAgenda(v: TownView, r: Resident, c: DayContext): Activity[] {
  const k = `${r.id}|${key(c)}`;
  const hit = v.cache.get(k);
  if (hit) return hit;
  if (v.cache.size > 6000) v.cache.clear();
  const made = buildAgenda(v, r, c);
  v.cache.set(k, made);
  return made;
}

function buildAgenda(v: TownView, r: Resident, c: DayContext): Activity[] {
  if (r.job === 'peddler' || r.job === 'minstrel') return visitorDay(v, r, c);
  // Down with the sickness going round: abed at home all day (by order of the council, and by their own body).
  if (isSick(v, r, c)) return [{ kind: 'sleep', house: r.home, spot: null, doing: `sick in bed with ${c.sick!.name}`, from: 0, to: 24 }];
  return withHappenings(v, r, c, errands(v, r, c, dayPlan(v, r, c)));
}

/**
 * Errands through the day: fetching from the baker, a tool from the smith, news from a neighbour, a delivery.
 * They cut into time at home or at work and send people across town, so the streets always have someone on them.
 */
function errands(v: TownView, r: Resident, c: DayContext, A: Activity[]): Activity[] {
  if (r.stage === 'child' && r.age < 8) return A;
  const roll = (...k: (string | number)[]) => stableRoll(v.setting.worldId, 'errand', r.id, c.day, ...k);
  const wet = c.rain >= 0.5 || c.snow >= 0.5;
  const n = r.job === 'homemaker' || r.stage === 'elder' ? 4 : r.stage === 'child' ? 1 : 3;
  const busy = new Set<HouseUse>(['bakery', 'shop', 'smithy', 'tavern', 'workshop', 'temple', 'home', 'home']);
  for (let i = 0; i < n; i++) {
    if (roll('go', i) < (wet ? 0.6 : 0.2)) continue;
    const h = 8 + roll('h', i) * 10;
    const k = A.findIndex((a) => h >= a.from && h < a.to);
    const a = A[k];
    if (!a || (a.kind !== 'home' && a.kind !== 'work') || a.house === null) continue;
    const dur = 0.15 + roll('d', i) * 0.35;
    if (h - a.from < 0.3 || a.to - (h + dur) < 0.3) continue;
    // Where to: a trade the town has, or a neighbour's house.
    const want = [...busy][Math.floor(roll('w', i) * busy.size)]!;
    const options = v.plan.houses.filter((x) => v.uses[x.n] === want && x.n !== a.house);
    const pickFrom = options.length ? options : v.plan.houses.filter((x) => x.n !== a.house);
    if (!pickFrom.length) continue;
    // Nearer houses are likelier: the best of two picks.
    const from = v.plan.houses[a.house]?.door ?? [v.plan.row, v.plan.col];
    const p1 = pickFrom[Math.floor(roll('p1', i) * pickFrom.length)]!;
    const p2 = pickFrom[Math.floor(roll('p2', i) * pickFrom.length)]!;
    const to = Math.hypot(p1.door[0] - from[0], p1.door[1] - from[1]) <= Math.hypot(p2.door[0] - from[0], p2.door[1] - from[1]) ? p1 : p2;
    const what = v.uses[to.n] === 'home' ? 'visiting a neighbour' : v.uses[to.n] === 'tavern' ? 'stopping in at the inn' : `on an errand to the ${v.uses[to.n]}`;
    A.splice(k, 1, { ...a, to: h }, { kind: 'errand', house: to.n, spot: null, doing: what, from: h, to: h + dur }, { ...a, from: h + dur });
  }
  // In the rain: a spell in the doorway watching it come down, out of the wet under the eaves; a child or two
  // runs out to splash in the puddles while it is warm enough.
  if (wet && !c.cold) {
    const spells = r.stage === 'child' ? (c.rain < 0.85 && roll('splash') < 0.25 ? 1 : 0) : roll('door') < 0.55 ? 2 : 1;
    for (let i = 0; i < spells; i++) {
      const h = 8 + roll('dh', i) * 11;
      const k = A.findIndex((a) => h >= a.from && h < a.to);
      const a = A[k];
      if (!a || a.kind !== 'home' || a.house === null) continue;
      const dur = 0.2 + roll('dd', i) * 0.45;
      if (h - a.from < 0.2 || a.to - (h + dur) < 0.2) continue;
      const doing = r.stage === 'child' ? 'splashing in the puddles' : 'watching the rain from the doorway';
      A.splice(k, 1, { ...a, to: h }, { kind: r.stage === 'child' ? 'play' : r.stage === 'elder' ? 'sit' : 'shelter', house: null, spot: doorstep(v, a.house), doing, from: h, to: h + dur }, { ...a, from: h + dur });
    }
  }
  // Work out in the yard or the doorway in fair weather: wood to split, a step to sweep, hens to feed.
  if (!wet && !c.cold && r.stage !== 'child') {
    const chores = r.job === 'homemaker' || r.stage === 'elder' ? 3 : 2;
    for (let i = 0; i < chores; i++) {
      if (roll('yard', i) < 0.25) continue;
      const h = 8.5 + roll('yh', i) * 9;
      const k = A.findIndex((a) => h >= a.from && h < a.to);
      const a = A[k];
      if (!a || (a.kind !== 'home' && a.kind !== 'work') || a.house === null) continue;
      const dur = 0.35 + roll('yd', i) * 0.8;
      if (h - a.from < 0.2 || a.to - (h + dur) < 0.2) continue;
      const doing = YARD[r.job] ?? YARD_ANY[Math.floor(roll('yw', i) * YARD_ANY.length)]!;
      A.splice(k, 1, { ...a, to: h }, { kind: 'yard', house: null, spot: doorstep(v, a.house), doing, from: h, to: h + dur }, { ...a, from: h + dur });
    }
  }
  return A;
}

const YARD: Partial<Record<JobId, string>> = {
  smith: 'cooling a blade in the trough by the door',
  carpenter: 'planing a board outside',
  cooper: 'hooping a barrel in the yard',
  weaver: 'carding wool on the doorstep',
  baker: 'stacking firewood for the oven',
  shopkeeper: 'sweeping the shop front',
  innkeeper: 'rolling a cask to the door',
  server: 'shaking out a tablecloth',
};
const YARD_ANY = ['splitting firewood', 'sweeping the step', 'feeding the hens', 'mending a basket', 'beating a rug', 'hanging out washing', 'shelling peas on the step'];

function dayPlan(v: TownView, r: Resident, c: DayContext): Activity[] {
  const A: Activity[] = [];
  let t = 0;
  const roll = (...k: (string | number)[]) => stableRoll(v.setting.worldId, 'day', r.id, c.day, ...k);
  const wet = c.rain >= 0.35 || c.snow >= 0.35;
  const storm = c.rain >= 0.65;
  const go = (to: number, a: Omit<Activity, 'from' | 'to'>) => {
    to = Math.max(t, Math.min(24, to));
    const prev = A[A.length - 1];
    if (to - t < 0.05) {
      // A sliver at midnight joins the block before, so the day always ends at 24.
      if (to >= 24 && prev) {
        prev.to = 24;
        t = 24;
      }
      return;
    }
    // Two blocks of the same thing in the same place run together.
    if (prev && prev.kind === a.kind && prev.house === a.house && prev.spot === a.spot) prev.to = to;
    else A.push({ ...a, from: t, to });
    t = to;
  };
  const home = (doing = 'at home'): Omit<Activity, 'from' | 'to'> => ({ kind: 'home', house: r.home, spot: null, doing });
  const sleep: Omit<Activity, 'from' | 'to'> = { kind: 'sleep', house: r.home, spot: null, doing: 'asleep' };
  const parent = r.job === 'apprentice' ? v.people.find((p) => p.household === r.household && p.stage !== 'child' && p.job !== 'apprentice' && p.job !== 'homemaker') : undefined;
  const has = (trait: string) => r.traits.includes(trait);
  let wake = 6 + (has('early riser') ? -0.8 : 0) + (has('night owl') ? 1 : 0) + roll('wake') * 0.6;
  let bed = 21.5 + (has('night owl') ? 1.2 : 0) + (has('early riser') ? -0.6 : 0) + roll('bed') * 0.6;
  const span = workSpan(r, c, parent);
  const tavern = nearestOf(v, 'tavern', r.home);
  const temple = nearestOf(v, 'temple', r.home);
  const out = (kind: Activity['kind'], spot: Tile, doing: string, extra: Partial<Activity> = {}): Omit<Activity, 'from' | 'to'> => ({ kind, house: null, spot, doing, ...extra });
  const inside = (kind: Activity['kind'], house: number | null, doing: string): Omit<Activity, 'from' | 'to'> => (house === null ? home(doing) : { kind, house, spot: null, doing });

  /* Night work comes first: it runs over midnight. */
  if (r.job === 'watchman') {
    const loop = ringLoop(v, `watch:${r.id}`, 0.6, 7);
    go(5, out('patrol', loop[0]!, 'walking the night watch', { loop, holds: ['lantern'] }));
    go(13, sleep);
    go(20.5, home());
    go(24, out('patrol', loop[0]!, 'walking the night watch', { loop, holds: ['lantern'] }));
    return A;
  }
  if (r.job === 'guard') {
    // The watch is split evenly over three shifts, and in each shift one starts at the post, one on the rounds.
    const watch = guardsOf(v);
    const gi = Math.max(0, watch.indexOf(r.id));
    const shift = gi % 3;
    // Rounds through the streets (not out at the walls, where nobody sees them), and a post on the square.
    const loop = ringLoop(v, `guard:${r.id}`, 0.45, 6);
    const post = squareSpot(v, 'post', r.id);
    // Half the watch starts at their post, half on the rounds, so the square is never left bare.
    const turn = Math.floor(gi / 3) % 2;
    const duty = (to: number) => {
      // Two hours walking the rounds, two at a post.
      while (t < to - 0.05) {
        const block = Math.min(to, Math.floor(t / 2) * 2 + 2);
        const walking = (Math.floor(t / 2) + turn) % 2 === 0;
        const night = t < c.dawn || t > c.dusk;
        go(block, walking ? out('patrol', loop[0]!, 'walking the rounds', { loop, holds: night ? ['spear', 'lantern'] : undefined }) : out('guard', post, 'standing guard', { holds: night ? ['spear', 'lantern'] : undefined }));
      }
    };
    if (shift === 2) {
      duty(6);
      go(14, sleep);
      go(21.5, home());
      duty(24);
    } else if (shift === 0) {
      go(5.2, sleep);
      go(5.8, home());
      duty(14);
      evening(16);
    } else {
      go(8, sleep);
      go(13.5, home());
      duty(22);
      go(23, home());
      go(24, sleep);
    }
    return A;
  }
  if (r.job === 'innkeeper' || r.job === 'server') {
    wake = r.job === 'innkeeper' ? 7 : 9;
    go(0.5, inside('work', r.workHouse ?? tavern, DOING[r.job]!));
    go(wake, sleep);
    go(span![0], home());
    go(24, inside('work', r.workHouse ?? tavern, DOING[r.job]!));
    return A;
  }

  /* Children. */
  if (r.stage === 'child' && !span) {
    if (r.age < 6) {
      go(7 + roll('w') * 0.5, sleep);
      go(10, home());
      if (!wet && !c.cold && roll('p1') < 0.5) go(11.5, out('play', doorstep(v, r.home), 'playing by the door'));
      go(15, home());
      if (!wet && !c.cold && roll('p2') < 0.5) go(17, out('play', doorstep(v, r.home), 'playing by the door'));
      go(19.5, home());
      go(24, sleep);
      return A;
    }
    go(6.5 + roll('w') * 0.5, sleep);
    go(7.5, home());
    if (roll('water') < 0.45) go(8, out('water', wellSpot(v, r.household), 'fetching water', { holds: ['cooking-pot'] }));
    go(9.5, home('doing chores'));
    // Lessons with the priest for some town children.
    if (temple !== null && v.plan.big && !c.restDay && roll('school', r.household) < 0.4) go(11.5, inside('work', temple, 'at lessons'));
    const playAt = r.friend && roll('where') < 0.6 ? squareSpot(v, 'play', [r.id, r.friend].sort().join('+')) : doorstep(v, r.home);
    // Farm children go out to the fields with their parents half the mornings.
    const farmKid = v.people.some((p) => p.household === r.household && (p.job === 'farmer' || p.job === 'herder')) && r.age >= 8;
    if (farmKid && !c.restDay && roll('fieldkid') < 0.5) go(12, out('field', fieldSpot(v, r), 'helping in the fields'));
    else if (!wet && !c.cold && !c.festival && roll('play1') < 0.6) go(12.2, out('play', playAt, 'playing'));
    go(14, home());
    if (c.festival) go(20, out('festival', squareSpot(v, 'fest', r.id), `at the ${c.festival}`));
    else if (!wet && !c.cold && roll('play2') < 0.7) go(17.5 + roll('pl') * 1.2, out('play', playAt, 'playing'));
    go(20, home());
    go(24, sleep);
    return A;
  }

  /* Adults, apprentices and old folk. */
  if (span && span[0] < wake + 0.5) wake = Math.max(span[0] - 0.6, 2.5);
  go(wake, sleep);
  const devout = has('devout');
  if (r.job === 'priest') {
    go(span![0], home());
    go(span![1], inside('work', r.workHouse ?? temple, c.restDay ? 'leading the prayers' : 'at the temple'));
    go(bed, home());
    go(24, sleep);
    return A;
  }
  if (devout && temple !== null && !c.restDay) go(Math.max(t, 6.5) + 0.6, inside('worship', temple, 'at morning prayers'));
  if (span) {
    go(span[0], home('getting ready for work'));
    work(span[0], span[1]);
    evening(span[1]);
    return A;
  }
  // No work today: the rest day, a homemaker's day, old folk.
  go(wake + 0.8, home('having breakfast'));
  if (c.restDay && temple !== null && (devout || roll('pray') < 0.5)) {
    go(Math.max(t, 9), home());
    go(10.5, inside('worship', temple, 'at prayers'));
  }
  if (r.job === 'homemaker' || (r.stage === 'adult' && r.job === 'none')) {
    if (roll('water') < 0.6) go(Math.max(t, 7.6) + 0.4, out('water', wellSpot(v, r.household), 'fetching water', { holds: ['cooking-pot'] }));
    if (c.marketDay) {
      go(Math.max(t, 9), home());
      go(10.3 + roll('mk') * 0.8, out('market', marketSpot(v, r), 'at the market', { holds: roll('basket') < 0.5 ? ['bread'] : undefined }));
    } else if (roll('errand') < 0.35) {
      const shop = nearestOf(v, roll('which') < 0.5 ? 'bakery' : 'shop', r.home);
      go(Math.max(t, 9.5), home());
      if (shop !== null) go(t + 0.5, inside('errand', shop, 'on an errand'));
    }
  }
  if (r.stage === 'elder' && !wet && !c.cold) {
    go(Math.max(t, 10), home());
    go(12, out('sit', doorstep(v, r.home), 'sitting outside the door'));
  }
  evening(Math.max(t, 13));
  return A;

  /** The working hours: inside at the workplace, out in the fields, at a stall on market day. */
  function work(from: number, to: number): void {
    const job = r.job === 'apprentice' && parent ? parent.job : r.job;
    const where = r.workHouse ?? parent?.workHouse ?? null;
    const doing = DOING[job] ?? 'working';
    const stall = c.marketDay && (job === 'baker' || job === 'shopkeeper' || (job === 'farmer' && (roll('sell', r.household) < 0.35 || keepsMarket(v) === r.household))) && r.job !== 'apprentice';
    if (stall && !(storm && roll('rainstall') < 0.6)) {
      if (job === 'baker') go(7, inside('work', where, 'baking'));
      go(Math.max(t, 12.5), out('stall', stallSpot(v, r), job === 'baker' ? 'selling bread at the market' : job === 'farmer' ? 'selling produce at the market' : 'selling at the market', { holds: job === 'baker' ? ['bread'] : job === 'farmer' ? ['apple'] : undefined }));
      if (job === 'farmer') return void go(to, out('field', fieldSpot(v, r), doing));
      go(to, inside('work', where, doing));
      return;
    }
    if (OUTDOOR_JOBS.has(job)) {
      // Heavy rain sends field hands home early; the pasture and the woods still need someone.
      if (storm && job !== 'herder') {
        go(from + 2, out('field', fieldSpot(v, r, job === 'woodcutter' ? 30 : 0), doing));
        go(to, home('sitting out the rain'));
        return;
      }
      go(12, out('field', fieldSpot(v, r, job === 'woodcutter' ? 30 : job === 'herder' ? 15 : 0), doing));
      // Lunch where they work, or home for it when the field is close.
      if (roll('lunch') < 0.3) go(12.8, home('eating'));
      go(to, out('field', fieldSpot(v, r, job === 'woodcutter' ? 30 : job === 'herder' ? 15 : 0), doing));
      return;
    }
    if (job === 'porter') {
      const stops = v.plan.houses.filter((h) => ['shop', 'warehouse', 'tavern', 'bakery', 'smithy'].includes(v.uses[h.n]!)).map((h) => doorstep(v, h.n));
      const loop = stops.length >= 2 ? stops.slice(0, 6) : ringLoop(v, `porter:${r.id}`, 0.4, 5);
      go(to, out('errand', loop[0]!, 'carrying loads', { loop, holds: ['backpack'] }));
      return;
    }
    if (job === 'laundress') {
      if (wet) return void go(to, home('washing indoors'));
      go(to, out('water', wellSpot(v, r.household + 1), 'washing at the well'));
      return;
    }
    if (job === 'beggar') {
      const spot = wet && tavern !== null ? doorstep(v, tavern) : temple !== null && roll('bspot') < 0.5 ? doorstep(v, temple) : squareSpot(v, 'beg', r.id);
      go(to, out('beg', spot, 'begging'));
      return;
    }
    if (job === 'crier') {
      // The news at the morning bell, at noon and before the evening: the square hears it three times a day.
      const sq = squareSpot(v, 'crier');
      go(9, out('cry', sq, 'calling the morning news'));
      go(12, home());
      go(13, out('cry', sq, 'calling the noon news'));
      go(17, home());
      go(to, out('cry', sq, 'calling the evening news'));
      return;
    }
    if (job === 'stablehand') {
      go(to, inside('work', where ?? nearestOf(v, 'stable', r.home), doing));
      return;
    }
    if (where === null) return void go(to, home(doing));
    go(12, inside('work', where, doing));
    go(12.6, inside('work', where, 'eating at work'));
    go(to, inside('work', where, doing));
  }

  /** After work: the tavern, a friend, the lamps, a stroll, then home and bed. */
  function evening(from: number): void {
    go(from, home());
    if (r.job === 'lamplighter') {
      const loop = ringLoop(v, `lamps:${r.id}`, 0.45, 8);
      go(Math.max(t, c.dusk - 0.4), home());
      go(c.dusk + 0.8, out('lamps', loop[0]!, 'lighting the street lamps', { loop, holds: ['staff', 'lantern'] }));
    }
    if (c.festival) {
      go(Math.max(t, 15), home());
      go(Math.max(bed, 22), out('festival', squareSpot(v, 'fest', r.id), `at the ${c.festival}`));
      go(24, sleep);
      return;
    }
    // A talk with a friend: both of them, the same day, after both are free.
    const f = r.friend ? v.byId.get(r.friend) : undefined;
    if (f && !wet && !(c.cold && roll('cold') < 0.6)) {
      const pair = [r.id, f.id].sort().join('+');
      const p = stableRoll(v.setting.worldId, 'chat', pair, c.day);
      const chance = 0.3 + (has('sociable') || f.traits.includes('sociable') ? 0.25 : 0) + (c.restDay ? 0.2 : 0);
      if (p < chance) {
        const freeAt = Math.max(workSpan(r, c)?.[1] ?? 14, workSpan(f, c)?.[1] ?? 14, 14) + 0.3 + stableRoll(v.setting.worldId, 'chat-at', pair, c.day) * 1.5;
        const spot = stableRoll(v.setting.worldId, 'chat-where', pair) < 0.5 ? squareSpot(v, 'chat', pair) : doorstep(v, Math.min(r.home, f.home));
        if (freeAt < 20 && freeAt >= t) {
          go(freeAt, home());
          go(freeAt + 0.6 + stableRoll(v.setting.worldId, 'chat-len', pair, c.day) * 0.6, out('chat', spot, `talking with ${f.name}`));
        }
      }
    }
    // The tavern: some every night, the drinkers most nights, more on market and rest days and in the rain.
    const goOut = (has('drinker') ? 0.65 : r.stage === 'elder' ? 0.06 : 0.12) + (c.restDay || c.marketDay ? 0.15 : 0) + (wet ? 0.08 : 0);
    if (tavern !== null && r.stage !== 'child' && roll('tavern') < goOut) {
      const at = Math.max(t, 18.5 + roll('ta') * 1.5);
      go(at, home('having supper'));
      const until = Math.min(24, at + 1.5 + roll('tl') * (has('drinker') ? 3 : 1.5));
      go(until, inside('tavern', tavern, 'drinking at the inn'));
      bed = Math.max(bed, until + 0.2);
    } else if (!wet && !c.cold && (c.season === 'summer' || c.season === 'spring') && roll('sitout') < 0.35) {
      // Long light evenings: sitting out on the step after supper.
      const at = Math.max(t, 19 + roll('so') * 0.8);
      go(at, home('having supper'));
      go(Math.min(bed - 0.2, at + 0.6 + roll('sol') * 1.2), out('sit', doorstep(v, r.home), 'sitting out on the step'));
    } else if (c.restDay && !wet && roll('stroll') < 0.3) {
      const loop = ringLoop(v, `stroll:${r.household}`, 0.35, 5);
      go(Math.max(t, 15), home());
      go(t + 1, out('stroll', loop[0]!, 'taking a walk', { loop }));
    }
    go(bed, home());
    go(24, sleep);
  }
}

function marketSpot(v: TownView, r: Resident): Tile {
  const sellers = v.people.filter((p) => p.job === 'baker' || p.job === 'shopkeeper');
  const s = sellers.length ? sellers[Math.floor(stableRoll(v.setting.worldId, 'buy', r.id) * sellers.length)]! : null;
  if (!s) return squareSpot(v, 'buy', r.id);
  const at = stallSpot(v, s);
  const sq = square(v);
  // A step in from the stall, toward the middle of the square.
  const k = 1.3 / Math.max(1, Math.hypot(at[0] - sq.row, at[1] - sq.col));
  return [at[0] + (sq.row + 0.5 - at[0]) * k, at[1] + (sq.col + 0.5 - at[1]) * k];
}

/* ---------- where someone is ---------- */

export interface Whereabouts {
  activity: Activity;
  /** Out on the map (walking or at an outdoor spot), or inside a house. */
  out: boolean;
  moving: boolean;
  /** Where they are now, global tiles (a door when inside). */
  at: Tile;
  /** Where they are heading. */
  to: Tile;
  /** The house they left, when they just came out of it. */
  leftHouse: number | null;
}

function pointOf(v: TownView, a: Activity, hour: number): Tile {
  if (a.house !== null) return doorOf(v, a.house);
  if (a.loop?.length) {
    // On a round: which stretch of it, at walking pace.
    const len = a.loop.reduce((s, p, i) => s + Math.hypot(p[0] - a.loop![(i + 1) % a.loop!.length]![0], p[1] - a.loop![(i + 1) % a.loop!.length]![1]), 0);
    const walked = ((hour - a.from) * 3600 * GAME_PACE) % Math.max(1, len);
    let acc = 0;
    for (let i = 0; i < a.loop.length; i++) {
      const p = a.loop[i]!;
      const q = a.loop[(i + 1) % a.loop.length]!;
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (acc + d >= walked) {
        const k = (walked - acc) / Math.max(d, 1e-6);
        return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
      }
      acc += d;
    }
    return a.loop[0]!;
  }
  return a.spot ?? doorOf(v, 0);
}

/** Where someone is at this hour, and whether they are out where the player could see them. */
export function whereabouts(v: TownView, r: Resident, c: DayContext): Whereabouts {
  const day = dayAgenda(v, r, c);
  const h = c.hour;
  let i = day.findIndex((a) => h >= a.from && h < a.to);
  if (i < 0) i = day.length - 1;
  const cur = day[i]!;
  const prev = i > 0 ? day[i - 1]! : day[day.length - 1]!;
  const from = pointOf(v, prev, cur.from);
  const to = pointOf(v, cur, h);
  const dist = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const walked = (h - cur.from) * 3600 * GAME_PACE;
  if (dist > 0.5 && walked < dist) {
    const k = walked / dist;
    return { activity: cur, out: true, moving: true, at: [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k], to, leftHouse: prev.house };
  }
  return { activity: cur, out: cur.house === null, moving: !!cur.loop, at: to, to, leftHouse: null };
}

/** Everyone out and about near a spot (global tiles), nearest first. */
export function outAndAbout(v: TownView, c: DayContext, near: Tile, radius: number): { r: Resident; w: Whereabouts; d: number }[] {
  const out: { r: Resident; w: Whereabouts; d: number }[] = [];
  for (const r of v.people) {
    const w = whereabouts(v, r, c);
    if (!w.out) continue;
    const d = Math.hypot(w.at[0] - near[0], w.at[1] - near[1]);
    if (d <= radius) out.push({ r, w, d });
  }
  return out.sort((a, b) => a.d - b.d);
}

/** Who is inside a house right now (the inn's evening crowd, the smith at the forge). */
export function insideHouse(v: TownView, c: DayContext, house: number): { r: Resident; a: Activity }[] {
  const out: { r: Resident; a: Activity }[] = [];
  for (const r of v.people) {
    const w = whereabouts(v, r, c);
    if (!w.out && w.activity.house === house) out.push({ r, a: w.activity });
  }
  return out;
}

/** How busy the streets are, in words, for the story. */
export function streetWords(v: TownView, c: DayContext): string {
  const n = v.people.filter((r) => whereabouts(v, r, c).out).length;
  const share = n / Math.max(1, v.people.length);
  if (c.festival) return `The whole town is out for the ${c.festival}.`;
  if (share < 0.03) return c.hour >= 21 || c.hour < 5 ? 'The streets are empty; the town is asleep.' : 'Hardly anyone is out.';
  if (share < 0.12) return c.rain >= 0.35 ? 'A few people hurry through the rain.' : 'A few people are about.';
  if (share < 0.25) return 'The streets are busy with people going about their day.';
  return c.marketDay ? 'The market crowds the square; the streets are full.' : 'The town is bustling.';
}

/** Whether this person is among those down with the sickness going round today (the share grows and wanes). */
export function isSick(v: TownView, r: Resident, c: DayContext): boolean {
  if (!c.sick || r.job === 'guard' || r.job === 'watchman') return false;
  // Who falls ill stays ill a few days: the roll is per person per three-day spell.
  return stableRoll(v.setting.worldId, 'sick', r.id, Math.floor(c.day / 3)) < c.sick.share;
}
