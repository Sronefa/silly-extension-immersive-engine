import calendarJson from '../../../packs/fantasy/calendar.json';
import { clockSet } from '../../core/corePatches';
import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import { capitalize } from '../tracker/views';
import type { CalendarPack } from './calendar';
import { CalendarPackSchema, formatClockTime, formatDate, fromSeconds, moonState, seasonState, timeOfDayWord, upcomingFestivals } from './calendar';

export * from './calendar';
export * from './durations';

export const FANTASY_CALENDAR: CalendarPack = CalendarPackSchema.parse(calendarJson);

const CALENDARS: Record<string, CalendarPack> = { fantasy: FANTASY_CALENDAR };

export function calendarFor(world: Readonly<World>): CalendarPack {
  return CALENDARS[world.settings.calendarId] ?? FANTASY_CALENDAR;
}

export function playerRef(world: Readonly<World>): string {
  return world.player.name.trim() || '{{user}}';
}

/** Time engine: calendar date, time of day from the sun, season, moon and festivals. */
export const timeModule: TrackerModule = {
  id: 'time',
  label: 'Time',
  fields: [
    { id: 'time.clock', label: 'Clock time (needs a timepiece)', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'time.date', label: 'Date', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'time.season', label: 'Season', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'time.moon', label: 'Moon phase', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
  ],
  // clock.advance is a core patch; corrections set the clock directly.
  patches: [],
  prompt(world, ctx) {
    const s = world.clock.seconds;
    const p = fromSeconds(s);
    const season = seasonState(p, world.settings.latitude);
    const moon = moonState(s, ctx.calendar);
    const fest = upcomingFestivals(ctx.calendar, s, 3);
    const who = playerRef(world);
    const lines = [
      `Time: ${timeOfDayWord(s, world.settings.latitude)} (${formatClockTime(s)}), ${formatDate(s, ctx.calendar)}; ${season.part} ${season.season}. ${capitalize(ctx.calendar.moon.name)} is ${moon.phase}.`,
    ];
    if (fest.length > 0) lines.push(`Festivals: ${fest.map((f) => (f.inDays === 0 ? `${f.name} is today` : `${f.name} in ${f.inDays} day${f.inDays === 1 ? '' : 's'}`)).join('; ')}.`);
    if (!world.player.knowsTime) lines.push(`${who} has no timepiece: never state clock times in the story; show the time through light, sky and sounds.`);
    if (!world.player.knowsDate) lines.push(`${who} has lost track of the date.`);
    return lines;
  },
};

export { clockSet };
