import type { World } from '../../core/world';
import { DISEASES } from '../body/packs';
import { holidaysToday, marketDay, outbreakSpread } from '../living/engine';
import { DAY, fromSeconds, seasonState, sunState, weekdayIndex } from '../time/calendar';
import { weatherAt } from '../weather/model';
import type { DayContext, TownPlan } from './schema';

/** The day as a town lives it: weekday, market and rest days, festivals, season, light and the weather over it. */
export function dayContext(world: Readonly<World>, plan: Pick<TownPlan, 'id' | 'row' | 'col'>, at = world.clock.seconds): DayContext {
  const p = fromSeconds(at);
  const sun = sunState(p, world.settings.latitude);
  const weekday = weekdayIndex(at);
  // The weather over the town itself (its map position), not where the player happens to stand.
  const w = weatherAt(world, plan.col / 1000, -plan.row / 1000, at);
  const snowy = /snow|sleet|hail/.test(w.kind);
  const fest = holidaysToday(world, at)[0]?.name ?? null;
  const ob = world.living.outbreaks.find((o) => o.placeId === plan.id && o.since <= at && o.until > at);
  const share = ob ? outbreakSpread(ob, at) : 0;
  return {
    seconds: at,
    day: Math.floor(at / DAY),
    hour: (at % DAY) / 3600,
    weekday,
    marketDay: weekday === marketDay(world, plan.id),
    // The calendar's last weekday is the rest day.
    restDay: weekday === 6,
    festival: fest,
    ...(ob && share > 0 ? { sick: { share, name: DISEASES[ob.diseaseId]?.name ?? 'the sickness' } } : {}),
    season: seasonState(p, world.settings.latitude).season,
    rain: snowy ? 0 : w.precip,
    snow: snowy ? w.precip : 0,
    dawn: sun.sunrise ?? 6,
    dusk: sun.sunset ?? 18,
    cold: w.tempC < -5,
  };
}
