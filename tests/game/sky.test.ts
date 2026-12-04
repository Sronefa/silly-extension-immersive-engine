import { describe, expect, it } from 'vitest';
import type { SkyState } from '../../src/game/sky';
import { ambientFor, hexRgb, indoorAmbient, outdoorAmbient, timeWords } from '../../src/game/sky';
import { sunAzimuth } from '../../src/systems/light/model';
import { toSeconds } from '../../src/systems/time/calendar';

const base: SkyState = {
  outdoors: true,
  skyLog: 5,
  sunAlt: 55,
  sunAz: 180,
  cloud: 0,
  fog: 0,
  rain: 0,
  snow: 0,
  wind: 0,
  nightGain: 0,
  share: 0.08,
  carried: null,
};
const lum = (c: number[]) => (c[0]! + c[1]! + c[2]!) / 3;

describe('living light on the map', () => {
  it('is near white at noon, warm at sunset, blue by moonlight and black by starlight under clouds', () => {
    const noon = outdoorAmbient(base);
    expect(lum(noon)).toBeGreaterThan(240);
    const dusk = outdoorAmbient({ ...base, skyLog: 2.6, sunAlt: 2 });
    expect(dusk[0]).toBeGreaterThan(dusk[2] + 40);
    const moon = outdoorAmbient({ ...base, skyLog: -0.6, sunAlt: -40 });
    expect(moon[2]).toBeGreaterThan(moon[0] + 30);
    expect(lum(moon)).toBeLessThan(110);
    const black = outdoorAmbient({ ...base, skyLog: -3.4, sunAlt: -50, cloud: 1 });
    expect(lum(black)).toBeLessThan(14);
  });

  it('lets better night eyes see more of a faint light, but nothing in total darkness', () => {
    const human = outdoorAmbient({ ...base, skyLog: -1.5, sunAlt: -40 });
    const drow = outdoorAmbient({ ...base, skyLog: -1.5, sunAlt: -40, nightGain: 2.1 });
    expect(lum(drow)).toBeGreaterThan(lum(human) * 2);
    const blind = outdoorAmbient({ ...base, skyLog: -6, sunAlt: -50, nightGain: 2.1 });
    expect(lum(blind)).toBeLessThan(10);
  });

  it('keeps a room its own look by day and dims it at night when the windows let no sky in', () => {
    const vibe = hexRgb('#8a7f9c');
    const day = indoorAmbient({ ...base, outdoors: false }, vibe);
    expect(day.map(Math.round)).toEqual(vibe);
    const night = indoorAmbient({ ...base, outdoors: false, skyLog: -1 }, vibe);
    expect(lum(night)).toBeLessThan(lum(vibe) * 0.6);
    expect(ambientFor({ ...base, outdoors: false }, '#8a7f9c')).toBe(0x8a7f9c);
  });

  it('puts the sun in the east in the morning and the south at noon (north)', () => {
    const day = toSeconds({ year: 1000, month: 6, day: 21 });
    expect(sunAzimuth(day + 12 * 3600, 48)).toBeCloseTo(180, 0);
    const morning = sunAzimuth(day + 7 * 3600, 48);
    expect(morning).toBeGreaterThan(60);
    expect(morning).toBeLessThan(110);
  });

  it('tells the time of day in words, from the sun, with the weather outdoors', () => {
    const at = (h: number) => 86400 * 100 + h * 3600;
    expect(timeWords(at(15), { ...base, sunAlt: 35, cloud: 0.9 })).toBe('afternoon, overcast');
    expect(timeWords(at(7), { ...base, sunAlt: 3, cloud: 0 })).toBe('sunrise, clear');
    expect(timeWords(at(19.5), { ...base, sunAlt: -4, rain: 0.8 })).toBe('dusk, heavy rain');
    expect(timeWords(at(2), { ...base, outdoors: false, sunAlt: -40 })).toBe('the dead of night');
  });
});
