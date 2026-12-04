/**
 * Living light on the iso map: the ambient light that is multiplied over the scene follows the sky (sun, the
 * real moon, stars, clouds, fog), the hour's color (warm at dawn and dusk, blue by moonlight) and, indoors,
 * how much daylight the openings let in. Pitch black is really black; lights still burn in it.
 * Pure: the bridge hands in the sky, the renderer takes the color.
 */

export interface SkyState {
  /** True when the place on the map is under the open sky. */
  outdoors: boolean;
  /** Light from the sky, log10 lux (about 5 at noon, -0.6 under a full moon, -2.7 by starlight). */
  skyLog: number;
  /** Sun altitude in degrees (negative below the horizon). */
  sunAlt: number;
  /** Sun direction on the ground, degrees clockwise from north (for shadows). */
  sunAz: number;
  /** Cloud cover 0..1. */
  cloud: number;
  /** Fog 0..1. */
  fog: number;
  /** Rain 0..1 and snow 0..1 falling now, wind 0..1 (for the weather layer). */
  rain: number;
  snow: number;
  wind: number;
  /** A thunderstorm: lightning on the map. */
  thunder?: boolean;
  /** Night vision from the race, in log10 lux gained in faint light (0 for humans). */
  nightGain: number;
  /** Indoors: share of the sky's light the openings let in (0 shut, 0.02 few windows, 0.4 open). */
  share: number;
  /** A light the player carries (torch, lantern...), drawn around them. */
  carried: { kind: string; radiusM: number } | null;
}

export type RGB = [number, number, number];

/** Color of open-air light by how bright it is (log10 lux), from starlight to noon. */
const STOPS: [number, RGB][] = [
  [-3.5, [3, 4, 9]],
  [-2.6, [16, 20, 38]],
  [-1.6, [34, 42, 74]],
  [-0.6, [70, 84, 128]],
  [0.6, [120, 112, 150]],
  [1.6, [178, 160, 170]],
  [2.6, [222, 214, 206]],
  [3.6, [240, 236, 228]],
  [4.6, [252, 250, 244]],
];

function mix(a: RGB, b: RGB, k: number): RGB {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function ramp(log: number): RGB {
  if (log <= STOPS[0]![0]) return STOPS[0]![1];
  for (let i = 1; i < STOPS.length; i++) {
    const [l1, c1] = STOPS[i]!;
    if (log <= l1) {
      const [l0, c0] = STOPS[i - 1]!;
      return mix(c0, c1, (log - l0) / (l1 - l0));
    }
  }
  return STOPS[STOPS.length - 1]![1];
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** The golden hour: the low sun turns the light warm, strongest just above the horizon. */
function warmth(sunAlt: number, cloud: number): number {
  if (sunAlt < -5 || sunAlt > 16) return 0;
  const k = sunAlt < 3 ? clamp01((sunAlt + 5) / 8) : clamp01((16 - sunAlt) / 13);
  return k * (1 - 0.7 * cloud);
}

/** Open-air ambient light as seen by the player's eyes. */
export function outdoorAmbient(s: SkyState): RGB {
  // Better eyes gather more of a faint light, but there is nothing to gather in total darkness.
  const gain = s.skyLog < 1.5 ? s.nightGain * clamp01((s.skyLog + 4) / 2) : 0;
  let c = ramp(s.skyLog + gain);
  const w = warmth(s.sunAlt, s.cloud);
  if (w > 0) c = mix(c, [c[0] * 1.04 + 26, c[1] * 0.8, c[2] * 0.56], w);
  // Night eyes see in grey: a race's night vision drains the blue a little.
  if (gain > 0.3) {
    const g = (c[0] + c[1] + c[2]) / 3;
    c = mix(c, [g, g, g * 1.05], Math.min(0.5, gain / 4));
  }
  // Fog and an overcast sky flatten the color toward grey.
  const flat = clamp01(s.fog * 0.6 + s.cloud * 0.25);
  if (flat > 0) {
    const g = (c[0] + c[1] + c[2]) / 3;
    c = mix(c, [g, g, g * 1.04], flat);
  }
  return c;
}

/**
 * Indoor ambient: the room's own look by day (its vibe, made for a lit room) when the openings let enough sky in,
 * sinking to a deep dusk when they do not. The room's candles and hearth are drawn as their own lights on top.
 */
export function indoorAmbient(s: SkyState, vibe: RGB): RGB {
  const inLog = s.share > 0 ? s.skyLog + Math.log10(s.share) : -6;
  const gain = inLog < 1.5 ? s.nightGain * 0.5 : 0;
  const k = clamp01((inLog + gain + 0.5) / 2.5);
  const night: RGB = [vibe[0] * 0.42, vibe[1] * 0.44, vibe[2] * 0.56];
  return mix(night, vibe, k);
}

export function rgbNum(c: RGB): number {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (ch(c[0]) << 16) | (ch(c[1]) << 8) | ch(c[2]);
}

export function hexRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The ambient light for the place now, as a number for the renderer. */
export function ambientFor(s: SkyState, vibeAmbient: string): number {
  return rgbNum(s.outdoors ? outdoorAmbient(s) : indoorAmbient(s, hexRgb(vibeAmbient)));
}

/**
 * Share of the open-air light that comes straight from the sun (it casts shadows); the rest is skylight. Most on a
 * clear day with the sun well up, none under thick cloud, in fog or at night.
 */
export function sunShare(s: SkyState): number {
  if (!s.outdoors || s.sunAlt <= 0) return 0;
  return 0.5 * clamp01(s.sunAlt / 3) * (1 - s.cloud) ** 1.5 * (1 - s.fog) * (1 - 0.6 * Math.max(s.rain, s.snow));
}

/** How a carried light looks on the map. */
export const CARRIED_LIGHT: Record<string, { color: string; intensity: number; flicker: number }> = {
  torch: { color: '#ffa04a', intensity: 1.1, flicker: 0.8 },
  lantern: { color: '#ffc27a', intensity: 1, flicker: 0.25 },
  candle: { color: '#ffcf8a', intensity: 0.8, flicker: 0.5 },
  lamp: { color: '#ffc985', intensity: 0.9, flicker: 0.2 },
  magic: { color: '#a8c8ff', intensity: 1, flicker: 0.05 },
};

/**
 * The time of day in words, as a person without a clock would know it: from the sun's height and the sky outdoors,
 * from the light at the windows and the hour's feel indoors. Weather words follow outdoors.
 */
export function timeWords(seconds: number, s: Pick<SkyState, 'outdoors' | 'sunAlt' | 'rain' | 'snow' | 'fog' | 'cloud'>): string {
  const h = ((seconds % 86400) + 86400) % 86400 / 3600;
  const rising = h < 12;
  let t: string;
  if (s.sunAlt > 50) t = 'midday';
  else if (s.sunAlt > 20) t = rising ? 'morning' : 'afternoon';
  else if (s.sunAlt > 6) t = rising ? 'early morning' : 'late afternoon';
  else if (s.sunAlt > -1) t = rising ? 'sunrise' : 'sunset';
  else if (s.sunAlt > -8) t = rising ? 'dawn' : 'dusk';
  else if (h >= 18 || h < 1) t = h >= 22 || h < 1 ? 'late evening' : 'evening';
  else if (h < 4) t = 'the dead of night';
  else t = 'before dawn';
  if (!s.outdoors) return t;
  const sky = s.snow > 0.05 ? 'snow' : s.rain > 0.6 ? 'heavy rain' : s.rain > 0.05 ? 'rain' : s.fog > 0.4 ? 'fog' : s.cloud > 0.75 ? 'overcast' : s.sunAlt > 0 && s.cloud < 0.25 ? 'clear' : null;
  return sky ? `${t}, ${sky}` : t;
}
