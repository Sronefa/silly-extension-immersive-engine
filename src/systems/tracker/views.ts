import type { Npc, Place, World } from '../../core/world';
import type { CalendarPack } from '../time/calendar';
import { formatClockTime, formatDate, fromSeconds, moonState, seasonState, timeOfDayWord, upcomingFestivals } from '../time/calendar';
import type { ModuleRegistry, TrackerContext } from './framework';
import { weatherAt } from '../weather/model';
import { weatherWords } from '../weather/views';
import { lightView } from '../light/model';

/**
 * Diegetic views: what the player character could know. The HUD and sheets render only these;
 * the engine keeps the exact truth. Every label here falls back to a description, never to a secret.
 */

export function npcLabel(n: Pick<Npc, 'name' | 'knownAs' | 'nameKnown'>): string {
  if (n.nameKnown) return n.name;
  return n.knownAs.trim() || 'a stranger';
}

export function placeLabel(p: Pick<Place, 'name' | 'knownAs' | 'nameKnown'>): string {
  if (p.nameKnown) return p.name;
  return p.knownAs.trim() || 'an unfamiliar place';
}

/** The place and every place around it, innermost first. */
export function placeChain(world: Readonly<World>, id: string | null): Place[] {
  const out: Place[] = [];
  for (let cur = id, n = 0; cur && n < 20; n++) {
    const p = world.places[cur];
    if (!p) break;
    out.push(p);
    cur = p.parentId;
  }
  return out;
}

export function capitalize(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

export interface TimeView {
  /** "Late afternoon" */
  words: string;
  /** "16:40", only with a timepiece. */
  clock: string | null;
  /** Only when the character knows the date. */
  date: string | null;
  season: string;
  moon: string;
  festival: string | null;
}

export function timeView(world: Readonly<World>, calendar: CalendarPack, ctx?: TrackerContext): TimeView {
  const s = world.clock.seconds;
  const p = fromSeconds(s);
  const season = seasonState(p, world.settings.latitude);
  const moon = moonState(s, calendar);
  const fest = upcomingFestivals(calendar, s, 0)[0]?.name ?? null;
  const show = (id: string) => (ctx ? ctx.visibility(id) === 'shown' : true);
  return {
    words: capitalize(timeOfDayWord(s, world.settings.latitude)),
    clock: world.player.knowsTime && show('time.clock') ? formatClockTime(s) : null,
    date: world.player.knowsDate && show('time.date') ? formatDate(s, calendar) : null,
    season: show('time.season') ? `${season.part} ${season.season}` : '',
    moon: show('time.moon') ? `${moon.phase} moon` : '',
    festival: world.player.knowsDate ? fest : null,
  };
}

export interface HudView {
  time: string;
  place: string;
  /** Up to three urgent words, most urgent first. */
  words: string[];
  present: { id: string; label: string }[];
  date: string | null;
  season: string;
  moon: string;
  festival: string | null;
  activity: string;
  /** The weather in words (outdoors, or as seen from inside), and the light level. */
  weather: string;
  light: string;
}

/** Everything the HUD strip and its panel show. Built only from what the character could know. */
export function hudView(world: Readonly<World>, registry: ModuleRegistry, ctx: TrackerContext): HudView {
  const t = timeView(world, ctx.calendar, ctx);
  const here = world.player.placeId ? world.places[world.player.placeId] : undefined;
  const words = registry
    .active(world)
    .flatMap((m) => m.hudWords?.(world, ctx) ?? [])
    .filter((w) => w.urgency > 0)
    .sort((a, b) => b.urgency - a.urgency)
    .slice(0, 3)
    .map((w) => w.word);
  const showPresent = ctx.visibility('scene.present') === 'shown';
  return {
    time: t.clock ? `${t.words} · ${t.clock}` : t.words,
    place: here && ctx.visibility('place.current') === 'shown' ? capitalize(placeLabel(here)) : '',
    words,
    present: showPresent ? world.scene.present.flatMap((id) => (world.npcs[id] ? [{ id, label: capitalize(npcLabel(world.npcs[id]!)) }] : [])) : [],
    date: t.date,
    season: t.season,
    moon: t.moon,
    festival: t.festival,
    activity: ctx.visibility('player.activity') === 'shown' ? world.player.activity : '',
    weather: ctx.visibility('weather.now') === 'shown' ? capitalize(weatherWords(weatherAt(world, world.geo.pos.x, world.geo.pos.y, world.clock.seconds))) : '',
    light: ctx.visibility('light.level') === 'shown' ? capitalize(lightView(world, ctx.calendar).level) : '',
  };
}
