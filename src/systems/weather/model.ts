import climatesJson from '../../../packs/core/climates.json';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { dayOfYear, fromSeconds } from '../time/calendar';
import type { WeatherMagic } from './schema';

/**
 * The weather engine. Weather is a pure function of (world id, place on the map, time): weather systems (rain
 * belts, cold and warm fronts, high pressure, summer storm cells, coastal fog) are born on a fixed grid of tiles
 * and 12-hour slots, from stable rolls, and drift across the map with the climate's prevailing wind. So storms
 * really come from somewhere and can be seen coming, the same sky comes back on every swipe, and two places 30 km
 * apart get related but different weather. Climate normals (from the climate pack, altitude and the season) give
 * the baseline; fronts and slow warm or cold spells move it.
 */

export interface Climate {
  name: string;
  meanC: number;
  amplitude: number;
  dailyRange: number;
  wet: number;
  fronts: number;
  windDeg: number;
  storms: number;
  fog: number;
  wetSeason: number;
  dryWinter: boolean;
}

export const CLIMATES: Record<string, Climate> = (climatesJson as { climates: Record<string, Climate> }).climates;
export const CLIMATE_IDS = Object.keys(CLIMATES);

export type PrecipKind = 'none' | 'drizzle' | 'rain' | 'downpour' | 'snow' | 'sleet' | 'hail';

export interface Weather {
  tempC: number;
  /** 0 clear .. 1 overcast. */
  cloud: number;
  /** 0 dry .. 1 the heaviest rain. */
  precip: number;
  kind: PrecipKind;
  thunder: boolean;
  /** 0 still, 1 breeze, 2 wind, 3 gale. */
  wind: 0 | 1 | 2 | 3;
  /** Where the wind comes from, degrees (270 = from the west). */
  windDeg: number;
  /** 0 clear air .. 1 thick fog. */
  fog: number;
  /** Seeing distance outdoors in daylight, m. */
  visibilityM: number;
  /** Weather magic acting here, if any. */
  magic: WeatherMagic | null;
}

export interface Ground {
  /** 0 dry .. 1 deep mud. */
  mud: number;
  snowCm: number;
  /** Rain of the last two days, 0..1+: rivers rise and fords flood above about 0.6. */
  flood: number;
  ice: boolean;
}

export type FrontKind = 'low' | 'cold' | 'warm' | 'high' | 'storm' | 'fog';

export interface Front {
  id: string;
  kind: FrontKind;
  born: number;
  lifeH: number;
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  /** Half width, km. */
  r: number;
  strength: number;
}

/** The part of the world the weather reads: its id, latitude, climate, magic and the sites (altitude, coast). */
export type WeatherWorld = Pick<World, 'id' | 'settings' | 'weather' | 'geo'>;

const HOUR = 3600;
const SLOT = 12 * HOUR;
const TILE = 600;
const MAX_LIFE_H = 60;
const DEG = Math.PI / 180;

/* ---------- climate here ---------- */

export interface LocalClimate {
  climate: Climate;
  altM: number;
  coast: boolean;
}

/** The climate, altitude and coast of the nearest site within 40 km (else the world's climate at sea level). */
export function localClimate(world: WeatherWorld, x: number, y: number): LocalClimate {
  let best: { d: number; alt: number; coast: boolean; climate: string | null } | null = null;
  for (const s of Object.values(world.geo.sites)) {
    const d = Math.hypot(s.x - x, s.y - y);
    if (d < 40 && (!best || d < best.d)) best = { d, alt: s.altM, coast: s.coast, climate: s.climate };
  }
  const id = best?.climate ?? world.weather.climate;
  return { climate: CLIMATES[id] ?? CLIMATES.temperate!, altM: best?.alt ?? 0, coast: best?.coast ?? false };
}

/** How wet this month is for the climate, 0.08..1.9 (monsoon and dry-summer climates swing hard). */
export function seasonalWetness(c: Climate, month: number, latitude: number): number {
  if (!c.wetSeason) return 1;
  const m = latitude < 0 ? ((c.wetSeason + 5) % 12) + 1 : c.wetSeason;
  const k = c.dryWinter ? 0.92 : 0.6;
  return Math.max(0.08, 1 + k * Math.cos((2 * Math.PI * (month - m)) / 12));
}

/** Normal air temperature for this day and hour, before fronts and spells, °C. */
export function normalTempC(c: Climate, seconds: number, latitude: number, altM: number, cloud: number, coast: boolean): number {
  const p = fromSeconds(seconds);
  const coldest = latitude >= 0 ? 20 : 202;
  const annual = -Math.cos(((dayOfYear(p) - coldest) / 365.25) * 2 * Math.PI);
  const hour = (seconds % 86400) / HOUR;
  const daily = -Math.cos(((hour - 3.5) / 24) * 2 * Math.PI);
  const range = c.dailyRange * (1 - 0.65 * cloud) * (coast ? 0.7 : 1);
  return c.meanC + c.amplitude * (coast ? 0.75 : 1) * annual + range * daily - 6.5 * (altM / 1000);
}

/* ---------- fronts ---------- */

/** Where fronts drift toward, as a unit vector (x east, y north). */
function driftVector(c: Climate): { dx: number; dy: number } {
  const toward = (c.windDeg + 180) * DEG;
  return { dx: Math.sin(toward), dy: Math.cos(toward) };
}

const frontCache = new Map<string, Front[]>();

/** Fronts born in one tile during one 12-hour slot. Stable: the same key always gives the same fronts. */
export function frontsBorn(worldId: string, c: Climate, tx: number, ty: number, slot: number, latitude: number): Front[] {
  const key = `${worldId}|${c.name}|${tx}|${ty}|${slot}`;
  const hit = frontCache.get(key);
  if (hit) return hit;
  const roll = (...k: (string | number)[]) => stableRoll(worldId, 'front', tx, ty, slot, ...k);
  const t0 = slot * SLOT;
  const month = fromSeconds(t0).month;
  const wetness = seasonalWetness(c, month, latitude) * c.wet;
  // Expected systems per tile per slot, so a place sees about `fronts` systems a day pass over it.
  const lambda = c.fronts * 0.95;
  let n = 0;
  for (let acc = roll('n'), i = 0; i < 6; i++) {
    // Poisson-like count from a stable roll.
    const p = Math.exp(-lambda) * lambda ** i / factorial(i);
    acc -= p;
    if (acc < 0) break;
    n = i + 1;
  }
  const drift = driftVector(c);
  const out: Front[] = [];
  for (let i = 0; i < n; i++) {
    const r = (k: string) => roll(i, k);
    const wetPick = r('kind');
    const fog = c.fog * 0.12;
    const wetShare = Math.min(0.85, 0.2 + wetness * 0.75);
    let kind: FrontKind;
    if (wetPick < fog) kind = 'fog';
    else if (wetPick < fog + wetShare * (1 - fog)) kind = r('wet') < 0.4 ? 'cold' : r('wet') < 0.7 ? 'warm' : 'low';
    else kind = 'high';
    const turn = (r('dir') - 0.5) * 40 * DEG;
    const speed = { storm: 22, fog: 8, cold: 36, warm: 24, low: 30, high: 18 }[kind] * (0.8 + r('speed') * 0.4);
    const dx = drift.dx * Math.cos(turn) - drift.dy * Math.sin(turn);
    const dy = drift.dx * Math.sin(turn) + drift.dy * Math.cos(turn);
    const radius = { storm: 12 + r('r') * 22, fog: 25 + r('r') * 50, cold: 70 + r('r') * 70, warm: 150 + r('r') * 150, low: 120 + r('r') * 160, high: 250 + r('r') * 250 }[kind];
    const life = { storm: 3 + r('life') * 6, fog: 6 + r('life') * 8, cold: 20 + r('life') * 28, warm: 26 + r('life') * 30, low: 26 + r('life') * 34, high: 30 + r('life') * 30 }[kind];
    const strength = kind === 'high' ? 0.5 + r('s') * 0.5 : Math.min(1, (0.35 + r('s') * 0.65) * (0.55 + wetness * 0.6));
    out.push({
      id: `${tx}.${ty}.${slot}.${i}`,
      kind,
      born: t0 + Math.floor(r('born') * SLOT),
      lifeH: Math.min(MAX_LIFE_H, life),
      x0: tx * TILE + r('x') * TILE,
      y0: ty * TILE + r('y') * TILE,
      vx: dx * speed,
      vy: dy * speed,
      r: radius,
      strength,
    });
  }
  if (frontCache.size > 4000) frontCache.clear();
  frontCache.set(key, out);
  return out;
}

const STORM_TILE = 100;
const STORM_SLOT = 6 * HOUR;

/** Summer storm cells: small, short and fierce, born on a finer grid when the air is warm and moist. */
export function stormsBorn(worldId: string, c: Climate, tx: number, ty: number, slot: number, latitude: number): Front[] {
  const key = `${worldId}|${c.name}|s|${tx}|${ty}|${slot}`;
  const hit = frontCache.get(key);
  if (hit) return hit;
  const roll = (...k: (string | number)[]) => stableRoll(worldId, 'storm', tx, ty, slot, ...k);
  const t0 = slot * STORM_SLOT;
  const warm = Math.max(0, Math.min(1, (normalTempC(c, t0 + 4 * HOUR, latitude, 0, 0.3, false) - 13) / 11));
  const month = fromSeconds(t0).month;
  // Afternoons breed storms; nights rarely do.
  const hour = ((t0 % 86400) / HOUR + 3) % 24;
  const daytime = hour >= 11 && hour < 21 ? 1.6 : 0.4;
  const lambda = c.storms * warm * daytime * Math.min(1.5, seasonalWetness(c, month, latitude)) * 0.3;
  const out: Front[] = [];
  let acc = roll('n');
  for (let i = 0; i < 4; i++) {
    acc -= (Math.exp(-lambda) * lambda ** i) / factorial(i);
    if (acc < 0) break;
    const r = (k: string) => roll(i, k);
    const drift = driftVector(c);
    const turn = (r('dir') - 0.5) * 70 * DEG;
    const speed = 15 + r('speed') * 20;
    out.push({
      id: `s${tx}.${ty}.${slot}.${i}`,
      kind: 'storm',
      born: t0 + Math.floor(r('born') * STORM_SLOT),
      lifeH: 2 + r('life') * 4,
      x0: tx * STORM_TILE + r('x') * STORM_TILE,
      y0: ty * STORM_TILE + r('y') * STORM_TILE,
      vx: (drift.dx * Math.cos(turn) - drift.dy * Math.sin(turn)) * speed,
      vy: (drift.dx * Math.sin(turn) + drift.dy * Math.cos(turn)) * speed,
      r: 10 + r('r') * 22,
      strength: 0.7 + r('s') * 0.3,
    });
  }
  frontCache.set(key, out);
  return out;
}

function factorial(n: number): number {
  let f = 1;
  for (let i = 2; i <= n; i++) f *= i;
  return f;
}

/** Centre of a front at time t, and how strong it is then (it grows, holds and fades over its life). */
export function frontAt(f: Front, t: number): { x: number; y: number; power: number } | null {
  const ageH = (t - f.born) / HOUR;
  if (ageH < 0 || ageH > f.lifeH) return null;
  const ramp = Math.min(1, ageH / Math.max(1, f.lifeH * 0.2), (f.lifeH - ageH) / Math.max(1, f.lifeH * 0.25));
  return { x: f.x0 + f.vx * ageH, y: f.y0 + f.vy * ageH, power: f.strength * Math.max(0, ramp) };
}

/** Every front that could be over (x, y) at time t. */
export function frontsNear(world: WeatherWorld, x: number, y: number, t: number, reachKm = 0): Front[] {
  const { climate } = localClimate(world, x, y);
  const drift = driftVector(climate);
  const out: Front[] = [];
  const last = Math.floor(t / SLOT);
  const first = Math.floor((t - MAX_LIFE_H * HOUR) / SLOT);
  const reach = 1 + Math.ceil(reachKm / TILE);
  for (let s = first; s <= last; s++) {
    // Where a front born in this slot would have come from to be here now.
    const back = ((t - (s + 0.5) * SLOT) / HOUR) * 26;
    const cx = Math.floor((x - drift.dx * back) / TILE);
    const cy = Math.floor((y - drift.dy * back) / TILE);
    for (let ix = cx - reach; ix <= cx + reach; ix++)
      for (let iy = cy - reach; iy <= cy + reach; iy++) out.push(...frontsBorn(world.id, climate, ix, iy, s, world.settings.latitude));
  }
  if (climate.storms > 0) {
    const sReach = 1 + Math.ceil(reachKm / STORM_TILE);
    for (let s = Math.floor((t - 6 * HOUR) / STORM_SLOT); s <= Math.floor(t / STORM_SLOT); s++) {
      const back = ((t - (s + 0.5) * STORM_SLOT) / HOUR) * 25;
      const cx = Math.floor((x - drift.dx * back) / STORM_TILE);
      const cy = Math.floor((y - drift.dy * back) / STORM_TILE);
      for (let ix = cx - sReach; ix <= cx + sReach; ix++)
        for (let iy = cy - sReach; iy <= cy + sReach; iy++) out.push(...stormsBorn(world.id, climate, ix, iy, s, world.settings.latitude));
    }
  }
  return out;
}

/* ---------- weather at a point ---------- */

const weatherCache = new Map<string, Weather>();

/** Slow warm and cold spells over days and weeks, °C. */
function spellC(worldId: string, t: number): number {
  const d = t / 86400;
  let s = 0;
  for (const [period, amp] of [
    [4.7, 1.6],
    [11.3, 1.7],
    [26.9, 1.2],
  ] as const) s += amp * Math.sin((2 * Math.PI * d) / period + stableRoll(worldId, 'spell', period) * 2 * Math.PI);
  return s;
}

/** The weather at (x, y) at time t. Cached per 10 km and 10 minutes. */
export function weatherAt(world: WeatherWorld, x: number, y: number, t: number): Weather {
  const key = `${world.id}|${world.weather.climate}|${world.weather.mode}|${Math.round(x / 2)}|${Math.round(y / 2)}|${Math.floor(t / 600)}|${world.weather.magic.length}|${world.settings.latitude}`;
  const hit = weatherCache.get(key);
  if (hit) return hit;
  const w = computeWeather(world, x, y, t);
  if (weatherCache.size > 20000) weatherCache.clear();
  weatherCache.set(key, w);
  return w;
}

function computeWeather(world: WeatherWorld, x: number, y: number, t: number): Weather {
  const { climate: c, altM, coast } = localClimate(world, x, y);
  const lat = world.settings.latitude;
  const month = fromSeconds(t).month;
  if (world.weather.mode === 'mild') {
    const tempC = normalTempC(c, t, lat, altM, 0.4, coast);
    return applyMagic(world, x, y, t, { tempC, cloud: 0.4, precip: 0, kind: 'none', thunder: false, wind: 1, windDeg: c.windDeg, fog: 0, visibilityM: 20000, magic: null });
  }
  const wetness = seasonalWetness(c, month, lat) * c.wet;
  let cloud = 0.15 + 0.45 * wetness;
  let moisture = 0;
  let anomaly = spellC(world.id, t);
  let windF = 0.3 + (coast ? 0.25 : 0) + (altM > 1200 ? 0.25 : 0);
  let fogF = 0;
  let thunder = false;
  let clear = 0;
  for (const f of frontsNear(world, x, y, t)) {
    const at = frontAt(f, t);
    if (!at || at.power <= 0) continue;
    const dx = x - at.x;
    const dy = y - at.y;
    const d = Math.hypot(dx, dy);
    if (d > f.r * 2.6) continue;
    const g = Math.exp(-((d / f.r) ** 2)) * at.power;
    // Ahead (+) or behind (-) of the front, along its motion.
    const speed = Math.hypot(f.vx, f.vy) || 1;
    const along = (dx * f.vx + dy * f.vy) / speed;
    switch (f.kind) {
      case 'cold':
        cloud += 0.9 * g;
        moisture += 1.25 * g;
        windF += 0.85 * g;
        if (along < 0) anomaly -= 6 * at.power * Math.exp(-((d / (f.r * 2.2)) ** 2));
        break;
      case 'warm':
        cloud += 0.8 * g;
        moisture += 0.75 * g;
        windF += 0.3 * g;
        if (along > -f.r) anomaly += 3.2 * at.power * Math.exp(-((d / (f.r * 1.8)) ** 2));
        break;
      case 'low':
        cloud += 0.95 * g;
        moisture += 1.0 * g;
        windF += 0.6 * g;
        break;
      case 'storm':
        cloud += 1 * g;
        moisture += 2.2 * g;
        windF += 1.2 * g;
        if (g > 0.3 && f.kind === 'storm') thunder = true;
        break;
      case 'high':
        clear += g;
        windF -= 0.35 * g;
        break;
      case 'fog':
        fogF += g * 1.2;
        windF -= 0.2 * g;
        break;
    }
  }
  cloud = Math.max(0, Math.min(1, cloud - clear * 0.75));
  moisture = Math.max(0, moisture - clear * 0.5);
  // Clear nights run colder, cloudy ones milder: normalTempC narrows the daily range under cloud.
  const tempC = normalTempC(c, t, lat, altM, cloud, coast) + anomaly;
  let precip = Math.max(0, Math.min(1, (moisture * (0.6 + wetness * 0.8) - 0.22) * 1.35));
  if (cloud < 0.55) precip *= cloud / 0.55;
  let kind: PrecipKind = 'none';
  if (precip >= 0.05) {
    if (tempC <= 0.5) kind = 'snow';
    else if (tempC <= 2.5) kind = 'sleet';
    else if (thunder && precip > 0.6 && stableRoll(world.id, 'hail', Math.floor(t / HOUR)) < 0.15) kind = 'hail';
    else kind = precip < 0.18 ? 'drizzle' : precip < 0.58 ? 'rain' : 'downpour';
  } else precip = 0;
  if (kind === 'snow' || kind === 'sleet') thunder = false;
  windF = Math.max(0, windF);
  const wind = (windF < 0.25 ? 0 : windF < 0.7 ? 1 : windF < 1.3 ? 2 : 3) as Weather['wind'];
  // Fog: calm, damp air on a cool morning or night, more on coasts, after rain and under high pressure.
  const hour = (t % 86400) / HOUR;
  const morning = hour < 10 || hour > 20 ? 1 : hour < 12 ? 0.4 : 0.1;
  const damp = Math.min(1, c.fog * 0.7 + (coast ? 0.3 : 0) + clear * 0.08 + moisture * 0.25) * Math.min(1, 0.3 + wetness);
  const dayRoll = stableRoll(world.id, 'fog', Math.floor(t / 86400), Math.round(x / 20), Math.round(y / 20));
  let fog = fogF * morning;
  if (wind === 0 && precip < 0.2 && dayRoll < damp * 0.28) fog = Math.max(fog, morning * (0.4 + damp * 0.6));
  if (wind >= 2) fog *= 0.2;
  fog = Math.max(0, Math.min(1, fog));
  const visibilityM = Math.round(Math.min(20000, 20000 * (1 - fog) ** 3 + 30) * (kind === 'downpour' ? 0.15 : kind === 'snow' ? 0.25 + (1 - precip) * 0.3 : kind === 'rain' ? 0.5 : 1));
  const windDeg = (c.windDeg + (stableRoll(world.id, 'wdir', Math.floor(t / (6 * HOUR))) - 0.5) * 90 + 360) % 360;
  return applyMagic(world, x, y, t, { tempC, cloud, precip, kind, thunder, wind, windDeg, fog, visibilityM, magic: null });
}

/** Weather magic overrides the sky inside its circle, softly toward the edge. */
function applyMagic(world: WeatherWorld, x: number, y: number, t: number, w: Weather): Weather {
  for (const m of world.weather.magic) {
    if (t < m.from || t > m.until) continue;
    const d = Math.hypot(x - m.x, y - m.y);
    if (d > m.radiusKm) continue;
    const k = m.strength * (d < m.radiusKm * 0.6 ? 1 : (m.radiusKm - d) / (m.radiusKm * 0.4));
    const out = { ...w, magic: m };
    switch (m.kind) {
      case 'clear':
        out.cloud = w.cloud * (1 - k);
        out.precip = w.precip * (1 - k);
        out.fog = w.fog * (1 - k);
        out.thunder = w.thunder && k < 0.6;
        break;
      case 'rain':
      case 'snow':
      case 'storm':
        out.cloud = Math.max(w.cloud, 0.6 + k * 0.4);
        out.precip = Math.max(w.precip, k * (m.kind === 'storm' ? 1 : 0.7));
        if (m.kind === 'storm') {
          out.thunder = k > 0.4;
          out.wind = Math.max(w.wind, k > 0.6 ? 3 : 2) as Weather['wind'];
        }
        if (m.kind === 'snow') out.tempC = Math.min(w.tempC, 0);
        break;
      case 'calm':
        out.wind = (k > 0.5 ? 0 : Math.min(w.wind, 1)) as Weather['wind'];
        break;
      case 'wind':
        out.wind = Math.min(3, w.wind + Math.ceil(k * 2)) as Weather['wind'];
        out.fog = w.fog * (1 - k);
        break;
      case 'fog':
        out.fog = Math.max(w.fog, k);
        break;
      case 'warm':
        out.tempC = w.tempC + 12 * k;
        break;
      case 'cold':
        out.tempC = w.tempC - 12 * k;
        break;
    }
    if (out.precip < 0.05) {
      out.precip = 0;
      out.kind = 'none';
    } else if (out.kind === 'none' || m.kind !== 'clear') {
      out.kind = out.tempC <= 0.5 ? 'snow' : out.tempC <= 2.5 ? 'sleet' : out.precip < 0.18 ? 'drizzle' : out.precip < 0.58 ? 'rain' : 'downpour';
    }
    out.visibilityM = Math.round(Math.min(20000, 20000 * (1 - out.fog) ** 3 + 30) * (out.kind === 'downpour' ? 0.15 : out.kind === 'snow' ? 0.4 : out.kind === 'rain' ? 0.5 : 1));
    return out;
  }
  return w;
}

/* ---------- the ground ---------- */

const groundCache = new Map<string, Ground>();

/** Mud, snow cover and swollen water from the last days of weather here. Cached per 10 km and hour. */
export function groundAt(world: WeatherWorld, x: number, y: number, t: number): Ground {
  const key = `${world.id}|${world.weather.climate}|${world.weather.mode}|${Math.round(x / 10)}|${Math.round(y / 10)}|${Math.floor(t / HOUR)}|${world.weather.magic.length}`;
  const hit = groundCache.get(key);
  if (hit) return hit;
  // Samples sit on a fixed grid of hours, so the hour-by-hour calls share them (and their cache).
  const six = Math.floor(t / (6 * HOUR)) * 6 * HOUR;
  let snow = 0;
  for (let k = 240; k >= 0; k--) {
    const w = weatherAt(world, x, y, six - k * 6 * HOUR);
    if (w.kind === 'snow') snow += w.precip * 1.6 * 6;
    else if (w.kind === 'sleet') snow += w.precip * 0.4 * 6;
    // Old snow settles and packs down.
    if (snow > 30) snow -= (snow - 30) * 0.012;
    if (w.tempC > 0.5) snow = Math.max(0, snow - (w.tempC * 0.12 + (w.kind === 'rain' || w.kind === 'downpour' ? 0.4 : 0)) * 6);
  }
  const three = Math.floor(t / (3 * HOUR)) * 3 * HOUR;
  let mud = 0;
  let flood = 0;
  for (let k = 32; k >= 0; k--) {
    const at = three - k * 3 * HOUR;
    const w = weatherAt(world, x, y, at);
    const dry = Math.max(0.02, 0.025 + Math.max(0, w.tempC) * 0.004 + w.wind * 0.01) * (w.cloud < 0.4 ? 1.6 : 1);
    const wetting = w.kind === 'rain' || w.kind === 'downpour' || w.kind === 'drizzle' || w.kind === 'hail' ? w.precip * 0.22 : w.kind === 'sleet' ? w.precip * 0.1 : 0;
    const melt = snow > 0 && w.tempC > 1 ? 0.05 : 0;
    mud = Math.max(0, Math.min(1, mud + (wetting + melt - dry) * 3));
    if (k <= 16 && w.precip > 0 && w.kind !== 'snow') flood += w.precip * 0.03 * 3;
  }
  const now = weatherAt(world, x, y, t);
  const lastTemp = now.tempC;
  const g: Ground = { mud: snow > 3 && lastTemp < 0 ? 0 : mud, snowCm: Math.round(snow), flood, ice: lastTemp < -1 && (mud > 0.2 || snow > 0) };
  if (groundCache.size > 4000) groundCache.clear();
  groundCache.set(key, g);
  return g;
}

/** Drop every cached sky (tests that rebuild the same world id with other settings). */
export function clearWeatherCache(): void {
  weatherCache.clear();
  groundCache.clear();
  frontCache.clear();
}

/* ---------- weather magic cost ---------- */

/**
 * What weather magic costs, in the essence units W6 will spend: small local touches are cheap (a light shower or
 * clearing a few clouds over a field), big and strong ones enormous; cost scales with area, strength and time.
 */
export function weatherMagicCost(radiusKm: number, strength: number, hours: number): { units: number; word: string } {
  const area = Math.max(0.05, radiusKm) ** 1.7;
  const units = Math.round((0.5 + area * (0.2 + strength) ** 2 * 6 * Math.max(0.25, hours) ** 0.7) * 10) / 10;
  const word = units < 2 ? 'trivial' : units < 8 ? 'modest' : units < 40 ? 'draining' : units < 300 ? 'enormous' : 'beyond a mortal mage';
  return { units, word };
}
