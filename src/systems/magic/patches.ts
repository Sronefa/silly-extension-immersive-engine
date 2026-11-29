import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import { MAGIC } from './packs';
import type { ActiveSpell, Echo, Enchantment, EssenceId, MagicPath, Research, Spell, Trauma, Zone } from './schema';
import { ActiveSpellSchema, EchoSchema, EnchantmentSchema, ESSENCE_IDS, NORMAL_ESSENCES, PATHS, ResearchSchema, SpellSchema, TRAUMA_KINDS, ZoneSchema } from './schema';

/** Patch types for magic, faith and the mind. */

const Id = z.string().min(1).max(80);
const Text = z.string().max(300);
const DAY = 86400;

function next(d: World, prefix: string): string {
  d.magic.seq++;
  return `${prefix}${d.magic.seq}`;
}

/** The creator's magic step lands: path, affinities, the pool and the first spells. */
export const magicInit: PatchDefinition<{ path: MagicPath; affinity: Partial<Record<EssenceId, number>>; maxMana: number; spells: Spell[] }> = {
  type: 'magic.init',
  payload: z.object({ path: z.enum(PATHS), affinity: z.partialRecord(z.enum(ESSENCE_IDS), z.number().int().min(0).max(4)), maxMana: z.number().min(0).max(1000), spells: z.array(SpellSchema).max(40) }),
  apply: (d, p) => {
    d.magic.init = true;
    d.magic.path = p.path;
    d.magic.affinity = { ...p.affinity };
    d.magic.maxMana = p.maxMana;
    d.magic.mana = p.maxMana;
    d.magic.lastRegen = d.clock.seconds;
    for (const s of p.spells) d.magic.grimoire[s.id] = s;
  },
};

/**
 * Mana moves: spent on a spell (spend = true grows the pool slowly with use), refilled by the hourly tick
 * (`at` = the tick's time), or drained. Never above the pool or below zero.
 */
export const magicMana: PatchDefinition<{ delta: number; at: number | null; spend: boolean }> = {
  type: 'magic.mana',
  payload: z.object({ delta: z.number(), at: z.number().int().nonnegative().nullable(), spend: z.boolean() }),
  apply: (d, p) => {
    const m = d.magic;
    m.mana = Math.round(Math.max(0, Math.min(m.maxMana, m.mana + p.delta)) * 10) / 10;
    if (p.at !== null) m.lastRegen = Math.max(m.lastRegen, p.at);
    if (p.spend && p.delta < 0) {
      m.spent += -p.delta;
      // The pool grows with use: one point for every half-pool spent, slower as it gets big.
      const step = Math.max(10, m.maxMana * 0.5);
      while (m.spent >= step && m.maxMana < 400) {
        m.spent -= step;
        m.maxMana = Math.min(400, m.maxMana + Math.max(1, Math.round(30 / Math.sqrt(m.maxMana))));
      }
    }
  },
};

/**
 * A new spell in the grimoire (a teacher, a scroll studied, research). Anyone can learn a first essence: a spell of an
 * essence they have no feel for gives a faint affinity when they had none at all, and sets a path if they had none.
 */
export const magicLearn: PatchDefinition<{ spell: Spell }> = {
  type: 'magic.learn',
  payload: z.object({ spell: SpellSchema }),
  validate: (w, p) => {
    if (p.spell.essence === 'dark' && w.faith.god && !w.faith.cutOff) return 'Dark and divine never mix';
    if (p.spell.essence === 'divine' && w.magic.path === 'dark') return 'Dark and divine never mix';
    return null;
  },
  apply: (d, p) => {
    const m = d.magic;
    m.grimoire[p.spell.id] = p.spell;
    const e = p.spell.essence;
    const anyNormal = NORMAL_ESSENCES.some((x) => (m.affinity[x] ?? 0) > 0);
    if ((NORMAL_ESSENCES as readonly string[]).includes(e) && !(m.affinity[e] ?? 0) && !anyNormal) m.affinity[e] = 1;
    if (m.path === 'none') {
      m.path = e === 'raw' ? 'raw' : e === 'dark' ? 'dark' : e === 'divine' ? 'divine' : 'arcane';
      if (m.maxMana < 20) m.maxMana = 20;
    }
    if (e === 'dark' && m.path !== 'dark') m.affinity.dark = Math.max(1, m.affinity.dark ?? 0);
    m.init = true;
  },
};

export const magicForget: PatchDefinition<{ id: string }> = {
  type: 'magic.forget',
  payload: z.object({ id: Id }),
  validate: (w, p) => (w.magic.grimoire[p.id] ? null : `Unknown spell ${p.id}`),
  apply: (d, p) => {
    delete d.magic.grimoire[p.id];
  },
};

export const magicCasts: PatchDefinition<{ id: string }> = {
  type: 'magic.casts',
  payload: z.object({ id: Id }),
  apply: (d, p) => {
    const s = d.magic.grimoire[p.id];
    if (s) s.casts++;
  },
};

export const magicEcho: PatchDefinition<Echo> = {
  type: 'magic.echo',
  payload: EchoSchema,
  apply: (d, p) => {
    d.magic.seq++;
    d.magic.echoes.push(p);
    if (d.magic.echoes.length > 30) d.magic.echoes.shift();
  },
};

export const magicResearchSet: PatchDefinition<{ research: Research | null }> = {
  type: 'magic.research.set',
  payload: z.object({ research: ResearchSchema.nullable() }),
  apply: (d, p) => {
    d.magic.research = p.research;
  },
};

export const magicResearchStep: PatchDefinition<{ progress: number; hours: number; note: string }> = {
  type: 'magic.research.step',
  payload: z.object({ progress: z.number().min(0).max(1), hours: z.number().min(0), note: Text }),
  validate: (w) => (w.magic.research ? null : 'No research project'),
  apply: (d, p) => {
    const r = d.magic.research!;
    r.progress = p.progress;
    r.hours = Math.round((r.hours + p.hours) * 10) / 10;
    r.attempts++;
    if (p.note) {
      r.notes.push(p.note);
      if (r.notes.length > 12) r.notes.shift();
    }
  },
};

export const magicEnchant: PatchDefinition<Omit<Enchantment, 'id'>> = {
  type: 'magic.enchant',
  payload: EnchantmentSchema.omit({ id: true }),
  validate: (w, p) => (w.items[p.itemId] ? null : `Unknown item ${p.itemId}`),
  apply: (d, p) => {
    d.magic.enchantments = d.magic.enchantments.filter((e) => !(e.itemId === p.itemId && e.spellName === p.spellName));
    d.magic.enchantments.push({ ...p, id: next(d, 'en') });
    const it = d.items[p.itemId];
    if (it && !it.tags.includes('magic') && it.tags.length < 12) it.tags.push('magic');
    if (d.magic.enchantments.length > 60) d.magic.enchantments.shift();
  },
};

export const magicEnchantUpdate: PatchDefinition<{ id: string; changes: Partial<Enchantment> }> = {
  type: 'magic.enchant.update',
  payload: z.object({ id: Id, changes: EnchantmentSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.magic.enchantments.some((e) => e.id === p.id) ? null : `Unknown enchantment ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.magic.enchantments.find((e) => e.id === p.id)!, p.changes);
  },
};

export const magicEnchantRemove: PatchDefinition<{ id: string }> = {
  type: 'magic.enchant.remove',
  payload: z.object({ id: Id }),
  apply: (d, p) => {
    const e = d.magic.enchantments.find((x) => x.id === p.id);
    d.magic.enchantments = d.magic.enchantments.filter((x) => x.id !== p.id);
    const it = e ? d.items[e.itemId] : undefined;
    if (it && !d.magic.enchantments.some((x) => x.itemId === it.id)) it.tags = it.tags.filter((t) => t !== 'magic');
  },
};

export const magicZone: PatchDefinition<Omit<Zone, 'id'>> = {
  type: 'magic.zone',
  payload: ZoneSchema.omit({ id: true }),
  validate: (w, p) => (w.places[p.placeId] ? null : `Unknown place ${p.placeId}`),
  apply: (d, p) => {
    // One zone of a kind per place and keeper: a new report replaces the old.
    d.magic.zones = d.magic.zones.filter((z) => !(z.placeId === p.placeId && z.kind === p.kind && z.by === p.by));
    d.magic.zones.push({ ...p, id: next(d, 'z') });
    if (d.magic.zones.length > 80) d.magic.zones.shift();
  },
};

export const magicZoneUpdate: PatchDefinition<{ id: string; changes: Partial<Zone> }> = {
  type: 'magic.zone.update',
  payload: z.object({ id: Id, changes: ZoneSchema.omit({ id: true }).partial() }),
  validate: (w, p) => (w.magic.zones.some((z) => z.id === p.id) ? null : `Unknown zone ${p.id}`),
  apply: (d, p) => {
    Object.assign(d.magic.zones.find((z) => z.id === p.id)!, p.changes);
  },
};

export const magicActive: PatchDefinition<Omit<ActiveSpell, 'id'>> = {
  type: 'magic.active',
  payload: ActiveSpellSchema.omit({ id: true }),
  apply: (d, p) => {
    d.magic.active = d.magic.active.filter((a) => !(a.name === p.name && a.target === p.target));
    d.magic.active.push({ ...p, id: next(d, 'a') });
    if (d.magic.active.length > 12) d.magic.active.shift();
  },
};

export const magicActiveRemove: PatchDefinition<{ id: string }> = {
  type: 'magic.active.remove',
  payload: z.object({ id: Id }),
  apply: (d, p) => {
    d.magic.active = d.magic.active.filter((a) => a.id !== p.id);
  },
};

export const magicSensed: PatchDefinition<{ facts: string[] }> = {
  type: 'magic.sensed',
  payload: z.object({ facts: z.array(Text).max(10) }),
  apply: (d, p) => {
    d.magic.sensed = p.facts.slice(0, 10);
  },
};

export const magicTold: PatchDefinition<Record<string, never>> = {
  type: 'magic.told',
  payload: z.object({}),
  apply: (d) => {
    d.magic.sensed = [];
  },
};

/**
 * The daily magic step: enchantments fade (slowly in things that hold a charge; paused inside a jam), spent ones drop,
 * ended zones, spells and old echoes are cleared, and anti-magic restraints lose a day of charge.
 */
export const magicDay: PatchDefinition<{ day: number; jammed: string[] }> = {
  type: 'magic.day',
  payload: z.object({ day: z.number().int().nonnegative(), jammed: z.array(Id).max(60) }),
  apply: (d, p) => {
    const m = d.magic;
    const days = Math.max(0, p.day - m.lastDay);
    m.lastDay = p.day;
    const now = d.clock.seconds;
    for (const e of m.enchantments) {
      e.paused = p.jammed.includes(e.itemId);
      if (e.paused) continue;
      const it = d.items[e.itemId];
      const hold = it?.tags.includes('holds-charge') ? MAGIC.enchant.holdsCharge : 1;
      e.charge = Math.max(0, Math.round((e.charge - days * MAGIC.enchant.fadePerDay * hold * (6 / (5 + e.power))) * 1000) / 1000);
    }
    const spent = m.enchantments.filter((e) => e.charge <= 0 || !d.items[e.itemId]);
    m.enchantments = m.enchantments.filter((e) => !spent.includes(e));
    for (const e of spent) {
      const it = d.items[e.itemId];
      if (it && !m.enchantments.some((x) => x.itemId === it.id)) it.tags = it.tags.filter((t) => t !== 'magic');
    }
    m.zones = m.zones.filter((z) => z.until === null || z.until > now - DAY);
    m.active = m.active.filter((a) => a.until > now);
    m.echoes = m.echoes.filter((e) => now - e.at < 2 * DAY);
    for (const it of Object.values(d.items)) if (it.tags.includes('anti-magic') && it.loc.at === 'worn' && it.uses !== null && it.uses > 0) it.uses = Math.max(0, it.uses - days);
  },
};

/* ---------- faith ---------- */

/** Choosing a god. Once chosen, a god can never be changed. */
export const faithSet: PatchDefinition<{ god: string; godName: string; favor: number }> = {
  type: 'faith.set',
  payload: z.object({ god: Id, godName: z.string().max(80), favor: z.number().min(0).max(100) }),
  validate: (w, p) => (w.faith.god && w.faith.god !== p.god ? 'You can never change your god' : w.magic.path === 'dark' ? 'Dark magic is godless' : null),
  apply: (d, p) => {
    if (d.faith.god === p.god) return;
    d.faith.god = p.god;
    d.faith.godName = p.godName;
    d.faith.favor = p.favor;
  },
};

export const faithFavor: PatchDefinition<{ delta: number; why: string; prayer: boolean; ritual: boolean }> = {
  type: 'faith.favor',
  payload: z.object({ delta: z.number(), why: Text, prayer: z.boolean(), ritual: z.boolean() }),
  validate: (w) => (w.faith.god ? null : 'No god'),
  apply: (d, p) => {
    const f = d.faith;
    if (f.cutOff) return;
    f.favor = Math.round(Math.max(0, Math.min(100, f.favor + p.delta)) * 10) / 10;
    if (p.prayer || p.ritual) f.lastPrayer = d.clock.seconds;
    if (p.prayer) f.prayedToday += Math.max(0, p.delta);
    if (p.ritual) f.rituals++;
  },
};

export const faithBroken: PatchDefinition<{ text: string; loss: number }> = {
  type: 'faith.broken',
  payload: z.object({ text: Text.min(1), loss: z.number().min(0) }),
  validate: (w) => (w.faith.god ? null : 'No god'),
  apply: (d, p) => {
    const f = d.faith;
    f.favor = Math.round(Math.max(0, f.favor - p.loss) * 10) / 10;
    f.broken.push({ at: d.clock.seconds, text: p.text });
    if (f.broken.length > 20) f.broken.shift();
  },
};

export const faithKept: PatchDefinition<{ text: string }> = {
  type: 'faith.kept',
  payload: z.object({ text: Text }),
  validate: (w) => (w.faith.god ? null : 'No god'),
  apply: (d) => {
    const f = d.faith;
    if (f.cutOff) return;
    f.kept++;
    f.favor = Math.round(Math.min(100, f.favor + 1.5) * 10) / 10;
  },
};

export const faithCutoff: PatchDefinition<{ why: string }> = {
  type: 'faith.cutoff',
  payload: z.object({ why: Text }),
  apply: (d) => {
    d.faith.cutOff = true;
    d.faith.favor = 0;
    d.faith.voice = { at: d.clock.seconds, about: 'turns away from them for good', told: false };
  },
};

export const faithVoice: PatchDefinition<{ about: string }> = {
  type: 'faith.voice',
  payload: z.object({ about: Text }),
  apply: (d, p) => {
    d.faith.voice = { at: d.clock.seconds, about: p.about, told: false };
  },
};

export const faithTold: PatchDefinition<Record<string, never>> = {
  type: 'faith.told',
  payload: z.object({}),
  apply: (d) => {
    if (d.faith.voice) d.faith.voice.told = true;
  },
};

export const faithDayPatch: PatchDefinition<{ day: number }> = {
  type: 'faith.day',
  payload: z.object({ day: z.number().int().nonnegative() }),
  apply: (d, p) => {
    d.faith.lastDay = p.day;
    d.faith.prayedToday = 0;
  },
};

/* ---------- the mind ---------- */

export const psycheSanity: PatchDefinition<{ delta: number; why: string }> = {
  type: 'psyche.sanity',
  payload: z.object({ delta: z.number(), why: Text }),
  apply: (d, p) => {
    const s = d.psyche;
    s.sanity = Math.round(Math.max(0, Math.min(100, s.sanity + p.delta)) * 10) / 10;
    if (p.delta < 0) {
      s.lastLoss = d.clock.seconds;
      s.losses.push({ at: d.clock.seconds, amount: p.delta, why: p.why });
      if (s.losses.length > 20) s.losses.shift();
    }
  },
};

export const psycheTrauma: PatchDefinition<Omit<Trauma, 'id' | 'since'>> = {
  type: 'psyche.trauma',
  payload: z.object({ kind: z.enum(TRAUMA_KINDS), text: Text.min(1), trigger: Text, strength: z.number().min(0).max(1) }),
  apply: (d, p) => {
    const s = d.psyche;
    const same = s.trauma.find((t) => t.text.toLowerCase() === p.text.toLowerCase());
    if (same) {
      same.strength = Math.min(1, Math.max(same.strength, p.strength) + 0.1);
      return;
    }
    s.seq++;
    s.trauma.push({ ...p, id: `t${s.seq}`, since: d.clock.seconds });
    if (s.trauma.length > 20) s.trauma.shift();
  },
};

export const psycheTraumaUpdate: PatchDefinition<{ id: string; strength: number }> = {
  type: 'psyche.trauma.update',
  payload: z.object({ id: Id, strength: z.number().min(0).max(1) }),
  validate: (w, p) => (w.psyche.trauma.some((t) => t.id === p.id) ? null : `Unknown trauma ${p.id}`),
  apply: (d, p) => {
    const t = d.psyche.trauma.find((x) => x.id === p.id)!;
    t.strength = p.strength;
    if (t.strength <= 0 && t.kind !== 'madness') d.psyche.trauma = d.psyche.trauma.filter((x) => x !== t);
  },
};

/** Something the character perceived that was not real (an illusion, madness, a drug). */
export const psycheUnreal: PatchDefinition<{ text: string; truth: string }> = {
  type: 'psyche.unreal',
  payload: z.object({ text: Text.min(1), truth: Text }),
  apply: (d, p) => {
    const s = d.psyche;
    s.seq++;
    s.unreal.push({ id: `u${s.seq}`, at: d.clock.seconds, text: p.text, truth: p.truth, revealed: false });
    if (s.unreal.length > 12) s.unreal.shift();
  },
};

export const psycheReveal: PatchDefinition<{ id: string }> = {
  type: 'psyche.reveal',
  payload: z.object({ id: Id }),
  validate: (w, p) => (w.psyche.unreal.some((u) => u.id === p.id) ? null : `Unknown sight ${p.id}`),
  apply: (d, p) => {
    d.psyche.unreal.find((u) => u.id === p.id)!.revealed = true;
  },
};

export const psycheCompulsion: PatchDefinition<{ text: string }> = {
  type: 'psyche.compulsion',
  payload: z.object({ text: Text.min(1) }),
  apply: (d, p) => {
    d.psyche.compulsion = { at: d.clock.seconds, text: p.text, told: false };
  },
};

export const psycheDream: PatchDefinition<{ text: string }> = {
  type: 'psyche.dream',
  payload: z.object({ text: Text.min(1) }),
  apply: (d, p) => {
    d.psyche.dream = { at: d.clock.seconds, text: p.text, told: false };
  },
};

export const psycheTold: PatchDefinition<Record<string, never>> = {
  type: 'psyche.told',
  payload: z.object({}),
  apply: (d) => {
    if (d.psyche.compulsion) d.psyche.compulsion.told = true;
    if (d.psyche.dream) d.psyche.dream.told = true;
  },
};

/** Settings for the mind: show "that wasn't real" afterwards. */
export const psycheConfig: PatchDefinition<{ markUnreal: boolean }> = {
  type: 'psyche.config',
  payload: z.object({ markUnreal: z.boolean() }),
  apply: (d, p) => {
    d.psyche.markUnreal = p.markUnreal;
  },
};

/** Daily: trauma and conditioning fade very slowly (madness does not). */
export const psycheDayPatch: PatchDefinition<{ day: number }> = {
  type: 'psyche.day',
  payload: z.object({ day: z.number().int().nonnegative() }),
  apply: (d, p) => {
    const s = d.psyche;
    const days = Math.max(0, p.day - s.lastDay);
    s.lastDay = p.day;
    for (const t of s.trauma) if (t.kind !== 'madness') t.strength = Math.max(0, Math.round((t.strength - days * 0.004) * 1000) / 1000);
    s.trauma = s.trauma.filter((t) => t.kind === 'madness' || t.strength > 0);
  },
};

export const MAGIC_PATCHES = [
  magicInit, magicMana, magicLearn, magicForget, magicCasts, magicEcho, magicResearchSet, magicResearchStep,
  magicEnchant, magicEnchantUpdate, magicEnchantRemove, magicZone, magicZoneUpdate, magicActive, magicActiveRemove,
  magicSensed, magicTold, magicDay,
  faithSet, faithFavor, faithBroken, faithKept, faithCutoff, faithVoice, faithTold, faithDayPatch,
  psycheSanity, psycheTrauma, psycheTraumaUpdate, psycheUnreal, psycheReveal, psycheCompulsion, psycheDream, psycheTold, psycheConfig, psycheDayPatch,
];
