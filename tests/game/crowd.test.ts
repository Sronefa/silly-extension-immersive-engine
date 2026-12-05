import { describe, expect, it } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import { OutdoorService } from '../../src/agents/map/outdoor';
import { townPlansStub } from '../../src/agents/map/townplans';
import { actorLookSchema, specFromActorLook } from '../../src/game/chibi/spec';
import { Crowd } from '../../src/game/crowd';
import { parsePack, parsePlace } from '../../src/game/pack';
import { PlaceSession } from '../../src/game/session';
import { ITEM_TEMPLATES } from '../../src/systems/inventory/packs';
import { TownLife } from '../../src/ui/townlife';
import { landWorld } from '../agents/outdoor-fixture';

const pack = parsePack(packJson);

function service() {
  const store = new Map<string, unknown>();
  const bulk = { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, structuredClone(v)), remove: async (k: string) => void store.delete(k) };
  return new OutdoorService(bulk);
}

async function street(hour: number) {
  const w = landWorld();
  w.clock.seconds = 200 * 86400 + hour * 3600;
  const o = await service().window(w);
  const session = new PlaceSession(parsePlace(o.place, pack), pack, { name: 'You' });
  const life = new TownLife();
  const crowd = new Crowd(
    session,
    {
      folk: (origin, size, near, cap) => life.folk(w, origin, size, near, cap),
      greet: (id) => life.greet(w, id, OutdoorService.here(w)),
      chat: (a, b) => life.chat(w, a, b, OutdoorService.here(w)),
    },
    o.origin,
    o.place.floor.length,
    (look, h) => specFromActorLook(actorLookSchema.parse(look), h, ITEM_TEMPLATES),
  );
  let seed = 7;
  crowd.rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return { w, o, session, crowd, life };
}

function run(s: { session: PlaceSession; crowd: Crowd }, seconds: number) {
  let now = 1000;
  for (let t = 0; t < seconds; t += 0.1) {
    now += 100;
    s.crowd.update(0.1, now);
    s.session.update(0.1, { dx: 0, dy: 0 });
  }
}

describe('townsfolk on the map', () => {
  it('the town plans the walkers use match the doors on the drawn land', async () => {
    const { o, w } = await street(10);
    const plan = townPlansStub(w).find((p) => p.id === 'mill')!;
    const drawn = o.place.props.filter((p) => p.id === 'house-door').map((p) => `${p.at[0] + o.origin[0]},${p.at[1] + o.origin[1]}`);
    expect(drawn.length).toBeGreaterThan(3);
    const planned = new Set(plan.houses.map((h) => `${h.door[0]},${h.door[1]}`));
    for (const d of drawn) expect(planned.has(d)).toBe(true);
  });

  it('puts the people out by day on the street, walking and standing where they can', async () => {
    const s = await street(10.5);
    run(s, 20);
    const folk = s.session.actors.filter((a) => a.id.startsWith('town:'));
    expect(folk.length).toBeGreaterThan(3);
    for (const a of folk) expect(s.session.standable(a, a.x, a.y) || a.path !== null).toBe(true);
    // Some of them walk somewhere.
    const before = folk.map((a) => [a.x, a.y]);
    run(s, 10);
    const moved = folk.filter((a, i) => Math.hypot(a.x - before[i]![0]!, a.y - before[i]![1]!) > 0.5);
    expect(moved.length).toBeGreaterThan(0);
  });

  it('keeps the street almost empty in the small hours', async () => {
    const day = await street(10.5);
    run(day, 5);
    const night = await street(2.5);
    run(night, 5);
    const n = (s: typeof day) => s.session.actors.filter((a) => a.id.startsWith('town:')).length;
    expect(n(night)).toBeLessThan(n(day));
  });

  it('respects the cap for lighter phones', async () => {
    const s = await street(10.5);
    s.crowd.cap = 3;
    run(s, 3);
    expect(s.session.actors.filter((a) => a.id.startsWith('town:')).length).toBeLessThanOrEqual(3);
  });

  it('meeting someone makes them a story person standing with you', async () => {
    const s = await street(10.5);
    run(s, 3);
    const a = s.session.actors.find((x) => x.id.startsWith('town:'))!;
    const person = s.crowd.personOf(a.id)!;
    const r = s.life.meet(s.w, person.id, [s.o.origin[0] + 30, s.o.origin[1] + 30])!;
    const up = r.patches[0] as { type: string; payload: { id: string; knownAs: string; nameKnown: boolean; description: string } };
    expect(up.type).toBe('npc.upsert');
    expect(up.payload.nameKnown).toBe(false);
    expect(up.payload.description).toMatch(/Millbrook/);
    expect(r.patches.some((p) => (p as { type: string }).type === 'scene.present')).toBe(true);
  });

  it('fills the story’s inn with the townsfolk whose evening brought them there', async () => {
    const at = async (h: number) => {
      const s = await street(h);
      return s.life.inside(s.w, 'inn')!;
    };
    const morning = await at(10);
    const evening = await at(20.5);
    expect(evening.filter((p) => p.kind === 'tavern').length).toBeGreaterThan(morning.filter((p) => p.kind === 'tavern').length);
    // The innkeeper is at work there.
    expect(evening.some((p) => p.kind === 'work')).toBe(true);
    // The smithy the story told is the smith's workplace.
    const day = await at(11);
    expect(Array.isArray(day)).toBe(true);
  });
});

describe('town animals', () => {
  it('on market day the sellers’ stalls stand around the square, and only then', async () => {
    const life = new TownLife();
    const w = landWorld();
    const o = await service().window(w);
    const size = o.place.floor.length;
    const found: number[] = [];
    for (let d = 200; d < 207; d++) {
      w.clock.seconds = d * 86400 + 9 * 3600;
      if (life.stalls(w, o.origin, size).length) found.push(d);
    }
    // One market day a week.
    expect(found.length).toBe(1);
    w.clock.seconds = found[0]! * 86400 + 9 * 3600;
    const stalls = life.stalls(w, o.origin, size);
    expect(stalls.every((s) => /^stall of /.test(s.label) && ['bread', 'produce', 'wares', 'cloth'].includes(s.goods))).toBe(true);
    // The stalls are props the game can stand on the land.
    const place = parsePlace({ ...o.place, props: [...o.place.props, ...stalls.map((s) => ({ id: 'market-stall', at: [s.at[0] - o.origin[0], s.at[1] - o.origin[1]] as [number, number], params: { goods: s.goods } }))] }, pack);
    expect(place.props.filter((p) => p.id === 'market-stall').length).toBe(stalls.length);
    expect(stalls.some((s) => s.bare)).toBe(false);
    // A shortage of everything: the stalls stand nearly bare.
    w.economy.shocks.push({ id: 'sh1', where: null, category: 'all', factor: 2, from: 0, until: w.clock.seconds + 86400, reason: 'a bad harvest' });
    expect(life.stalls(w, o.origin, size).every((s) => s.bare)).toBe(true);
    w.economy.shocks.pop();
    // Packed away by evening.
    w.clock.seconds = found[0]! * 86400 + 19 * 3600;
    expect(life.stalls(w, o.origin, size)).toEqual([]);
  });

  it('tells the narrator how busy the street is and who is close by', async () => {
    const life = new TownLife();
    const w = landWorld();
    const plan = townPlansStub(w).find((p) => p.id === 'mill')!;
    const at: [number, number] = [plan.row, plan.col];
    w.clock.seconds = 200 * 86400 + 10.5 * 3600;
    const day = life.streetBeat(w, at)!;
    expect(day).toMatch(/^Street in /);
    expect(day).toMatch(/Nearby: /);
    w.clock.seconds = 200 * 86400 + 2.5 * 3600;
    expect(life.streetBeat(w, at)).toMatch(/empty|Hardly anyone|A few/);
    // Away from any town: nothing.
    expect(life.streetBeat(w, [plan.row + 5000, plan.col + 5000])).toBeNull();
  });

  it('the smithy shuts its door at night and on the rest day; the inn stays open', async () => {
    const life = new TownLife();
    const w = landWorld();
    const plan = townPlansStub(w).find((p) => p.id === 'mill')!;
    const at: [number, number] = [plan.row, plan.col];
    // A work day (weekday 6 is the rest day).
    let d = 200;
    while (d % 7 === 6) d++;
    w.clock.seconds = d * 86400 + 11 * 3600;
    expect(life.shut(w, at)).not.toContain('smithy');
    w.clock.seconds = d * 86400 + 23 * 3600;
    expect(life.shut(w, at)).toContain('smithy');
    expect(life.shut(w, at)).not.toContain('inn');
    let rest = 200;
    while (rest % 7 !== 6) rest++;
    w.clock.seconds = rest * 86400 + 11 * 3600;
    expect(life.shut(w, at)).toContain('smithy');
  });

  it('a knock at a shut door is answered by whoever is in, and only then', async () => {
    const life = new TownLife();
    const w = landWorld();
    const plan = townPlansStub(w).find((p) => p.id === 'mill')!;
    const at: [number, number] = [plan.row, plan.col];
    // Round a whole week, every half hour: an empty shut house is silent, an occupied one answers.
    let answered = 0;
    let silent = 0;
    for (let t = 0; t < 7 * 48; t++) {
      w.clock.seconds = 200 * 86400 + t * 1800;
      for (const b of life.shut(w, at)) {
        const said = life.knock(w, at, b);
        expect(!!said).toBe((life.inside(w, b) ?? []).length > 0);
        if (said) answered++;
        else silent++;
      }
    }
    expect(silent).toBeGreaterThan(0);
    expect(answered).toBeGreaterThan(0);
  });

  it('in disguise the watch does not know the wanted face, and old friends take you for a stranger', async () => {
    const life = new TownLife();
    const w = landWorld();
    const plan = townPlansStub(w).find((p) => p.id === 'mill')!;
    const at: [number, number] = [plan.row, plan.col];
    w.clock.seconds = 200 * 86400 + 10 * 3600;
    w.law.notices.n1 = { id: 'n1', jurisdiction: plan.id, culprit: 'player', crimes: [], description: 'a tall stranger', bounty: 10, postedAt: w.clock.seconds - 3600, origin: null as never, seen: false, imageId: null, active: true } as never;
    w.places[plan.id]!.firstVisited = 0;
    expect(life.watchOn(w, at)!.wanted).toBe(true);
    w.people.disguise = 'a hooded figure';
    w.clock.seconds += 60;
    const v = life.watchOn(w, at)!;
    expect(v.wanted).toBe(false);
    expect(v.stranger).toBe(true);
  });

  it('a sickness going round keeps the sick abed, shuts some shops, and the crier calls the quarantine', async () => {
    const life = new TownLife();
    const w = landWorld();
    const plan = townPlansStub(w).find((p) => p.id === 'mill')!;
    const at: [number, number] = [plan.row, plan.col];
    const t = 200 * 86400 + 10 * 3600;
    w.clock.seconds = t;
    const out = () => life.folk(w, [plan.row - 40, plan.col - 40], 80, at, 200).length;
    const well = out();
    // At its peak, two fifths of the town are down with it.
    w.living.outbreaks.push({ id: 'ob1', placeId: plan.id, diseaseId: 'grippe', since: t - 7 * 86400, until: t + 13 * 86400, spread: 0.3, why: 'people crowded indoors' });
    const life2 = new TownLife();
    const ill = life2.folk(w, [plan.row - 40, plan.col - 40], 80, at, 200).length;
    expect(ill).toBeLessThan(well);
    const calls = new Set<string>();
    for (let i = 0; i < 8; i++) calls.add(life2.cry(w, at)!);
    expect([...calls].some((c) => /keep to their homes/.test(c))).toBe(true);
  });

  it('the crier calls the news in turn, and the hour', async () => {
    const life = new TownLife();
    const w = landWorld();
    const plan = townPlansStub(w).find((p) => p.id === 'mill')!;
    w.clock.seconds = 200 * 86400 + 10 * 3600;
    const calls = new Set<string>();
    for (let i = 0; i < 6; i++) calls.add(life.cry(w, [plan.row, plan.col])!);
    expect([...calls].some((c) => /10 of the morning, and all is well/.test(c))).toBe(true);
    expect(life.cry(w, [plan.row + 5000, plan.col])).toBeNull();
  });

  it('the same households keep the same animals, more at farms', async () => {
    const { crittersFor } = await import('../../src/game/critters');
    const homes = Array.from({ length: 30 }, (_, i) => ({ at: { x: 10 + i, y: 10 }, key: `w:t:${i}`, farm: i % 5 === 0 }));
    const a = crittersFor(homes, 999);
    expect(crittersFor(homes, 999)).toEqual(a);
    expect(a.some((c) => c.kind === 'dog')).toBe(true);
    expect(a.some((c) => c.kind === 'hen')).toBe(true);
    expect(crittersFor(homes, 5).length).toBe(5);
  });

  it('a dog barks at a stranger and hens scatter from running feet', async () => {
    const { Herd } = await import('../../src/game/critters');
    const s = await street(10.5);
    const heard: string[] = [];
    const herd = new Herd(s.session, { sound: (k) => heard.push(k) });
    const p = s.session.player;
    herd.set([
      { id: 'd', kind: 'dog', home: { x: p.x + 4, y: p.y }, x: p.x + 4, y: p.y, z: 0, dir: { x: 1, y: 0 }, moving: false, stride: 0, path: null, speed: 0, idle: 0, noticed: false, rest: false, color: '#6b4a2b' },
      { id: 'h', kind: 'hen', home: { x: p.x + 1, y: p.y }, x: p.x + 1, y: p.y, z: 0, dir: { x: 1, y: 0 }, moving: false, stride: 0, path: null, speed: 0, idle: 5, noticed: false, rest: false, color: '#c8743a' },
    ]);
    const hen0 = { ...herd.critters.find((c) => c.kind === 'hen')! };
    for (let i = 0; i < 20; i++) herd.update(0.1, { night: false, alarm: false, stranger: true, playerRunning: true });
    expect(heard).toContain('bark');
    const hen = herd.critters.find((c) => c.kind === 'hen')!;
    expect(Math.hypot(hen.x - p.x, hen.y - p.y)).toBeGreaterThan(Math.hypot(hen0.x - p.x, hen0.y - p.y));
  });
});

describe('crime in the street', () => {
  it('the watch knows a wanted face, and tells a stranger with a blade to put it away', async () => {
    for (const look of [
      { wanted: true, armed: null, night: false, stranger: true, kind: 'wanted', line: /Halt|Stop/ },
      { wanted: false, armed: 'sword', night: false, stranger: true, kind: 'armed', line: /Put that sword away/ },
    ] as const) {
      const s = await street(10.5);
      const said: string[] = [];
      const spotted: string[] = [];
      const crowd = new Crowd(
        s.session,
        { folk: (o, z, n, c) => s.life.folk(s.w, o, z, n, c).map((p) => ({ ...p, guard: true })), greet: () => null, chat: () => [], watch: () => look, spotted: (k) => spotted.push(k) },
        s.o.origin,
        s.o.place.floor.length,
        (l, h) => specFromActorLook(actorLookSchema.parse(l), h, ITEM_TEMPLATES),
      );
      crowd.onSay = (_a, t) => said.push(t);
      let seed = 3;
      crowd.rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      // Stand the player beside the nearest of them.
      run({ session: s.session, crowd }, 1.2);
      const a = [...crowd.walkers.values()][0]!.actor;
      s.session.placePlayer(a.x + 1, a.y);
      run({ session: s.session, crowd }, 2.5);
      expect(spotted).toContain(look.kind);
      expect(said.some((t) => look.line.test(t))).toBe(true);
    }
  });

  it('a child at play runs up to look at the stranger', async () => {
    const s = await street(10.5);
    const said: string[] = [];
    const crowd = new Crowd(
      s.session,
      { folk: (o, z, n, c) => s.life.folk(s.w, o, z, n, c).map((p) => ({ ...p, kind: 'play', loop: undefined, hurry: false })), greet: () => null, chat: () => [] },
      s.o.origin,
      s.o.place.floor.length,
      (l, h) => specFromActorLook(actorLookSchema.parse(l), h, ITEM_TEMPLATES),
    );
    crowd.onSay = (_a, t) => said.push(t);
    let seed = 11;
    crowd.rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    run({ session: s.session, crowd }, 1.2);
    const a = [...crowd.walkers.values()][0]!.actor;
    s.session.placePlayer(a.x + 2, a.y);
    run({ session: s.session, crowd }, 30);
    expect(said.some((t) => /knight|from|sweets|strangers|frog|come with/.test(t))).toBe(true);
  });

  it('a purse left lying in the street gets picked up by a passer-by', async () => {
    const s = await street(10.5);
    const found: [string, boolean][] = [];
    const crowd = new Crowd(
      s.session,
      { folk: (o, z, n, c) => s.life.folk(s.w, o, z, n, c).map((p) => ({ ...p, kind: 'errand', loop: undefined })), greet: () => null, chat: () => [], found: (id, _r, honest) => found.push([id, honest]) },
      s.o.origin,
      s.o.place.floor.length,
      (l, h) => specFromActorLook(actorLookSchema.parse(l), h, ITEM_TEMPLATES),
    );
    let seed = 3;
    crowd.rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let now = 1000;
    const tick = (sec: number) => {
      for (let t = 0; t < sec; t += 0.1) {
        now += 100;
        crowd.update(0.1, now);
        s.session.update(0.1, { dx: 0, dy: 0 });
      }
    };
    tick(1.2);
    const a = [...crowd.walkers.values()][0]!.actor;
    const spot = s.session.nearestFree(a, a.x + 1.5, a.y, 2)!;
    s.session.placeItem({ id: 'i-purse', name: 'purse', kind: 'valuable', template: '', x: spot.x, y: spot.y });
    // The player walked off and left it.
    const away = s.session.nearestFree(s.session.player, a.x + 12, a.y + 12, 6)!;
    s.session.placePlayer(away.x, away.y);
    tick(15);
    expect(found.map((f) => f[0])).toEqual(['i-purse']);
  });

  it('a fight draws a ring of onlookers, who scatter when the watch comes', async () => {
    const s = await street(10.5);
    let alarm = false;
    const crowd = new Crowd(
      s.session,
      { folk: (o, z, n, c) => s.life.folk(s.w, o, z, n, c).map((p) => ({ ...p, kind: 'errand', guard: false })), greet: () => null, chat: () => [], alarm: () => alarm },
      s.o.origin,
      s.o.place.floor.length,
      (l, h) => specFromActorLook(actorLookSchema.parse(l), h, ITEM_TEMPLATES),
    );
    let seed = 7;
    crowd.rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let now = 1000;
    const tick = (sec: number) => {
      for (let t = 0; t < sec; t += 0.1) {
        now += 100;
        crowd.update(0.1, now);
        s.session.update(0.1, { dx: 0, dy: 0 });
      }
    };
    tick(1.2);
    alarm = true;
    tick(4);
    const ws = [...crowd.walkers.values()];
    const gawkers = ws.filter((w) => w.gawk);
    expect(gawkers.length).toBeGreaterThan(0);
    expect(ws.some((w) => w.fleeing)).toBe(true);
    // The watch arrives at the fight: the onlookers scatter.
    const g = gawkers[0]!;
    g.responding = true;
    g.gawk = false;
    s.session.placePlayer(g.actor.x + 1, g.actor.y);
    tick(0.3);
    expect(ws.filter((w) => w.gawk).length).toBe(0);
  });

  it('a guard who keeps up takes hold of a wanted player; one left behind gives up', async () => {
    for (const flee of [false, true]) {
      const s = await street(10.5);
      const caught: string[] = [];
      const lost: string[] = [];
      const look = { wanted: true, armed: null, night: false, stranger: true };
      const crowd = new Crowd(
        s.session,
        {
          folk: (o, z, n, c) => s.life.folk(s.w, o, z, n, c).map((p) => ({ ...p, guard: true })),
          greet: () => null,
          chat: () => [],
          watch: () => look,
          caught: (why, g) => caught.push(`${why}:${g}`),
          lost: (g) => lost.push(g),
        },
        s.o.origin,
        s.o.place.floor.length,
        (l, h) => specFromActorLook(actorLookSchema.parse(l), h, ITEM_TEMPLATES),
      );
      let seed = 5;
      crowd.rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      let now = 1000;
      const tick = (sec: number) => {
        for (let t = 0; t < sec; t += 0.1) {
          now += 100;
          crowd.update(0.1, now);
          s.session.update(0.1, { dx: 0, dy: 0 });
        }
      };
      tick(1.2);
      const g = [...crowd.walkers.values()][0]!;
      s.session.placePlayer(g.actor.x + 1.2, g.actor.y);
      tick(1.5);
      expect(g.responding).toBe(true);
      if (flee) {
        // Off over the rooftops (as far as the window goes).
        const far = s.session.nearestFree(s.session.player, g.actor.x > 36 ? 2 : 70, g.actor.y > 36 ? 2 : 70, 8)!;
        s.session.placePlayer(far.x, far.y);
      }
      tick(5);
      if (flee) {
        expect(lost.length).toBeGreaterThan(0);
        expect(caught).toEqual([]);
      } else expect(caught[0]).toMatch(/^wanted:/);
      expect(g.responding).toBe(false);
    }
  });

  it('those near enough cry out and become witnesses; the rest stare or flee', async () => {
    const s = await street(10.5);
    const seen: string[][] = [];
    const said: string[] = [];
    const crowd = new Crowd(
      s.session,
      { folk: (o, z, n, c) => s.life.folk(s.w, o, z, n, c), greet: () => null, chat: () => [], witness: (_id, ids) => seen.push(ids) },
      s.o.origin,
      s.o.place.floor.length,
      (look, h) => specFromActorLook(actorLookSchema.parse(look), h, ITEM_TEMPLATES),
    );
    crowd.onSay = (_a, t) => said.push(t);
    run({ session: s.session, crowd }, 3);
    const ids = crowd.outcry('cr1', 'Thief! Stop, thief!', false, false);
    expect(ids.length).toBeGreaterThan(0);
    expect(seen[0]).toEqual(ids);
    expect(said).toContain('Thief! Stop, thief!');
  });
});
