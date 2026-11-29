import { z } from 'zod';
import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { isCarried } from '../inventory/rules';
import type { HudWord, TrackerModule } from '../tracker/framework';
import { findPlace, slug } from '../tracker/delta';
import { playerRef } from '../time';
import { antiMagicWorn, magicHourly, naturalSense, strongest, zonesHere } from './engine';
import { faithDay, faithLines, tenetBroken } from './faith';
import { MAGIC } from './packs';
import { HORROR_LOSS, psycheDay, psycheLines, sanityLoss, sanityStage } from './sanity';
import type { Components, Spell, ZoneKind } from './schema';
import { EFFECTS, ESSENCE_IDS, FORMS, ZONE_KINDS } from './schema';
import { manaWord, spellFromTemplate } from './spells';
import { MAGIC_PATCHES } from './patches';

export * from './schema';
export * from './packs';
export * from './spells';
export * from './engine';
export * from './faith';
export * from './sanity';
export * from './patches';

const DAY = 86400;
const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));
const Sev = z.coerce.number().transform((n) => Math.max(1, Math.min(5, Math.round(Number.isFinite(n) ? n : 1))));

export const MagicDeltaShape = {
  spellLearned: z
    .object({
      name: Str(80).describe('The spell'),
      essence: Str(20).describe(`${ESSENCE_IDS.join(', ')}`),
      effect: Str(20).nullable().default(null).describe(EFFECTS.join(', ')),
      form: Str(20).nullable().default(null).describe(FORMS.join(', ')),
      from: Str(80).default('').describe('Who or what taught it (a teacher, a book, a scroll)'),
    })
    .nullable()
    .default(null)
    .describe('A spell the player character learned in this exchange; else null'),
  magicPlace: z
    .object({
      place: Str(120).nullable().default(null).describe('A known place name; null = right here'),
      kind: Str(20).describe(`${ZONE_KINDS.join(', ')} (jam = warding runes or someone smothering magic; wild = wild magic; ley = a ley line; holy = a temple or sacred ground; dark = a cursed or blood-soaked place)`),
      strength: Sev.describe('1 faint .. 5 overwhelming'),
      note: Str(200).default(''),
    })
    .nullable()
    .default(null)
    .describe('Magic that belongs to a place, newly shown in this exchange; else null'),
  faith: z
    .object({
      prayed: z.boolean().default(false),
      ritual: z.boolean().default(false),
      tenetKept: Str(200).nullable().default(null).describe("One of their god's tenets clearly kept, in words"),
      tenetBroken: Str(200).nullable().default(null).describe("One of their god's tenets or prohibitions broken, in words"),
      severity: Sev.default(2),
    })
    .nullable()
    .default(null)
    .describe('Only if the player character has a god and this exchange touched their faith; else null'),
  horror: z
    .object({ what: Str(200), severity: Sev.describe('1 unsettling .. 5 mind-breaking') })
    .nullable()
    .default(null)
    .describe('Something the player character went through that shakes the mind (the dead walking, torture, an eldritch thing); else null'),
  unreal: z.object({ text: Str(200).describe('What they perceived'), truth: Str(200).describe('What really was there') }).nullable().default(null).describe('Something they perceived that was not real (an illusion, a glamour, a drug, madness); else null'),
  trauma: z.object({ text: Str(200), trigger: Str(120).default(''), conditioned: z.boolean().default(false) }).nullable().default(null).describe('A lasting scar on the mind from this exchange (breaking under interrogation, near death, being conditioned); else null'),
};

export const MAGIC_INSTRUCTIONS = ['- spellLearned/magicPlace/faith/horror/unreal/trauma: only when it happens in this exchange; most exchanges have none.'];

type MagicDelta = {
  spellLearned: { name: string; essence: string; effect: string | null; form: string | null; from: string } | null;
  magicPlace: { place: string | null; kind: string; strength: number; note: string } | null;
  faith: { prayed: boolean; ritual: boolean; tenetKept: string | null; tenetBroken: string | null; severity: number } | null;
  horror: { what: string; severity: number } | null;
  unreal: { text: string; truth: string } | null;
  trauma: { text: string; trigger: string; conditioned: boolean } | null;
};

function pick<T extends string>(list: readonly T[], raw: string | null, fallback: T): T {
  const t = (raw ?? '').trim().toLowerCase();
  return list.find((x) => x === t) ?? list.find((x) => t.includes(x)) ?? fallback;
}

/** A spell the story taught: a pack spell if the name matches, else a modest spell built from the words. */
export function learnedSpell(world: Readonly<World>, s: NonNullable<MagicDelta['spellLearned']>): Spell {
  const at = world.clock.seconds;
  const n = s.name.toLowerCase();
  const hit = Object.entries(MAGIC.spells).find(([id, t]) => t.name.toLowerCase() === n || id === slug(n));
  const source = s.from ? `taught by ${s.from}`.slice(0, 80) : 'learned in the story';
  if (hit) return spellFromTemplate(hit[0], hit[1], source, at);
  const essence = pick(ESSENCE_IDS, s.essence, 'raw');
  const effect = pick(EFFECTS, s.effect, 'reveal');
  const form = pick(FORMS, s.form, effect === 'harm' ? 'bolt' : 'touch');
  const c: Components = { essence, form, effect, power: 2, rangeM: form === 'bolt' || form === 'cone' ? 15 : form === 'burst' ? 10 : 1, areaM: form === 'burst' || form === 'zone' ? 3 : 0, durationS: ['shield', 'cloak', 'light', 'warm', 'charm'].includes(effect) ? 600 : 0, extras: [] };
  return { id: `sp-${slug(s.name)}`.slice(0, 80), name: s.name.slice(0, 80) || 'A spell', school: essence === 'dark' ? 'eldritch' : '', about: `learned: ${s.name}`.slice(0, 300), source, learned: at, casts: 0, ...c };
}

export function magicAfter(world: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const d = raw as unknown as MagicDelta;
  const out: Patch[] = [];
  if (d.spellLearned?.name) {
    const sp = learnedSpell(world, d.spellLearned);
    if (!world.magic.grimoire[sp.id]) out.push({ type: 'magic.learn', payload: { spell: sp } });
  }
  if (d.magicPlace) {
    const place = (d.magicPlace.place ? findPlace(world, d.magicPlace.place) : undefined) ?? (world.player.placeId ? world.places[world.player.placeId] : undefined);
    const kind = pick(ZONE_KINDS, d.magicPlace.kind, 'ley') as ZoneKind;
    if (place) out.push({ type: 'magic.zone', payload: { placeId: place.id, kind, strength: d.magicPlace.strength * 2, radiusM: kind === 'jam' ? 30 : 200, by: kind === 'jam' ? 'runes' : 'land', drainPerHour: 0, until: null, known: true, note: d.magicPlace.note.slice(0, 300) } });
    else notes.push('magicPlace: no place to put it');
  }
  if (d.faith && world.faith.god) {
    if (d.faith.tenetBroken) out.push(...tenetBroken(world, d.faith.tenetBroken, d.faith.severity));
    if (d.faith.tenetKept) out.push({ type: 'faith.kept', payload: { text: d.faith.tenetKept } });
    if (d.faith.prayed || d.faith.ritual) out.push({ type: 'faith.favor', payload: { delta: d.faith.ritual ? 4 : 1, why: d.faith.ritual ? 'a ritual in the story' : 'prayer in the story', prayer: d.faith.prayed, ritual: d.faith.ritual } });
  }
  if (d.horror) out.push(...sanityLoss(world, HORROR_LOSS[d.horror.severity] ?? 5, d.horror.what));
  if (d.unreal?.text) out.push({ type: 'psyche.unreal', payload: { text: d.unreal.text, truth: d.unreal.truth } });
  if (d.trauma?.text) out.push({ type: 'psyche.trauma', payload: { kind: d.trauma.conditioned ? 'conditioning' : 'trauma', text: d.trauma.text, trigger: d.trauma.trigger, strength: 0.7 } });
  return out;
}

/** Items whose enchantments pause today: inside a jam (the player's, or lying in a jammed place). */
function jammedItems(world: Readonly<World>): string[] {
  const out: string[] = [];
  const playerJammed = Boolean(strongest(zonesHere(world), 'jam'));
  for (const e of world.magic.enchantments) {
    const it = world.items[e.itemId];
    if (!it) continue;
    if (isCarried(world, it)) {
      if (playerJammed) out.push(it.id);
    } else if (it.loc.at === 'place' && it.loc.placeId && strongest(zonesHere(world, it.loc.placeId), 'jam')) out.push(it.id);
  }
  return out;
}

/** A true dream for those with the gift: the next thing the director has in store, as images. */
function trueDream(world: Readonly<World>, at: number): string | null {
  const gift = world.character.draft?.esoteric?.prophecy;
  if (!gift) return null;
  const day = Math.floor(at / DAY);
  if (stableRoll(world.id, 'dream', day) > 0.3) return null;
  const beat = world.director.beats.filter((b) => !b.told && b.kind === 'event' && b.at > at - DAY).sort((a, b) => a.at - b.at)[0];
  return beat ? `${beat.text}` : null;
}

export function magicDayTick(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  const day = Math.floor(at / DAY);
  if (day > world.magic.lastDay) out.push({ type: 'magic.day', payload: { day, jammed: jammedItems(world) } });
  out.push(...faithDay(world, at), ...psycheDay(world, at, trueDream(world, at)));
  return out;
}

export function magicLines(world: Readonly<World>): string[] {
  const who = playerRef(world);
  const m = world.magic;
  const out: string[] = [];
  if (m.init && m.path !== 'none') {
    const spells = Object.values(m.grimoire);
    out.push(`${who}'s mana: ${manaWord(m.mana, m.maxMana)}${spells.length ? `. Spells they know: ${spells.map((s) => s.name).join(', ')}` : ''}. Casting costs mana and there is no overcasting; at no mana they cannot cast at all.`);
    if (m.path === 'dark') out.push(`${who} practises dark magic: forbidden, hunted, a crime if seen; it eats at the sanity of those who use it.`);
  }
  const anti = antiMagicWorn(world);
  if (anti) out.push(anti.charged ? `${anti.name} smothers ${who}'s magic: no spell can take shape while it holds its charge.` : `${anti.name} has run out of charge; it no longer stops magic.`);
  for (const z of zonesHere(world).filter((x) => x.known)) {
    const what = { jam: 'the mana here is jammed: spells fizzle unless far stronger than the jam', wild: 'wild magic: spells come out twisted', ley: 'a ley line runs here: mana returns faster', holy: 'holy ground: divine magic is stronger', dark: 'a dark place: dark magic comes easier here' }[z.kind];
    out.push(`Magic here: ${what}${z.note ? ` (${z.note})` : ''}.`);
  }
  for (const a of m.active.filter((x) => x.until > world.clock.seconds)) out.push(`Active spell: ${a.name} on ${a.target === 'self' ? who : a.target}.`);
  const ench = m.enchantments.filter((e) => world.items[e.itemId] && isCarried(world, world.items[e.itemId]!));
  for (const e of ench.slice(0, 4)) out.push(`${world.items[e.itemId]!.name} holds ${e.spellName}${e.paused ? ' (paused by the jam)' : e.charge < 0.25 ? ' (nearly faded)' : ''}.`);
  if (m.sensed.length > 0) out.push(...m.sensed.map((s) => `[${s}]`));
  const felt = naturalSense(world);
  if (felt.length) out.push(...felt.map((s) => `[${who} feels it: ${s}]`));
  out.push(...faithLines(world, who), ...psycheLines(world, who));
  return out;
}

function magicHud(world: Readonly<World>): HudWord[] {
  const out: HudWord[] = [];
  const m = world.magic;
  if (m.init && m.path !== 'none' && m.maxMana > 0 && m.mana / m.maxMana < 0.15) out.push({ word: `mana ${manaWord(m.mana, m.maxMana)}`, urgency: 45 });
  const { stage } = sanityStage(world.psyche.sanity);
  if (stage === 'hallucinations' || stage === 'compulsions' || stage === 'madness') out.push({ word: 'mind fraying', urgency: 60 });
  else if (stage !== 'sound') out.push({ word: 'uneasy mind', urgency: 30 });
  return out;
}

/** Magic, faith and the mind (W6). */
export const magicModule: TrackerModule = {
  id: 'magic',
  label: 'Magic, faith and the mind',
  fields: [
    { id: 'magic.mana', label: 'Mana, spells and enchantments', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'magic.mind', label: 'Sanity (words only)', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
  ],
  patches: MAGIC_PATCHES,
  tickers: [
    { id: 'magic.hourly', lod: 'region', run: (w, at) => magicHourly(w, at) },
    { id: 'magic.daily', lod: 'world', run: (w, at) => magicDayTick(w, at) },
  ],
  delta: {
    shape: MagicDeltaShape,
    instructions: MAGIC_INSTRUCTIONS,
    before: (w) => {
      const out: Patch[] = [];
      if (w.magic.sensed.length > 0) out.push({ type: 'magic.told', payload: {} });
      if (w.faith.voice && !w.faith.voice.told) out.push({ type: 'faith.told', payload: {} });
      if ((w.psyche.compulsion && !w.psyche.compulsion.told) || (w.psyche.dream && !w.psyche.dream.told)) out.push({ type: 'psyche.told', payload: {} });
      return out;
    },
    after: (w, d, _ctx, notes) => magicAfter(w, d, notes),
  },
  prompt: (world) => magicLines(world),
  hudWords: (world) => magicHud(world),
};

