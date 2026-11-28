import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { DISEASES } from '../body/packs';
import { realmOf } from '../economy/money';
import { PLAYER } from '../people/schema';
import { calendarFor } from '../time';
import { festivalsOn, fromSeconds, seasonState, sunState, weekdayIndex, weekdayName } from '../time/calendar';
import type { Season } from '../time/calendar';
import { mapPlaceFor, siteOf } from '../travel/geo';
import type { Terrain } from '../travel/schema';
import { npcLabel, placeChain, placeLabel } from '../tracker/views';
import type { Area, Customs, Outbreak, PlaceMark } from './schema';

/**
 * The living world's rules: animal populations that grow, migrate, are eaten and hunted out; town rhythms from the
 * clock; notice boards built from what the world holds; places that remember and change; customs per culture; and
 * rare sicknesses that go round a town. Deterministic per world and day.
 */

const DAY = 86400;
const HOUR = 3600;

/* ---------- ecology ---------- */

export interface Species {
  name: string;
  plural: string;
  /** How many the land around a place carries at full. */
  capacity: number;
  /** Growth per year at low numbers. */
  growth: number;
  /** What it eats among the species here (predators). */
  eats: string[];
  /** Terrains it lives in, with how good they are (1 = best). */
  terrains: Partial<Record<Terrain, number>>;
  /** Leaves for the winter (share that stays). */
  winters: number;
  /** Bold and dangerous to people when hungry. */
  danger: boolean;
}

export const SPECIES: Record<string, Species> = {
  deer: { name: 'deer', plural: 'deer', capacity: 220, growth: 0.35, eats: [], terrains: { forest: 1, hills: 0.7, farmland: 0.4, plains: 0.5, mountains: 0.3, swamp: 0.3 }, winters: 1, danger: false },
  boar: { name: 'wild boar', plural: 'wild boar', capacity: 90, growth: 0.6, eats: [], terrains: { forest: 1, swamp: 0.7, hills: 0.5, farmland: 0.3 }, winters: 1, danger: true },
  hare: { name: 'hare', plural: 'hares and rabbits', capacity: 2500, growth: 1.8, eats: [], terrains: { plains: 1, farmland: 1, hills: 0.8, forest: 0.4, coast: 0.5, tundra: 0.4, desert: 0.2 }, winters: 1, danger: false },
  fowl: { name: 'wildfowl', plural: 'ducks, geese and game birds', capacity: 3000, growth: 1.2, eats: [], terrains: { swamp: 1, coast: 0.9, farmland: 0.6, plains: 0.6, forest: 0.3 }, winters: 0.15, danger: false },
  fish: { name: 'fish', plural: 'fish', capacity: 8000, growth: 1, eats: [], terrains: { coast: 1, swamp: 0.6, farmland: 0.3, forest: 0.3, plains: 0.3 }, winters: 0.7, danger: false },
  wolf: { name: 'wolf', plural: 'wolves', capacity: 14, growth: 0.3, eats: ['deer', 'boar', 'hare'], terrains: { forest: 1, mountains: 0.8, hills: 0.7, tundra: 0.9, plains: 0.3 }, winters: 1, danger: true },
  fox: { name: 'fox', plural: 'foxes', capacity: 60, growth: 0.5, eats: ['hare', 'fowl'], terrains: { forest: 0.8, farmland: 1, plains: 0.8, hills: 0.7 }, winters: 1, danger: false },
};

function terrainOf(world: Readonly<World>, placeId: string): Terrain {
  return siteOf(world, placeId)?.terrain ?? (world.places[placeId]?.kind === 'settlement' ? 'farmland' : 'forest');
}

/** A new area's animals: what its land carries, a little below full. */
export function newArea(world: Readonly<World>, placeId: string, day: number): Area {
  const terrain = terrainOf(world, placeId);
  const town = world.places[placeId]?.kind === 'settlement';
  const species: Area['species'] = {};
  for (const [id, s] of Object.entries(SPECIES)) {
    const fit = s.terrains[terrain] ?? (terrain === 'town' ? 0.1 : 0);
    if (fit <= 0) continue;
    species[id] = { n: Math.round((0.6 + stableRoll(world.id, 'eco', placeId, id) * 0.35) * (town ? 0.6 : 1) * 1000) / 1000, hunted: 0 };
  }
  return { placeId, species, pests: town ? 0.15 + stableRoll(world.id, 'pests', placeId) * 0.15 : 0.05, lastDay: day };
}

function seasonAt(world: Readonly<World>, at: number): Season {
  return seasonState(fromSeconds(at), world.settings.latitude).season;
}

/** One day for an area: growth toward what the land carries, predators eating, migration, hunting pressure easing, vermin. */
export function areaDay(world: Readonly<World>, a: Area, at: number): Area {
  const season = seasonAt(world, at);
  const species: Area['species'] = {};
  const town = world.places[a.placeId]?.kind === 'settlement';
  for (const [id, p] of Object.entries(a.species)) {
    const s = SPECIES[id];
    if (!s) continue;
    let n = p.n;
    // Breeding in spring and summer, none in winter.
    const breed = season === 'spring' ? 2 : season === 'summer' ? 1.2 : season === 'autumn' ? 0.4 : 0;
    n += (s.growth / 365) * breed * n * (1 - n);
    // Winter: some leave, the weak die.
    if (season === 'winter') n -= n * (1 - s.winters) * 0.03 + n * 0.0002;
    else if (s.winters < 1 && season === 'spring') n += (1 - n) * 0.02;
    // Predators.
    if (s.eats.length > 0) {
      const prey = s.eats.reduce((sum, e) => sum + (a.species[e]?.n ?? 0), 0) / s.eats.length;
      n += n * (prey - 0.45) * 0.004;
    } else {
      const hunters = Object.entries(a.species).filter(([pid]) => SPECIES[pid]?.eats.includes(id));
      for (const [, h] of hunters) n -= n * h.n * 0.0002;
    }
    species[id] = { n: Math.max(0, Math.min(1.5, Math.round(n * 10000) / 10000)), hunted: Math.max(0, Math.round(p.hunted * 0.97 * 10000) / 10000) };
  }
  const warm = season === 'summer' || season === 'autumn' ? 1.4 : season === 'winter' ? 0.5 : 1;
  const pests = town ? Math.min(1, a.pests + 0.003 * warm * (1 - a.pests)) : Math.max(0, Math.min(0.3, a.pests + 0.0005 * warm - 0.001));
  return { ...a, species, pests: Math.round(pests * 10000) / 10000, lastDay: Math.floor(at / DAY) };
}

export function plentyWord(n: number): string {
  return n >= 0.9 ? 'plentiful' : n >= 0.6 ? 'common' : n >= 0.35 ? 'thinning' : n >= 0.12 ? 'scarce' : n > 0.02 ? 'nearly gone' : 'gone';
}

/** The species a hunter's word means ("rabbits", "a stag", "trout"). */
export function speciesOf(raw: string): string | null {
  const k = raw.toLowerCase();
  if (/deer|stag|doe|hind|roe|venison|fawn/.test(k)) return 'deer';
  if (/boar|pig|sow/.test(k)) return 'boar';
  if (/hare|rabbit|coney/.test(k)) return 'hare';
  if (/duck|goose|geese|fowl|pheasant|partridge|grouse|pigeon|bird/.test(k)) return 'fowl';
  if (/fish|trout|salmon|pike|eel|carp|perch|herring|cod/.test(k)) return 'fish';
  if (/wolf|wolves/.test(k)) return 'wolf';
  if (/fox/.test(k)) return 'fox';
  return null;
}

export function areaFor(world: Readonly<World>): Area | null {
  const id = mapPlaceFor(world, world.player.placeId)?.id;
  return id ? (world.living.areas[id] ?? null) : null;
}

/** Hungry wolves (or boar) near people: prey is short, it is winter, and they are many. */
export function boldPredators(world: Readonly<World>, a: Area): string | null {
  const w = a.species.wolf;
  if (!w || w.n < 0.4) return null;
  const prey = ((a.species.deer?.n ?? 0) + (a.species.boar?.n ?? 0) + (a.species.hare?.n ?? 0)) / 3;
  if (prey < 0.35 || (seasonAt(world, world.clock.seconds) === 'winter' && prey < 0.55)) return 'wolves';
  return null;
}

/* ---------- town rhythms ---------- */

export function settlementHere(world: Readonly<World>): string | null {
  const p = mapPlaceFor(world, world.player.placeId);
  return p && p.kind === 'settlement' ? p.id : null;
}

export function marketDay(world: Readonly<World>, placeId: string): number {
  return Math.floor(stableRoll(world.id, 'market', placeId) * 7) % 7;
}

/** What the town is doing at this hour: bells, lamplighters, the watch, the crier, market day, the season's work. */
export function townRhythm(world: Readonly<World>, at = world.clock.seconds): string[] {
  const town = settlementHere(world);
  if (!town) return [];
  const out: string[] = [];
  const h = (at % DAY) / HOUR;
  const p = fromSeconds(at);
  const sun = sunState(p, world.settings.latitude);
  const big = siteOf(world, town)?.walled || siteOf(world, town)?.terrain === 'town';
  const near = (hour: number) => Math.abs(h - hour) < 0.25;
  if (near(6)) out.push('The bells ring for the morning hour.');
  else if (near(12)) out.push('The noon bell rings.');
  else if (near(18)) out.push('Bells ring for evening prayers.');
  else if (near(21)) out.push('The last bell of the day rings; respectable folk head home.');
  const dusk = sun.dusk ?? 19;
  if (big && h >= dusk - 0.5 && h < dusk + 0.75) out.push('Lamplighters go along the main streets with their poles.');
  if (h >= 22 || h < 5) out.push(big ? 'The night watch walks its rounds with a lantern, calling the hour.' : 'The village is dark and asleep; only dogs and the odd lantern stir.');
  if (big && h >= 7 && h < 9) out.push('A crier calls out the day’s news and new proclamations in the square.');
  if (weekdayIndex(at) === marketDay(world, town) && h >= 6 && h < 15) {
    const short = world.economy.shocks.filter((s) => s.factor >= 1.4 && s.from <= at && s.until >= at).map((s) => (s.category === 'all' ? 'goods' : s.category));
    const cheap = world.economy.shocks.filter((s) => s.factor <= 0.8 && s.from <= at && s.until >= at).map((s) => s.category);
    out.push(`Market day (${weekdayName(calendarFor(world), at)}): carts in from the farms and stalls fill the square${short.length ? `, though some stand empty: ${short.join(', ')} is short` : ''}${cheap.length ? `; ${cheap.join(', ')} is plentiful and cheap` : ''}.`);
  }
  return out;
}

/** Strangers stand out: dogs bark, people look twice; a crowd gathers at trouble. */
export function crowdLines(world: Readonly<World>): string[] {
  const town = settlementHere(world);
  if (!town) return [];
  const out: string[] = [];
  const p = world.places[town];
  const rep = world.people.reputation[`${town}|${PLAYER}`];
  const newcomer = p && p.firstVisited !== null && world.clock.seconds - p.firstVisited < 2 * DAY && (rep?.fame ?? 0) < 20;
  if (newcomer && !world.people.disguise) out.push('People here can tell a stranger: dogs bark, and folk look twice.');
  if (world.scene.tension >= 60) out.push('Trouble draws a crowd that gathers to watch and scatters if steel comes out.');
  return out;
}

/* ---------- customs ---------- */

interface CultureTemplate {
  id: string;
  greeting: string;
  taboos: string[];
  speech: string;
  holidays: { name: string; month: number; day: number; about: string }[];
}

const CULTURES: CultureTemplate[] = [
  { id: 'river-towns', greeting: 'a nod and a hand on the heart', taboos: ['spitting in running water', 'whistling on a boat'], speech: 'quick and full of river slang', holidays: [{ name: 'Lantern Night', month: 9, day: 2, about: 'paper lanterns set on the river for the dead' }] },
  { id: 'hill-clans', greeting: 'clasping forearms and giving your father’s name', taboos: ['refusing offered bread', 'naming the dead after dark'], speech: 'slow, with old words and long silences', holidays: [{ name: 'Cairn Day', month: 4, day: 11, about: 'every family adds a stone to the clan cairn' }] },
  { id: 'old-faith', greeting: 'a bow with the palms together', taboos: ['entering a house with a weapon drawn', 'cursing by the gods'], speech: 'formal and careful, thick with blessings', holidays: [{ name: 'Day of Small Gifts', month: 2, day: 20, about: 'neighbours leave small gifts on doorsteps' }] },
  { id: 'free-cities', greeting: 'a handshake and a quick bargain of news', taboos: ['breaking a sworn price', 'wearing guild colours you have not earned'], speech: 'brisk, mixed with traders’ words from far ports', holidays: [{ name: 'Charter Day', month: 7, day: 1, about: 'the city celebrates its charter with parades and free ale' }] },
  { id: 'marsh-folk', greeting: 'touching your brow, then the other’s hand', taboos: ['stepping over a sleeping person', 'killing a heron'], speech: 'soft and sing-song, with many words for water', holidays: [{ name: 'Eel Fair', month: 10, day: 14, about: 'the autumn eel catch is smoked and shared' }] },
  { id: 'northern-holds', greeting: 'a short bow and naming your hold', taboos: ['leaving a guest without salt', 'turning your back on the hearth'], speech: 'blunt and few-worded', holidays: [{ name: 'Long Night', month: 12, day: 22, about: 'fires burn all night to call back the sun' }] },
];

export function customsFor(world: Readonly<World>, key: string): Customs {
  const t = CULTURES[Math.floor(stableRoll(world.id, 'culture', key) * CULTURES.length) % CULTURES.length]!;
  return { culture: t.id, greeting: t.greeting, taboos: t.taboos, holidays: t.holidays, speech: t.speech };
}

/** The customs where the player is (by realm, else by settlement). */
export function localCustoms(world: Readonly<World>): { key: string; customs: Customs } | null {
  const key = realmOf(world) ?? settlementHere(world);
  if (!key) return null;
  const c = world.living.customs[key];
  return c ? { key, customs: c } : null;
}

/** Today's holidays: the calendar's festivals and the local ones. */
export function holidaysToday(world: Readonly<World>, at = world.clock.seconds): { name: string; about: string }[] {
  const p = fromSeconds(at);
  const out = festivalsOn(calendarFor(world), p).map((f) => ({ name: f.name, about: f.about }));
  const c = localCustoms(world)?.customs;
  for (const h of c?.holidays ?? []) if (h.month === p.month && h.day === p.day) out.push({ name: h.name, about: h.about });
  return out;
}

/* ---------- places remember and change ---------- */

export function marksHere(world: Readonly<World>): PlaceMark[] {
  const chain = new Set(placeChain(world, world.player.placeId).map((p) => p.id));
  const now = world.clock.seconds;
  return world.living.marks.filter((m) => chain.has(m.placeId) && (m.until === null || m.until > now));
}

const CHANGES = [
  (n: string) => `A new shop has opened on the main street of ${n}.`,
  (n: string) => `A shop in ${n} has shut its doors for good; its owner could not pay what was owed.`,
  (n: string) => `Builders are putting up a new house on the edge of ${n}.`,
  (n: string) => `The old well in ${n} has been given a new roof and windlass.`,
  (n: string) => `A tavern in ${n} has changed hands, and the new keeper is changing everything.`,
  (n: string) => `Scaffolding stands round the temple in ${n}; the roof is being mended.`,
];

/** Once in a while a known town changes a little (new shops, closures, building). */
export function townChange(world: Readonly<World>, placeId: string, at: number): Patch[] {
  const day = Math.floor(at / DAY);
  if (stableRoll(world.id, 'change', placeId, day) >= 0.15 / 30) return [];
  const p = world.places[placeId];
  if (!p) return [];
  const text = CHANGES[Math.floor(stableRoll(world.id, 'change-kind', placeId, day) * CHANGES.length) % CHANGES.length]!(placeLabel(p));
  const s = siteOf(world, placeId);
  return [
    { type: 'living.mark', payload: { placeId, kind: 'change', text, until: at + 120 * DAY, known: false } },
    { type: 'news.add', payload: { kind: 'street', text, origin: s ? { x: s.x, y: s.y } : null, play: false } },
  ];
}

/* ---------- sickness going round ---------- */

/** A rare outbreak in a settlement: more likely in hard times (shortage, war), the flux in summer, coughs in winter. */
export function outbreakRoll(world: Readonly<World>, placeId: string, at: number): Outbreak | null {
  if (world.living.outbreaks.some((o) => o.placeId === placeId && o.until > at)) return null;
  const day = Math.floor(at / DAY);
  const season = seasonAt(world, at);
  const hard = world.economy.shocks.some((s) => s.factor >= 1.5 && s.from <= at && s.until >= at);
  const war = Object.values(world.factions.list).some((f) => Object.values(f.relations).some((r) => r.war));
  const p = 0.0012 * (hard ? 2 : 1) * (war ? 1.6 : 1) * (season === 'winter' || season === 'summer' ? 1.4 : 1);
  if (stableRoll(world.id, 'outbreak', placeId, day) >= p) return null;
  const r = stableRoll(world.id, 'outbreak-kind', placeId, day);
  const diseaseId = season === 'summer' ? (r < 0.45 ? 'bloody-flux' : r < 0.8 ? 'head-cold' : 'grippe') : season === 'winter' ? (r < 0.45 ? 'grippe' : r < 0.9 ? 'head-cold' : 'lung-fever') : r < 0.6 ? 'head-cold' : r < 0.9 ? 'grippe' : 'bloody-flux';
  if (!DISEASES[diseaseId]) return null;
  const why = hard ? 'hunger has left people weak' : war ? 'soldiers and refugees on the move brought it' : season === 'summer' ? 'bad water in the heat' : season === 'winter' ? 'people crowded indoors' : 'it came in with travellers';
  return { id: `ob-${placeId}-${day}`.slice(0, 80), placeId, diseaseId, since: at, until: at + Math.round((20 + stableRoll(world.id, 'ob-len', placeId, day) * 25) * DAY), spread: 0.05, why };
}

/** How far it has spread: it rises for a third of its course, then falls away. */
export function outbreakSpread(o: Outbreak, at: number): number {
  const t = (at - o.since) / Math.max(1, o.until - o.since);
  const peak = DISEASES[o.diseaseId]?.lethal ? 0.25 : 0.4;
  return Math.max(0, Math.round((t < 0.35 ? (t / 0.35) * peak : peak * (1 - (t - 0.35) / 0.65)) * 1000) / 1000);
}

export function outbreakHere(world: Readonly<World>): Outbreak | null {
  const town = settlementHere(world);
  const now = world.clock.seconds;
  return world.living.outbreaks.find((o) => o.placeId === town && o.until > now && o.since <= now) ?? null;
}

export function spreadWord(s: number): string {
  return s >= 0.3 ? 'half the town seems to be down with it' : s >= 0.15 ? 'many households have someone sick' : s >= 0.05 ? 'a few households have it' : 'it is dying out';
}

/* ---------- notice boards ---------- */

export interface Notice {
  kind: 'wanted' | 'work' | 'banns' | 'funeral' | 'warning' | 'festival' | 'law';
  text: string;
  /** A job one can take from the board. */
  job?: { title: string; employer: string; days: string; hours: string; wageSg: number; skill: string | null };
  lawNoticeId?: string;
}

/** The board in the town square: wanted posters, work going, banns, funerals, warnings and festivals. Renewed weekly. */
export function noticeBoard(world: Readonly<World>, work: { text: string; wage: number; jobs: string[] }, names: { employer: string[] }): Notice[] {
  const town = settlementHere(world);
  if (!town) return [];
  const now = world.clock.seconds;
  const week = Math.floor(now / (7 * DAY));
  const out: Notice[] = [];
  const realm = realmOf(world);
  for (const n of Object.values(world.law.notices)) {
    if (!n.active || n.jurisdiction !== realm) continue;
    const who = n.culprit === PLAYER ? 'someone' : (world.npcs[n.culprit] ? npcLabel(world.npcs[n.culprit]!) : 'someone');
    out.push({ kind: 'wanted', text: `WANTED: ${n.description || who}${n.bounty > 0 ? ' (a reward is offered)' : ''}.`, lawNoticeId: n.id });
  }
  const jobs = work.jobs.filter((_, i) => stableRoll(world.id, 'board-job', town, week, i) < 0.75).slice(0, 2);
  for (const [i, title] of jobs.entries()) {
    const employer = names.employer[Math.floor(stableRoll(world.id, 'board-emp', town, week, i) * names.employer.length) % names.employer.length]!;
    const wageSg = Math.round(work.wage * (0.9 + stableRoll(world.id, 'board-wage', town, week, i) * 0.25) * 100) / 100;
    out.push({ kind: 'work', text: `Wanted: a ${title}. Apply to ${employer}.`, job: { title, employer, days: 'six days a week', hours: 'dawn to dusk', wageSg, skill: null } });
  }
  for (const e of world.life.events) {
    if (!e.attendable || e.when < now || e.when - now > (e.kind === 'wedding' ? 70 : 14) * DAY || !e.placeId || mapPlaceFor(world, e.placeId)?.id !== town) continue;
    if (e.kind === 'wedding') out.push({ kind: 'banns', text: `Banns: ${e.text.replace(/^The wedding of /, '').replace(/\.$/, '')} will be wed. Speak now if you know why not.` });
    if (e.kind === 'funeral') out.push({ kind: 'funeral', text: `${e.text.replace(/\.$/, '')} will be held soon; all who knew them are welcome.` });
  }
  const ob = outbreakHere(world);
  if (ob) out.push({ kind: 'warning', text: `By order of the council: those with ${DISEASES[ob.diseaseId]?.name ?? 'the sickness'} are to keep to their homes.` });
  const cal = calendarFor(world);
  for (let d = 1; d <= 7; d++) {
    for (const f of festivalsOn(cal, fromSeconds(now + d * DAY))) out.push({ kind: 'festival', text: `${f.name} in ${d === 1 ? 'a day' : `${d} days`}: ${f.about}.` });
  }
  return out.slice(0, 10);
}

export const EMPLOYERS = ['Farmer Aldo at the south fields', 'Mistress Hale at the Gilded Goose', 'the reeve’s steward', 'Goodwife Marra by the mill', 'the carters’ yard by the east gate', 'Master Joss the cooper'];

export const LIVING_HOUR = HOUR;
