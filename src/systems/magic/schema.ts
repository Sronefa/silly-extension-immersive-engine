import { z } from 'zod';

/**
 * Magic, faith and the mind (W6). Magic: the inner mana pool, essence affinities, the grimoire of component spells,
 * research, enchantments that fade, zones (jamming, wild magic, ley lines, holy and dark places), the spell that is
 * being held, and recent casts that sensers can feel. Faith: one god for life, Favor, broken tenets, being cut off.
 * Psyche: sanity on the agreed ladder, lasting madness, trauma and conditioning, and what the UI showed that was false.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();
const Text = z.string().max(300);

export const ESSENCE_IDS = ['fire', 'water', 'earth', 'air', 'frost', 'lightning', 'life', 'mind', 'illusion', 'light', 'raw', 'dark', 'divine'] as const;
export type EssenceId = (typeof ESSENCE_IDS)[number];
export const NORMAL_ESSENCES: readonly EssenceId[] = ['fire', 'water', 'earth', 'air', 'frost', 'lightning', 'life', 'mind', 'illusion', 'light'];
export const FORMS = ['self', 'touch', 'bolt', 'cone', 'burst', 'zone', 'item'] as const;
export type Form = (typeof FORMS)[number];
export const EFFECTS = ['harm', 'heal', 'shield', 'move', 'reveal', 'cloak', 'bind', 'charm', 'illusion', 'light', 'warm', 'dazzle', 'shape', 'nullify', 'curse', 'cleanse'] as const;
export type Effect = (typeof EFFECTS)[number];
export const EXTRAS = ['quick', 'silent', 'still', 'lasting', 'precise', 'subtle'] as const;
export type Extra = (typeof EXTRAS)[number];
export const PATHS = ['none', 'arcane', 'raw', 'dark', 'divine'] as const;
export type MagicPath = (typeof PATHS)[number];

/** A spell as component data: the engine works out cost, cast time and difficulty; the name and words are flavour. */
export const ComponentsSchema = z.object({
  essence: z.enum(ESSENCE_IDS),
  form: z.enum(FORMS),
  effect: z.enum(EFFECTS),
  /** 1 a candle's worth .. 10 a siege. */
  power: z.number().int().min(1).max(10),
  rangeM: z.number().min(0).max(500),
  /** Radius of a burst or zone, meters. */
  areaM: z.number().min(0).max(200),
  durationS: z.number().int().min(0).max(30 * 86400),
  extras: z.array(z.enum(EXTRAS)).max(6),
});
export type Components = z.infer<typeof ComponentsSchema>;

export const SpellSchema = ComponentsSchema.extend({
  id: Id,
  name: z.string().min(1).max(80),
  /** Dark schools: necromancy, eldritch. */
  school: z.string().max(30),
  about: Text,
  /** Where it was learned: start, research, a teacher, a scroll. */
  source: z.string().max(80),
  learned: Time,
  casts: z.number().int().nonnegative(),
});
export type Spell = z.infer<typeof SpellSchema>;

/** A research project: a menu-driven experiment loop that turns a draft of components into a spell. */
export const ResearchSchema = z.object({
  id: Id,
  name: z.string().min(1).max(80),
  /** The spell it starts from (modify or merge), or null for a new one. */
  baseId: Id.nullable(),
  /** A second spell merged in, if any. */
  mergeId: Id.nullable(),
  draft: ComponentsSchema,
  /** 0 .. 1; at 1 the spell is learned. */
  progress: z.number().min(0).max(1),
  hours: z.number().min(0),
  attempts: z.number().int().nonnegative(),
  /** What the experiments have shown so far, newest last. */
  notes: z.array(Text).max(12),
  since: Time,
});
export type Research = z.infer<typeof ResearchSchema>;

export const EnchantmentSchema = z.object({
  id: Id,
  itemId: Id,
  spellName: z.string().min(1).max(80),
  effect: z.enum(EFFECTS),
  essence: z.enum(ESSENCE_IDS),
  power: z.number().int().min(1).max(10),
  /** 1 full .. 0 spent; it fades by the day. */
  charge: z.number().min(0).max(1),
  /** Inside a jamming zone the enchantment pauses (it neither works nor fades). */
  paused: z.boolean(),
  since: Time,
  by: z.string().max(80),
});
export type Enchantment = z.infer<typeof EnchantmentSchema>;

export const ZONE_KINDS = ['jam', 'wild', 'ley', 'holy', 'dark'] as const;
export type ZoneKind = (typeof ZONE_KINDS)[number];

export const ZoneSchema = z.object({
  id: Id,
  placeId: Id,
  kind: z.enum(ZONE_KINDS),
  /** Jam density, how wild the wild magic is, how strong the ley line or the holy or dark place is: 1..10. */
  strength: z.number().min(0).max(10),
  radiusM: z.number().min(0).max(5000),
  /** Who keeps it up: 'player', a person's name, 'runes' (an inscribed circle powered by mana), 'land' (natural). */
  by: z.string().max(80),
  /** Mana drawn per hour to keep it up (player-held jams, rune circles). 0 = natural. */
  drainPerHour: z.number().min(0),
  /** Ends at this time; null = lasting (a ley line, a temple, a rune circle while powered). */
  until: Time.nullable(),
  known: z.boolean(),
  note: Text,
});
export type Zone = z.infer<typeof ZoneSchema>;

/** A spell being kept up (a ward, a veil, a held jam). It fizzles inside a jam. */
export const ActiveSpellSchema = z.object({
  id: Id,
  name: z.string().min(1).max(80),
  effect: z.enum(EFFECTS),
  essence: z.enum(ESSENCE_IDS),
  power: z.number().int().min(1).max(10),
  target: z.string().max(80),
  until: Time,
});
export type ActiveSpell = z.infer<typeof ActiveSpellSchema>;

/** A cast someone sensitive could feel: "loud" to sensers for a while. */
export const EchoSchema = z.object({
  at: Time,
  placeId: Id.nullable(),
  by: z.string().max(80),
  essence: z.enum(ESSENCE_IDS),
  power: z.number().int().min(1).max(10),
  spellName: z.string().max(80),
  subtle: z.boolean(),
});
export type Echo = z.infer<typeof EchoSchema>;

export const MagicSchema = z.object({
  /** Set from the creator once; after that the engine owns it. */
  init: z.boolean(),
  path: z.enum(PATHS),
  /** Essence -> affinity 0..4 (none, faint, good, strong, exceptional). */
  affinity: z.partialRecord(z.enum(ESSENCE_IDS), z.number().int().min(0).max(4)),
  /** Current mana and the pool's size; the pool grows slowly with use. */
  mana: z.number().min(0),
  maxMana: z.number().min(0).max(1000),
  /** Mana spent since the last growth step. */
  spent: z.number().min(0),
  lastRegen: Time,
  grimoire: z.record(Id, SpellSchema),
  research: ResearchSchema.nullable(),
  enchantments: z.array(EnchantmentSchema).max(60),
  zones: z.array(ZoneSchema).max(80),
  active: z.array(ActiveSpellSchema).max(12),
  echoes: z.array(EchoSchema).max(30),
  /** Facts the last Sense Magic or natural sensing gave, for the narrator once. */
  sensed: z.array(Text).max(10),
  lastDay: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
});
export type Magic = z.infer<typeof MagicSchema>;

export const FaithSchema = z.object({
  /** Pantheon id; once set it can never change. null = no god. */
  god: Id.nullable(),
  /** The god's name as the player knows it (a god outside the pantheon pack keeps only this). */
  godName: z.string().max(80),
  /** 0 .. 100. */
  favor: z.number().min(0).max(100),
  /** The god turned away for good. */
  cutOff: z.boolean(),
  lastPrayer: Time.nullable(),
  /** Favor gained from prayer today (prayer gives less the more you pray). */
  prayedToday: z.number().min(0),
  rituals: z.number().int().nonnegative(),
  broken: z.array(z.object({ at: Time, text: Text.min(1) })).max(20),
  kept: z.number().int().nonnegative(),
  /** The god spoke directly; the narrator writes the words once. */
  voice: z.object({ at: Time, about: Text, told: z.boolean() }).nullable(),
  lastDay: z.number().int().nonnegative(),
});
export type Faith = z.infer<typeof FaithSchema>;

export const TRAUMA_KINDS = ['trauma', 'conditioning', 'madness'] as const;

export const TraumaSchema = z.object({
  id: Id,
  kind: z.enum(TRAUMA_KINDS),
  text: Text.min(1),
  /** What sets it off. */
  trigger: Text,
  /** 0..1; fades very slowly (madness does not). */
  strength: z.number().min(0).max(1),
  since: Time,
});
export type Trauma = z.infer<typeof TraumaSchema>;

export const PsycheSchema = z.object({
  /** 100 sound .. 0 lost. */
  sanity: z.number().min(0).max(100),
  lastLoss: Time.nullable(),
  /** Recent losses, newest last, for the Mind tab and the Backstage view. */
  losses: z.array(z.object({ at: Time, amount: z.number(), why: Text })).max(20),
  trauma: z.array(TraumaSchema).max(20),
  /** Something the screen or the narrator showed that was not real (illusion, madness, drugs). */
  unreal: z.array(z.object({ id: Id, at: Time, text: Text.min(1), truth: Text, revealed: z.boolean() })).max(12),
  /** A compulsion the engine played for the character. */
  compulsion: z.object({ at: Time, text: Text, told: z.boolean() }).nullable(),
  /** A true dream of something coming (prophets only), told once. */
  dream: z.object({ at: Time, text: Text, told: z.boolean() }).nullable(),
  /** Show "that wasn't real" afterwards (setting). */
  markUnreal: z.boolean(),
  lastDay: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
});
export type Psyche = z.infer<typeof PsycheSchema>;

export function defaultMagic(clock: number): Magic {
  return { init: false, path: 'none', affinity: {}, mana: 10, maxMana: 10, spent: 0, lastRegen: clock, grimoire: {}, research: null, enchantments: [], zones: [], active: [], echoes: [], sensed: [], lastDay: Math.floor(clock / 86400), seq: 0 };
}

export function defaultFaith(clock: number): Faith {
  return { god: null, godName: '', favor: 0, cutOff: false, lastPrayer: null, prayedToday: 0, rituals: 0, broken: [], kept: 0, voice: null, lastDay: Math.floor(clock / 86400) };
}

export function defaultPsyche(clock: number): Psyche {
  return { sanity: 100, lastLoss: null, losses: [], trauma: [], unreal: [], compulsion: null, dream: null, markUnreal: true, lastDay: Math.floor(clock / 86400), seq: 0 };
}
