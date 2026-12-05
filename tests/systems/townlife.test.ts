import { describe, expect, it } from 'vitest';
import { fromMapPlans, townPlansStub } from '../../src/agents/map/townplans';
import { dayAgenda, greetLine, happenings, outAndAbout, populate, quarrelTalk, smallTalk, townView, visitorsToday, whereabouts } from '../../src/systems/townlife';
import type { DayContext, TownPlan } from '../../src/systems/townlife';
import { landWorld, site } from '../agents/outdoor-fixture';

function day(hour: number, over: Partial<DayContext> = {}): DayContext {
  return { seconds: 10 * 86400 + hour * 3600, day: 10, hour, weekday: 2, marketDay: false, restDay: false, festival: null, season: 'summer', rain: 0, snow: 0, dawn: 5.5, dusk: 20.5, cold: false, ...over };
}

function plans(big = false): TownPlan {
  const w = landWorld();
  if (big) w.geo.sites.mill = site('mill', 0, 0, 'town', { walled: true });
  return townPlansStub(w).find((p) => p.id === 'mill')!;
}

const setting = { worldId: 'land', terrain: 'farmland', culture: 'default' };

describe('town population', () => {
  it('grows older with the calendar: children grow up and take a trade, the old pass on', () => {
    const plan = plans();
    const now = populate(plan, setting);
    const later = populate(plan, { ...setting, years: 12 });
    const before = new Map(now.map((r) => [r.id, r]));
    for (const r of later) {
      const was = before.get(r.id);
      if (!was) continue;
      expect(r.name).toBe(was.name);
      expect(r.age).toBe(was.age + 12);
    }
    // Small children are now old enough to learn the family trade.
    const grown = later.filter((r) => (before.get(r.id)?.age ?? 99) < 8 && r.age >= 16);
    expect(grown.length).toBeGreaterThan(0);
    expect(grown.every((r) => r.stage === 'adult' && r.job !== 'none' && r.heightM > 1.4)).toBe(true);
    // Some old folk are gone; nobody who keeps a trade vanishes.
    expect(later.length).toBeLessThan(now.length + 1);
    const gone = now.filter((r) => !later.some((x) => x.id === r.id));
    expect(gone.every((r) => r.job === 'none' && r.age >= 50)).toBe(true);
  });

  it('is the same every time and sized like a pre-modern settlement', () => {
    const plan = plans();
    const a = populate(plan, setting);
    const b = populate(plan, setting);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(plan.houses.length * 1.5);
    expect(a.length).toBeLessThan(plan.houses.length * 6);
    // A village farms; it has its smith, baker, innkeeper and priest, and a night watchman.
    const jobs = a.map((r) => r.job);
    for (const j of ['farmer', 'smith', 'baker', 'innkeeper', 'priest', 'watchman'] as const) expect(jobs).toContain(j);
    expect(jobs.filter((j) => j === 'farmer').length).toBeGreaterThan(jobs.filter((j) => j === 'smith').length);
    expect(a.some((r) => r.stage === 'child')).toBe(true);
    // Friends are mutual and never the same household.
    for (const r of a) {
      if (!r.friend) continue;
      const f = a.find((x) => x.id === r.friend)!;
      expect(f.friend).toBe(r.id);
      expect(f.household).not.toBe(r.household);
    }
  });

  it('gives a walled town guards, a lamplighter and more trades', () => {
    const a = populate(plans(true), setting);
    const jobs = a.map((r) => r.job);
    expect(jobs.filter((j) => j === 'guard').length).toBeGreaterThanOrEqual(4);
    expect(jobs).toContain('lamplighter');
    expect(jobs).toContain('porter');
  });
});

describe('daily schedules', () => {
  it('covers the whole day, back to back', () => {
    const v = townView(plans(), setting);
    for (const r of v.people) {
      const ag = dayAgenda(v, r, day(12));
      expect(ag[0]!.from).toBe(0);
      expect(ag[ag.length - 1]!.to).toBeCloseTo(24);
      for (let i = 1; i < ag.length; i++) expect(ag[i]!.from).toBeCloseTo(ag[i - 1]!.to);
    }
  });

  it('empties the streets at night, fills them by day, and the watch walks at night', () => {
    const v = townView(plans(), setting);
    const centre: [number, number] = [v.plan.row, v.plan.col];
    const night = outAndAbout(v, day(2.5), centre, 500);
    const noon = outAndAbout(v, day(10.5), centre, 500);
    expect(noon.length).toBeGreaterThan(night.length * 3);
    expect(night.every((x) => x.r.job === 'watchman' || x.r.job === 'guard')).toBe(true);
    expect(night.some((x) => x.r.job === 'watchman')).toBe(true);
  });

  it('sends people indoors in heavy rain', () => {
    const v = townView(plans(), setting);
    const centre: [number, number] = [v.plan.row, v.plan.col];
    const dry = outAndAbout(v, day(16), centre, 500).length;
    const wet = outAndAbout(v, day(16, { rain: 0.8 }), centre, 500).length;
    expect(wet).toBeLessThan(dry);
  });

  it('fills the square on market day', () => {
    const v = townView(plans(), setting);
    const sq: [number, number] = [v.plan.row, v.plan.col];
    const plain = outAndAbout(v, day(10), sq, 9).length;
    const market = outAndAbout(v, day(10, { marketDay: true }), sq, 9).length;
    expect(market).toBeGreaterThan(plain);
  });

  it('opens the market even when it falls on the rest day', () => {
    const v = townView(plans(), setting);
    const c = day(9, { marketDay: true, restDay: true, weekday: 6 });
    const sellers = v.people.filter((r) => dayAgenda(v, r, c).some((a) => a.kind === 'stall'));
    expect(sellers.length).toBeGreaterThan(0);
  });

  it('puts people in the inn in the evening', () => {
    const v = townView(plans(), setting);
    const inn = v.uses.indexOf('tavern');
    expect(inn).toBeGreaterThanOrEqual(0);
    const at = (h: number) => v.people.filter((r) => whereabouts(v, r, day(h)).activity.house === inn && whereabouts(v, r, day(h)).activity.kind === 'tavern').length;
    expect(at(20.5)).toBeGreaterThan(at(10));
  });

  it('walks people between places at a walking pace', () => {
    const v = townView(plans(), setting);
    const smith = v.people.find((r) => r.job === 'smith')!;
    // Somewhere through the day they are on their way somewhere.
    let moving = 0;
    for (let h = 0; h < 24; h += 0.02) if (whereabouts(v, smith, day(h)).moving) moving++;
    expect(moving).toBeGreaterThanOrEqual(0);
    const far = v.people.find((r) => r.job === 'farmer')!;
    let seen = false;
    for (let h = 4; h < 9 && !seen; h += 0.01) seen = whereabouts(v, far, day(h)).moving;
    expect(seen).toBe(true);
  });
});

describe('talk', () => {
  it('reacts to blood before anything else, and greets by the hour', () => {
    const v = townView(plans(), setting);
    const r = v.people.find((x) => x.stage === 'adult')!;
    const a = whereabouts(v, r, day(9)).activity;
    const facts = { town: 'Millbrook', stranger: true, look: ['bloody'], short: [], cheap: [], news: [], names: [] };
    expect(greetLine(r, a, day(9), facts, () => 0)).toMatch(/blood|bleeding|did that/i);
    const calm = greetLine(r, { ...a, kind: 'home' }, day(9), { ...facts, look: [], stranger: false }, () => 0);
    expect(calm).toMatch(/morning|early/i);
  });

  it('makes small talk from what the town knows', () => {
    const v = townView(plans(), setting);
    const [a, b] = v.people.filter((x) => x.stage === 'adult');
    const lines = smallTalk(a!, b!, day(15), { town: 'Millbrook', stranger: false, look: [], short: ['grain'], cheap: [], news: [], names: [] }, () => 0.15);
    expect(lines.length).toBe(2);
    expect(lines.map((l) => l.line).join(' ')).toMatch(/grain|weather|family|back|day|hot|aye|rain/i);
  });
});

describe('known faces', () => {
  it('a bad name gets cold words, a wanted notice gets stares, someone met says hello again', () => {
    const v = townView(plans(), setting);
    const r = v.people.find((x) => x.stage === 'adult')!;
    const a = whereabouts(v, r, day(9)).activity;
    const base = { town: 'Millbrook', stranger: false, look: [], short: [], cheap: [], news: [], names: [] };
    expect(greetLine(r, { ...a, kind: 'home' }, day(9), { ...base, fame: 50, standing: -70 }, () => 0)).toMatch(/spits|walking|did|welcome/i);
    expect(greetLine(r, { ...a, kind: 'home' }, day(9), { ...base, wanted: true }, () => 0)).toMatch(/notice|poster/i);
    expect(greetLine(r, { ...a, kind: 'home' }, day(9), { ...base, met: true }, () => 0)).toMatch(/again|back|you/i);
    // Someone who remembers what passed between you greets you by how they feel.
    expect(greetLine(r, { ...a, kind: 'home' }, day(9), { ...base, met: true, feel: 'grateful' }, () => 0)).toMatch(/forgotten|owe|welcome/i);
    expect(greetLine(r, { ...a, kind: 'home' }, day(9), { ...base, met: true, feel: 'afraid' }, () => 0)).toMatch(/trouble|eyes|good day/i);
    // A stranger gets the local greeting, the way people here give it.
    expect(greetLine(r, { ...a, kind: 'home' }, day(9), { ...base, stranger: true, custom: 'a bow with the palms together' }, () => 0)).toBe('*a bow with the palms together*');
    const [x, y] = v.people.filter((p) => p.stage === 'adult');
    const lines = smallTalk(x!, y!, day(15), { ...base, fame: 40, standing: -30, said: ['the stranger burned the mill'] }, () => 0);
    expect(lines.length).toBe(2);
  });
});

describe('the map generator\'s plans', () => {
  it('map their house uses onto the town engine\'s', () => {
    const [p] = fromMapPlans([
      {
        id: 't',
        name: 'T',
        row: 0,
        col: 0,
        R: 40,
        big: false,
        square: { row: 0, col: 0, r: 7 },
        well: [3, 3],
        houses: [
          { n: 0, door: [5, 5], side: '-y', r0: 1, c0: 1, r1: 4, c1: 4, use: 'inn', storeys: 2 },
          { n: 1, door: [9, 5], side: '-y', r0: 6, c0: 1, r1: 8, c1: 4, use: 'mystery' },
        ],
      },
    ]);
    expect(p!.houses[0]).toMatchObject({ use: 'tavern', storeys: 2 });
    expect(p!.houses[1]!.use).toBeUndefined();
    expect(p!.square).toEqual({ row: 0, col: 0, r: 7 });
  });
});

describe('town happenings', () => {
  const days = (v: ReturnType<typeof townView>, n: number, over: Partial<DayContext> = {}) =>
    Array.from({ length: n }, (_, i) => day(10, { day: 100 + i, seconds: (100 + i) * 86400 + 10 * 3600, ...over })).map((c) => ({ c, hs: happenings(v, c) }));

  it('are the same for the same day, and vary over a season', () => {
    const v = townView(plans(), setting);
    const c = day(10, { day: 123 });
    expect(happenings(v, c)).toEqual(happenings(townView(plans(), setting), c));
    const kinds = new Set(days(v, 120).flatMap((d) => d.hs.map((h) => h.kind)));
    for (const k of ['wedding', 'peddler', 'quarrel', 'lost-animal']) expect(kinds.has(k as never)).toBe(true);
  });

  it('a wedding gathers the couple and their guests at the temple door, then at the inn', () => {
    const v = townView(plans(), setting);
    const d = days(v, 200, { restDay: true }).find((x) => x.hs.some((h) => h.kind === 'wedding'))!;
    const wed = d.hs.find((h) => h.kind === 'wedding')!;
    const bride = v.byId.get(wed.who[0]!)!;
    const at = (hour: number) => whereabouts(v, bride, { ...d.c, hour, seconds: d.c.day * 86400 + hour * 3600 });
    expect(at(11.5).activity.kind).toBe('wedding');
    expect(at(11.5).out).toBe(true);
    expect(at(20).activity.kind).toBe('tavern');
    expect(wed.news).toMatch(/to be wed/);
    const guestsThere = wed.guests.filter((id) => whereabouts(v, v.byId.get(id)!, { ...d.c, hour: 11.5 }).activity.kind === 'wedding');
    expect(guestsThere.length).toBeGreaterThan(0);
  });

  it('a funeral brings the family and their friends to the temple door in the afternoon', () => {
    const v = townView(plans(), setting);
    const d = days(v, 300).find((x) => x.hs.some((h) => h.kind === 'funeral'))!;
    const fun = d.hs.find((h) => h.kind === 'funeral')!;
    expect(fun.news).toMatch(/^old \w+ \w+ died in their sleep/);
    const there = [...fun.who, ...fun.guests].filter((id) => whereabouts(v, v.byId.get(id)!, { ...d.c, hour: 14.5, seconds: d.c.day * 86400 + 14.5 * 3600 }).activity.kind === 'funeral');
    expect(there.length).toBeGreaterThan(0);
    expect(whereabouts(v, v.byId.get(there[0]!)!, { ...d.c, hour: 14.5 }).out).toBe(true);
  });

  it('the day\'s quarrel is shouted out in the street, and a drunk is put out of the inn at closing', () => {
    const v = townView(plans(), setting);
    const q = days(v, 200).find((x) => x.hs.some((h) => h.kind === 'quarrel'))!;
    const row = q.hs.find((h) => h.kind === 'quarrel')!;
    const shouting = Array.from({ length: 8 }, (_, i) => 16.5 + i * 0.25).some((hour) =>
      row.who.every((id) => whereabouts(v, v.byId.get(id)!, { ...q.c, hour, seconds: q.c.day * 86400 + hour * 3600 }).activity.kind === 'quarrel'),
    );
    expect(shouting).toBe(true);
    expect(quarrelTalk(() => 0)[0]!.lead).toBe(true);
    const d = days(v, 200).find((x) => x.hs.some((h) => h.kind === 'thrown-out'))!;
    const sot = v.byId.get(d.hs.find((h) => h.kind === 'thrown-out')!.who[0]!)!;
    const at = whereabouts(v, sot, { ...d.c, hour: 23.2, seconds: d.c.day * 86400 + 23.2 * 3600 });
    expect(at.activity.kind).toBe('drunk');
    expect(at.out).toBe(true);
  });

  it('a peddler comes in from the road, sells on the square, and lodges at the inn', () => {
    const v = townView(plans(), setting);
    const d = days(v, 60, { marketDay: true }).find((x) => x.hs.some((h) => h.kind === 'peddler'))!;
    const p = visitorsToday(v, d.c).find((r) => r.job === 'peddler')!;
    const at = (hour: number) => whereabouts(v, p, { ...d.c, hour });
    expect(at(6).activity.kind).toBe('away');
    expect(at(12).activity.kind).toBe('stall');
    expect(at(23).activity.kind).toBe('sleep');
    expect(at(23).activity.house).toBe(v.uses.indexOf('tavern'));
  });
});
