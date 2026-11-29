import { z } from 'zod';
import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { DISEASES } from '../body/packs';
import { PLAYER } from '../people/schema';
import type { TrackerModule } from '../tracker/framework';
import { findPlace } from '../tracker/delta';
import { mapPlaceFor } from '../travel/geo';
import { placeLabel } from '../tracker/views';
import { playerRef } from '../time';
import { fromSeconds, seasonState } from '../time/calendar';
import {
  areaDay,
  areaFor,
  boldPredators,
  crowdLines,
  customsFor,
  holidaysToday,
  localCustoms,
  marksHere,
  newArea,
  outbreakHere,
  outbreakRoll,
  outbreakSpread,
  plentyWord,
  settlementHere,
  SPECIES,
  speciesOf,
  spreadWord,
  townChange,
  townRhythm,
} from './engine';
import { LIVING_PATCHES } from './patches';
import type { MarkKind } from './schema';
import { MARK_KINDS } from './schema';
import { realmOf } from '../economy/money';

export * from './schema';
export * from './engine';
export * from './patches';

const DAY = 86400;
const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

export const LivingDeltaShape = {
  hunted: z
    .array(z.object({ animal: Str(40).describe('What was taken ("rabbits", "a stag", "trout")'), count: z.coerce.number().default(1) }))
    .max(4)
    .nullable()
    .default(null)
    .describe('Animals the player (or their party) hunted, trapped or fished in this exchange; else null'),
  placeMark: z
    .object({
      place: Str(120).nullable().default(null).describe('Where, a known place name; null = right here'),
      kind: z.string().describe(`${MARK_KINDS.join(', ')} (memorial, a lasting stain, damage that needs mending, an event people will remember, a change to the place)`),
      text: Str(300).describe('What is left behind, one sentence'),
    })
    .nullable()
    .default(null)
    .describe('Something lasting this exchange left on a place (blood on the floor, a burned roof, a fresh grave); else null'),
  customBroken: Str(300).nullable().default(null).describe('A local custom or taboo the player broke in this exchange, in words; else null'),
};

export const LIVING_INSTRUCTIONS = ['- hunted/placeMark/customBroken: only when it happens in this exchange.'];

type LivingDelta = { hunted: { animal: string; count: number }[] | null; placeMark: { place: string | null; kind: string; text: string } | null; customBroken: string | null };

const MARK_DAYS: Record<MarkKind, number | null> = { memorial: null, stain: 30, damage: 120, event: 365, change: 180 };

/** The living world from one exchange: hunting takes from the land, places keep marks, broken customs are noticed. */
export function livingAfter(world: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const d = raw as unknown as LivingDelta;
  const out: Patch[] = [];
  const now = world.clock.seconds;
  const areaId = mapPlaceFor(world, world.player.placeId)?.id ?? null;
  if (d.hunted?.length && areaId) {
    let area = world.living.areas[areaId];
    if (!area) {
      area = newArea(world, areaId, Math.floor(now / DAY));
      out.push({ type: 'living.area', payload: area });
    }
    for (const h of d.hunted) {
      const sp = speciesOf(h.animal);
      if (!sp || !area.species[sp]) {
        if (sp) notes.push(`No ${sp} live around here; hunt not counted`);
        continue;
      }
      const share = Math.min(0.5, Math.max(0, Number(h.count) || 1) / SPECIES[sp]!.capacity);
      out.push({ type: 'living.hunt', payload: { placeId: areaId, species: sp, share: Math.round(share * 10000) / 10000 } });
    }
  }
  if (d.placeMark?.text) {
    const place = (d.placeMark.place ? findPlace(world, d.placeMark.place) : undefined) ?? (world.player.placeId ? world.places[world.player.placeId] : undefined);
    const k = d.placeMark.kind.toLowerCase();
    const kind: MarkKind = (MARK_KINDS as readonly string[]).includes(k) ? (k as MarkKind) : /grave|memor|shrine/.test(k) ? 'memorial' : /blood|stain|scorch/.test(k) ? 'stain' : /burn|broke|damage|ruin/.test(k) ? 'damage' : 'event';
    const days = MARK_DAYS[kind];
    if (place) out.push({ type: 'living.mark', payload: { placeId: place.id, kind, text: d.placeMark.text, until: days === null ? null : now + days * DAY, known: true } });
  }
  if (d.customBroken) {
    out.push({ type: 'living.broken', payload: { placeId: world.player.placeId, text: d.customBroken } });
    for (const id of world.scene.present.slice(0, 8)) {
      out.push({ type: 'people.bond', payload: { from: id, to: PLAYER, changes: { respect: -4, trust: -2 }, why: `broke a custom: ${d.customBroken}`.slice(0, 160), cause: null } });
      out.push({ type: 'life.moodlet', payload: { subject: id, key: 'offended', label: 'offended by a stranger’s manners', weight: -3, hours: 24, cause: d.customBroken.slice(0, 160) } });
    }
  }
  return out;
}

/** Once a day: the animals, the towns the player knows, sicknesses, customs, marks settling, festivals. */
export function livingDayTick(world: Readonly<World>, at: number): Patch[] {
  const day = Math.floor(at / DAY);
  if (day <= world.living.lastDay) return [];
  const out: Patch[] = [];
  const here = mapPlaceFor(world, world.player.placeId)?.id ?? null;
  if (here && !world.living.areas[here]) out.push({ type: 'living.area', payload: newArea(world, here, day) });
  for (const a of Object.values(world.living.areas)) if (a.lastDay < day) out.push({ type: 'living.area', payload: areaDay(world, a, at) });
  // Towns the player has been to change a little, and sometimes a sickness goes round.
  for (const p of Object.values(world.places)) {
    if (p.kind !== 'settlement' || p.firstVisited === null) continue;
    out.push(...townChange(world, p.id, at));
    const ob = outbreakRoll(world, p.id, at);
    if (ob) out.push({ type: 'living.outbreak', payload: ob });
  }
  for (const o of world.living.outbreaks) {
    if (o.until <= at - DAY) continue;
    const spread = outbreakSpread(o, at);
    if (Math.abs(spread - o.spread) >= 0.005) out.push({ type: 'living.outbreak', payload: { ...o, spread } });
  }
  // Catching it: a small daily chance while it goes round where the player is.
  const ob = outbreakHere(world);
  if (ob && !world.body.diseases.some((x) => x.diseaseId === ob.diseaseId) && stableRoll(world.id, 'catch', ob.id, day) < outbreakSpread(ob, at) * 0.08) out.push({ type: 'body.disease.add', payload: { diseaseId: ob.diseaseId, known: false } });
  const key = realmOf(world) ?? settlementHere(world);
  if (key && !world.living.customs[key]) out.push({ type: 'living.customs', payload: { key, customs: customsFor(world, key) } });
  if (world.living.marks.some((m) => m.until !== null && m.until <= at)) out.push({ type: 'living.marks.settle', payload: { at } });
  const fest = holidaysToday(world, at);
  if (fest.length > 0 && settlementHere(world)) out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: 'festival', label: `${fest[0]!.name} in town`, weight: 4, hours: 20, cause: fest[0]!.about.slice(0, 160) } });
  out.push({ type: 'living.day', payload: { day } });
  return out;
}

/** The living world in words for the narrator. */
export function livingLines(world: Readonly<World>): string[] {
  const out: string[] = [];
  out.push(...townRhythm(world), ...crowdLines(world));
  for (const h of holidaysToday(world)) out.push(`Today is ${h.name}: ${h.about}.`);
  const c = localCustoms(world)?.customs;
  if (c) out.push(`Local ways: people greet with ${c.greeting}; taboo here: ${c.taboos.join(', ')}; speech is ${c.speech}.`);
  const ob = outbreakHere(world);
  if (ob) out.push(`A ${DISEASES[ob.diseaseId]?.name ?? 'sickness'} is going round here (${spreadWord(ob.spread)}; ${ob.why}).`);
  const area = areaFor(world);
  const kind = world.player.placeId ? world.places[world.player.placeId]?.kind : undefined;
  if (area) {
    const outdoors = kind === 'outdoors' || kind === 'region' || world.travel.journey !== null;
    if (outdoors) {
      const parts = Object.entries(area.species)
        .filter(([id]) => id !== 'fish' || Object.values(world.geo.sites).some((s) => s.coast && s.placeId === area.placeId))
        .map(([id, p]) => `${SPECIES[id]!.plural} ${plentyWord(p.n)}${p.hunted > 0.15 ? ' (hunted hard lately)' : ''}`);
      if (parts.length) out.push(`Game around here: ${parts.join(', ')}.`);
    }
    if (boldPredators(world, area)) out.push('Wolves are hungry and bold this season; they have been seen close to farms and the road.');
    if (area.pests >= 0.5 && settlementHere(world)) out.push(`Rats and mice are ${area.pests >= 0.8 ? 'everywhere, in the grain and the walls' : 'a nuisance in the granaries and kitchens'}.`);
  }
  for (const m of marksHere(world).slice(-4)) {
    const p = world.places[m.placeId];
    out.push(m.kind === 'event' ? `Locals still talk about it at ${p ? placeLabel(p) : 'this place'}: ${m.text}` : `${p ? placeLabel(p) : 'Here'}: ${m.text}`);
  }
  const broken = world.living.broken.filter((b) => !b.told);
  if (broken.length > 0) out.push(`[${playerRef(world)} broke a local custom (${broken.map((b) => b.text).join('; ')}); people noticed and think less of them for it.]`);
  return out;
}

/** What the living world gives the director: sickness, hungry predators, vermin. */
export function livingPressures(world: Readonly<World>): { id: string; text: string; who: string; theme: 'danger' | 'hardship'; heat: number; candidate: { kind: 'event' | 'nudge'; text: string; cause: string; darkness: number; plausibility: number; signs: string[]; inDays: number } }[] {
  const out: ReturnType<typeof livingPressures> = [];
  const who = playerRef(world);
  const ob = outbreakHere(world);
  if (ob) {
    const name = DISEASES[ob.diseaseId]?.name ?? 'the sickness';
    out.push({ id: `living:outbreak:${ob.id}`, text: `${name} is going round the town (${spreadWord(ob.spread)})`, who: '', theme: 'hardship', heat: Math.round(25 + ob.spread * 80), candidate: { kind: 'event', text: `Someone ${who} knows falls ill with ${name}.`, cause: `${name} spreads from house to house`, darkness: DISEASES[ob.diseaseId]?.lethal ? 0.5 : 0.2, plausibility: 0.6, signs: [`Coughing behind shutters along the street.`], inDays: 1 } });
  }
  const area = areaFor(world);
  if (area && boldPredators(world, area)) {
    const season = seasonState(fromSeconds(world.clock.seconds), world.settings.latitude).season;
    out.push({ id: `living:wolves:${area.placeId}`, text: `wolves are hungry${season === 'winter' ? ' in the winter' : ''} and game is short around ${world.places[area.placeId] ? placeLabel(world.places[area.placeId]!) : 'here'}`, who: 'wolves', theme: 'danger', heat: 45, candidate: { kind: 'event', text: 'Wolves take a sheep from a farm nearby, and the farmers talk of a hunt.', cause: 'there is too little game to feed the pack', darkness: 0.35, plausibility: 0.7, signs: ['Howling close to the fences at night.'], inDays: 1 } });
  }
  if (area && area.pests >= 0.7 && settlementHere(world)) out.push({ id: `living:pests:${area.placeId}`, text: 'vermin are spoiling the stores in town', who: '', theme: 'hardship', heat: 25, candidate: { kind: 'event', text: 'Rats have got into a granary; grain prices tick up and a ratcatcher is hired.', cause: 'the vermin were left to grow', darkness: 0.1, plausibility: 0.7, signs: [], inDays: 1 } });
  return out;
}

/** The living world (W5): animals, town rhythms, customs, place memory, notice boards, sickness going round. */
export const livingModule: TrackerModule = {
  id: 'living',
  label: 'Living world',
  fields: [{ id: 'living.world', label: 'Town life, animals, customs and places', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  patches: LIVING_PATCHES,
  tickers: [{ id: 'living.daily', lod: 'world', run: (w, at) => livingDayTick(w, at) }],
  delta: {
    shape: LivingDeltaShape,
    instructions: LIVING_INSTRUCTIONS,
    before: (w) => (w.living.broken.some((b) => !b.told) ? [{ type: 'living.broken.told', payload: {} }] : []),
    after: (w, d, _ctx, notes) => livingAfter(w, d, notes),
  },
  prompt: (world) => livingLines(world),
};
