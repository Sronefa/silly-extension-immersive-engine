import { describe, expect, it } from 'vitest';
import type { Patch, World } from '../../src/core';
import { createWorld, migrateWorld, Timeline, WORLD_SCHEMA_VERSION } from '../../src/core';
import { makeItem } from '../../src/systems/inventory';
import { lightView, sunAltitude } from '../../src/systems/light';
import { calendarFor, moonState, toSeconds } from '../../src/systems/time';
import { createTracker, stateInWords, turnPatches } from '../../src/systems/tracker';
import type { Delta } from '../../src/systems/tracker/delta';
import { beatMinutes, believed, durationIn, journeyView, planTravelTurn, siteOf, startJourney, walkBeat } from '../../src/systems/travel';
import { clearWeatherCache, forecast, frontAt, frontsNear, groundAt, outlook, weatherAt, weatherMagicCost } from '../../src/systems/weather';

const H = 3600;
const D = 86400;

function setup(mutate?: (w: World) => void, id = 'w-clock') {
  clearWeatherCache();
  const tracker = createTracker();
  const world = createWorld(id);
  mutate?.(world);
  const tl = Timeline.fresh(tracker.patches, world);
  const run = (patches: Patch[]) => tl.dispatch(tracker.expandTime(tl.world, patches), { source: 'engine' });
  const ctx = tracker.context(calendarFor(world), {});
  const read = (delta: Record<string, unknown>) => {
    const r = turnPatches(tl.world, delta as Delta, tracker, ctx, { playerNames: ['Ari'], visibility: ctx.visibility });
    tl.dispatch(r.patches, { source: 'extraction' });
    return r.notes;
  };
  return { tracker, tl, run, ctx, read };
}

const harrowgate = { name: 'Harrowgate', kind: 'settlement', within: null, nameKnown: true, knownAs: '', description: 'A market town.' };

/** Days of a year with real rain or snow (not just drizzle) at the origin. */
function wetDays(world: World): number {
  const t0 = toSeconds({ year: 1247, month: 1, day: 1 });
  let n = 0;
  for (let d = 0; d < 365; d++) {
    for (let h = 0; h < 24; h += 2) {
      const w = weatherAt(world, 0, 0, t0 + d * D + h * H);
      if (w.kind !== 'none' && w.kind !== 'drizzle') {
        n++;
        break;
      }
    }
  }
  return n;
}

describe('weather (W2)', () => {
  it('is the same sky every time for the same world, place and hour', () => {
    const a = createWorld('same');
    const b = createWorld('same');
    const t = a.clock.seconds + 5 * H;
    clearWeatherCache();
    const first = weatherAt(a, 3, -7, t);
    clearWeatherCache();
    expect(weatherAt(b, 3, -7, t)).toEqual(first);
    expect(weatherAt(createWorld('other'), 3, -7, t)).not.toEqual(first);
  });

  it('follows every climate: wet coasts and rainforest, dry desert, snowy north', () => {
    const climate = (c: string) => {
      const w = createWorld(`clim-${c}`);
      w.weather.climate = c;
      return w;
    };
    clearWeatherCache();
    const temperate = wetDays(climate('temperate'));
    const desert = wetDays(climate('desert'));
    const jungle = wetDays(climate('jungle'));
    expect(temperate).toBeGreaterThan(100);
    expect(temperate).toBeLessThan(220);
    expect(desert).toBeLessThan(15);
    expect(jungle).toBeGreaterThan(250);
    // Seasons: a monsoon pours in summer and stays dry in winter.
    const m = climate('monsoon');
    const t0 = toSeconds({ year: 1247, month: 1, day: 1 });
    const rainyIn = (month: number) => {
      let n = 0;
      const start = toSeconds({ year: 1247, month, day: 1 });
      for (let h = 0; h < 30 * 24; h += 3) if (weatherAt(m, 0, 0, start + h * H).precip > 0.1) n++;
      return n;
    };
    expect(rainyIn(7)).toBeGreaterThan(rainyIn(1) * 4);
    // Winter in the subarctic north: deep snow on the ground, real cold.
    const north = climate('subarctic');
    const feb = toSeconds({ year: 1248, month: 2, day: 20, hour: 12 });
    expect(groundAt(north, 0, 0, feb).snowCm).toBeGreaterThan(15);
    expect(weatherAt(north, 0, 0, t0 + 15 * D).tempC).toBeLessThan(-3);
    expect(weatherAt(climate('desert'), 0, 0, toSeconds({ year: 1247, month: 7, day: 10, hour: 15 })).tempC).toBeGreaterThan(30);
  });

  it('fronts move across the map with the prevailing wind, so the west gets the rain first', () => {
    const w = createWorld('fronts');
    clearWeatherCache();
    let earlier = 0;
    let later = 0;
    const t0 = toSeconds({ year: 1247, month: 10, day: 1 });
    for (let day = 0; day < 120; day += 1) {
      const t = t0 + day * D;
      // A front over the west now: is it over the east some hours later?
      const f = frontsNear(w, 0, 0, t).find((x) => x.kind !== 'high' && x.kind !== 'fog' && x.kind !== 'storm');
      if (!f) continue;
      const a = frontAt(f, t);
      const b = frontAt(f, t + 6 * H);
      if (!a || !b) continue;
      if (b.x > a.x) earlier++;
      else later++;
    }
    expect(earlier).toBeGreaterThan(later * 3);
  });

  it('mud follows rain and dries out; magic can clear the sky at a cost that grows with size', () => {
    const w = createWorld('mud');
    clearWeatherCache();
    const t0 = toSeconds({ year: 1247, month: 11, day: 1 });
    let rainy = -1;
    for (let h = 0; h < 60 * 24; h += 3) if (weatherAt(w, 0, 0, t0 + h * H).kind === 'downpour' || weatherAt(w, 0, 0, t0 + h * H).kind === 'rain') {
      rainy = t0 + h * H;
      if (groundAt(w, 0, 0, rainy + 6 * H).mud > 0.25) break;
    }
    expect(rainy).toBeGreaterThan(0);
    expect(groundAt(w, 0, 0, rainy + 6 * H).mud).toBeGreaterThan(0.25);
    // Clear it by magic: the rain stops inside the circle only.
    w.weather.magic.push({ id: 'm1', x: 0, y: 0, radiusKm: 2, kind: 'clear', strength: 1, from: rainy - H, until: rainy + 2 * H, by: 'a hedge witch' });
    clearWeatherCache();
    expect(weatherAt(w, 0, 0, rainy).kind).toBe('none');
    expect(weatherAt(w, 30, 0, rainy).magic).toBeNull();
    const small = weatherMagicCost(0.5, 0.3, 1);
    const big = weatherMagicCost(20, 1, 6);
    expect(small.word).toBe('trivial');
    expect(big.units).toBeGreaterThan(small.units * 100);
  });

  it('forecasts: skill sees further and is right more often; signs show before rain', () => {
    const w = createWorld('forecast');
    clearWeatherCache();
    const t0 = toSeconds({ year: 1247, month: 9, day: 1, hour: 9 });
    let novice = 0;
    let expert = 0;
    let signs = 0;
    let cases = 0;
    for (let k = 0; k < 160; k++) {
      const t = t0 + k * 7 * H;
      const o = outlook(w, 0, 0, t);
      if (o.wetNow || o.changeInH === null || o.changeInH > 10) continue;
      cases++;
      const base = { outdoors: true, daylight: true, aches: false, almanac: false, wise: null };
      if (/rain|snow/.test(forecast(w, 0, 0, t, { ...base, tier: 0 }).lines[0]!)) novice++;
      const e = forecast(w, 0, 0, t, { ...base, tier: 5 });
      if (/rain|snow/.test(e.lines[0]!)) expert++;
      if (e.signs.length > 0) signs++;
    }
    expect(cases).toBeGreaterThan(5);
    expect(expert).toBeGreaterThan(novice);
    expect(expert / cases).toBeGreaterThan(0.6);
    expect(signs).toBeGreaterThan(0);
  });

  it('rain soaks a body outdoors, much less under a cloak, and the narrator hears the weather', () => {
    const t0 = toSeconds({ year: 1247, month: 11, day: 1 });
    const probe = createWorld('soak');
    clearWeatherCache();
    let start = -1;
    for (let h = 0; h < 90 * 24; h++) {
      const w = weatherAt(probe, 0, 0, t0 + h * H);
      if (w.kind === 'rain' && w.precip > 0.3 && w.tempC > 3) {
        start = t0 + h * H;
        break;
      }
    }
    expect(start).toBeGreaterThan(0);
    const soaked = (cloak: boolean) => {
      const s = setup((w) => {
        w.clock.seconds = start - 10 * 60;
        w.body.lastUpdate = w.clock.seconds;
        w.light.eyes.at = w.clock.seconds;
      }, 'soak');
      s.run([
        { type: 'place.upsert', payload: { id: 'p-road', name: 'the road', knownAs: '', nameKnown: true, kind: 'outdoors', parentId: null, description: '', firstVisited: null } },
        { type: 'player.move', payload: { placeId: 'p-road' } },
        ...(cloak ? [{ type: 'item.add', payload: makeItem(s.tl.world, 'i-oilskin', 'oilskin-cloak', { at: 'worn' }) }] : []),
      ]);
      s.run([{ type: 'clock.advance', payload: { seconds: H } }]);
      return s;
    };
    const bare = soaked(false);
    const covered = soaked(true);
    expect(bare.tl.world.body.needs.wet).toBeGreaterThan(20);
    expect(covered.tl.world.body.needs.wet).toBeLessThan(bare.tl.world.body.needs.wet * 0.5);
    const text = stateInWords(bare.tl.world, bare.tracker, bare.ctx);
    expect(text).toMatch(/Weather: .*rain/);
    expect(text).toMatch(/Narrator only, the coming weather/);
  });
});

describe('light (W2)', () => {
  function outdoorsAt(seconds: number, race = 'human', mutate?: (w: World) => void) {
    const s = setup((w) => {
      w.clock.seconds = seconds;
      w.body.lastUpdate = seconds;
      w.body.race = race;
      w.light.eyes = { log: -3, at: seconds };
      mutate?.(w);
    }, 'light');
    s.run([
      { type: 'place.upsert', payload: { id: 'p-moor', name: 'the moor', knownAs: '', nameKnown: true, kind: 'outdoors', parentId: null, description: '', firstVisited: null } },
      { type: 'player.move', payload: { placeId: 'p-moor' } },
    ]);
    return s;
  }

  it('bright at noon; at night the moon phase and night vision decide what you see', () => {
    const noon = toSeconds({ year: 1247, month: 6, day: 10, hour: 12 });
    const s = outdoorsAt(noon);
    expect(['bright', 'blinding']).toContain(lightView(s.tl.world, calendarFor(s.tl.world)).level);
    // Find a new-moon midnight and a full-moon midnight.
    const cal = calendarFor(s.tl.world);
    let newMoon = -1;
    let fullMoon = -1;
    for (let d = 0; d < 60 && (newMoon < 0 || fullMoon < 0); d++) {
      const t = toSeconds({ year: 1247, month: 8, day: 1 }) + d * D;
      const m = moonState(t, cal);
      if (newMoon < 0 && m.phase === 'new') newMoon = t;
      if (fullMoon < 0 && m.phase === 'full') fullMoon = t;
    }
    // The moon is up around midnight when full, never at midnight when new.
    const human = outdoorsAt(newMoon, 'human').tl.world;
    const humanNew = lightView(human, cal);
    expect(['pitch black', 'dark']).toContain(humanNew.level);
    const full = lightView(outdoorsAt(fullMoon, 'human').tl.world, cal);
    expect(full.lux).toBeGreaterThan(humanNew.lux);
    // A goblin sees shapes where a human sees nothing; nobody sees in a sealed cellar.
    const dark = lightView(outdoorsAt(newMoon, 'goblin').tl.world, cal);
    expect(dark.seenLog).toBeGreaterThan(humanNew.seenLog + 1);
    const cellar = outdoorsAt(noon, 'goblin');
    cellar.run([
      { type: 'place.upsert', payload: { id: 'p-cellar', name: 'the cellar', knownAs: '', nameKnown: true, kind: 'room', parentId: null, description: '', firstVisited: null } },
      { type: 'player.move', payload: { placeId: 'p-cellar' } },
      { type: 'light.place', payload: { placeId: 'p-cellar', openings: 'none', fixtures: 'none' } },
    ]);
    expect(lightView(cellar.tl.world, cal).level).toBe('pitch black');
    expect(stateInWords(cellar.tl.world, cellar.tracker, cellar.ctx)).toMatch(/pitch black: nothing can be seen/);
  });

  it('a torch lights the dark, burns down in about 40 minutes, and the eyes adapt', () => {
    const midnight = toSeconds({ year: 1247, month: 8, day: 3, hour: 0, minute: 30 });
    const s = outdoorsAt(midnight, 'human', (w) => {
      w.weather.mode = 'mild';
    });
    const cal = calendarFor(s.tl.world);
    s.run([{ type: 'item.add', payload: makeItem(s.tl.world, 'i-torch', 'torch', { at: 'hand', hand: 'right' }) }, { type: 'light.set', payload: { itemId: 'i-torch', lit: true } }]);
    expect(['dim', 'lit']).toContain(lightView(s.tl.world, cal).level);
    s.run([{ type: 'clock.advance', payload: { seconds: 30 * 60 } }]);
    expect(s.tl.world.light.sources['i-torch']!.lit).toBe(true);
    expect(s.tl.world.light.sources['i-torch']!.fuelMin).toBeLessThan(12);
    s.run([{ type: 'clock.advance', payload: { seconds: 15 * 60 } }]);
    expect(s.tl.world.light.sources['i-torch']!.lit).toBe(false);
    expect(s.tl.world.items['i-torch']!.name).toMatch(/burnt-out/);
    // Relighting a spent torch is refused.
    expect(() => s.run([{ type: 'light.set', payload: { itemId: 'i-torch', lit: true } }])).toThrow(/burnt out/);
    // From a lit room into the dark: the eyes take their time.
    const eyes = s.tl.world.light.eyes.log;
    s.run([{ type: 'clock.advance', payload: { seconds: 40 * 60 } }]);
    expect(s.tl.world.light.eyes.log).toBeLessThan(eyes);
  });
});

describe('travel (W2)', () => {
  function town(mutate?: (w: World) => void) {
    const s = setup((w) => {
      w.weather.mode = 'mild';
      mutate?.(w);
    }, 'travel');
    s.read({ activity: 'talk', minutes: 2, location: harrowgate, present: [] });
    return s;
  }

  it('a told place lands where the teller said, inside a circle of doubt, with the road to it', () => {
    const s = town();
    s.read({
      activity: 'talk',
      minutes: 3,
      geography: [{ place: 'Velmar', kind: 'town', from: null, direction: 'east', km: 40, by: 'road', terrain: 'farmland', walled: true, howKnown: 'told', teller: 'a merchant', crossing: { kind: 'bridge', water: 'the Wend' } }],
    });
    const w = s.tl.world;
    const here = siteOf(w, w.player.placeId)!;
    const vel = Object.values(w.geo.sites).find((x) => w.places[x.placeId]!.name === 'Velmar')!;
    expect(here.known.level).toBe('seen');
    expect(vel.known.level).toBe('told');
    const b = believed(vel);
    expect(Math.round(b.x)).toBe(Math.round(40 / 1.15));
    expect(Math.abs(b.y)).toBeLessThan(0.01);
    expect(b.r).toBeGreaterThan(5);
    const road = Object.values(w.geo.routes)[0]!;
    expect(road).toMatchObject({ kind: 'road', km: 40, crossing: { kind: 'bridge', water: 'the Wend' } });
    expect(stateInWords(w, s.tracker, s.ctx)).toMatch(/knows of: Velmar \(about 35 km east, by hearsay\)/);
  });

  it('walks a 60 km road in beats over two days: realistic speed, dusk stops, gates shut at night, arrival', () => {
    const s = town((w) => {
      w.clock.seconds = toSeconds({ year: 1247, month: 5, day: 14, hour: 13 });
      w.body.lastUpdate = w.clock.seconds;
    });
    s.read({ activity: 'talk', minutes: 3, geography: [{ place: 'Velmar', from: null, direction: 'e', km: 60, by: 'road', walled: true, howKnown: 'told' }] });
    const vel = Object.values(s.tl.world.geo.sites).find((x) => s.tl.world.places[x.placeId]!.name === 'Velmar')!;
    s.read({ activity: 'walk', minutes: 5, travel: { setOff: 'Velmar' } });
    expect(s.tl.world.travel.journey).toMatchObject({ to: vel.placeId, state: 'moving' });
    // One hour on a dry road at a steady pace: about 4 km.
    s.run([{ type: 'travel.walk', payload: { minutes: 60 } }]);
    const v = journeyView(s.tl.world)!;
    expect(s.tl.world.travel.journey!.km).toBeGreaterThan(3.2);
    expect(s.tl.world.travel.journey!.km).toBeLessThan(5.2);
    expect(v.left).toMatch(/km/);
    // Walk on in 2-hour beats; the beat stops at dusk once, then they press on into the night.
    const halts: string[] = [];
    for (let i = 0; i < 30 && s.tl.world.travel.journey; i++) {
      const j = s.tl.world.travel.journey;
      if (j.state !== 'moving') {
        halts.push(j.halt!.kind);
        if (j.halt!.kind === 'gates') {
          // Wait for dawn outside the walls, then go in.
          s.run([{ type: 'travel.state', payload: { state: 'camp' } }, { type: 'clock.advance', payload: { seconds: 8 * H } }]);
          while (sunAltitude(s.tl.world.clock.seconds, 48) < 0) s.run([{ type: 'clock.advance', payload: { seconds: H } }]);
        }
        s.run([{ type: 'travel.state', payload: { state: 'moving' } }]);
        if (j.halt!.kind === 'dusk' || j.halt!.kind === 'exhausted') {
          // Sleep through the night at the roadside.
          s.run([{ type: 'travel.state', payload: { state: 'camp' } }, { type: 'body.activity', payload: { activity: 'sleep' } }, { type: 'body.status', payload: { status: 'asleep', reason: 'sleeping' } }, { type: 'clock.advance', payload: { seconds: 10 * H } }, { type: 'body.status', payload: { status: 'awake', reason: '' } }, { type: 'travel.state', payload: { state: 'moving' } }]);
        }
      }
      s.run([{ type: 'travel.walk', payload: { minutes: 120 } }]);
    }
    expect(halts).toContain('dusk');
    expect(s.tl.world.travel.journey).toBeNull();
    expect(s.tl.world.player.placeId).toBe(vel.placeId);
    expect(s.tl.world.geo.sites[vel.placeId]!.known.level).toBe('seen');
    const days = (s.tl.world.clock.seconds - toSeconds({ year: 1247, month: 5, day: 14, hour: 13 })) / D;
    expect(days).toBeGreaterThan(0.9);
    expect(days).toBeLessThan(3);
  });

  it('an old map promises a bridge that is gone: the beat stops at the water', () => {
    const s = town();
    s.read({ activity: 'talk', minutes: 2, geography: [{ place: 'Fernholt', from: null, direction: 'n', km: 12, by: 'road', howKnown: 'told', crossing: { kind: 'bridge', water: 'the Wend' } }] });
    const route = Object.values(s.tl.world.geo.routes)[0]!;
    // Many old maps: at least one of these worlds loses its bridge.
    s.run([
      { type: 'item.add', payload: makeItem(s.tl.world, 'i-map', 'map', { at: 'hand', hand: 'left' }, { name: 'old map' }) },
      { type: 'geo.route.update', payload: { id: route.id, changes: { crossing: { ...route.crossing!, state: 'gone', since: s.tl.world.clock.seconds - 2 * 365 * D } } } },
    ]);
    const dest = Object.values(s.tl.world.geo.sites).find((x) => s.tl.world.places[x.placeId]!.name === 'Fernholt')!;
    const start = startJourney(s.tl.world, dest.placeId);
    if ('error' in start) throw new Error(start.error);
    s.run(start.patches);
    s.run([{ type: 'travel.walk', payload: { minutes: 240 } }]);
    const j = s.tl.world.travel.journey!;
    expect(j.state).toBe('halted');
    expect(j.halt).toMatchObject({ kind: 'crossing' });
    expect(j.halt!.text).toMatch(/bridge over the Wend is gone/);
    expect(j.km).toBeCloseTo(route.km / 2, 1);
  });

  it('a map item reveals what it shows, a little off, and an old one can be out of date', () => {
    const s = town();
    s.read({
      activity: 'talk',
      minutes: 2,
      geography: [
        { place: 'Velmar', from: null, direction: 'e', km: 40, by: 'road', howKnown: 'map', crossing: { kind: 'bridge', water: 'the Wend' } },
        { place: 'Old Keep', kind: 'ruin', from: null, direction: 'sw', km: 15, howKnown: 'map' },
      ],
    });
    s.run([{ type: 'item.add', payload: makeItem(s.tl.world, 'i-map', 'map', { at: 'hand', hand: 'left' }, { name: 'old map' }) }]);
    s.read({ activity: 'read', minutes: 5, maps: [{ item: 'old map', ageYears: 60, maker: 'a dead cartographer', quality: 'rough' }] });
    const w = s.tl.world;
    expect(w.geo.maps['i-map']).toBeDefined();
    expect(Object.keys(w.geo.maps['i-map']!.sites).length).toBeGreaterThanOrEqual(3);
    for (const site of Object.values(w.geo.sites)) if (site.known.level !== 'seen') expect(site.known.level).toBe('mapped');
  });

  it('getting lost in fog off the road: the truth drifts while the player still believes they are on track', () => {
    // Search worlds until one strays (stable rolls), then check what happens.
    let found = false;
    for (let k = 0; k < 30 && !found; k++) {
      const s = setup((w) => {
        w.weather.mode = 'live';
        w.clock.seconds = toSeconds({ year: 1247, month: 10, day: 20, hour: 20 });
        w.body.lastUpdate = w.clock.seconds;
      }, `lost-${k}`);
      s.read({ activity: 'talk', minutes: 1, location: harrowgate, present: [] });
      s.read({ activity: 'talk', minutes: 1, geography: [{ place: 'Greywater', kind: 'settlement', from: null, direction: 'n', km: 25, by: 'wild', terrain: 'forest', howKnown: 'told' }] });
      const dest = Object.values(s.tl.world.geo.sites).find((x) => s.tl.world.places[x.placeId]!.name === 'Greywater')!;
      const st = startJourney(s.tl.world, dest.placeId);
      if ('error' in st) throw new Error(st.error);
      s.run(st.patches);
      for (let i = 0; i < 12 && s.tl.world.travel.journey; i++) {
        const j = s.tl.world.travel.journey!;
        if (j.state !== 'moving') s.run([{ type: 'travel.state', payload: { state: 'moving' } }]);
        s.run([{ type: 'travel.walk', payload: { minutes: 30 } }]);
        const lost = s.tl.world.travel.journey?.lost;
        if (lost && !lost.noticed) {
          found = true;
          const text = stateInWords(s.tl.world, s.tracker, s.ctx);
          expect(text).toMatch(/Hidden from .*strayed .* off the way and do not know it yet/);
          // The belief keeps walking the way; the truth does not.
          expect(Math.hypot(s.tl.world.geo.belief.x - s.tl.world.geo.pos.x, s.tl.world.geo.belief.y - s.tl.world.geo.pos.y)).toBeGreaterThan(0);
          break;
        }
      }
    }
    expect(found).toBe(true);
  });

  it('beats: 5 minutes when talking in a group, the chosen length otherwise, and "for two hours" when asked', () => {
    const s = town();
    const w = s.tl.world;
    expect(beatMinutes(w, 'We walk on.')).toBe(15);
    expect(beatMinutes({ ...w, scene: { ...w.scene, present: ['n-brenna'] } } as World, '"How far is it?" I ask Brenna.')).toBe(5);
    expect(beatMinutes(w, 'We walk for two hours.')).toBe(120);
    expect(durationIn('we march until dusk', w)).toBeGreaterThan(0);
    expect(beatMinutes({ ...w, travel: { ...w.travel, beat: 60 } } as World, 'Onward.')).toBe(60);
  });

  it('plans the beat before the narrator writes, and a swipe walks the very same road', () => {
    const s = town();
    s.read({ activity: 'talk', minutes: 2, geography: [{ place: 'Velmar', from: null, direction: 'e', km: 40, by: 'road', howKnown: 'told' }] });
    s.read({ activity: 'walk', minutes: 2, travel: { setOff: 'Velmar' } });
    const plan = planTravelTurn(s.tl.world, 'We walk on.', s.tracker.patches)!;
    expect(plan.text).toMatch(/Travel, already decided by the engine/);
    expect(plan.patches).toEqual([{ type: 'travel.walk', payload: { minutes: 15 } }]);
    const a = s.tracker.expandTime(s.tl.world, plan.patches);
    const b = s.tracker.expandTime(s.tl.world, plan.patches);
    expect(b).toEqual(a);
    expect(walkBeat(s.tl.world, 15).walked).toBeGreaterThan(0.8);
    // Saying they stop does not walk.
    expect(planTravelTurn(s.tl.world, 'We stop and rest by the road.', s.tracker.patches)).toBeNull();
  });
});

describe('the v6 to v7 migration', () => {
  it('adds weather, light, the map and travel with a climate for the latitude', () => {
    const w = createWorld('mig') as unknown as Record<string, unknown>;
    const { weather: _w, light: _l, geo: _g, travel: _t, ...old } = w;
    const v6 = { ...old, schemaVersion: 6, settings: { calendarId: 'fantasy', latitude: 30 } };
    const { world, migrated } = migrateWorld(v6);
    expect(migrated).toBe(true);
    expect(world.schemaVersion).toBe(WORLD_SCHEMA_VERSION);
    expect(world.weather.climate).toBe('desert');
    expect(world.travel.journey).toBeNull();
    expect(world.geo.sites).toEqual({});
  });
});
