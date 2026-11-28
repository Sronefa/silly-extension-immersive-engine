import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { SKILLS, tierIndex } from '../body/packs';
import { isCarried } from '../inventory/rules';
import type { Item } from '../inventory/schema';
import { fromSeconds, seasonState, weekdayIndex } from '../time/calendar';
import { mapPlaceFor } from '../travel/geo';
import { placeChain } from '../tracker/views';
import type { Home, Job, Reading, RoutineKind, RoutineSlot } from './schema';

/**
 * Daily life rules: the home and its chores, jobs worked as shifts, the routine and the wait control, leisure and
 * books. Pure and deterministic: rolls are stable per world and day, so a replay after a swipe gives the same life.
 */

export const HOUR = 3600;
export const DAY = 86400;

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** The place is the player's place or one around it. */
export function within(world: Readonly<World>, placeId: string | null): boolean {
  if (!placeId) return false;
  return placeChain(world, world.player.placeId).some((p) => p.id === placeId);
}

/** At home: in it, or in the building it is part of (the room upstairs, the house around the kitchen). */
export function atHome(world: Readonly<World>): boolean {
  const h = world.life.home;
  if (!h || !world.player.placeId) return false;
  if (within(world, h.placeId)) return true;
  const here = world.places[world.player.placeId];
  return !!here && here.kind !== 'settlement' && here.kind !== 'region' && placeChain(world, h.placeId).some((p) => p.id === here.id);
}

/** The settlement (or open country) the player is in. */
export function hereArea(world: Readonly<World>): string | null {
  return mapPlaceFor(world, world.player.placeId)?.id ?? null;
}

/** Same settlement (or area) as the player. */
export function sameArea(world: Readonly<World>, placeId: string | null): boolean {
  if (!placeId) return false;
  const a = mapPlaceFor(world, placeId)?.id ?? null;
  return a !== null && a === hereArea(world);
}

export function hourOf(seconds: number): number {
  return (seconds % DAY) / HOUR;
}

/* ---------- home ---------- */

export const BED_WORDS = ['the bare floor', 'a straw pallet', 'a decent bed', 'a fine feather bed'];
export const LOCK_WORDS = ['no lock at all', 'a simple latch', 'a good lock', 'a strong lock and bars'];

export function tidyWord(t: number): string {
  return t >= 80 ? 'swept and tidy' : t >= 55 ? 'lived in' : t >= 30 ? 'untidy' : t >= 12 ? 'a mess' : 'filthy and neglected';
}

/** Days of food in the pantry for one person. */
export function pantryDays(home: Home): number {
  return home.pantryKcal / 2300;
}

/** What one day does to the home: dust and clutter, food spoiling (faster with vermin). */
export function homeDay(home: Home, pests: number): Partial<Home> {
  const tidy = home.help ? Math.min(100, home.tidy + 10) : Math.max(0, home.tidy - 7);
  const spoil = 0.015 + pests * 0.04;
  return { tidy: r1(tidy), pantryKcal: Math.max(0, Math.round(home.pantryKcal * (1 - spoil))) };
}

/* ---------- jobs ---------- */

export function shiftHours(job: Pick<Job, 'from' | 'to'>): number {
  const h = job.to - job.from;
  return h > 0 ? h : h + 24;
}

export function inShift(job: Pick<Job, 'from' | 'to'>, hour: number): boolean {
  return job.from <= job.to ? hour >= job.from && hour < job.to : hour >= job.from || hour < job.to;
}

export function isWorkday(job: Pick<Job, 'days'>, seconds: number): boolean {
  return job.days.includes(weekdayIndex(seconds));
}

/** The job the player is due at right now, if any. */
export function shiftNow(world: Readonly<World>): Job | null {
  const now = world.clock.seconds;
  const h = hourOf(now);
  return Object.values(world.life.jobs).find((j) => j.status === 'employed' && isWorkday(j, now) && inShift(j, h)) ?? null;
}

export function standingWord(s: number): string {
  return s >= 60 ? 'highly valued' : s >= 25 ? 'well thought of' : s > -25 ? 'doing well enough' : s > -60 ? 'on thin ice' : 'about to be let go';
}

/** Weekdays in words ("every day", "Moonday to Freeday"). */
export function daysWords(days: readonly number[], names: readonly string[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return 'every day';
  if (d.length === 0) return 'no fixed days';
  const run = d.every((v, i) => i === 0 || v === d[i - 1]! + 1);
  if (run && d.length >= 3) return `${names[d[0]!]} to ${names[d[d.length - 1]!]}`;
  return d.map((i) => names[i]).join(', ');
}

/** Weekdays from the story's words ("every day", "six days a week", "market days", "Moonday to Freeday"). */
export function parseDays(raw: string | null | undefined, names: readonly string[]): number[] {
  const s = (raw ?? '').toLowerCase();
  if (!s || /every ?day|daily|all week|seven days/.test(s)) return [0, 1, 2, 3, 4, 5, 6];
  if (/six days|but the rest ?day|except .*rest/.test(s)) return [0, 1, 2, 3, 4, 5];
  if (/week ?days|five days/.test(s)) return [0, 1, 2, 3, 4];
  if (/week ?ends?/.test(s)) return [5, 6];
  const idx = (w: string) => names.findIndex((n) => n.toLowerCase().startsWith(w.slice(0, 4)));
  const range = /([a-z]+)\s*(?:to|-|through|till|until)\s*([a-z]+)/.exec(s);
  if (range) {
    const a = idx(range[1]!);
    const b = idx(range[2]!);
    if (a >= 0 && b >= 0) {
      const out: number[] = [];
      for (let i = a; ; i = (i + 1) % 7) {
        out.push(i);
        if (i === b || out.length >= 7) break;
      }
      return out;
    }
  }
  const named = names.map((n, i) => (s.includes(n.toLowerCase()) ? i : -1)).filter((i) => i >= 0);
  if (named.length > 0) return named;
  const n = /(\d)\s*days?/.exec(s);
  if (n) return [0, 1, 2, 3, 4, 5, 6].slice(0, Math.max(1, Math.min(7, Number(n[1]))));
  return [0, 1, 2, 3, 4, 5];
}

/** Shift hours from the story's words ("dawn to dusk", "from six until noon", "nights"). */
export function parseHours(raw: string | null | undefined): { from: number; to: number } {
  const s = (raw ?? '').toLowerCase();
  if (!s) return { from: 8, to: 17 };
  if (/night/.test(s)) return { from: 20, to: 4 };
  if (/evening/.test(s)) return { from: 17, to: 23 };
  if (/dawn|sunrise/.test(s) && /dusk|sunset|dark/.test(s)) return { from: 6, to: 18 };
  if (/morning/.test(s) && !/to|until|till/.test(s)) return { from: 6, to: 12 };
  const hour = (t: string, pm: boolean) => {
    if (/noon|midday/.test(t)) return 12;
    if (/midnight/.test(t)) return 0;
    const m = /(\d{1,2})(?::(\d\d))?\s*(am|pm)?/.exec(t);
    if (!m) return null;
    let h = Number(m[1]) + (m[2] ? Number(m[2]) / 60 : 0);
    if (m[3] === 'pm' && h < 12) h += 12;
    else if (!m[3] && pm && h < 12) h += 12;
    return h % 24;
  };
  const parts = s.split(/\s*(?:to|until|till|-|–)\s*/);
  if (parts.length >= 2) {
    const a = hour(parts[0]!, false);
    let b = hour(parts[1]!, false);
    if (a !== null && b !== null) {
      if (b <= a && b < 12 && !/am/.test(parts[1]!)) b += 12;
      return { from: a, to: Math.min(24, b) };
    }
  }
  return { from: 8, to: 17 };
}

/** A fair day's wage for work like this, sg (a labourer earns about 1.2 sg a day). */
export function fairWage(title: string, skill: string | null): number {
  const t = title.toLowerCase();
  let w = 1.2;
  if (/apprentice|errand|stable ?boy|scullion|potboy/.test(t)) w = 0.6;
  else if (/serv|maid|barmaid|barman|cook|waiter|porter|labou?r|hand|farm|dock/.test(t)) w = 1.1;
  else if (/guard|watch|soldier|sailor|mercenar/.test(t)) w = 1.6;
  else if (/scribe|clerk|tutor|copy/.test(t)) w = 2;
  else if (/smith|carpenter|mason|tailor|journeyman|cooper|healer|physician/.test(t)) w = 2.4;
  else if (/master|steward|captain|overseer/.test(t)) w = 4;
  if (skill && /smithing|medicine|carpentry|tailoring/.test(skill)) w = Math.max(w, 2.2);
  return w;
}

/** The skill a job uses, from its title. */
export function jobSkill(title: string): string | null {
  const t = title.toLowerCase();
  const map: [RegExp, string][] = [
    [/smith/, 'smithing'],
    [/carpent|joiner|cooper|wright/, 'carpentry'],
    [/tailor|seamst|weaver/, 'tailoring'],
    [/cook|kitchen|baker/, 'cooking'],
    [/farm|field|harvest|reap|shepherd|plough/, 'farming'],
    [/fish/, 'fishing'],
    [/sail|deck|ship/, 'sailing'],
    [/mine|miner|quarry/, 'mining'],
    [/stable|groom|ostler|horse/, 'animals'],
    [/heal|physician|nurse|midwife/, 'medicine'],
    [/herb|apothecar/, 'herbalism'],
    [/scribe|clerk|copy|tutor/, 'reading'],
    [/serv|maid|barmaid|barman|waiter|tavern|inn/, 'etiquette'],
    [/guard|watch|soldier/, 'polearms'],
    [/merchant|shop|stall|trader|clerk/, 'haggling'],
    [/minstrel|bard|player|singer|dancer/, 'performance'],
  ];
  for (const [re, s] of map) if (re.test(t) && SKILLS.skills[s]) return s;
  return null;
}

/* ---------- routine ---------- */

export const ROUTINE_WORDS: Record<RoutineKind, string> = {
  sleep: 'sleep',
  work: 'work',
  chores: 'chores',
  meal: 'a meal',
  leisure: 'time for yourself',
  study: 'study',
  prayer: 'prayer',
  errands: 'errands',
  rest: 'rest',
};

/** A sensible day for this player: sleep, meals, the job's shift when there is one, chores and leisure. */
export function defaultRoutine(world: Readonly<World>): RoutineSlot[] {
  const job = Object.values(world.life.jobs).find((j) => j.status === 'employed');
  const slot = (from: number, to: number, kind: RoutineKind, jobId: string | null = null, label = ''): RoutineSlot => ({ from, to, kind, jobId, label });
  if (job && job.from >= 5 && job.to <= 21 && job.to > job.from) {
    const out: RoutineSlot[] = [slot(22, 6, 'sleep'), slot(6, Math.min(7, job.from), 'meal')];
    if (job.from > 7) out.push(slot(7, job.from, 'chores'));
    out.push(slot(job.from, job.to, 'work', job.id, job.title));
    if (job.to < 19) out.push(slot(job.to, 19, 'meal'));
    out.push(slot(Math.max(19, job.to), 22, 'leisure'));
    return out.filter((s) => s.from !== s.to);
  }
  return [slot(22, 6, 'sleep'), slot(6, 7, 'meal'), slot(7, 10, 'chores'), slot(10, 13, 'errands'), slot(13, 14, 'meal'), slot(14, 18, 'leisure'), slot(18, 19, 'meal'), slot(19, 22, 'rest')];
}

function inSlot(s: Pick<RoutineSlot, 'from' | 'to'>, h: number): boolean {
  return s.from <= s.to ? h >= s.from && h < s.to : h >= s.from || h < s.to;
}

export function slotAt(slots: readonly RoutineSlot[], h: number): RoutineSlot | null {
  return slots.find((s) => inSlot(s, h)) ?? null;
}

/** Seconds from `t` to the next slot boundary (or the next whole hour without a routine). */
function toNextBoundary(slots: readonly RoutineSlot[], t: number): number {
  const h = hourOf(t);
  let best = 24;
  for (const s of slots) {
    for (const b of [s.from, s.to]) {
      let d = b - h;
      if (d <= 1e-6) d += 24;
      best = Math.min(best, d);
    }
  }
  return Math.max(60, Math.round(best * HOUR));
}

export const SLOT_ACTIVITY: Record<RoutineKind, string> = {
  sleep: 'sleep',
  work: 'work',
  chores: 'work',
  meal: 'meal',
  leisure: 'rest',
  study: 'read',
  prayer: 'ritual',
  errands: 'walk',
  rest: 'rest',
};

/* ---------- leisure ---------- */

export const LEISURE = {
  read: { label: 'Read', activity: 'read', relief: 6, mood: 3, moodLabel: 'lost in a good book', home: false, skill: null },
  music: { label: 'Play or listen to music', activity: 'rest', relief: 10, mood: 4, moodLabel: 'had some music', home: false, skill: 'performance' },
  games: { label: 'Dice, cards or a board game', activity: 'rest', relief: 8, mood: 3, moodLabel: 'a good game', home: false, skill: null },
  bath: { label: 'A long hot bath', activity: 'wash', relief: 14, mood: 5, moodLabel: 'a hot bath', home: true, skill: null },
  garden: { label: 'Work in the garden', activity: 'work', relief: 8, mood: 3, moodLabel: 'time in the garden', home: true, skill: 'farming' },
  walk: { label: 'A quiet walk', activity: 'walk', relief: 7, mood: 2, moodLabel: 'a quiet walk', home: false, skill: null },
  prayer: { label: 'Prayer or meditation', activity: 'ritual', relief: 9, mood: 3, moodLabel: 'some peace in prayer', home: false, skill: null },
  tavern: { label: 'An evening at the tavern', activity: 'drink', relief: 9, mood: 3, moodLabel: 'an evening out', home: false, skill: null },
  chores: { label: 'Chores', activity: 'work', relief: 0, mood: 0, moodLabel: '', home: true, skill: null },
  rest: { label: 'Rest', activity: 'rest', relief: 5, mood: 0, moodLabel: '', home: false, skill: null },
} as const;
export type LeisureKind = keyof typeof LEISURE;
export const LEISURE_KINDS = Object.keys(LEISURE) as LeisureKind[];

/* ---------- books ---------- */

const BOOK = /\b(book|tome|primer|manual|treatise|almanac|grimoire|codex|herbal|bestiary|chronicle|scripture|psalter|breviary|journal|diary|romance|poems?|ballads?|atlas|ledger|pamphlet|chapbook|scroll)\b/i;

export function isBook(item: Pick<Item, 'name' | 'tags' | 'kind'>): boolean {
  return item.tags.some((t) => /^(book|reading|scroll)$/i.test(t)) || BOOK.test(item.name);
}

/** How long a book takes and what it teaches, from its name. */
export function bookInfo(name: string): { hours: number; skill: string | null } {
  const n = name.toLowerCase();
  const hours = /pamphlet|chapbook|letter|broadsheet|scroll/.test(n) ? 1 : /tome|codex|chronicle|scripture|treatise/.test(n) ? 18 : /primer|almanac|journal|diary|poem|ballad/.test(n) ? 4 : 8;
  const map: [RegExp, string][] = [
    [/herb/, 'herbalism'],
    [/physic|medic|surgeon|healing|anatomy/, 'medicine'],
    [/sword|fenc|blade/, 'blades'],
    [/archer|bow/, 'archery'],
    [/cook|recipe|kitchen/, 'cooking'],
    [/sail|seaman|ship/, 'sailing'],
    [/farm|husbandry|garden|almanac/, 'farming'],
    [/manners|etiquette|court/, 'etiquette'],
    [/navigat|atlas|chart/, 'navigation'],
    [/smith|forge/, 'smithing'],
    [/primer|letters|grammar/, 'reading'],
    [/history|chronicle|lore|bestiary|legend|grimoire|scripture/, 'lore'],
    [/beast|animal|horse/, 'animals'],
    [/trade|merchant|ledger|account/, 'haggling'],
  ];
  const skill = map.find(([re]) => re.test(n))?.[1] ?? null;
  return { hours, skill: skill && SKILLS.skills[skill] ? skill : null };
}

/** Books the player has to hand (carried or at home). */
export function booksToHand(world: Readonly<World>): Item[] {
  return Object.values(world.items).filter((i) => isBook(i) && (isCarried(world, i) || (i.loc.at === 'place' && within(world, i.loc.placeId))));
}

export function readingOf(world: Readonly<World>, item: Item): Reading {
  const have = world.life.reading[item.id];
  if (have) return have;
  const info = bookInfo(item.name);
  return { itemId: item.id, title: item.name, hours: info.hours, done: 0, skill: info.skill, finished: false };
}

/** Reading speed: the unlettered make out only a little; primers are how they learn. */
export function readingPace(world: Readonly<World>, r: Reading): number {
  const xp = world.body.skills.reading?.xp;
  if (xp === undefined) return 1;
  const tier = tierIndex(xp);
  if (tier === 0) return r.skill === 'reading' ? 0.6 : 0.25;
  return Math.min(1.4, 0.8 + tier * 0.1);
}

/* ---------- the wait and its segments ---------- */

export interface WaitPayload {
  seconds: number;
  /** Follow the daily routine (else just wait or rest). */
  routine: boolean;
}

/**
 * The next piece of a wait: the body does what the routine says until the next slot boundary, then the slot's
 * effects land (pay for the hours worked, the home tidied, a meal from the pantry, a night in your own bed), and the
 * rest of the wait follows as a new macro patch, so it is planned against the world as it is by then.
 */
export function waitSegment(world: Readonly<World>, p: WaitPayload): Patch[] {
  const total = Math.max(0, Math.round(p.seconds));
  if (total <= 0) return [];
  if (world.body.status === 'dead') return [];
  const now = world.clock.seconds;
  const slots = p.routine && world.life.routine.on ? world.life.routine.slots : [];
  const slot = slots.length > 0 ? slotAt(slots, hourOf(now)) : null;
  const seg = Math.min(total, slots.length > 0 ? toNextBoundary(slots, now) : total);
  const hours = seg / HOUR;
  const out: Patch[] = [];
  const kind: RoutineKind | null = slot?.kind ?? null;
  const job = slot?.jobId ? world.life.jobs[slot.jobId] : undefined;
  const working = kind === 'work' && job && job.status === 'employed' && isWorkday(job, now) && (job.placeId === null || sameArea(world, job.placeId));
  const activity = kind ? (kind === 'work' && !working ? 'rest' : SLOT_ACTIVITY[kind]) : world.body.status === 'asleep' ? 'sleep' : 'wait';
  if (world.body.activity !== activity) out.push({ type: 'body.activity', payload: { activity } });
  // A meal at home: food from the pantry if there is any, and water from the well or the jug either way.
  if (kind === 'meal' && atHome(world)) {
    if (world.life.home!.pantryKcal >= 600) out.push({ type: 'body.intake', payload: { kcal: 1200, waterL: 0.8 } }, { type: 'life.pantry', payload: { kcal: -Math.min(1200, world.life.home!.pantryKcal) } });
    else out.push({ type: 'body.intake', payload: { kcal: 0, waterL: 0.8 } });
  } else if (kind === 'meal') out.push({ type: 'body.intake', payload: { kcal: 0, waterL: 0.5 } });
  // Awake at home or at work, people drink as they go (a jug, the well, the pump in the yard).
  if (kind && kind !== 'sleep' && kind !== 'meal' && (atHome(world) || working)) out.push({ type: 'body.intake', payload: { kcal: 0, waterL: Math.round(Math.min(4, hours * 0.15) * 100) / 100 } });
  out.push({ type: 'clock.advance', payload: { seconds: seg } });
  if (working) out.push({ type: 'life.work', payload: { jobId: job.id, hours: r2(hours), played: false } });
  else if (kind === 'chores' && atHome(world)) out.push({ type: 'life.leisure', payload: { kind: 'chores', hours: r2(hours) } });
  else if (kind === 'leisure' || kind === 'prayer') out.push({ type: 'life.leisure', payload: { kind: kind === 'prayer' ? 'prayer' : 'rest', hours: r2(hours) } });
  else if (kind === 'sleep') out.push({ type: 'life.slept', payload: { hours: r2(hours) } });
  if (kind === 'work' && working && job.skill && hours >= 2) out.push({ type: 'body.skill.use', payload: { skill: job.skill, difficulty: 'normal', success: true, teacher: false } });
  if (total - seg > 0) out.push({ type: 'life.wait', payload: { seconds: total - seg, routine: p.routine } });
  else if (slots.length > 0 && activity === 'sleep' && hourOf(now + seg) >= 5 && hourOf(now + seg) < 12) out.push({ type: 'body.activity', payload: { activity: 'other' } });
  return out;
}

export interface SpendPayload {
  kind: LeisureKind;
  hours: number;
  itemId?: string | null;
}

/** Time spent on leisure from the menu: the body's activity, the hours, then what it did for you. */
export function spendSegment(world: Readonly<World>, p: SpendPayload): Patch[] {
  const def = LEISURE[p.kind];
  const seconds = Math.round(Math.max(0.25, Math.min(12, p.hours)) * HOUR);
  const out: Patch[] = [{ type: 'body.activity', payload: { activity: def.activity } }, { type: 'clock.advance', payload: { seconds } }];
  if (p.kind === 'read' && p.itemId) {
    const item = world.items[p.itemId];
    if (item) {
      const r = readingOf(world, item);
      const add = (seconds / HOUR) * readingPace(world, r);
      out.push({ type: 'life.read', payload: { itemId: item.id, title: r.title.slice(0, 80), hours: r.hours, skill: r.skill, add: r2(add) } });
      const sessions = Math.max(1, Math.round(seconds / HOUR / 2));
      if (r.skill) for (let i = 0; i < sessions; i++) out.push({ type: 'body.skill.use', payload: { skill: r.skill, difficulty: 'easy', success: true, teacher: false } });
      if (r.done + add >= r.hours && !r.finished && r.skill) out.push({ type: 'body.skill.use', payload: { skill: r.skill, difficulty: 'hard', success: true, teacher: false } });
    }
  } else out.push({ type: 'life.leisure', payload: { kind: p.kind, hours: r2(seconds / HOUR) } });
  if (p.kind === 'bath') out.push({ type: 'body.wash', payload: { thorough: true } });
  if (def.skill && seconds >= HOUR) out.push({ type: 'body.skill.use', payload: { skill: def.skill, difficulty: 'easy', success: true, teacher: false } });
  for (const id of world.scene.present.slice(0, 6)) {
    if (p.kind === 'games' || p.kind === 'tavern' || p.kind === 'music')
      out.push({ type: 'people.bond', payload: { from: id, to: 'player', changes: { familiarity: 3, affection: 1 }, why: `spent ${def.label.toLowerCase()} together`, cause: null } });
  }
  out.push({ type: 'body.activity', payload: { activity: 'other' } });
  return out;
}

/* ---------- seasons of work ---------- */

export interface SeasonWork {
  /** What the land needs now, a few words. */
  text: string;
  /** Day wages go up when every hand is wanted. */
  wage: number;
  jobs: string[];
}

export function seasonWork(world: Readonly<World>, at = world.clock.seconds): SeasonWork {
  const s = seasonState(fromSeconds(at), world.settings.latitude);
  const coast = Object.values(world.geo.sites).some((x) => x.coast && sameArea(world, x.placeId));
  if (s.season === 'spring')
    return { text: s.part === 'early' ? 'ploughing and sowing; lambs being born' : 'sowing and weeding; the roads dry out and trade picks up', wage: 1.2, jobs: ['field hand for the sowing', 'shepherd’s help for the lambing', coast ? 'deckhand for the sailing season' : 'carter’s mate'] };
  if (s.season === 'summer')
    return { text: s.part === 'late' ? 'the grain harvest begins; every hand is wanted' : 'haymaking and sheep shearing; long days in the fields', wage: s.part === 'late' ? 1.7 : 1.4, jobs: s.part === 'late' ? ['reaper for the harvest', 'binder and stooker for the harvest', 'carter for the harvest'] : ['haymaker', 'shearer’s hand', coast ? 'net mender on the quay' : 'labourer on the roads'] };
  if (s.season === 'autumn')
    return { text: s.part === 'early' ? 'harvest and threshing, apple picking and the vintage' : s.part === 'mid' ? 'threshing and ploughing; pigs fattened in the woods' : 'slaughtering and salting meat for the winter', wage: s.part === 'early' ? 1.6 : 1.2, jobs: s.part === 'late' ? ['butcher’s help for the slaughter', 'woodcutter for winter fuel'] : ['thresher', 'picker for the orchards', 'grape picker for the vintage'] };
  return { text: s.part === 'late' ? 'mending tools and hedges; the first lambs are close' : 'little work in the fields; people keep indoors and mend things', wage: 0.9, jobs: ['woodcutter for fuel', 'stable hand for the winter', 'kitchen help at an inn'] };
}

/** A stable pick from a list for a key. */
export function pick<T>(list: readonly T[], ...key: (string | number)[]): T {
  return list[Math.floor(stableRoll(...key) * list.length) % list.length]!;
}
