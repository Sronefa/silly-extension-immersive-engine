import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { dayOfYear, fromSeconds } from '../time/calendar';
import { insulation, restraints, worn } from '../inventory/rules';
import { weatherAt } from '../weather/model';
import type { Profile } from './profile';
import { bloodVolumeMl, currentAttributes, isLimb, lethalReserve, lethalWater, pain, profile, totalBleeding } from './profile';
import { DISEASES, WOUNDS } from './packs';
import type { AttributeId, Body, Wound } from './schema';

/**
 * The body over time. `integrate` moves needs, temperature, blood, wounds and diseases forward from
 * body.lastUpdate to `until` in small steps. It is pure given the world, so replays are exact; chance
 * (a festering wound, a chill that turns into lung fever) comes from stable rolls keyed by world and time.
 *
 * Anchors (adult human, mild climate, at rest): death from thirst in about 4 days, from hunger in about
 * 5 weeks, collapse after about 3 days without sleep, and hypothermia within hours when wet and cold.
 */

interface ActivityRates {
  /** Energy burn, multiples of resting (70 kcal/h for a 70 kg adult). */
  kcal: number;
  /** Water loss, multiples of resting (0.1 L/h). */
  water: number;
  /** Short-term fatigue per hour (negative recovers). */
  fatigue: number;
  /** Body heat from work, °C of felt warmth. */
  heat: number;
  /** Dirt and sweat per hour. */
  dirt: number;
  /** How healing goes. */
  heal: number;
  /** Chance per hour that a stitched or bandaged serious wound tears open. */
  reopen: number;
  exercise: Partial<Record<AttributeId, number>>;
}

const R = (kcal: number, water: number, fatigue: number, heat: number, dirt: number, heal: number, reopen: number, exercise: ActivityRates['exercise'] = {}): ActivityRates => ({
  kcal, water, fatigue, heat, dirt, heal, reopen, exercise,
});

export const ACTIVITY_RATES: Record<string, ActivityRates> = {
  sleep: R(0.95, 0.8, -40, 0, 0.3, 1.4, 0),
  rest: R(1.2, 1, -25, 0.5, 0.4, 1.2, 0),
  wait: R(1.25, 1, -20, 0.5, 0.4, 1.15, 0),
  talk: R(1.4, 1, -12, 1, 0.6, 1.1, 0, { charisma: 0.2, presence: 0.1 }),
  read: R(1.3, 1, -12, 0.5, 0.4, 1.15, 0, { intellect: 0.5 }),
  meal: R(1.5, 1, -15, 1, 0.6, 1.1, 0),
  drink: R(1.4, 1, -12, 1, 0.6, 1.1, 0),
  trade: R(1.6, 1.1, -6, 1.5, 0.8, 1, 0, { wits: 0.3, charisma: 0.2 }),
  ritual: R(1.3, 1, -12, 0.5, 0.4, 1.1, 0, { willpower: 0.4 }),
  wash: R(2, 1, -6, 1, 0, 1, 0),
  intimacy: R(3, 1.8, 14, 4, 3, 0.9, 0.04, { endurance: 0.1 }),
  action: R(2.5, 1.5, 6, 3, 1.5, 0.9, 0.03, { agility: 0.3, dexterity: 0.2 }),
  search: R(2.2, 1.3, 3, 2, 1.5, 0.95, 0.01, { perception: 0.5 }),
  craft: R(2, 1.3, 2, 2, 1.5, 1, 0.01, { dexterity: 0.5 }),
  walk: R(3.5, 2, 8, 4, 2, 0.85, 0.03, { endurance: 0.4, agility: 0.1 }),
  travel: R(4.2, 2.4, 10, 5, 2.5, 0.75, 0.05, { endurance: 0.6, strength: 0.2 }),
  work: R(3.5, 2.2, 9, 4, 3, 0.75, 0.05, { strength: 0.5, endurance: 0.4 }),
  fight: R(8, 4, 60, 10, 5, 0.4, 0.25, { strength: 0.8, agility: 0.8, endurance: 0.6 }),
  other: R(1.6, 1.1, -6, 1.5, 1, 1, 0.01),
};

export function rates(activity: string): ActivityRates {
  return ACTIVITY_RATES[activity] ?? ACTIVITY_RATES.other!;
}

const HOUR = 3600;
const STEP = 600;

/** Air temperature for the season, the hour and the latitude, °C (a smooth mild-climate model until weather arrives). */
export function seasonalAirC(seconds: number, latitude: number): number {
  const p = fromSeconds(seconds);
  const lat = Math.abs(latitude);
  const mean = 28 - 0.35 * lat;
  const amp = 2 + 0.2 * lat;
  const coldest = latitude >= 0 ? 20 : 202;
  const annual = -Math.cos(((dayOfYear(p) - coldest) / 365.25) * 2 * Math.PI);
  const hour = (seconds % 86400) / HOUR;
  const daily = -Math.cos(((hour - 3) / 24) * 2 * Math.PI) * 4.5;
  return mean + amp * annual + daily;
}

const SHELTER_OF_KIND: Record<string, Body['exposure']['shelter']> = {
  building: 'indoors', room: 'indoors', vehicle: 'shelter', district: 'open', settlement: 'open', region: 'open', outdoors: 'open', other: 'open',
};

export interface Environment {
  airC: number;
  shelter: Body['exposure']['shelter'];
  wind: number;
  /** Rain or snow falling on the player, 0..1 (0 under a roof). */
  precip: number;
  snow: boolean;
}

/** Where the body is: the story's reading for this place, else the season's air and the place's kind. */
export function environment(world: Readonly<World>, at: number): Environment {
  const e = world.body.exposure;
  const here = world.player.placeId;
  const fromStory = e.placeId === here;
  const kind = here ? world.places[here]?.kind : undefined;
  const shelter = fromStory ? e.shelter : kind ? (SHELTER_OF_KIND[kind] ?? 'open') : e.shelter;
  // Live weather drives the air, the wind and the rain; the mild model is the plain seasonal curve.
  const w = world.weather.mode === 'live' ? weatherAt(world, world.geo.pos.x, world.geo.pos.y, at) : null;
  let air = fromStory && e.ambientC !== null ? e.ambientC : w ? w.tempC : seasonalAirC(at, world.settings.latitude);
  if (shelter === 'indoors') air = 0.55 * air + 0.45 * 16;
  if (shelter === 'shelter') air += 4;
  if (shelter === 'hearth') air = Math.max(air, 21);
  const wind = shelter === 'open' ? (fromStory && e.ambientC !== null ? e.wind : w ? w.wind : fromStory ? e.wind : 1) : 0;
  const precip = shelter === 'open' && w ? w.precip : 0;
  return { airC: air, shelter, wind, precip, snow: Boolean(w && (w.kind === 'snow' || w.kind === 'sleet')) };
}

/** How much of the rain a cloak, coat and hood keep off, 0..0.85. */
export function rainCover(world: Readonly<World>): number {
  let c = 0;
  for (const i of worn(world)) {
    const g = i.garment;
    if (!g) continue;
    if ((g.layer === 'over' || g.layer === 'outer') && (g.slots.includes('shoulders') || g.slots.includes('torso'))) c = Math.max(c, i.tags.includes('waterproof') ? 0.8 : 0.5);
  }
  if (worn(world).some((i) => i.garment?.slots.includes('head') && i.garment.layer !== 'under')) c += 0.1;
  return Math.min(0.85, c);
}

/** Felt temperature at the skin, °C, from air, clothes, work, wind and wet. */
export function feltC(world: Readonly<World>, env: Environment, p: Profile, activity: string): number {
  const body = world.body;
  let felt = env.airC + insulation(world) * 6 + rates(activity).heat - env.wind * 3 - (body.needs.wet / 100) * 7;
  if (felt < 16) felt += p.race.coldTolerance * 1.5;
  if (felt > 28) felt -= p.race.heatTolerance * 1.5;
  return felt;
}

function feverC(body: Body): number {
  let f = 0;
  for (const d of body.diseases) if (d.stage === 'sick') f = Math.max(f, (DISEASES[d.diseaseId]?.fever ?? 0) * (0.5 + d.severity * 0.5));
  for (const w of body.wounds) if (w.infection > 50) f = Math.max(f, ((w.infection - 50) / 50) * 2.5);
  return f;
}

function roll(world: Readonly<World>, ...key: (string | number)[]): number {
  return stableRoll(world.id, ...key);
}

/** Status can change inside a step, so read it fresh (TypeScript narrows it otherwise). */
function isDead(body: Body): boolean {
  return (body.status as string) === 'dead';
}

/** Kill the body (once). */
function die(body: Body, reason: string): void {
  if (body.status === 'dead') return;
  body.status = 'dead';
  body.statusReason = reason;
}

/** Move the body forward to `until` (never past the clock). Mutates the draft. */
export function integrate(draft: World, until: number): void {
  const body = draft.body;
  const end = Math.min(until, draft.clock.seconds);
  if (end <= body.lastUpdate) {
    body.lastUpdate = Math.min(body.lastUpdate, draft.clock.seconds);
    return;
  }
  if (body.status === 'dead') {
    body.lastUpdate = end;
    return;
  }
  let t = body.lastUpdate;
  while (t < end && !isDead(body)) {
    const dt = Math.min(STEP, end - t);
    step(draft, t, dt);
    t += dt;
  }
  body.lastUpdate = end;
  body.wounds = body.wounds.filter((w) => w.healed < 1);
}

function step(world: World, t: number, dtS: number): void {
  const body = world.body;
  const n = body.needs;
  const h = dtS / HOUR;
  const p = profile(body, t);
  const asleep = body.status === 'asleep' || body.status === 'unconscious';
  const activity = body.status === 'awake' ? body.activity : 'sleep';
  const r = rates(activity);
  const cur = currentAttributes(body, t);
  const env = environment(world, t);

  // Food: the stomach digests into the reserve; the body burns by size, race and work.
  const digest = Math.min(n.stomachKcal, 260 * p.metabolic * h);
  n.stomachKcal -= digest;
  const burn = 70 * p.metabolic * p.needs.food * r.kcal * h;
  n.reserveKcal = Math.min(3000 * p.metabolic, n.reserveKcal + digest - burn);
  if (p.needs.food === 0) n.reserveKcal = Math.max(0, n.reserveKcal);
  if (n.reserveKcal <= -lethalReserve(body, p)) return die(body, 'starved to death');

  // Water: lost to breath, sweat and sickness; heat makes it worse.
  const felt = feltC(world, env, p, activity);
  // Sweat carries heat away at a water cost; the core only climbs when sweating can no longer keep up.
  const heat = felt > 26 ? 1 + (felt - 26) * 0.06 : 1;
  let loss = 0.1 * p.metabolic * p.needs.water * r.water * heat * h;
  for (const d of body.diseases) if (d.stage === 'sick') loss += (DISEASES[d.diseaseId]?.waterLossLph ?? 0) * p.metabolic * (0.5 + d.severity) * h;
  n.waterDeficitL += loss;
  if (n.waterDeficitL >= lethalWater(p)) return die(body, 'died of thirst');

  // Sleep: every waking hour owes half an hour of sleep; sleep pays it back by its quality.
  if (asleep) {
    const shelterQ = { hearth: 1, indoors: 1, shelter: 0.85, open: 0.7 }[env.shelter];
    const coldQ = n.coreC < 36 ? 0.6 : 1;
    const bound = restraints(world).wrists !== 'free' || restraints(world).ankles ? 0.8 : 1;
    const q = shelterQ * coldQ * bound * (1 - pain(body) / 220);
    // A big sleep debt is paid back faster: one long sleep restores most of three sleepless days.
    n.sleepNeedH = Math.max(0, n.sleepNeedH - q * h * (p.needs.sleep > 0 ? 1 : 0) * (0.9 + n.sleepNeedH / 16));
    n.awake = n.sleepNeedH < 2 ? 0 : n.awake;
    n.lastSleep = t + dtS;
  } else {
    n.awake += dtS;
    n.sleepNeedH += 0.5 * p.needs.sleep * h;
  }
  const endurance = Math.max(1, cur.endurance.value);
  const fat = r.fatigue > 0 ? (r.fatigue * 10) / endurance : r.fatigue;
  n.fatigue = Math.min(100, Math.max(0, n.fatigue + fat * h));

  // Temperature: the core drifts when the skin is too cold or too hot; small bodies drift fast.
  const size = Math.min(4, Math.max(0.6, (70 / p.massKg) ** 0.25));
  const target = 37 + feverC(body);
  const comfortLow = asleep ? 16 : 14;
  if (felt < comfortLow) {
    // Shivering holds the core at a level set by how cold it is; only real cold drags it down to the deadly range.
    const gap = comfortLow - felt;
    const floor = target - (gap * gap) / 36;
    if (n.coreC > floor) n.coreC = Math.max(floor, n.coreC - gap * 0.07 * size * h);
    else if (n.fatigue < 95) n.coreC = Math.min(floor, n.coreC + 0.5 * h);
  }
  else if (felt > 37) n.coreC += (felt - 37) * 0.1 * size * h;
  else n.coreC += Math.sign(target - n.coreC) * Math.min(Math.abs(target - n.coreC), 1.5 * h);
  if (felt >= comfortLow && n.coreC < target - 0.05 && target > 37) n.coreC = Math.min(target, n.coreC + 1.5 * h);
  n.coreC = Math.min(46, Math.max(10, n.coreC));
  if (n.coreC <= 28) return die(body, 'froze to death');
  if (n.coreC >= 42.5) return die(body, 'died of heatstroke');
  if (n.coreC < 34) n.chillH += h;
  else if (n.chillH > 0) {
    if (n.chillH >= 1.5 && !body.diseases.some((d) => d.diseaseId === 'lung-fever')) {
      const chance = Math.min(0.6, 0.12 * n.chillH);
      if (roll(world, 'chill', Math.floor(t / HOUR)) < chance) addDisease(world, 'lung-fever', t, false);
    }
    n.chillH = 0;
  }

  // Wet and dirt: rain soaks through what does not keep it off; clothes and skin dry by shelter and warmth.
  if (env.precip > 0) {
    const soak = env.precip * (env.snow ? (env.airC > 0 ? 25 : 8) : 70) * (1 - rainCover(world)) * h;
    n.wet = Math.min(100, n.wet + soak);
    for (const i of worn(world)) i.state.wet = Math.min(100, i.state.wet + soak * (i.garment?.layer === 'over' || i.garment?.layer === 'outer' ? 1.6 : 0.8));
  } else {
    const dry = { hearth: 50, indoors: 25, shelter: 14, open: 10 }[env.shelter] * (felt > 20 ? 1.5 : 1) * h;
    n.wet = Math.max(0, n.wet - dry);
    for (const i of worn(world)) i.state.wet = Math.max(0, i.state.wet - dry);
  }
  n.dirt = Math.min(100, n.dirt + r.dirt * h);

  // Stress follows the scene and pain; rest and sleep ease it.
  const stressTarget = Math.min(100, world.scene.tension * 0.8 + pain(body) * 0.3 + (restraints(world).items.length > 0 ? 20 : 0));
  if (stressTarget > n.stress) n.stress = Math.min(stressTarget, n.stress + 30 * h);
  else n.stress = Math.max(stressTarget, n.stress - (asleep ? 15 : 6) * h);

  // Blood: wounds bleed and clot; the body makes blood back when it is fed and watered.
  for (const w of body.wounds) n.bloodLossMl += w.bleeding * h;
  if (totalBleeding(body) < 5 && n.waterDeficitL < 0.05 * p.massKg) n.bloodLossMl = Math.max(0, n.bloodLossMl - 20 * p.metabolic * h);
  const bloodFrac = n.bloodLossMl / bloodVolumeMl(p);
  if (bloodFrac >= 0.4) return die(body, 'bled to death');

  stepWounds(world, t, h, activity, p);
  if (isDead(body)) return;
  stepDiseases(world, t, dtS);
  if (isDead(body)) return;

  // Exercise for the nightly growth tick.
  for (const [a, v] of Object.entries(r.exercise) as [AttributeId, number][]) {
    body.exercise[a] = (body.exercise[a] ?? 0) + v * h;
    if (v >= 0.3) body.lastUsed[a] = t;
  }

  // Consciousness: collapse from lack of sleep, blood loss, cold or heat; come round when it passes.
  const out =
    bloodFrac >= 0.3 ? 'fainted from blood loss' : n.coreC < 30 ? 'lost consciousness from the cold' : n.coreC > 41 ? 'collapsed from the heat' : n.sleepNeedH >= 36 ? 'collapsed from lack of sleep' : null;
  if (out && body.status !== 'unconscious') {
    body.status = 'unconscious';
    body.statusReason = out;
  } else if (!out && body.status === 'unconscious') {
    const stillSleepy = body.statusReason.includes('sleep') && n.sleepNeedH > 6;
    if (!stillSleepy) {
      body.status = body.activity === 'sleep' ? 'asleep' : 'awake';
      body.statusReason = '';
    }
  }
}

function stepWounds(world: World, t: number, h: number, activity: string, p: Profile): void {
  const body = world.body;
  const n = body.needs;
  const r = rates(activity);
  const fed = n.reserveKcal > -0.15 * lethalReserve(body, p) ? 1 : 0.6;
  const watered = n.waterDeficitL < 0.25 * lethalWater(p) ? 1 : 0.6;
  const rested = n.sleepNeedH < 16 ? 1 : 0.7;
  const immune = 0.55 * fed * rested;
  const hour = Math.floor(t / HOUR);
  for (const w of body.wounds) {
    const type = WOUNDS.types[w.type]!;
    // Clotting: small wounds stop by themselves; big ones need a dressing.
    const halfLife = w.severity <= 2 ? 0.4 : w.severity === 3 ? 1.5 : 8;
    w.bleeding *= 0.5 ** (h / halfLife);
    if (w.bleeding < 0.5) w.bleeding = 0;
    // Exertion tears dressed serious wounds open again.
    if (r.reopen > 0 && w.severity >= 3 && w.healed < 0.5 && (w.treatments.includes('stitched') || w.treatments.includes('bandaged'))) {
      if (roll(world, 'reopen', w.id, hour, Math.floor(t / 600)) < r.reopen * h) {
        w.reopened++;
        w.bleeding = Math.max(w.bleeding, (type.bleed[w.severity - 1] ?? 0) * 0.4);
        w.healed = Math.max(0, w.healed - 0.05);
        w.treatments = w.treatments.filter((x) => x !== 'stitched');
      }
    }
    // Infection: dirt in an open wound against the body's defences.
    if (type.open && w.healed < 0.9) {
      const dirt = 0.5 + n.dirt / 100;
      const grow = type.infect * w.contamination * dirt * 1.4 * (w.treatments.includes('salved') ? 0.4 : 1);
      w.infection = Math.min(100, Math.max(0, w.infection + (grow - immune) * h));
    } else w.infection = Math.max(0, w.infection - 1.5 * h);
    if (w.infection >= 100) {
      die(body, isLimb(w.part) ? `the rot in the ${w.part} spread into the blood` : `the wound on the ${w.part} festered and killed`);
      return;
    }
    // Healing on the calendar.
    const days = type.healDays * (WOUNDS.severityHeal[w.severity - 1] ?? 1);
    let m = r.heal * fed * watered;
    if (type.stitch && w.severity >= 2) m *= w.treatments.includes('stitched') ? 1.6 * (0.6 + w.quality * 0.5) : 1;
    if (w.treatments.includes('bandaged')) m *= 1.1;
    if (type.splint) m *= w.treatments.includes('splinted') ? 1 : 0.45;
    if (w.infection > 25) m *= Math.max(0.1, 1 - w.infection / 110);
    if (n.coreC < 35) m *= 0.6;
    w.healed = Math.min(1, w.healed + (m * h) / (days * 24));
    if (w.healed >= 1) {
      const scar = w.severity >= 3 || (w.severity >= 2 && type.stitch && !w.treatments.includes('stitched')) || w.type === 'burn';
      if (scar) body.marks.push(`a ${w.type === 'burn' ? 'burn scar' : 'scar'} on the ${w.part}`);
      if (type.splint && w.severity >= 2 && !w.treatments.includes('splinted')) body.marks.push(`a badly set bone in the ${w.part}`);
    }
  }
}

export function addDisease(world: World, diseaseId: string, t: number, known: boolean): void {
  const d = DISEASES[diseaseId];
  if (!d) return;
  const body = world.body;
  if (body.diseases.some((x) => x.diseaseId === diseaseId)) return;
  const id = `d-${diseaseId}-${t}`;
  const days = d.incubationDays[0] + roll(world, id, 'inc') * (d.incubationDays[1] - d.incubationDays[0]);
  body.diseases.push({ id, diseaseId, stage: 'incubating', since: t, until: t + Math.round(days * 86400), severity: 0.2, known });
}

function stepDiseases(world: World, t: number, dtS: number): void {
  const body = world.body;
  const n = body.needs;
  const now = t + dtS;
  const p = profile(body, t);
  const weak = n.fatigue > 70 || n.reserveKcal < -0.2 * lethalReserve(body, p) || n.coreC < 35.5 || n.sleepNeedH > 16 || n.waterDeficitL > 0.15 * lethalWater(p);
  const resting = body.activity === 'sleep' || body.activity === 'rest' || body.status !== 'awake';
  for (const d of body.diseases) {
    const pack = DISEASES[d.diseaseId];
    if (!pack) continue;
    if (d.stage === 'incubating' && now >= d.until) {
      const days = pack.sickDays[0] + roll(world, d.id, 'sick') * (pack.sickDays[1] - pack.sickDays[0]);
      d.stage = 'sick';
      d.since = d.until;
      d.until = d.since + Math.round(days * 86400);
      d.severity = 0.3;
      d.known = true;
    } else if (d.stage === 'sick') {
      const h = dtS / HOUR;
      d.severity = Math.min(1, Math.max(0.05, d.severity + (weak ? 0.012 : resting ? -0.006 : 0.001) * h));
      if (pack.lethal && d.severity >= 1) return die(body, `died of ${pack.name}`);
      if (now >= d.until) {
        d.stage = 'recovering';
        d.since = d.until;
        d.until = d.since + 2 * 86400;
      }
    }
  }
  body.diseases = body.diseases.filter((d) => !(d.stage === 'recovering' && now >= d.until));
}

/** A new wound with the pack's bleeding and a stable roll for how dirty it is. */
export function newWound(world: Readonly<World>, w: Pick<Wound, 'type' | 'part' | 'severity' | 'cause'>, at: number, index: number): Wound {
  const type = WOUNDS.types[w.type]!;
  const id = `w-${at}-${index}`;
  return {
    id,
    type: w.type,
    part: w.part,
    severity: w.severity,
    at,
    healed: 0,
    bleeding: type.bleed[w.severity - 1] ?? 0,
    contamination: type.open ? roll(world, id, 'dirt') : 0,
    infection: 0,
    treatments: [],
    quality: 0,
    reopened: 0,
    cause: w.cause,
  };
}

/** Nightly growth: exercise turns into trained gains (fast early, slow near potential); unused bodies slip gently. */
export function nightlyGrowth(draft: World, day: number): void {
  const body = draft.body;
  const p = profile(body);
  const sleptWell = body.needs.sleepNeedH < 10 ? 1 : 0.3;
  const fed = body.needs.reserveKcal > -0.2 * lethalReserve(body, p) ? 1 : 0.4;
  for (const [a, attr] of Object.entries(body.attributes) as [AttributeId, Body['attributes'][AttributeId]][]) {
    const e = body.exercise[a] ?? 0;
    const room = Math.max(0, 1 - attr.trained / Math.max(0.1, attr.potential));
    attr.trained = Math.min(attr.potential, attr.trained + e * 0.03 * room ** 1.5 * sleptWell * fed);
    const last = body.lastUsed[a];
    const idleDays = last === undefined ? 0 : (day * 86400 - last) / 86400;
    const physical = a === 'strength' || a === 'agility' || a === 'dexterity' || a === 'endurance';
    if (physical && idleDays > 10) attr.trained = Math.max(attr.potential * 0.55, attr.trained - 0.008);
    else if (!physical && idleDays > 60) attr.trained = Math.max(attr.potential * 0.6, attr.trained - 0.001);
  }
  body.exercise = {};
}
