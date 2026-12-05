import { townPlansStub } from '../agents/map/townplans';
import type { Place, World } from '../core/world';
import { customsFor, marksHere, spreadWord, townRhythm } from '../systems/living/engine';
import { realmOf } from '../systems/economy/money';
import { PLAYER } from '../systems/people/schema';
import { npcLabel } from '../systems/tracker/views';
import { siteOf } from '../systems/travel/geo';
import { accountOf, newsReached, reports, severityOf } from '../systems/law/engine';
import { stableRoll } from '../core/rng';
import { fromSeconds } from '../systems/time/calendar';
import { dayAgenda, dayContext, happenings, quarrelTalk, visitorsToday, describe, doorstep, greetLine, insideHouse, knownAsOf, smallTalk, streetWords, townView, whereabouts } from '../systems/townlife';
import type { ChatLine, DayContext, HouseUse, JobId, Resident, TalkFacts, TownPlan, TownView } from '../systems/townlife';
import type { CrowdPerson } from '../game/crowd';

/**
 * The living town for the game view: which settlement the player is in, its people (townsfolk the engine makes
 * up and the story's own people who live there), who is out near the land on screen, what they say, and meeting
 * one of them (they become a story person the AI can talk as).
 */

const DAY = 86400;

/** A story person met in the street gets a stable id from their place in the town. */
/** World flag: the calendar year the townsfolk were first drawn in this world (the game sets it once). */
export const TOWN_EPOCH = 'townlife.epoch';

/** Whole years since then: townsfolk are that much older. */
export function townYears(world: Readonly<World>): number {
  const epoch = world.flags[TOWN_EPOCH];
  return typeof epoch === 'number' ? Math.max(0, fromSeconds(world.clock.seconds).year - epoch) : 0;
}

export function npcIdOf(residentId: string): string {
  let h = 2166136261;
  for (let i = 0; i < residentId.length; i++) h = Math.imul(h ^ residentId.charCodeAt(i), 16777619);
  return `tl-${(h >>> 0).toString(36)}`;
}

const JOB_WORDS: [RegExp, JobId][] = [
  [/\bsmith|forge|farrier/i, 'smith'],
  [/\bbaker|bakery/i, 'baker'],
  [/\b(inn|tavern)\s?keeper|landlord|landlady|publican|barkeep/i, 'innkeeper'],
  [/\bbarmaid|serving|waitress|server/i, 'server'],
  [/\bguard|soldier|sergeant|watch captain/i, 'guard'],
  [/\bwatchman/i, 'watchman'],
  [/\bpriest|priestess|cleric|monk|nun|acolyte/i, 'priest'],
  [/\bfarmer|farmhand|peasant/i, 'farmer'],
  [/\bmerchant|shopkeeper|trader|chandler|grocer/i, 'shopkeeper'],
  [/\bcarpenter|joiner/i, 'carpenter'],
  [/\bweaver|tailor|seamstress/i, 'weaver'],
  [/\bfisher/i, 'fisher'],
  [/\bwoodcutter|forester/i, 'woodcutter'],
  [/\bshepherd|herder|goatherd/i, 'herder'],
  [/\bbeggar/i, 'beggar'],
  [/\bstable/i, 'stablehand'],
];

interface Cached {
  key: string;
  view: TownView;
}

export class TownLife {
  private plans: { key: string; list: TownPlan[] } | null = null;
  private views = new Map<string, Cached>();
  private sayRoll = 0;

  /** The settlements' street plans (TEMPORARY stub until the map generator exports them). */
  plansOf(world: Readonly<World>): TownPlan[] {
    const key = `${world.id}|${Object.keys(world.geo.sites).length}|${Object.keys(world.places).length}`;
    if (this.plans?.key !== key) this.plans = { key, list: townPlansStub(world) };
    return this.plans.list;
  }

  /** The settlement whose streets are around a spot (global tiles), if any. */
  townAt(world: Readonly<World>, at: [number, number]): TownPlan | null {
    let best: TownPlan | null = null;
    let bd = Infinity;
    for (const p of this.plansOf(world)) {
      const d = Math.hypot(at[0] - p.row, at[1] - p.col) - p.R;
      if (d < 90 && d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  /** A town's people: the made-up townsfolk and the story's people who live there. */
  view(world: Readonly<World>, plan: TownPlan): TownView {
    const own = Object.values(world.npcs).filter((n) => !n.id.startsWith('tl-') && n.status !== 'dead' && siteOf(world, n.placeId)?.placeId === plan.id);
    const years = townYears(world);
    const key = `${world.id}|${years}|${own.map((n) => `${n.id}:${n.description.length}`).join(',')}|${storyBuildings(world, plan.id).map((b) => b.id).join(',')}`;
    const hit = this.views.get(plan.id);
    if (hit && hit.key === key) return hit.view;
    const site = world.geo.sites[plan.id];
    const culture = customsFor(world, realmOf(world) ?? plan.id).culture;
    // The story's own buildings take the houses nearest the square (as the map draws them): an inn the story told
    // is the town's inn, a smithy its smithy.
    const fixed: Record<number, HouseUse> = {};
    storyBuildings(world, plan.id).forEach((b, n) => {
      const text = `${b.name} ${b.knownAs} ${b.description}`;
      const use = USE_WORDS.find(([re]) => re.test(text))?.[1];
      if (use && n < plan.houses.length) fixed[n] = use;
    });
    const base = townView(plan, { worldId: world.id, terrain: site?.coast ? 'coast' : (site?.terrain ?? 'farmland'), culture, fixed, years });
    // The story's people live here too: each gets a home, a trade from how they are described, and a day.
    const homes = plan.houses.filter((h) => base.uses[h.n] === 'home');
    const extra: Resident[] = own.map((n, i) => {
      const text = `${n.name} ${n.knownAs} ${n.description}`;
      const job = JOB_WORDS.find(([re]) => re.test(text))?.[1] ?? 'none';
      const workUse = job === 'smith' ? 'smithy' : job === 'baker' ? 'bakery' : job === 'innkeeper' || job === 'server' ? 'tavern' : job === 'priest' ? 'temple' : job === 'shopkeeper' ? 'shop' : null;
      const work = workUse ? plan.houses.find((h) => base.uses[h.n] === workUse)?.n ?? null : null;
      const h = homes.length ? homes[(hashOf(n.id) + i) % homes.length]!.n : 0;
      const female = /\b(she|her|woman|girl|lady|wife|mother|daughter|sister|maid)\b/i.test(text);
      const old = /\b(old|elder|aged|grey-haired|white-haired)\b/i.test(text);
      const young = /\b(boy|girl|child|kid)\b/i.test(text);
      const age = young ? 10 : old ? 64 : 34;
      return {
        id: `npc#${n.id}`,
        town: plan.id,
        household: 10000 + i,
        name: n.name,
        surname: '',
        sex: female ? 'female' : 'male',
        age,
        stage: young ? 'child' : old ? 'elder' : 'adult',
        job,
        home: work ?? h,
        workHouse: work,
        traits: /drunk|drink/i.test(text) ? ['drinker'] : [],
        friend: null,
        look: { sex: female ? 'female' : 'male', tone: 30, hair: 'brown', hairLength: female ? 50 : 12, hairStyle: 'loose', eyes: 'brown', muscle: 50, fat: 40, wears: female ? ['chemise', 'dress:blue', 'shoes'] : ['linen-shirt', 'wool-tunic:brown', 'breeches', 'leather-boots'], holds: [], mood: 'calm' },
        heightM: young ? 1.3 : female ? 1.62 : 1.74,
        npcId: n.id,
      } satisfies Resident;
    });
    const view = townView(plan, base.setting, extra);
    this.views.set(plan.id, { key, view });
    return view;
  }

  /** The town around the player's spot, with the day it is living. */
  here(world: Readonly<World>, at: [number, number]): { view: TownView; day: DayContext } | null {
    const plan = this.townAt(world, at);
    if (!plan) return null;
    const day = dayContext(world, plan);
    // Tests and demos can ask for clear skies (the same switch the game's weather effects read).
    // Or force rain or snow on the town as on screen: {"rain":0.8} (the game view reads the same key).
    const forced = typeof localStorage !== 'undefined' ? localStorage.getItem('iee:game:weather') : null;
    if (forced === 'clear') {
      day.rain = 0;
      day.snow = 0;
    } else if (forced?.startsWith('{')) {
      try {
        const f = JSON.parse(forced) as { rain?: number; snow?: number };
        if (typeof f.rain === 'number') day.rain = f.rain;
        if (typeof f.snow === 'number') day.snow = f.snow;
      } catch {
        /* not ours */
      }
    }
    return { view: this.view(world, plan), day };
  }

  /** Everyone in town today: the townsfolk and any strangers passing through. */
  private everyone(view: TownView, day: DayContext): Resident[] {
    const v = visitorsToday(view, day);
    return v.length ? [...view.people, ...v] : view.people;
  }

  /** A townsperson or today's visitor by id. */
  private personIn(view: TownView, day: DayContext, id: string): Resident | undefined {
    return view.byId.get(id) ?? visitorsToday(view, day).find((r) => r.id === id);
  }

  /** Whether a resident is a story person the player is with right now (the story places them, not the town). */
  private present(world: Readonly<World>, r: Resident): boolean {
    const id = r.npcId ?? npcIdOf(r.id);
    return world.scene.present.includes(id);
  }

  private labelOf(world: Readonly<World>, r: Resident): { actorId: string; name: string } | null {
    const id = r.npcId ?? (world.npcs[npcIdOf(r.id)] ? npcIdOf(r.id) : null);
    const n = id ? world.npcs[id] : undefined;
    if (n?.status === 'dead') return null;
    if (n) return { actorId: `npc:${n.id}`, name: npcLabel(n) };
    return { actorId: `town:${r.id}`, name: knownAsOf(r) };
  }

  /** Everyone out on the land on screen (origin and size in tiles), nearest the player first. */
  folk(world: Readonly<World>, origin: [number, number], size: number, near: [number, number], cap: number): CrowdPerson[] {
    const h = this.here(world, near);
    if (!h) return [];
    const { view, day } = h;
    const out: (CrowdPerson & { d: number })[] = [];
    const m = 6;
    const inWin = (t: [number, number]) => t[0] >= origin[0] - m && t[1] >= origin[1] - m && t[0] < origin[0] + size + m && t[1] < origin[1] + size + m;
    for (const r of this.everyone(view, day)) {
      const w = whereabouts(view, r, day);
      if (!w.out) {
        // Not out, but still walking to a door that is on screen: keep them until they are in.
        continue;
      }
      if (!inWin(w.at)) continue;
      if (this.present(world, r)) continue;
      const label = this.labelOf(world, r);
      if (!label) continue;
      const dark = day.hour < day.dawn - 0.3 || day.hour > day.dusk + 0.3;
      const holds = [...new Set([...r.look.holds, ...(w.activity.holds ?? []), ...(dark && r.stage !== 'child' && !w.activity.holds?.length ? ['lantern'] : [])])].slice(0, 2);
      const wet = day.rain >= 0.3 || day.snow >= 0.3;
      const wears = wet && !r.look.wears.some((x) => x.startsWith('hood')) ? [...r.look.wears, 'hood:dark brown'] : r.look.wears;
      const left = w.leftHouse !== null && w.moving ? w.leftHouse : null;
      const door = left !== null ? view.plan.houses[left]?.door : undefined;
      const fresh = left !== null && (day.hour - w.activity.from) * 3600 < 120;
      out.push({
        id: r.id,
        actorId: label.actorId,
        name: label.name,
        heightM: r.heightM,
        look: { ...r.look, wears, holds, mood: w.activity.kind === 'funeral' ? 'sad' : wet ? 'tired' : r.look.mood },
        at: w.at,
        to: w.to,
        moving: w.moving,
        kind: w.activity.kind,
        loop: w.activity.loop,
        enter: w.activity.house !== null,
        leftDoor: fresh && door ? [door[0] + 0.5, door[1] + 0.5] : null,
        partner: w.activity.kind === 'chat' ? r.friend : w.activity.kind === 'quarrel' ? (happenings(view, day).find((x) => x.kind === 'quarrel')?.who.find((id) => id !== r.id) ?? null) : null,
        hurry: wet || day.cold,
        guard: r.job === 'guard' || r.job === 'watchman',
        feel: label.actorId.startsWith('npc:') && !world.people.disguise ? feelOf(world, label.actorId.slice(4)) : null,
        // Nearest first, but the watch, the crier and a minstrel are drawn before the crowd around them.
        d: Math.hypot(w.at[0] - near[0], w.at[1] - near[1]) - (r.job === 'guard' || r.job === 'watchman' || w.activity.kind === 'cry' || w.activity.kind === 'perform' ? 12 : 0),
      });
    }
    return out
      .sort((a, b) => a.d - b.d)
      .slice(0, cap)
      .map(({ d: _d, ...p }) => p);
  }

  /**
   * Market stalls on the land on screen (origin and size in tiles): one behind each seller who keeps a stall
   * today, standing from an hour before they come until they pack up. Global [row, col] tiles.
   */
  stalls(world: Readonly<World>, origin: [number, number], size: number): { at: [number, number]; goods: string; cloth: string; label: string; bare: boolean }[] {
    const mid: [number, number] = [origin[0] + size / 2, origin[1] + size / 2];
    const h = this.here(world, mid);
    if (!h || !h.day.marketDay) return [];
    const { view, day } = h;
    const sq = view.plan.square ?? { row: view.plan.row, col: view.plan.col, r: 7 };
    const CLOTHS = ['#b8402c', '#2f5d8a', '#3d7a3a', '#a8862a', '#7a3a7a'];
    const out: { at: [number, number]; goods: string; cloth: string; label: string; bare: boolean }[] = [];
    // Goods short in town (a price shock): those stalls stand nearly bare.
    const now = world.clock.seconds;
    const short = world.economy.shocks.filter((s) => s.from <= now && s.until >= now && s.factor >= 1.4 && (s.where === null || s.where === view.plan.id || s.where === realmOf(world))).map((s) => s.category.toLowerCase());
    const SHORT_OF: Record<string, RegExp> = { bread: /all|grain|bread|food|flour/, produce: /all|food|produce|vegetable|fruit/, cloth: /all|cloth|textile|wool/, wares: /all|tool|ware|metal|iron/ };
    const seen = new Set<string>();
    for (const r of view.people) {
      const a = dayAgenda(view, r, day).find((x) => x.kind === 'stall' && x.spot);
      if (!a || !a.spot || day.hour < a.from - 1 || day.hour > a.to) continue;
      // The stall stands a step behind the seller, on the square's edge, its front to the middle.
      const dr = a.spot[0] - (sq.row + 0.5);
      const dc = a.spot[1] - (sq.col + 0.5);
      const k = 1 / Math.max(1e-6, Math.hypot(dr, dc));
      const at: [number, number] = [Math.floor(a.spot[0] + dr * k), Math.floor(a.spot[1] + dc * k)];
      const key = `${at[0]},${at[1]}`;
      if (seen.has(key)) continue;
      if (at[0] < origin[0] || at[1] < origin[1] || at[0] >= origin[0] + size || at[1] >= origin[1] + size) continue;
      seen.add(key);
      const goods = r.job === 'baker' ? 'bread' : r.job === 'farmer' ? 'produce' : stableRoll(view.setting.worldId, 'goods', r.id) < 0.4 ? 'cloth' : 'wares';
      const cloth = CLOTHS[Math.floor(stableRoll(view.setting.worldId, 'awning', r.id) * CLOTHS.length)]!;
      out.push({ at, goods, cloth, label: `stall of ${knownAsOf(r)}`, bare: short.some((c) => SHORT_OF[goods]!.test(c)) });
    }
    return out;
  }

  private facts(world: Readonly<World>, view: TownView): TalkFacts {
    const now = world.clock.seconds;
    const place = world.places[view.plan.id];
    // In disguise the town knows only the disguise: its own name (if it has made one), never the face under it.
    const me = world.people.disguise ? `disguise:${world.people.disguise}` : PLAYER;
    const stranger = world.people.disguise ? (world.people.reputation[`${view.plan.id}|${me}`]?.fame ?? 0) < 20 : !!place && (place.firstVisited === null || now - place.firstVisited < 2 * DAY) && (world.people.reputation[`${view.plan.id}|${PLAYER}`]?.fame ?? 0) < 20;
    const shocks = world.economy.shocks.filter((s) => s.from <= now && s.until >= now);
    const today = happenings(view, dayContext(world, view.plan)).map((x) => x.news);
    const ill = dayContext(world, view.plan).sick;
    if (ill) today.unshift(`${ill.name} is going round: ${spreadWord(ill.share)}`);
    const news = [...today, ...townRhythm(world).filter((l) => !/bell|dark|asleep/i.test(l)), ...marksHere(world).map((m) => m.text)].slice(0, 5);
    const names = view.people.filter((r) => r.stage !== 'child').slice(0, 40).map((r) => r.name);
    const rep = world.people.reputation[`${view.plan.id}|${me}`];
    const realm = realmOf(world);
    const wanted = !world.people.disguise && Object.values(world.law.notices).some((n) => n.active && n.culprit === 'player' && (n.jurisdiction === realm || n.jurisdiction === view.plan.id) && newsReached(world, n.origin, n.postedAt));
    return {
      fame: rep?.fame ?? 0,
      standing: rep?.standing ?? 0,
      said: rep?.known.map((k) => k.text) ?? [],
      wanted,
      town: view.plan.name,
      stranger,
      look: this.look,
      short: shocks.filter((s) => s.factor >= 1.4).map((s) => (s.category === 'all' ? 'goods' : s.category)),
      cheap: shocks.filter((s) => s.factor <= 0.8).map((s) => s.category),
      news,
      names,
      custom: (world.living.customs[realm ?? view.plan.id] ?? customsFor(world, realm ?? view.plan.id)).greeting,
    };
  }

  /** How the player looks now (set by the bridge from the tracker). */
  look: string[] = [];

  private roll = () => {
    this.sayRoll = (this.sayRoll * 1103515245 + 12345 + Math.floor(Math.random() * 1000)) >>> 0;
    return (this.sayRoll % 10000) / 10000;
  };

  greet(world: Readonly<World>, id: string, at: [number, number]): string | null {
    const h = this.here(world, at);
    const r = h ? this.personIn(h.view, h.day, id) : undefined;
    if (!h || !r) return null;
    const w = whereabouts(h.view, r, h.day);
    const npcId = r.npcId ?? npcIdOf(r.id);
    const met = !world.people.disguise && !!world.npcs[npcId];
    return greetLine(r, w.activity, h.day, { ...this.facts(world, h.view), met, feel: met ? feelOf(world, npcId) : null }, this.roll);
  }

  chat(world: Readonly<World>, a: string, b: string, at: [number, number]): ChatLine[] {
    const h = this.here(world, at);
    const ra = h ? this.personIn(h.view, h.day, a) : undefined;
    const rb = h ? this.personIn(h.view, h.day, b) : undefined;
    if (!h || !ra || !rb) return [];
    if (happenings(h.view, h.day).some((x) => x.kind === 'quarrel' && x.who.includes(a) && x.who.includes(b))) return quarrelTalk(this.roll);
    return smallTalk(ra, rb, h.day, this.facts(world, h.view), this.roll);
  }

  /**
   * Meeting someone in the street: they become a story person (background, name not yet known) standing with the
   * player, so the AI can speak as them and remember them. Returns the patches and their NPC id.
   */
  meet(world: Readonly<World>, id: string, at: [number, number]): { npcId: string; patches: unknown[] } | null {
    // Their town is in their id (`<town>#<n>`); the spot is only a fallback.
    const plan = this.plansOf(world).find((p) => id.startsWith(`${p.id}#`)) ?? this.townAt(world, at);
    const h = plan ? { view: this.view(world, plan), day: dayContext(world, plan) } : null;
    const r = h ? this.personIn(h.view, h.day, id) : undefined;
    if (!h || !r) return null;
    const npcId = r.npcId ?? npcIdOf(r.id);
    const patches: unknown[] = [];
    const now = world.clock.seconds;
    const doing = whereabouts(h.view, r, h.day).activity.doing;
    if (!world.npcs[npcId]) {
      const name = r.surname ? `${r.name} ${r.surname}` : r.name;
      patches.push({
        type: 'npc.upsert',
        payload: {
          id: npcId,
          name,
          knownAs: knownAsOf(r),
          nameKnown: false,
          description: `${describe(r, h.view.plan, h.view.uses)} Met in the street, ${doing}. Looks: ${r.look.hair} hair, wearing ${r.look.wears.map((x) => x.replace(/-/g, ' ').replace(':', ', ')).join('; ')}.`.slice(0, 1990),
          placeId: world.places[h.view.plan.id] ? h.view.plan.id : world.player.placeId,
          status: 'alive',
          importance: 'background',
          firstSeen: now,
          lastSeen: now,
          secret: '',
        },
      });
    }
    if (!world.scene.present.includes(npcId)) patches.push({ type: 'scene.present', payload: { ids: [...world.scene.present, npcId] } });
    return { npcId, patches };
  }

  /**
   * Who is inside one of the story's buildings right now: the inn's evening crowd, the smith at the forge. The same
   * people the player saw in the street, by their own schedules. Null when the building has no house in a town.
   */
  inside(world: Readonly<World>, buildingId: string): Omit<CrowdPerson, 'at' | 'to' | 'moving' | 'loop' | 'enter' | 'leftDoor' | 'partner' | 'hurry'>[] | null {
    const townId = siteOf(world, buildingId)?.placeId;
    const plan = townId ? this.plansOf(world).find((p) => p.id === townId) : undefined;
    if (!plan) return null;
    const n = storyBuildings(world, plan.id).findIndex((b) => b.id === buildingId);
    if (n < 0 || n >= plan.houses.length) return null;
    const view = this.view(world, plan);
    const day = dayContext(world, plan);
    const out: ReturnType<TownLife['inside']> & object = [];
    const guests = visitorsToday(view, day).flatMap((r) => {
      const w = whereabouts(view, r, day);
      return !w.out && w.activity.house === n ? [{ r, a: w.activity }] : [];
    });
    for (const { r, a } of [...insideHouse(view, day, n), ...guests]) {
      if (a.kind === 'sleep' || this.present(world, r)) continue;
      // The family at home upstairs stays out of the taproom; staff and guests are in it.
      if (a.kind === 'home' && view.uses[n] !== 'home') continue;
      const label = this.labelOf(world, r);
      if (!label) continue;
      out.push({ id: r.id, actorId: label.actorId, name: label.name, heightM: r.heightM, look: { ...r.look, holds: a.kind === 'tavern' && r.stage !== 'child' ? ['ale'] : r.look.holds }, kind: a.kind });
    }
    return out;
  }

  /**
   * The newest crime done in this town in the last game minutes that the street has not yet seen, if any: what
   * it was, and how loud an outcry it makes.
   */
  recentCrime(world: Readonly<World>, at: [number, number], handled: ReadonlySet<string>): { id: string; offense: string; cry: string; severe: boolean } | null {
    const plan = this.townAt(world, at);
    if (!plan) return null;
    const now = world.clock.seconds;
    const crimes = Object.values(world.law.crimes).filter((c) => c.culprit === 'player' && now - c.at < 600 && !handled.has(c.id) && (c.placeId === null || siteOf(world, c.placeId)?.placeId === plan.id));
    const c = crimes.sort((a, b) => b.at - a.at)[0];
    if (!c) return null;
    const sev = severityOf(c.offense);
    const cry = /theft|pickpocket|burglary|robbery/.test(c.offense)
      ? 'Thief! Stop, thief!'
      : /murder|wounding|assault/.test(c.offense)
        ? 'Murder! Help! Guards!'
        : /sorcery|blasphemy/.test(c.offense)
          ? 'Witchcraft! Fetch the priest!'
          : /arson/.test(c.offense)
            ? 'Fire! Fire!'
            : 'Guards! Over here!';
    return { id: c.id, offense: c.offense, cry, severe: sev >= 3 };
  }

  /**
   * Townsfolk who saw a crime become witnesses: story people (name not yet known) who remember what they saw and
   * may tell the watch, the same as anyone the story knows.
   */
  witness(world: Readonly<World>, crimeId: string, ids: string[]): unknown[] {
    const crime = world.law.crimes[crimeId];
    if (!crime || !ids.length) return [];
    const out: unknown[] = [];
    const key = `${crime.offense}|${crime.at}|${crimeId}`;
    const witnesses = [...crime.witnesses];
    for (const id of ids.slice(0, 8)) {
      const m = this.meet(world, id, [NaN, NaN]);
      if (!m) continue;
      out.push(...m.patches.filter((p) => (p as { type: string }).type === 'npc.upsert'));
      if (witnesses.some((w) => w.npcId === m.npcId)) continue;
      const a = accountOf(world, m.npcId, key);
      const tells = reports(world, m.npcId, crime.victim.npcId, key);
      witnesses.push({ npcId: m.npcId, account: a.text, reports: tells, at: world.clock.seconds + Math.round((0.5 + stableRoll(world.id, 'tl-tell', key, m.npcId) * 3) * 3600), wrong: a.wrong });
      const who = world.people.disguise ? `disguise:${world.people.disguise}` : PLAYER;
      out.push({
        type: 'people.remember',
        payload: { npcId: m.npcId, placeId: crime.placeId ?? world.player.placeId, who: [who], about: who, text: `Saw ${a.text} commit ${crime.offense} in the street: ${crime.what}`.slice(0, 400), emotion: 'shocked', importance: Math.min(10, 4 + severityOf(crime.offense)), source: 'saw', confidence: a.wrong ? 0.6 : 0.85, core: severityOf(crime.offense) >= 4 },
      });
    }
    out.push({ type: 'law.crime.update', payload: { id: crimeId, changes: { witnesses: witnesses.slice(0, 20), state: crime.state === 'unseen' ? 'unreported' : crime.state } } });
    return out;
  }

  /** The households' doors on the land on screen, for their animals (window coordinates). */
  homesIn(world: Readonly<World>, origin: [number, number], size: number): { at: { x: number; y: number }; key: string; farm: boolean }[] {
    const near: [number, number] = [origin[0] + size / 2, origin[1] + size / 2];
    const plan = this.townAt(world, near);
    if (!plan) return [];
    const view = this.view(world, plan);
    const out: { at: { x: number; y: number }; key: string; farm: boolean }[] = [];
    for (const h of plan.houses) {
      const use = view.uses[h.n];
      if (use !== 'home' && use !== 'farm' && use !== 'tavern' && use !== 'stable') continue;
      const [r, c] = doorstep(view, h.n);
      if (r < origin[0] + 1 || c < origin[1] + 1 || r >= origin[0] + size - 1 || c >= origin[1] + size - 1) continue;
      out.push({ at: { x: c - origin[1], y: r - origin[0] }, key: `${world.id}:${plan.id}:${h.n}`, farm: use === 'farm' || use === 'stable' });
    }
    return out;
  }

  /** Night in the town, and whether the player is still a stranger there (dogs bark at strangers). */
  mood(world: Readonly<World>, at: [number, number]): { night: boolean; stranger: boolean; hour: number } | null {
    const h = this.here(world, at);
    if (!h) return null;
    return { night: h.day.hour < h.day.dawn - 0.5 || h.day.hour > h.day.dusk + 0.7, stranger: this.facts(world, h.view).stranger, hour: h.day.hour };
  }

  /**
   * The story's buildings in this town whose doors are shut now: shops and workshops out of hours, the temple late
   * at night, a family's house in the small hours. The player's own home or lodging is never shut to them.
   */
  shut(world: Readonly<World>, at: [number, number]): string[] {
    const h = this.here(world, at);
    if (!h) return [];
    const hour = h.day.hour;
    const mine = world.life.home?.placeId ?? null;
    const HOURS: Partial<Record<HouseUse, [number, number]>> = { shop: [7, 19], smithy: [6.5, 19], bakery: [5, 18], workshop: [7, 19], temple: [6, 21.5], stable: [5.5, 21], warehouse: [6, 19], home: [6, 22.5], farm: [5, 22] };
    const out: string[] = [];
    storyBuildings(world, h.view.plan.id).forEach((b, n) => {
      if (b.id === mine) return;
      const span = HOURS[h.view.uses[n] ?? 'home'];
      if (!span) return;
      // A sickness going round shuts some shops and workshops for want of hands (homes and the temple stay open).
      const use = h.view.uses[n] ?? 'home';
      if (h.day.sick && h.day.sick.share >= 0.12 && use !== 'home' && use !== 'temple' && use !== 'tavern' && stableRoll(world.id, 'sickshut', b.id, Math.floor(h.day.day / 3)) < h.day.sick.share * 1.5) return void out.push(b.id);
      const restDay = h.day.restDay && h.view.uses[n] !== 'temple' && h.view.uses[n] !== 'home' && h.view.uses[n] !== 'farm' && h.view.uses[n] !== 'stable';
      if (restDay || hour < span[0] || hour >= span[1]) out.push(b.id);
    });
    return out;
  }

  /** A knock at a shut door of the town: a word through it from whoever is in, or null if nobody is. */
  knock(world: Readonly<World>, at: [number, number], buildingId: string): string | null {
    const h = this.here(world, at);
    if (!h) return null;
    const n = storyBuildings(world, h.view.plan.id).findIndex((b) => b.id === buildingId);
    if (n < 0) return null;
    if (!(this.inside(world, buildingId) ?? []).length) return null;
    const use = h.view.uses[n] ?? 'home';
    const night = h.day.hour < h.day.dawn - 0.5 || h.day.hour > h.day.dusk + 0.7;
    const bank =
      use === 'home'
        ? night
          ? ['Who’s there at this hour? Go away!', 'We’re abed. Come back in the morning.', 'Whoever you are, it can wait till it’s light.']
          : ['Who is it? …We don’t want any.', 'Not now, we’re busy!']
        : use === 'temple'
          ? ['The doors are shut for the night. Go with the gods, child.']
          : h.day.restDay
            ? ['Closed for the rest day! Come back tomorrow.', 'Not today, it’s the rest day.']
            : ['We’re closed! Come back at first light.', 'Shop’s shut. Try again in the morning.', 'Closed! Can’t you read the hour?'];
    return bank[Math.floor(stableRoll(world.id, 'knock', buildingId, Math.floor(world.clock.seconds / 60)) * bank.length)]!;
  }

  /** Today's happenings in the town at a spot (for the story and for tests). */
  today(world: Readonly<World>, at: [number, number]): { kind: string; news: string }[] {
    const h = this.here(world, at);
    return h ? happenings(h.view, h.day).map((x) => ({ kind: x.kind, news: x.news })) : [];
  }

  private cries = 0;
  /** The crier's next call in this town: the news, a wanted notice, market day, the hour; in turn. */
  cry(world: Readonly<World>, at: [number, number]): string | null {
    const h = this.here(world, at);
    if (!h) return null;
    const f = this.facts(world, h.view);
    const calls: string[] = [];
    if (h.day.sick) calls.push(`Hear ye! By order of the council, all who have ${h.day.sick.name} are to keep to their homes!`);
    if (f.wanted) calls.push('Hear ye! A reward is posted for a stranger wanted by the law. Report them to the watch!');
    for (const n of f.news) calls.push(`Hear ye! ${n.replace(/\.$/, '')}!`);
    if (f.short.length) calls.push(`Hear ye! ${f.short[0]} is short this week; the prices rise!`);
    if (h.day.marketDay) calls.push(`Market today in ${h.view.plan.name}! Bread, produce and wares on the square!`);
    if (h.day.festival) calls.push(`Hear ye! The ${h.day.festival} is upon us!`);
    const hr = Math.round(h.day.hour);
    calls.push(`${hr <= 12 ? `${hr} of the morning` : `${hr - 12} of the afternoon`}, and all is well in ${h.view.plan.name}!`);
    return calls[this.cries++ % calls.length]!;
  }

  /** What the watch here would hold against the player: a wanted notice that reached the town, a stranger at night. */
  private watchCache: { key: string; v: { wanted: boolean; night: boolean; stranger: boolean } | null } | null = null;
  watchOn(world: Readonly<World>, at: [number, number]): { wanted: boolean; night: boolean; stranger: boolean } | null {
    // Asked once a second: worked out again only when the game minute or the place changes.
    const key = `${Math.floor(world.clock.seconds / 60)}|${world.player.placeId}|${Object.keys(world.law.notices).length}|${world.people.disguise ?? ''}`;
    if (this.watchCache?.key === key) return this.watchCache.v;
    const h = this.here(world, at);
    let v: { wanted: boolean; night: boolean; stranger: boolean } | null = null;
    if (h) {
      const f = this.facts(world, h.view);
      v = { wanted: !!f.wanted, night: h.day.hour < h.day.dawn - 0.5 || h.day.hour > h.day.dusk + 0.7, stranger: f.stranger };
    }
    this.watchCache = { key, v };
    return v;
  }

  /**
   * Lines for the narrator about the street where the player stands: how busy it is, and the few people
   * closest by, by the name the player knows them by, with what they are doing. Null away from a town.
   */
  streetBeat(world: Readonly<World>, at: [number, number]): string | null {
    const h = this.here(world, at);
    if (!h) return null;
    const near = this.everyone(h.view, h.day)
      .map((r) => ({ r, w: whereabouts(h.view, r, h.day) }))
      .filter((x) => x.w.out && !this.present(world, x.r))
      .map((x) => ({ ...x, d: Math.hypot(x.w.at[0] - at[0], x.w.at[1] - at[1]) }))
      .filter((x) => x.d < 25)
      .sort((a, b) => a.d - b.d)
      .slice(0, 5);
    const busy = streetWords(h.view, h.day);
    if (!near.length) return `Street in ${h.view.plan.name}: ${busy}`;
    const who = near.map((x) => {
      const label = this.labelOf(world, x.r);
      const name = label && label.actorId.startsWith('npc:') ? label.name : knownAsOf(x.r);
      return `${name} ${x.w.moving ? 'walking by' : x.w.activity.doing}${x.d < 4 ? ' (close)' : ''}`;
    });
    return `Street in ${h.view.plan.name}: ${busy} Nearby: ${who.join('; ')}. Background townsfolk; use them only if the scene calls for it.`;
  }
}

/** The story's buildings in a settlement, in the order the map gives them houses (see outdoor.ts buildingsOf). */
function storyBuildings(world: Readonly<World>, townId: string): Place[] {
  return Object.values(world.places)
    .filter((p) => p.kind === 'building' && siteOf(world, p.id)?.placeId === townId && p.id !== townId)
    .sort((a, b) => (a.firstVisited ?? Infinity) - (b.firstVisited ?? Infinity) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

const USE_WORDS: [RegExp, HouseUse][] = [
  [/\b(inn|tavern|alehouse|taproom|pub)\b/i, 'tavern'],
  [/\b(smithy|forge|blacksmith)\b/i, 'smithy'],
  [/\b(bakery|bakehouse|baker)/i, 'bakery'],
  [/\b(temple|shrine|chapel|church)\b/i, 'temple'],
  [/\b(stable|stables|livery)\b/i, 'stable'],
  [/\b(shop|store|market hall|chandlery|apothecary)\b/i, 'shop'],
  [/\b(warehouse|storehouse|granary)\b/i, 'warehouse'],
  [/\b(workshop|cooperage|carpentry|weaver)/i, 'workshop'],
];

function hashOf(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** How a story person feels about the player: their bond first, then the mood of what they remember last. */
function feelOf(world: Readonly<World>, npcId: string): TalkFacts['feel'] {
  const b = world.people.bonds[`${npcId}>${PLAYER}`]?.axes;
  if (b) {
    if (b.fear >= 40) return 'afraid';
    if (b.trust <= -35 || b.affection <= -35) return b.respect <= -20 ? 'angry' : 'cold';
    if (b.obligation >= 30) return 'grateful';
    if (b.affection >= 30 || b.trust >= 40) return 'warm';
  }
  const eps = world.people.minds[npcId]?.episodes ?? [];
  const last = [...eps].reverse().find((e) => (e.about === PLAYER || e.who.includes(PLAYER)) && e.importance >= 3);
  if (!last) return null;
  const e = last.emotion.toLowerCase();
  if (/grateful|thankful|relieved/.test(e)) return 'grateful';
  if (/afraid|scared|terrified|fear/.test(e)) return 'afraid';
  if (/angry|furious|insulted|betrayed|resent/.test(e)) return 'angry';
  if (/happy|fond|charmed|pleased|warm/.test(e)) return 'warm';
  if (/wary|suspicious|annoyed|cold/.test(e)) return 'cold';
  return null;
}
