import { z } from 'zod';
import type { Patch, PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import { findNpc } from '../tracker/delta';
import { npcLabel } from '../tracker/views';
import { environment } from '../body/physiology';
import { skillTier } from '../body/skills';
import { items, isCarried } from '../inventory/rules';
import { playerRef } from '../time';
import { sunAltitude } from '../light/model';
import { CLIMATES, groundAt, weatherAt } from './model';
import { MAGIC_WEATHER, WeatherMagicSchema } from './schema';
import { forecast, groundWords, weatherShort, weatherWords } from './views';
import type { Forecast } from './views';

export * from './schema';
export * from './model';
export * from './views';

/* ---------- patches ---------- */

export const weatherMagicAdd: PatchDefinition<z.infer<typeof WeatherMagicSchema>> = {
  type: 'weather.magic',
  payload: WeatherMagicSchema,
  validate: (_w, p) => (p.until <= p.from ? 'Weather magic must last' : null),
  apply: (d, p) => {
    d.weather.magic = d.weather.magic.filter((m) => m.id !== p.id && m.until > d.clock.seconds);
    d.weather.magic.push(p);
    if (d.weather.magic.length > 20) d.weather.magic.splice(0, d.weather.magic.length - 20);
  },
};

export const weatherSet: PatchDefinition<{ climate?: string; mode?: 'live' | 'mild' }> = {
  type: 'weather.set',
  payload: z.object({ climate: z.string().min(1).max(40).optional(), mode: z.enum(['live', 'mild']).optional() }),
  validate: (_w, p) => (p.climate && !CLIMATES[p.climate] ? `Unknown climate ${p.climate}` : null),
  apply: (d, p) => {
    if (p.climate) d.weather.climate = p.climate;
    if (p.mode) d.weather.mode = p.mode;
  },
};

export const weatherWise: PatchDefinition<{ npcId: string }> = {
  type: 'weather.wise',
  payload: z.object({ npcId: z.string().min(1) }),
  validate: (w, p) => (w.npcs[p.npcId] ? null : `Unknown person ${p.npcId}`),
  apply: (d, p) => {
    if (!d.weather.wise.includes(p.npcId)) d.weather.wise.push(p.npcId);
    if (d.weather.wise.length > 20) d.weather.wise.shift();
  },
};

export const WEATHER_PATCHES = [weatherMagicAdd, weatherSet, weatherWise];

/* ---------- reading the weather ---------- */

export function hereWeather(world: Readonly<World>, t = world.clock.seconds) {
  return weatherAt(world, world.geo.pos.x, world.geo.pos.y, t);
}

export function isOutdoors(world: Readonly<World>, t = world.clock.seconds): boolean {
  const s = environment(world, t).shelter;
  return s === 'open' || s === 'shelter';
}

/** The forecast the player character (or a weather-wise companion) can make right now. */
export function playerForecast(world: Readonly<World>): Forecast {
  const t = world.clock.seconds;
  const outdoors = isOutdoors(world);
  const wiseId = world.weather.wise.find((id) => world.scene.present.includes(id));
  const wise = wiseId && world.npcs[wiseId] ? npcLabel(world.npcs[wiseId]!) : null;
  const almanac = items(world).some((i) => i.tags.includes('almanac') && isCarried(world, i)) && world.player.knowsDate;
  return forecast(world, world.geo.pos.x, world.geo.pos.y, t, {
    tier: skillTier(world.body, 'survival'),
    outdoors,
    daylight: sunAltitude(t, world.settings.latitude) > -3,
    aches: world.body.marks.some((m) => /scar|old wound|broken|break/i.test(m)) || world.body.wounds.some((w) => w.severity >= 2 && w.healed > 0.5),
    almanac,
    wise,
  });
}

/** Whether the ground under the player counts as a road (for mud words). */
function onRoad(world: Readonly<World>): boolean {
  const j = world.travel.journey;
  if (!j) return world.player.placeId ? world.places[world.player.placeId]?.kind !== 'outdoors' : true;
  const leg = j.legs[j.leg];
  const r = leg ? world.geo.routes[leg.route] : undefined;
  return r ? r.kind === 'road' || r.kind === 'track' : false;
}

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

const WeatherDeltaShape = {
  weatherWise: z
    .array(Str(80))
    .max(4)
    .nullable()
    .default(null)
    .describe('People present who clearly know how to read the weather (a shepherd, a sailor, an old farmer), by name; else null'),
};

function weatherAfter(world: Readonly<World>, raw: Record<string, unknown>): Patch[] {
  const names = (raw.weatherWise as string[] | null | undefined) ?? [];
  const out: Patch[] = [];
  for (const n of names) {
    const npc = findNpc(world, n);
    if (npc && !world.weather.wise.includes(npc.id)) out.push({ type: 'weather.wise', payload: { npcId: npc.id } });
  }
  return out;
}

/** The weather module (W2): fronts across the map, the ground they leave, signs and forecasts. */
export const weatherModule: TrackerModule = {
  id: 'weather',
  label: 'Weather',
  fields: [
    { id: 'weather.now', label: 'Weather and ground', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'weather.forecast', label: 'Your forecast (from signs and skill)', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
  ],
  patches: WEATHER_PATCHES,
  delta: {
    shape: WeatherDeltaShape,
    instructions: ['- weatherWise: people present who show they read the weather well; else null. Never report the weather itself: the engine owns it.'],
    after: (w, d) => weatherAfter(w, d),
  },
  prompt(world) {
    const t = world.clock.seconds;
    const w = hereWeather(world, t);
    const who = playerRef(world);
    const outdoors = isOutdoors(world, t);
    const lines: string[] = [];
    const words = weatherWords(w);
    lines.push(outdoors ? `Weather: ${words}.` : `Outside (heard and glimpsed from indoors): ${words}.`);
    const g = groundAt(world, world.geo.pos.x, world.geo.pos.y, t);
    const gw = groundWords(g, onRoad(world));
    if (gw && outdoors) lines.push(`Ground: ${gw}.`);
    if (world.weather.mode === 'live') {
      const f = playerForecast(world);
      if (f.signs.length > 0) lines.push(`Signs ${who} can notice: ${f.signs.join('; ')}.`);
      lines.push(`[Narrator only, the coming weather: ${f.truth}. Build up to it with signs; never bring it sooner.]`);
      const wiseId = world.weather.wise.find((id) => world.scene.present.includes(id));
      if (wiseId && world.npcs[wiseId]) lines.push(`${world.npcs[wiseId]!.name} reads the sky well and would say: ${f.lines[0] ?? ''}`);
    }
    if (w.magic) lines.push(`[Weather magic${w.magic.by ? ` worked by ${w.magic.by}` : ''} is making it ${w.magic.kind} here.]`);
    return lines;
  },
  hudWords(world, ctx) {
    if (ctx.visibility('weather.now') !== 'shown' || !isOutdoors(world)) return [];
    const w = hereWeather(world);
    const severe = w.wind === 3 || w.kind === 'downpour' || w.kind === 'hail' || (w.kind === 'snow' && w.precip > 0.6) || w.thunder;
    const wet = w.kind !== 'none';
    return severe ? [{ word: weatherShort(w), urgency: 60 }] : wet ? [{ word: weatherShort(w), urgency: 20 }] : [];
  },
};

export { MAGIC_WEATHER };
