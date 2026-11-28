import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { CLIMATES, frontAt, frontsNear, groundAt, localClimate, seasonalWetness, weatherAt } from './model';
import type { Front, Ground, Weather } from './model';
import { fromSeconds } from '../time/calendar';

/** Weather in words (the player never sees numbers unless they ask for them). */

const HOUR = 3600;

export function compass(deg: number): string {
  const names = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;
}

export function tempWord(c: number): string {
  if (c < -15) return 'bitterly cold';
  if (c < -3) return 'freezing';
  if (c < 1) return 'near freezing';
  if (c < 7) return 'cold';
  if (c < 13) return 'cool';
  if (c < 19) return 'mild';
  if (c < 25) return 'warm';
  if (c < 31) return 'hot';
  if (c < 38) return 'very hot';
  return 'scorching';
}

export function skyWord(w: Weather): string {
  if (w.cloud < 0.12) return 'a clear sky';
  if (w.cloud < 0.35) return 'a few clouds';
  if (w.cloud < 0.65) return 'broken clouds';
  if (w.cloud < 0.85) return 'a cloudy sky';
  return 'a grey, low sky';
}

export function precipWord(w: Weather): string {
  switch (w.kind) {
    case 'drizzle':
      return 'drizzle';
    case 'rain':
      return w.precip > 0.4 ? 'steady rain' : 'light rain';
    case 'downpour':
      return w.precip > 0.85 ? 'torrential rain' : 'heavy rain';
    case 'snow':
      return w.precip > 0.6 ? (w.wind >= 2 ? 'a blizzard' : 'heavy snow') : w.precip > 0.25 ? 'snow' : 'light snow';
    case 'sleet':
      return 'sleet';
    case 'hail':
      return 'hail';
    default:
      return '';
  }
}

export function windWord(w: Weather): string {
  const from = compass(w.windDeg);
  return [`still air`, `a light breeze from the ${from}`, `a strong wind from the ${from}`, `a gale from the ${from}`][w.wind]!;
}

/** "light rain under a grey, low sky, a strong wind from the west, cold" */
export function weatherWords(w: Weather): string {
  const parts: string[] = [];
  const p = precipWord(w);
  if (p) parts.push(`${p}${w.thunder ? ' with thunder' : ''}`);
  else if (w.thunder) parts.push('thunder rolling');
  parts.push(p ? `under ${skyWord(w)}` : skyWord(w));
  if (w.fog > 0.6) parts.push('thick fog');
  else if (w.fog > 0.3) parts.push('mist');
  parts.push(windWord(w));
  parts.push(tempWord(w.tempC));
  return parts.join(', ').replace(', under', ' under');
}

/** A short HUD word for the weather. */
export function weatherShort(w: Weather): string {
  const p = precipWord(w);
  if (p) return p[0]!.toUpperCase() + p.slice(1) + (w.thunder ? ', thunder' : '');
  if (w.fog > 0.6) return 'Thick fog';
  if (w.fog > 0.3) return 'Mist';
  if (w.wind === 3) return 'Gale';
  const t = tempWord(w.tempC);
  return (w.cloud < 0.35 ? 'Clear' : w.cloud < 0.85 ? 'Cloudy' : 'Overcast') + `, ${t}`;
}

export function groundWords(g: Ground, road: boolean): string {
  const parts: string[] = [];
  if (g.snowCm >= 40) parts.push(`deep snow (${g.snowCm >= 80 ? 'waist' : 'knee'}-deep)`);
  else if (g.snowCm >= 10) parts.push('snow on the ground');
  else if (g.snowCm >= 2) parts.push('a thin cover of snow');
  if (g.ice) parts.push('ice underfoot');
  if (g.mud > 0.6) parts.push(road ? 'the road is deep mud' : 'the ground is a mire');
  else if (g.mud > 0.3) parts.push(road ? 'the road is muddy' : 'the ground is soft and wet');
  else if (g.mud > 0.12) parts.push('damp ground');
  if (g.flood > 0.8) parts.push('rivers and streams are in flood');
  else if (g.flood > 0.55) parts.push('streams run high');
  return parts.join(', ');
}

/* ---------- what is coming ---------- */

export interface Outlook {
  /** Hours until rain or snow starts (if dry now) or stops (if wet now), within 48 h; null = no change. */
  changeInH: number | null;
  wetNow: boolean;
  next: Weather | null;
  /** Temperature 24 hours from now minus now, °C. */
  trend24: number;
  /** The nearest coming system, with where it is in the sky. */
  coming: { kind: Front['kind']; bearing: number; km: number; inH: number } | null;
}

const isWet = (w: Weather) => w.kind !== 'none' && w.kind !== 'drizzle';

export function outlook(world: Readonly<World>, x: number, y: number, t: number): Outlook {
  const now = weatherAt(world, x, y, t);
  const wetNow = isWet(now);
  let changeInH: number | null = null;
  let next: Weather | null = null;
  for (let h = 1; h <= 48; h++) {
    const w = weatherAt(world, x, y, t + h * HOUR);
    if (isWet(w) !== wetNow) {
      changeInH = h;
      next = w;
      break;
    }
  }
  const trend24 = weatherAt(world, x, y, t + 24 * HOUR).tempC - now.tempC;
  // The nearest system heading this way, for the sky signs and the map.
  let coming: Outlook['coming'] = null;
  for (const f of frontsNear(world, x, y, t, 300)) {
    if (f.kind === 'fog') continue;
    const at = frontAt(f, t);
    if (!at || at.power < 0.2) continue;
    const dx = at.x - x;
    const dy = at.y - y;
    const km = Math.hypot(dx, dy);
    const speed = Math.hypot(f.vx, f.vy) || 1;
    const closing = -(dx * f.vx + dy * f.vy) / Math.max(1, km) / 1;
    if (closing <= 0 || km < f.r * 0.6 || km > 400) continue;
    const inH = Math.max(0, (km - f.r * 0.8) / speed);
    if (!coming || inH < coming.inH) coming = { kind: f.kind, bearing: (Math.atan2(dx, dy) * 180) / Math.PI, km, inH };
  }
  return { changeInH, wetNow, next, trend24, coming };
}

export interface ForecastInput {
  /** Survival skill tier, 0..6. */
  tier: number;
  outdoors: boolean;
  daylight: boolean;
  /** Old wounds or scars that ache before rain. */
  aches: boolean;
  almanac: boolean;
  /** A weather-wise person present (by name). */
  wise: string | null;
}

export interface Forecast {
  /** What the player character expects, in words. */
  lines: string[];
  /** The signs they can see or feel. */
  signs: string[];
  /** The truth, for the narrator. */
  truth: string;
}

function inWords(h: number): string {
  if (h <= 1) return 'within the hour';
  if (h <= 3) return 'within a few hours';
  if (h <= 7) return 'later today';
  if (h <= 14) return 'by tonight or the morning';
  if (h <= 30) return 'tomorrow';
  return 'in a day or two';
}

/**
 * The forecast the player character can make: from the signs they can see (sky, animals, an aching scar), how
 * good they are at reading them (Survival), an almanac, or a weather-wise person. Skill sets how far ahead they
 * can see and how often they are right; the roll is stable per day, so asking twice gives the same answer.
 */
export function forecast(world: Readonly<World>, x: number, y: number, t: number, input: ForecastInput): Forecast {
  const o = outlook(world, x, y, t);
  const now = weatherAt(world, x, y, t);
  const signs: string[] = [];
  const lines: string[] = [];
  const c = o.coming;
  if (input.outdoors && c && c.inH < 14) {
    const dir = compass(c.bearing);
    if (input.daylight || now.cloud < 0.5) {
      if (c.kind === 'cold' || c.kind === 'low') signs.push(`a dark bank of cloud low in the ${dir}`);
      else if (c.kind === 'warm') signs.push(`high, thin veils of cloud spreading from the ${dir}${input.daylight ? ' and a ring round the sun' : ' and a halo round the moon'}`);
      else if (c.kind === 'storm') signs.push(`towering clouds building in the ${dir}`);
      else if (c.kind === 'high' && !o.wetNow) signs.push(input.daylight ? 'the sky clearing, a crisp blue' : 'stars coming out sharp and bright');
    }
  }
  const rainSoon = !o.wetNow && o.changeInH !== null && o.changeInH <= 8;
  if (input.outdoors && input.daylight && rainSoon) signs.push(stableRoll(world.id, 'sign', Math.floor(t / 86400)) < 0.5 ? 'swallows flying low' : 'cattle lying down in the fields');
  if (input.aches && rainSoon) signs.push('an old scar aching');
  if (input.outdoors && now.wind > 0 && Math.abs(o.trend24) > 4) signs.push(`the wind turning ${o.trend24 < 0 ? 'cold' : 'soft and warm'}`);

  const truth = o.changeInH === null ? (o.wetNow ? 'the wet weather lasts at least two more days' : 'no rain for at least two days') : o.wetNow ? `it clears in about ${o.changeInH} hours` : `${o.next ? (o.next.kind === 'snow' ? 'snow' : o.next.kind === 'sleet' ? 'sleet' : 'rain') : 'rain'} in about ${o.changeInH} hours`;

  // How far ahead and how reliably they can tell.
  const skilled = input.wise ? 6 : input.tier;
  const reach = input.wise ? 36 : [signs.length > 0 ? 4 : 0, 6, 8, 12, 18, 24, 30][Math.min(6, skilled)]!;
  const accuracy = input.wise ? 0.88 : Math.min(0.92, 0.45 + skilled * 0.08 + Math.min(2, signs.length) * 0.08);
  const right = stableRoll(world.id, 'forecast', Math.floor(t / (6 * HOUR)), skilled) < accuracy;
  const who = input.wise ? `${input.wise} reckons` : 'you reckon';
  if (reach === 0) lines.push('You cannot read anything in the weather from here.');
  else if (o.changeInH !== null && o.changeInH <= reach) {
    const say = right ? (o.wetNow ? `it clears ${inWords(o.changeInH)}` : `${o.next?.kind === 'snow' ? 'snow' : 'rain'} ${inWords(o.changeInH)}`) : o.wetNow ? 'it will keep on like this' : 'it stays dry for now';
    lines.push(`${capital(who)} ${say}.`);
  } else {
    const say = right ? (o.wetNow ? 'it will keep on like this a while' : 'it stays dry for now') : o.wetNow ? 'it clears soon' : 'rain is coming';
    lines.push(`${capital(who)} ${say}.`);
  }
  if (skilled >= 3 && Math.abs(o.trend24) > 3) lines.push(o.trend24 < 0 ? 'Colder by tomorrow.' : 'Warmer by tomorrow.');
  if (input.almanac) lines.push(almanacWords(world, x, y, t));
  return { lines, signs, truth };
}

/** The almanac's outlook for the month: what the climate usually does now. */
export function almanacWords(world: Readonly<World>, x: number, y: number, t: number): string {
  const { climate } = localClimate(world, x, y);
  const month = fromSeconds(t).month;
  const wet = seasonalWetness(climate, month, world.settings.latitude) * climate.wet;
  const w = wet < 0.15 ? 'a dry month, rain is rare' : wet < 0.4 ? 'mostly dry, with the odd shower' : wet < 0.7 ? 'changeable, rain on many days' : 'a wet month, rain most days';
  return `The almanac says: ${w}.`;
}

function capital(s: string): string {
  return s[0]!.toUpperCase() + s.slice(1);
}

export function climateName(id: string): string {
  return CLIMATES[id]?.name ?? id;
}

export { groundAt };
