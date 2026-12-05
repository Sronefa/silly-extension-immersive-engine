import { stableRoll } from '../../core/rng';
import { visitorOf } from './population';
import type { Activity, DayContext, Resident, Tile } from './schema';
import { doorstep, fieldSpot, nearestOf, squareSpot } from './schedule';
import type { TownView } from './schedule';

/**
 * Town happenings: the small events that make a day unlike the last. A wedding at the temple, a peddler or a
 * minstrel passing through, a new baby, neighbours quarrelling, a goat gone missing. All derived from the world
 * and the day (nothing stored), so everyone in town agrees on them and the story can be told of them.
 */

export type HappeningKind = 'wedding' | 'peddler' | 'minstrel' | 'newborn' | 'quarrel' | 'lost-animal' | 'funeral' | 'thrown-out';

export interface Happening {
  kind: HappeningKind;
  /** What people say about it (talk, the crier, the narrator). */
  news: string;
  /** Who it is about (resident ids). */
  who: string[];
  /** Who else turns up for it (a wedding's guests). */
  guests: string[];
  /** A stranger come to town for the day (the peddler, the minstrel). */
  visitor?: Resident;
}

const cache = new WeakMap<TownView, Map<number, Happening[]>>();

/** Today's happenings in a town. */
export function happenings(v: TownView, c: DayContext): Happening[] {
  let byDay = cache.get(v);
  if (!byDay) cache.set(v, (byDay = new Map()));
  const hit = byDay.get(c.day);
  if (hit) return hit;
  if (byDay.size > 8) byDay.clear();
  const made = make(v, c);
  byDay.set(c.day, made);
  return made;
}

function make(v: TownView, c: DayContext): Happening[] {
  const roll = (...k: (string | number)[]) => stableRoll(v.setting.worldId, 'happen', v.plan.id, c.day, ...k);
  const pick = <T>(xs: readonly T[], k: string): T | undefined => (xs.length ? xs[Math.floor(roll(k) * xs.length)] : undefined);
  const full = (r: Resident) => `${r.name} ${r.surname}`;
  const out: Happening[] = [];
  const townsfolk = v.people.filter((r) => r.household >= 0);
  const adults = townsfolk.filter((r) => r.stage === 'adult');
  const big = v.plan.big ? 2 : 1;
  const wet = c.rain >= 0.5 || c.snow >= 0.5;
  const inn = v.uses.indexOf('tavern');

  // A wedding: two young people from different households, more often on the rest day and in fair weather.
  if (!wet && roll('wed') < 0.045 * big * (c.restDay ? 2.5 : 1)) {
    const young = adults.filter((r) => r.age >= 18 && r.age <= 34 && r.npcId === null && r.job !== 'guard' && r.job !== 'watchman');
    const a = pick(young, 'wa');
    const b = a ? pick(young.filter((r) => r.sex !== a.sex && r.household !== a.household), 'wb') : undefined;
    if (a && b) {
      const kin = townsfolk.filter((r) => (r.household === a.household || r.household === b.household) && r.id !== a.id && r.id !== b.id);
      const friends = [a.friend, b.friend].filter((x): x is string => !!x && x !== a.id && x !== b.id);
      const guests = [...new Set([...kin.map((r) => r.id), ...friends])].slice(0, 14);
      const where = v.uses.includes('temple') ? 'at the temple' : 'on the square';
      out.push({ kind: 'wedding', news: `${full(a)} and ${full(b)} are to be wed ${where} today, with a feast at the inn after`, who: [a.id, b.id], guests });
    }
  }
  // A funeral: an old grandmother or grandfather of a household (not one of the townsfolk on the street; they
  // were abed this past year), buried from the temple in the afternoon, the family and friends in mourning.
  if (roll('fun') < 0.03 * big) {
    const kinOf = pick(adults.filter((r) => r.npcId === null && r.job !== 'guard' && r.job !== 'watchman'), 'fh');
    if (kinOf) {
      const old = roll('fs') < 0.5;
      const given = pick(old ? ['Agna', 'Berta', 'Hild', 'Mags', 'Wenna', 'Edda'] : ['Oswin', 'Tobbe', 'Aldo', 'Gerd', 'Hamm', 'Wil'], 'fn')!;
      const kin = townsfolk.filter((r) => r.household === kinOf.household);
      const friends = kin.map((r) => r.friend).filter((x): x is string => !!x);
      const guests = [...new Set([...kin.map((r) => r.id), ...friends])].slice(0, 12);
      const where = v.uses.includes('temple') ? 'from the temple' : 'with words on the square';
      out.push({ kind: 'funeral', news: `old ${given} ${kinOf.surname} died in their sleep, aged; they are buried ${where} this afternoon`, who: kin.map((r) => r.id), guests });
    }
  }
  // Strangers passing through: a peddler (likelier on market day), a minstrel now and then.
  if (inn >= 0 && roll('ped') < (c.marketDay ? 0.55 : 0.12) * big) {
    const p = visitorOf(v.plan, v.setting, `${c.day}-peddler`, 'peddler', inn);
    out.push({ kind: 'peddler', news: `a peddler named ${p.name} has come to town with a pack of needles, ribbons and pots`, who: [p.id], guests: [], visitor: p });
  }
  if (inn >= 0 && !wet && roll('min') < 0.08 * big) {
    const m = visitorOf(v.plan, v.setting, `${c.day}-minstrel`, 'minstrel', inn);
    out.push({ kind: 'minstrel', news: `a minstrel, ${m.name}, is playing on the square and at the inn tonight`, who: [m.id], guests: [], visitor: m });
  }
  // News without a show: a baby born, a quarrel over a fence, a goat gone astray.
  if (roll('baby') < 0.04 * big) {
    const mother = pick(adults.filter((r) => r.sex === 'female' && r.age >= 19 && r.age <= 38), 'bm');
    if (mother) out.push({ kind: 'newborn', news: `${full(mother)} had a baby in the night; mother and child are well`, who: [mother.id], guests: [] });
  }
  if (roll('row') < 0.1) {
    const a = pick(adults, 'qa');
    const b = a ? pick(adults.filter((r) => r.household !== a.household), 'qb') : undefined;
    if (a && b) out.push({ kind: 'quarrel', news: `${full(a)} and ${full(b)} came to shouting over a fence line`, who: [a.id, b.id], guests: [] });
  }
  // Closing time at the inn: now and then a drinker who would not go home is put out in the street.
  if (inn >= 0 && roll('drunk') < 0.3) {
    const sot = pick(adults.filter((r) => r.traits.includes('drinker') && r.npcId === null && r.job !== 'guard' && r.job !== 'watchman'), 'dk');
    if (sot) out.push({ kind: 'thrown-out', news: `${full(sot)} got thrown out of the inn at closing, drunk as a lord`, who: [sot.id], guests: [] });
  }
  if (roll('goat') < 0.08) {
    const farmer = pick(adults.filter((r) => r.job === 'farmer' || r.job === 'herder'), 'gf');
    const beast = pick(['goat', 'pig', 'ewe', 'heifer'], 'gb')!;
    if (farmer) out.push({ kind: 'lost-animal', news: `${full(farmer)}'s ${beast} has gone missing; there's a coin for whoever finds it`, who: [farmer.id], guests: [] });
  }
  return out;
}

/** The strangers in town today (they walk and lodge like anyone else). */
export function visitorsToday(v: TownView, c: DayContext): Resident[] {
  return happenings(v, c).flatMap((h) => (h.visitor ? [h.visitor] : []));
}

/** A visitor's day: in from the road in the morning, at work on the square, at the inn in the evening. */
export function visitorDay(v: TownView, r: Resident, _c: DayContext): Activity[] {
  const road: Tile = fieldSpot(v, r, 40);
  const inn = r.home;
  const sq = squareSpot(v, 'visit', r.id);
  const away = { kind: 'away' as const, house: null, spot: road, doing: 'on the road' };
  if (r.job === 'peddler') {
    return [
      { ...away, from: 0, to: 8.5 },
      { kind: 'stall', house: null, spot: sq, doing: 'selling needles, ribbons and pots from a pack', from: 8.5, to: 16, holds: ['staff'] },
      { kind: 'tavern', house: inn, spot: null, doing: 'resting at the inn after a day on the square', from: 16, to: 22 },
      { kind: 'sleep', house: inn, spot: null, doing: 'asleep upstairs at the inn', from: 22, to: 24 },
    ];
  }
  return [
    { ...away, from: 0, to: 13 },
    { kind: 'perform', house: null, spot: sq, doing: 'playing the lute on the square', from: 13, to: 17.5, holds: ['lute'] },
    { kind: 'tavern', house: inn, spot: null, doing: 'eating at the inn', from: 17.5, to: 19 },
    { kind: 'perform', house: inn, spot: null, doing: 'playing for the room at the inn', from: 19, to: 23.5 },
    { kind: 'sleep', house: inn, spot: null, doing: 'asleep upstairs at the inn', from: 23.5, to: 24 },
  ];
}

/** Put one block into a day, cutting what was there (the day stays whole, 0 to 24). */
export function putBlock(A: Activity[], a: Activity): Activity[] {
  const out: Activity[] = [];
  for (const b of A) {
    if (b.to <= a.from || b.from >= a.to) {
      out.push(b);
      continue;
    }
    if (b.from < a.from) out.push({ ...b, to: a.from });
    if (b.to > a.to) out.push({ ...b, from: a.to });
  }
  out.push(a);
  return out.sort((x, y) => x.from - y.from);
}

/** A day changed by today's happenings: the bride and groom and their guests at the temple, then the feast. */
export function withHappenings(v: TownView, r: Resident, c: DayContext, A: Activity[]): Activity[] {
  const hs = happenings(v, c);
  if (!hs.length || r.household < 0) return A;
  // The day's quarrel, played out: the two meet at the fence line between their houses in the late afternoon.
  const row = hs.find((h) => h.kind === 'quarrel' && h.who.includes(r.id));
  if (row) {
    const [a, b] = row.who.map((id) => v.byId.get(id));
    if (a && b) {
      const da = doorstep(v, a.home);
      const db = doorstep(v, b.home);
      const mid: Tile = [(da[0] + db[0]) / 2, (da[1] + db[1]) / 2];
      const side = r.id === a.id ? -0.7 : 0.7;
      const from = 16.5 + stableRoll(v.setting.worldId, 'row-at', row.who.join('+'), c.day) * 1.5;
      A = putBlock(A, { kind: 'quarrel', house: null, spot: [mid[0], mid[1] + side], doing: `shouting at ${(r.id === a.id ? b : a).name}`, from, to: from + 0.5 });
    }
  }
  const sot = hs.find((h) => h.kind === 'thrown-out' && h.who.includes(r.id));
  const tavern = v.uses.indexOf('tavern');
  if (sot && tavern >= 0) {
    const d = doorstep(v, tavern);
    A = putBlock(A, { kind: 'tavern', house: tavern, spot: null, doing: 'drinking at the inn', from: 20, to: 23 });
    A = putBlock(A, { kind: 'drunk', house: null, spot: [d[0] + 1.2, d[1] + 0.4], doing: 'thrown out of the inn, too drunk to stand straight', from: 23, to: 23.6 });
  }
  const fun = hs.find((h) => h.kind === 'funeral');
  if (fun && (fun.who.includes(r.id) || fun.guests.includes(r.id))) A = mourn(v, r, c, A, fun.who.includes(r.id));
  const wed = hs.find((h) => h.kind === 'wedding');
  if (!wed || !(wed.who.includes(r.id) || wed.guests.includes(r.id))) return A;
  const couple = wed.who.includes(r.id);
  const temple = v.uses.indexOf('temple');
  const inn = nearestOf(v, 'tavern', r.home);
  const base = temple >= 0 ? doorstep(v, temple) : squareSpot(v, 'wedding');
  const roll = (k: string) => stableRoll(v.setting.worldId, 'wedguest', r.id, c.day, k);
  // The couple at the door, the guests in a ring about them.
  const a = roll('a') * Math.PI * 2;
  const d = couple ? 0.6 : 1.6 + roll('d') * 1.6;
  const spot: Tile = [base[0] + Math.sin(a) * d, base[1] + Math.cos(a) * d];
  let day = putBlock(A, { kind: 'wedding', house: null, spot, doing: couple ? 'getting married' : 'at a wedding', from: 10.5, to: 12.5 });
  if (inn !== null && (couple || roll('feast') < 0.7)) {
    day = putBlock(day, { kind: 'tavern', house: inn, spot: null, doing: couple ? 'celebrating their wedding' : 'at the wedding feast', from: 18.5, to: couple ? 23.5 : 22.5 });
  }
  return day;
}

/** The family and their friends at the temple door for the burial, the family closest. */
function mourn(v: TownView, r: Resident, c: DayContext, A: Activity[], family: boolean): Activity[] {
  const temple = v.uses.indexOf('temple');
  const base = temple >= 0 ? doorstep(v, temple) : squareSpot(v, 'funeral');
  const roll = (k: string) => stableRoll(v.setting.worldId, 'mourner', r.id, c.day, k);
  const a = roll('a') * Math.PI * 2;
  const d = family ? 0.8 + roll('d') * 0.8 : 1.8 + roll('d') * 1.8;
  const spot: Tile = [base[0] + Math.sin(a) * d, base[1] + Math.cos(a) * d];
  return putBlock(A, { kind: 'funeral', house: null, spot, doing: family ? 'burying a grandparent' : 'at a funeral', from: 14, to: 15.5 });
}
