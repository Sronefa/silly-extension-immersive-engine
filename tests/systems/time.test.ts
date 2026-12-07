import { describe, expect, it } from 'vitest';
import { applyPatches, createWorld, DEFAULT_START_SECONDS, Scheduler } from '../../src/core';
import type { Ticker } from '../../src/core';
import {
  civilFromDays,
  clampDuration,
  daysFromCivil,
  FANTASY_CALENDAR as cal,
  formatDate,
  fromSeconds,
  isLeapYear,
  moonState,
  seasonState,
  sunState,
  timeOfDayWord,
  toSeconds,
  upcomingFestivals,
} from '../../src/systems/time';
import { createTracker } from '../../src/systems/tracker';

describe('calendar', () => {
  it('counts days from 1 January of year 1 and round-trips every date', () => {
    expect(daysFromCivil(1, 1, 1)).toBe(0);
    expect(civilFromDays(0)).toEqual({ year: 1, month: 1, day: 1 });
    for (let d = 0; d < 800_000; d += 997) {
      const c = civilFromDays(d);
      expect(daysFromCivil(c.year, c.month, c.day)).toBe(d);
    }
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);
    expect(fromSeconds(toSeconds({ year: 1248, month: 2, day: 29, hour: 23, minute: 59 }))).toMatchObject({ year: 1248, month: 2, day: 29, hour: 23, minute: 59 });
  });

  it('starts new worlds on 14 Bloomtide 1452 at 08:00', () => {
    expect(fromSeconds(DEFAULT_START_SECONDS)).toMatchObject({ year: 1452, month: 5, day: 14, hour: 8, minute: 0 });
    expect(toSeconds({ ...cal.start })).toBe(DEFAULT_START_SECONDS);
    expect(formatDate(DEFAULT_START_SECONDS, cal)).toMatch(/^\w+day|Midweek, 14th of Bloomtide, 1452 AV$/);
  });

  it('uses real weekdays (1 January 2000 was a Saturday, the 6th weekday)', () => {
    expect(formatDate(toSeconds({ year: 2000, month: 1, day: 1 }), cal)).toBe('Marketday, 1st of Deepwinter, 2000 AV');
  });

  it('follows the real moon', () => {
    // Real full moons: 25 Jan 2024 17:54 UTC and 17 Sep 2024 02:34 UTC; new moon 11 Jan 2024 11:57 UTC.
    expect(moonState(toSeconds({ year: 2024, month: 1, day: 25, hour: 18 }), cal).phase).toBe('full');
    expect(moonState(toSeconds({ year: 2024, month: 9, day: 17, hour: 3 }), cal).phase).toBe('full');
    expect(moonState(toSeconds({ year: 2024, month: 1, day: 11, hour: 12 }), cal).phase).toBe('new');
    const firstQuarter = moonState(toSeconds({ year: 2024, month: 1, day: 18, hour: 4 }), cal);
    expect(firstQuarter.phase).toBe('first quarter');
    expect(firstQuarter.illumination).toBeGreaterThan(0.4);
    expect(firstQuarter.illumination).toBeLessThan(0.6);
  });

  it('has astronomical seasons, flipped in the south', () => {
    expect(seasonState({ year: 1247, month: 5, day: 14 }, 48)).toEqual({ season: 'spring', part: 'mid' });
    expect(seasonState({ year: 1247, month: 1, day: 10 }, 48)).toEqual({ season: 'winter', part: 'early' });
    expect(seasonState({ year: 1247, month: 12, day: 25 }, 48).season).toBe('winter');
    expect(seasonState({ year: 1247, month: 7, day: 1 }, -35).season).toBe('winter');
  });

  it('computes day length from latitude and date', () => {
    const summer = sunState({ year: 1247, month: 6, day: 21 }, 48);
    const winter = sunState({ year: 1247, month: 12, day: 21 }, 48);
    expect(summer.dayLength).toBeGreaterThan(15.5);
    expect(summer.dayLength).toBeLessThan(16.6);
    expect(winter.dayLength).toBeGreaterThan(7.8);
    expect(winter.dayLength).toBeLessThan(8.7);
    expect(sunState({ year: 1247, month: 6, day: 21 }, 80).polar).toBe('day');
    expect(sunState({ year: 1247, month: 12, day: 21 }, 80).polar).toBe('night');
  });

  it('names the time of day from the sun: 17:30 is dusk in winter but afternoon in summer', () => {
    expect(timeOfDayWord(toSeconds({ year: 1247, month: 12, day: 21, hour: 16, minute: 10 }), 48)).toBe('dusk');
    expect(timeOfDayWord(toSeconds({ year: 1247, month: 6, day: 21, hour: 16, minute: 10 }), 48)).toBe('afternoon');
    expect(timeOfDayWord(toSeconds({ year: 1247, month: 5, day: 14, hour: 12 }), 48)).toBe('midday');
    expect(timeOfDayWord(toSeconds({ year: 1247, month: 5, day: 14, hour: 1 }), 48)).toBe('dead of night');
    expect(timeOfDayWord(toSeconds({ year: 1247, month: 5, day: 14, hour: 23 }), 48)).toBe('night');
    // Every minute of a year gets a word, at every latitude.
    for (const lat of [-70, -20, 0, 48, 70, 85]) {
      for (let d = 0; d < 365; d += 13) for (let h = 0; h < 24; h += 0.5) expect(timeOfDayWord(toSeconds({ year: 1247, month: 1, day: 1 }) + d * 86400 + h * 3600, lat)).toBeTruthy();
    }
  });

  it('lists festivals ahead', () => {
    const s = toSeconds({ year: 1247, month: 6, day: 18 });
    expect(upcomingFestivals(cal, s, 5)).toEqual([expect.objectContaining({ name: 'Midsummer', inDays: 3 })]);
  });
});

describe('duration clamps', () => {
  it('clamps estimates per activity and fills missing ones with the typical value', () => {
    expect(clampDuration('meal', 5)).toEqual({ activity: 'meal', seconds: 20 * 60, clamped: true });
    expect(clampDuration('meal', 30).seconds).toBe(30 * 60);
    expect(clampDuration('fight', 180)).toMatchObject({ seconds: 20 * 60, clamped: true });
    expect(clampDuration('talk', undefined)).toMatchObject({ seconds: 120, clamped: false });
    expect(clampDuration('dinner', 'nonsense')).toMatchObject({ activity: 'meal', seconds: 30 * 60 });
    expect(clampDuration('flying to the moon', 3)).toMatchObject({ activity: 'other', seconds: 180 });
  });
});

describe('scheduler', () => {
  it('interleaves clock steps with due ticks and can stop a wait on an interrupt', () => {
    const registry = createTracker().patches;
    const seen: number[] = [];
    const hourly: Ticker = {
      id: 'chime',
      lod: 'region',
      run: (w, at) => {
        seen.push(at);
        expect(w.clock.seconds).toBe(at); // ticks see the world at their moment
        return [{ type: 'flag.set', payload: { key: 'chimes', value: ((w.flags.chimes as number) ?? 0) + 1 } }];
      },
    };
    const s = new Scheduler().register(hourly);
    const w0 = createWorld('w', 1800);
    const r = s.advance(w0, 3 * 3600, registry);
    expect(seen).toEqual([3600, 7200, 10800]);
    expect(r.world.clock.seconds).toBe(1800 + 3 * 3600);
    expect(r.world.flags.chimes).toBe(3);
    expect(applyPatches(w0, r.patches, registry)).toMatchObject({ ok: true, world: r.world });

    const stopped = s.advance(w0, 6 * 3600, registry, (_p, id) => (id === 'chime' ? 'the bell rang' : null));
    expect(stopped.interrupt).toMatchObject({ at: 3600, reason: 'the bell rang' });
    expect(stopped.advanced).toBe(1800);
  });
});
