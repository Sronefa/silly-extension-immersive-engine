import { z } from 'zod';

/**
 * Gregorian-structured calendar with names from a preset pack. The master clock counts game seconds
 * since 1 January of year 1, 00:00 (proleptic Gregorian structure), so dates, weekdays, seasons and
 * real moon phases all fall out of one number.
 */

export const CalendarPackSchema = z.object({
  id: z.string(),
  era: z.string(),
  eraName: z.string(),
  months: z
    .array(z.object({ name: z.string(), days: z.number().int().positive(), leapDays: z.number().int().nonnegative().optional() }))
    .length(12),
  weekdays: z.array(z.string()).length(7),
  moon: z.object({
    name: z.string(),
    synodicDays: z.number().positive(),
    referenceNewMoon: z.object({ year: z.number().int(), month: z.number().int(), day: z.number().int(), hour: z.number() }),
  }),
  festivals: z.array(z.object({ name: z.string(), month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31), about: z.string() })),
  start: z.object({ year: z.number().int().positive(), month: z.number().int().min(1).max(12), day: z.number().int().min(1), hour: z.number().min(0).max(23) }),
  latitude: z.number().min(-90).max(90),
});
export type CalendarPack = z.infer<typeof CalendarPackSchema>;

export const DAY = 86400;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  const d = MONTH_DAYS[month - 1];
  if (d === undefined) throw new RangeError(`Bad month ${month}`);
  return month === 2 && isLeapYear(year) ? 29 : d;
}

/** Days from 0001-01-01 to the given date (Howard Hinnant's days_from_civil, shifted to year 1). */
export function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = (month + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 306; // days since 0000-03-01 -> days since 0001-01-01
}

export function civilFromDays(days: number): { year: number; month: number; day: number } {
  const z = days + 306;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  return { year, month, day };
}

export interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function toSeconds(p: { year: number; month: number; day: number; hour?: number; minute?: number; second?: number }): number {
  return daysFromCivil(p.year, p.month, p.day) * DAY + Math.round((p.hour ?? 0) * 3600 + (p.minute ?? 0) * 60 + (p.second ?? 0));
}

export function fromSeconds(seconds: number): DateParts {
  const days = Math.floor(seconds / DAY);
  const rest = seconds - days * DAY;
  return { ...civilFromDays(days), hour: Math.floor(rest / 3600), minute: Math.floor((rest % 3600) / 60), second: rest % 60 };
}

/** Day of the year, 1-based. */
export function dayOfYear(p: { year: number; month: number; day: number }): number {
  return daysFromCivil(p.year, p.month, p.day) - daysFromCivil(p.year, 1, 1) + 1;
}

export function weekdayIndex(seconds: number): number {
  // 0001-01-01 is a Monday in the proleptic Gregorian calendar; index 0 = the pack's first weekday.
  return ((Math.floor(seconds / DAY) % 7) + 7) % 7;
}

/* ---------- moon ---------- */

export type MoonPhase = 'new' | 'waxing crescent' | 'first quarter' | 'waxing gibbous' | 'full' | 'waning gibbous' | 'last quarter' | 'waning crescent';

export interface MoonState {
  /** 0 = new, 0.5 = full, in [0, 1). */
  age: number;
  phase: MoonPhase;
  /** Lit fraction of the disc, 0..1. */
  illumination: number;
  daysToFull: number;
  daysToNew: number;
}

export function moonState(seconds: number, pack: CalendarPack): MoonState {
  const ref = pack.moon.referenceNewMoon;
  const refSeconds = toSeconds({ year: ref.year, month: ref.month, day: ref.day, hour: ref.hour });
  const period = pack.moon.synodicDays * DAY;
  const age = ((((seconds - refSeconds) % period) + period) % period) / period;
  const illumination = (1 - Math.cos(2 * Math.PI * age)) / 2;
  // Named by how lit the disc looks (a mean-moon model is within about a day of the real one).
  const waxing = age < 0.5;
  let phase: MoonPhase;
  if (illumination >= 0.96) phase = 'full';
  else if (illumination <= 0.04) phase = 'new';
  else if (illumination >= 0.4 && illumination <= 0.6) phase = waxing ? 'first quarter' : 'last quarter';
  else if (illumination < 0.4) phase = waxing ? 'waxing crescent' : 'waning crescent';
  else phase = waxing ? 'waxing gibbous' : 'waning gibbous';
  const days = pack.moon.synodicDays;
  return { age, phase, illumination, daysToFull: (((0.5 - age + 1) % 1) * days), daysToNew: ((1 - age) % 1) * days };
}

/* ---------- seasons and sun ---------- */

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export interface SeasonState {
  season: Season;
  /** early, mid or late in the season. */
  part: 'early' | 'mid' | 'late';
}

/** Astronomical seasons (equinoxes and solstices); flipped in the southern hemisphere. */
export function seasonState(p: { year: number; month: number; day: number }, latitude: number): SeasonState {
  const md = p.month * 100 + p.day;
  const north: Season = md >= 1221 || md < 320 ? 'winter' : md < 621 ? 'spring' : md < 922 ? 'summer' : 'autumn';
  const flip: Record<Season, Season> = { winter: 'summer', spring: 'autumn', summer: 'winter', autumn: 'spring' };
  const season = latitude < 0 ? flip[north] : north;
  const starts: Record<Season, [number, number]> = { spring: [3, 20], summer: [6, 21], autumn: [9, 22], winter: [12, 21] };
  const northSeason = north;
  const [sm, sd] = starts[northSeason];
  let startYear = p.year;
  if (northSeason === 'winter' && p.month < 12) startYear -= 1;
  const elapsed = daysFromCivil(p.year, p.month, p.day) - daysFromCivil(startYear, sm, sd);
  const part = elapsed < 30 ? 'early' : elapsed < 61 ? 'mid' : 'late';
  return { season, part };
}

export interface SunState {
  /** Local solar hours (0..24); null when the sun does not rise or does not set that day. */
  sunrise: number | null;
  sunset: number | null;
  /** Civil twilight (sun 6 degrees below the horizon). */
  dawn: number | null;
  dusk: number | null;
  dayLength: number;
  polar: 'day' | 'night' | null;
}

const RAD = Math.PI / 180;

function hourAngle(altitudeDeg: number, latRad: number, decl: number): number | 'day' | 'night' {
  const cos = (Math.sin(altitudeDeg * RAD) - Math.sin(latRad) * Math.sin(decl)) / (Math.cos(latRad) * Math.cos(decl));
  if (cos <= -1) return 'day';
  if (cos >= 1) return 'night';
  return Math.acos(cos) / RAD / 15;
}

export function sunState(p: { year: number; month: number; day: number }, latitude: number): SunState {
  const n = dayOfYear(p);
  const decl = -23.44 * RAD * Math.cos(((2 * Math.PI) / 365) * (n + 10));
  const lat = Math.max(-89.9, Math.min(89.9, latitude)) * RAD;
  const rise = hourAngle(-0.833, lat, decl);
  const twi = hourAngle(-6, lat, decl);
  if (typeof rise !== 'number') {
    return { sunrise: null, sunset: null, dawn: null, dusk: null, dayLength: rise === 'day' ? 24 : 0, polar: rise };
  }
  const dawn = typeof twi === 'number' ? 12 - twi : null;
  const dusk = typeof twi === 'number' ? 12 + twi : null;
  return { sunrise: 12 - rise, sunset: 12 + rise, dawn, dusk, dayLength: 2 * rise, polar: null };
}

/**
 * Time of day in words, from the sun rather than the clock face, so "dusk" is early in winter and
 * late in summer. This is what a character without a timepiece knows.
 */
export function timeOfDayWord(seconds: number, latitude: number): string {
  const p = fromSeconds(seconds);
  const h = p.hour + p.minute / 60;
  const sun = sunState(p, latitude);
  if (sun.polar === 'night') return h >= 10 && h < 14 ? 'midday darkness' : h < 3 ? 'dead of night' : 'night';
  if (sun.polar === 'day') return h < 3 || h >= 22 ? 'nightless night' : h < 11 ? 'morning' : h < 13.5 ? 'midday' : h < 18 ? 'afternoon' : 'evening';
  const rise = sun.sunrise ?? 6;
  const set = sun.sunset ?? 18;
  const dawn = sun.dawn ?? rise - 0.5;
  const dusk = sun.dusk ?? set + 0.5;
  const marks: [number, string][] = [
    [0, 'dead of night'],
    [3, 'night'],
    [dawn - 1, 'before dawn'],
    [dawn, 'dawn'],
    [rise + 0.5, 'early morning'],
    [Math.max(rise + 2, 8.5), 'morning'],
    [11, 'midday'],
    [13.5, 'afternoon'],
    [Math.max(13.5, set - 2), 'late afternoon'],
    [set - 0.25, 'dusk'],
    [dusk + 0.25, 'evening'],
    [Math.max(dusk + 0.5, 22), 'night'],
  ];
  let word = 'night';
  let last = -Infinity;
  for (const [start, w] of marks) {
    // Keep marks in order even at extreme latitudes, where some windows collapse.
    const s = Math.max(start, last);
    last = s;
    if (h >= s) word = w;
  }
  return word;
}

/* ---------- formatting ---------- */

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}

export function monthName(pack: CalendarPack, month: number): string {
  return pack.months[month - 1]?.name ?? `Month ${month}`;
}

export function weekdayName(pack: CalendarPack, seconds: number): string {
  return pack.weekdays[weekdayIndex(seconds)] ?? '';
}

/** "Restday, 14th of Bloomtide, 1247 AR" */
export function formatDate(seconds: number, pack: CalendarPack): string {
  const p = fromSeconds(seconds);
  return `${weekdayName(pack, seconds)}, ${ordinal(p.day)} of ${monthName(pack, p.month)}, ${p.year} ${pack.era}`;
}

/** "14:05" */
export function formatClockTime(seconds: number): string {
  const p = fromSeconds(seconds);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

export function festivalsOn(pack: CalendarPack, p: { month: number; day: number }): CalendarPack['festivals'] {
  return pack.festivals.filter((f) => f.month === p.month && f.day === p.day);
}

/** Festivals in the next `days` days, starting today. */
export function upcomingFestivals(pack: CalendarPack, seconds: number, days: number): { name: string; about: string; inDays: number; seconds: number }[] {
  const today = Math.floor(seconds / DAY);
  const out: { name: string; about: string; inDays: number; seconds: number }[] = [];
  for (let d = 0; d <= days; d++) {
    const date = civilFromDays(today + d);
    for (const f of festivalsOn(pack, date)) out.push({ name: f.name, about: f.about, inDays: d, seconds: (today + d) * DAY });
  }
  return out;
}

/** Human duration: "about 2 hours", "40 minutes", "3 days". */
export function formatDuration(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 1) return `${Math.max(0, Math.round(seconds))} seconds`;
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = seconds / 3600;
  if (h < 24) {
    const r = Math.round(h * 2) / 2;
    return `${r} hour${r === 1 ? '' : 's'}`;
  }
  const d = Math.round((seconds / DAY) * 2) / 2;
  return `${d} day${d === 1 ? '' : 's'}`;
}
