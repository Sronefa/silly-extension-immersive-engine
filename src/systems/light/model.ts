import type { World } from '../../core/world';
import type { Item } from '../inventory/schema';
import { isCarried, isHere, items } from '../inventory/rules';
import { profile } from '../body/profile';
import { environment } from '../body/physiology';
import { dayOfYear, fromSeconds, moonState } from '../time/calendar';
import type { CalendarPack } from '../time/calendar';
import { weatherAt, groundAt } from '../weather/model';
import type { Fixture, LightKind, Openings, PlaceLight } from './schema';

/**
 * Light levels (W2), stacked from the sun (time of day and season), the real moon phase, starlight, the weather,
 * a building's openings and fixtures, and the lights that burn here. Levels, from darkest: pitch black, dark, dim,
 * lit, bright, blinding. Night vision is realistic but race-dependent: better eyes gather more of a faint light,
 * but nobody sees where there is no light at all. Eyes take about 20 minutes to adapt to the dark.
 */

export const LEVELS = ['pitch black', 'dark', 'dim', 'lit', 'bright', 'blinding'] as const;
export type LightLevel = (typeof LEVELS)[number];

const RAD = Math.PI / 180;

/** Sun altitude in degrees at local solar time. */
export function sunAltitude(seconds: number, latitude: number): number {
  const p = fromSeconds(seconds);
  const n = dayOfYear(p);
  const decl = -23.44 * RAD * Math.cos(((2 * Math.PI) / 365) * (n + 10));
  const lat = Math.max(-89.9, Math.min(89.9, latitude)) * RAD;
  const h = ((seconds % 86400) / 3600 - 12) * 15 * RAD;
  return Math.asin(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(h)) / RAD;
}

/** Sun azimuth in degrees clockwise from north at local solar time (for shadows on the map). */
export function sunAzimuth(seconds: number, latitude: number): number {
  const p = fromSeconds(seconds);
  const n = dayOfYear(p);
  const decl = -23.44 * RAD * Math.cos(((2 * Math.PI) / 365) * (n + 10));
  const lat = Math.max(-89.9, Math.min(89.9, latitude)) * RAD;
  const h = ((seconds % 86400) / 3600 - 12) * 15 * RAD;
  const az = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) / RAD;
  return (az + 180 + 360) % 360;
}

/**
 * Moon altitude (rough): the moon rises about 50 minutes later each day, at sunrise when new and at sunset when
 * full, and stays up about 12.4 hours.
 */
export function moonAltitude(seconds: number, calendar: CalendarPack, latitude: number): number {
  const m = moonState(seconds, calendar);
  const rise = (6 + m.age * 24.84) % 24;
  const hour = (seconds % 86400) / 3600;
  const since = (hour - rise + 48) % 24;
  if (since > 12.4) return -10;
  const peak = 90 - Math.abs(latitude) * 0.8;
  return Math.sin((Math.PI * since) / 12.4) * Math.max(15, peak);
}

/** Outdoor light from the sky, lux, before canopy. */
export function skyLux(world: Readonly<World>, calendar: CalendarPack, t = world.clock.seconds): number {
  const lat = world.settings.latitude;
  const w = weatherAt(world, world.geo.pos.x, world.geo.pos.y, t);
  const dim = (1 - 0.8 * w.cloud) * (1 - 0.5 * w.precip) * (1 - 0.6 * w.fog);
  const a = sunAltitude(t, lat);
  let sun: number;
  if (a > 0) sun = 400 + 120_000 * Math.sin(a * RAD) ** 1.15;
  else if (a > -6) sun = 10 ** (2.6 + a * (2.1 / 6));
  else if (a > -12) sun = 10 ** (0.5 + (a + 6) * (2.6 / 6));
  else if (a > -18) sun = 10 ** (-2.1 + (a + 12) * (1 / 6));
  else sun = 0;
  const moon = moonState(t, calendar);
  const ma = moonAltitude(t, calendar, lat);
  const moonLux = ma > 0 ? 0.27 * moon.illumination ** 3 * Math.sin(ma * RAD) * (1 - 0.9 * w.cloud) : 0;
  const stars = 0.002 * (1 - 0.85 * w.cloud);
  return sun * dim + moonLux * (1 - 0.6 * w.fog) + stars;
}

export const OPENING_SHARE: Record<Openings, number> = { none: 0, few: 0.02, many: 0.08, open: 0.4 };
const FIXTURE_LUX: Record<Fixture, number> = { none: 0, embers: 0.5, candles: 15, lamps: 60, hearth: 40, bright: 300 };

/** Light a burning source gives the person holding it or standing by it, lux. */
export const SOURCE_LUX: Record<LightKind, number> = { torch: 80, lantern: 40, candle: 8, lamp: 25, magic: 120 };
/** How far each source lights, m (for the screen vignette and later the iso map). */
export const SOURCE_RADIUS_M: Record<LightKind, number> = { torch: 7, lantern: 6, candle: 2, lamp: 4, magic: 9 };
/** Full burn time, minutes. */
export const SOURCE_FUEL_MIN: Record<LightKind, number> = { torch: 40, lantern: 480, candle: 300, lamp: 360, magic: 600 };

/** The light kind an item is, if it can burn. */
export function lightKind(item: Item): LightKind | null {
  const t = item.template;
  if (t === 'torch' || t === 'lantern' || t === 'candle' || t === 'oil-lamp') return t === 'oil-lamp' ? 'lamp' : t;
  const n = item.name.toLowerCase();
  if (!item.tags.includes('light')) return null;
  if (/torch|brand/.test(n)) return 'torch';
  if (/lantern/.test(n)) return 'lantern';
  if (/candle|taper/.test(n)) return 'candle';
  if (/lamp/.test(n)) return 'lamp';
  if (/glow|light stone|wisp|orb/.test(n)) return 'magic';
  return 'torch';
}

export interface LitSource {
  item: Item;
  kind: LightKind;
  fuelMin: number;
  carried: boolean;
}

/** Lights burning with the player (carried, or placed where they are). */
export function litHere(world: Readonly<World>): LitSource[] {
  const out: LitSource[] = [];
  for (const item of items(world)) {
    const s = world.light.sources[item.id];
    if (!s?.lit) continue;
    const carried = isCarried(world, item);
    if (!carried && !isHere(world, item)) continue;
    out.push({ item, kind: s.kind, fuelMin: s.fuelMin, carried });
  }
  return out;
}

/** How a place is lit: what the story said, or a guess from its kind (people light the rooms they sit in). */
export function placeLight(world: Readonly<World>, placeId: string | null): PlaceLight | null {
  if (!placeId) return null;
  const told = world.light.places[placeId];
  if (told) return told;
  const kind = world.places[placeId]?.kind;
  if (kind !== 'building' && kind !== 'room' && kind !== 'vehicle') return null;
  const people = world.scene.present.length > 0;
  return { openings: kind === 'vehicle' ? 'many' : 'few', fixtures: people ? 'lamps' : 'none', at: 0 };
}

export interface LightView {
  /** Raw light where the player is, lux. */
  lux: number;
  /** What the player's eyes make of it (night vision, adaptation), log10 lux. */
  seenLog: number;
  level: LightLevel;
  outdoors: boolean;
  /** The brightest light burning with the player. */
  source: LitSource | null;
  /** Seeing distance in this light, m. */
  sightM: number;
  /** Still adjusting to the dark. */
  adjusting: boolean;
  /** Glare from snow or sand under a high sun. */
  glare: boolean;
}

export function levelOf(log: number): LightLevel {
  if (log < -3.3) return 'pitch black';
  if (log < -0.5) return 'dark';
  if (log < 1.5) return 'dim';
  if (log < 3.3) return 'lit';
  if (log < 4.8) return 'bright';
  return 'blinding';
}

/** Night vision gain from the race (0..3): elves and dwarves see better in faint light, demons and orcs far better. */
export function nightGain(world: Readonly<World>): number {
  const nv = profile(world.body, world.clock.seconds).race.nightVision;
  return [0, 0.7, 1.4, 2.1][Math.max(0, Math.min(3, Math.round(nv)))]!;
}

/** Raw light at the player right now, lux, and whether they are outdoors. */
export function rawLight(world: Readonly<World>, calendar: CalendarPack, t = world.clock.seconds): { lux: number; outdoors: boolean; glare: boolean } {
  const env = environment(world, t);
  const outdoors = env.shelter === 'open' || env.shelter === 'shelter';
  const pl = placeLight(world, world.player.placeId);
  const sky = skyLux(world, calendar, t);
  const site = Object.values(world.geo.sites).find((s) => Math.hypot(s.x - world.geo.pos.x, s.y - world.geo.pos.y) < 3);
  const canopy = site && (site.terrain === 'forest' || site.terrain === 'jungle') ? 0.25 : 1;
  let lux = outdoors && !pl ? sky * canopy : sky * (pl ? OPENING_SHARE[pl.openings] : env.shelter === 'shelter' ? 0.3 : 0.05) + (pl ? FIXTURE_LUX[pl.fixtures] : 0);
  for (const s of litHere(world)) lux += SOURCE_LUX[s.kind] * (s.carried ? 1 : 0.6);
  const ground = outdoors ? groundAt(world, world.geo.pos.x, world.geo.pos.y, t) : null;
  const snowy = (ground?.snowCm ?? 0) > 5 || site?.terrain === 'desert';
  const glare = outdoors && snowy && sunAltitude(t, world.settings.latitude) > 20 && sky > 30_000;
  if (glare) lux *= 2.2;
  return { lux, outdoors, glare };
}

const SIGHT: Record<LightLevel, number> = { 'pitch black': 0, dark: 6, dim: 40, lit: 400, bright: 5000, blinding: 5000 };

export function lightView(world: Readonly<World>, calendar: CalendarPack, t = world.clock.seconds): LightView {
  const { lux, outdoors, glare } = rawLight(world, calendar, t);
  const raw = Math.log10(Math.max(1e-6, lux));
  const blindfolded = items(world).some((i) => i.restraint?.kind === 'blindfold' && i.loc.at === 'worn');
  // Eyes used to more light see less until they adapt; better eyes gather more of a faint light.
  const deficit = Math.max(0, world.light.eyes.log - raw);
  const adjusting = deficit > 0.8 && raw < 1;
  let seenLog = lux <= 0 ? -6 : raw + (raw < 1.5 ? nightGain(world) : 0) - Math.min(2.5, deficit * 0.6);
  if (blindfolded) seenLog = -6;
  let level = levelOf(seenLog);
  if (glare && level === 'bright') level = 'blinding';
  const w = outdoors ? weatherAt(world, world.geo.pos.x, world.geo.pos.y, t) : null;
  const sources = litHere(world).sort((a, b) => SOURCE_LUX[b.kind] - SOURCE_LUX[a.kind]);
  let sightM = SIGHT[level];
  if (sources[0] && level !== 'bright' && level !== 'blinding') sightM = Math.max(sightM, SOURCE_RADIUS_M[sources[0].kind]);
  if (w) sightM = Math.min(sightM, w.visibilityM);
  return { lux, seenLog, level, outdoors, source: sources[0] ?? null, sightM, adjusting, glare };
}

/** Where the eyes are heading: fast to adapt to brighter light, about 20 minutes to the dark. */
export function adaptEyes(fromLog: number, toLog: number, seconds: number): number {
  const tau = toLog < fromLog ? 420 : 30;
  return toLog + (fromLog - toLog) * Math.exp(-seconds / tau);
}

/** What the player sees in this light, for the narrator. */
export function lightWords(v: LightView): string {
  switch (v.level) {
    case 'pitch black':
      return 'pitch black: nothing can be seen, describe only sound, smell and touch';
    case 'dark':
      return `dark: only shapes and movement within a few metres${v.source ? ` beyond the ${v.source.kind}light` : ''}; describe mostly by sound, smell and touch`;
    case 'dim':
      return 'dim: colours fade, faces are hard to read beyond a few paces, fine work strains the eyes';
    case 'lit':
      return 'well enough lit to see clearly';
    case 'bright':
      return 'bright daylight';
    default:
      return v.glare ? 'blinding glare off the snow or sand; eyes water and squint' : 'blinding light';
  }
}
