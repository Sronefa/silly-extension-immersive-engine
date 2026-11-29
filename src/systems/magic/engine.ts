import type { Patch } from '../../core/patch';
import type { RandomSource } from '../../core/rng';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { currentAttributes } from '../body/profile';
import { skillTier } from '../body/skills';
import { OPTIONS } from '../creator/packs';
import type { Draft } from '../creator/schema';
import { held, isCarried, restraints, worn } from '../inventory/rules';
import { crimePatches } from '../law/engine';
import type { Grade } from '../mechanics/grades';
import { GRADE_MEANING, gradeFromMargin, normalCdf, normalRoll } from '../mechanics/grades';
import { blockers, rating } from '../mechanics/resolve';
import { slug } from '../tracker/delta';
import { findGod, MAGIC } from './packs';
import { prayerPatches } from './faith';
import { sanityLoss } from './sanity';
import type { Components, EssenceId, MagicPath, Research, Spell, Zone } from './schema';
import { ESSENCE_IDS, NORMAL_ESSENCES, PATHS } from './schema';
import { affinityFor, changeSize, componentsOf, componentWords, incoherence, knownSpell, spellCost, spellFromTemplate, wildTwist } from './spells';

/**
 * The magic engine (W6): the pool and how it refills (faster on a ley line), casting with no overcasting, jamming
 * zones a strong caster can punch through, wild magic, dark magic that costs sanity and is a crime when seen,
 * divine magic that spends Favor, Sense Magic whose depth grows with skill, cancelling a known spell for more than it
 * cost, enchantments that fade (and pause in a jam), and research as a menu-driven experiment loop.
 */

const HOUR = 3600;

/* ---------- places and zones ---------- */

/** The player's place and every place it sits in (room, building, town, region). */
export function placeIds(world: Readonly<World>, placeId = world.player.placeId): string[] {
  const out: string[] = [];
  let id = placeId;
  for (let i = 0; id && i < 12; i++) {
    out.push(id);
    id = world.places[id]?.parentId ?? null;
  }
  return out;
}

/** Zones in force where the player is (a jam, wild magic, a ley line, a temple, a dark place). */
export function zonesHere(world: Readonly<World>, placeId = world.player.placeId): Zone[] {
  const chain = placeIds(world, placeId);
  const now = world.clock.seconds;
  return world.magic.zones.filter((z) => chain.includes(z.placeId) && (z.until === null || z.until > now) && z.strength > 0);
}

export function strongest(zones: Zone[], kind: Zone['kind']): Zone | null {
  return zones.filter((z) => z.kind === kind).sort((a, b) => b.strength - a.strength)[0] ?? null;
}

/** Anti-magic restraints: a personal jam on the wearer while they hold charge (uses = days of charge). */
export function antiMagicWorn(world: Readonly<World>): { name: string; charged: boolean } | null {
  const it = worn(world).find((i) => i.tags.includes('anti-magic'));
  if (!it) return null;
  return { name: it.name, charged: (it.uses ?? 1) > 0 };
}

/* ---------- the start ---------- */

/** What the creator's magic step gives: the path, affinities (race grants included), the pool, first spells, the god. */
export function magicInitPatches(world: Readonly<World>, draft: Draft, willpower?: number): Patch[] {
  const path: MagicPath = (PATHS as readonly string[]).includes(draft.magic.path) ? (draft.magic.path as MagicPath) : 'none';
  const affinity: Partial<Record<EssenceId, number>> = {};
  const race = OPTIONS.magic.raceAffinity[draft.race] ?? {};
  for (const e of NORMAL_ESSENCES) {
    const v = Math.max(draft.magic.essences[e] ?? 0, race[e] ?? 0);
    if (v > 0) affinity[e] = Math.min(4, v);
  }
  if (path === 'dark') affinity.dark = 2;
  if (path === 'divine') affinity.divine = 2;
  const sum = Object.values(affinity).reduce((s, v) => s + (v ?? 0), 0);
  const will = willpower ?? world.body.attributes.willpower?.trained ?? 10;
  const maxMana = path === 'none' && sum === 0 ? 10 : Math.round(25 + sum * 6 + (will - 10) * 2);
  const at = world.clock.seconds;
  const ids = new Set<string>(MAGIC.starters[path] ?? []);
  for (const [e, v] of Object.entries(affinity)) {
    const list = MAGIC.essenceStarters[e] ?? [];
    if ((v ?? 0) >= 1 && list[0]) ids.add(list[0]);
    if ((v ?? 0) >= 3 && list[1]) ids.add(list[1]);
  }
  if (path !== 'none' && path !== 'divine') ids.add('sense-magic');
  const spells = [...ids].filter((id) => MAGIC.spells[id]).map((id) => spellFromTemplate(id, MAGIC.spells[id]!, 'known from the start', at));
  const out: Patch[] = [{ type: 'magic.init', payload: { path, affinity, maxMana, spells } }];
  if (path === 'divine' && draft.magic.god.trim()) {
    const id = findGod(draft.magic.god);
    out.push({ type: 'faith.set', payload: { god: id ?? `custom-${slug(draft.magic.god).slice(0, 60)}`, godName: id ? MAGIC.gods[id]!.name : draft.magic.god.trim().slice(0, 80), favor: 40 } });
  }
  return out;
}

/* ---------- mana over time ---------- */

/** Mana back per hour: rest refills faster than walking, sleep fastest; a ley line speeds it up. */
export function regenPerHour(world: Readonly<World>): number {
  const m = world.magic;
  const b = world.body;
  let rate = b.status === 'asleep' || b.status === 'unconscious' ? 0.14 : /wait|rest|sleep|read|meal/.test(b.activity) ? 0.09 : 0.05;
  const ley = strongest(zonesHere(world), 'ley');
  if (ley) rate *= 1 + ley.strength * 0.15;
  if (antiMagicWorn(world)?.charged || strongest(zonesHere(world), 'jam')) rate *= 0.2;
  return m.maxMana * rate;
}

/** The hourly magic tick: mana refills, held jams drain the holder, rune circles stay up. */
export function magicHourly(world: Readonly<World>, at: number): Patch[] {
  const m = world.magic;
  // A character from before W6: the magic they chose in the creator arrives on the first tick.
  if (!m.init && world.character.draft) return magicInitPatches(world, world.character.draft);
  const out: Patch[] = [];
  const hours = Math.max(0, Math.min(24, (at - m.lastRegen) / HOUR));
  if (hours <= 0) return [];
  let mana = m.mana;
  const held = m.zones.filter((z) => z.by === 'player' && z.drainPerHour > 0 && (z.until === null || z.until > at));
  const drain = held.reduce((s, z) => s + z.drainPerHour, 0) * hours;
  const gain = held.length > 0 ? 0 : regenPerHour(world) * hours;
  mana = Math.max(0, Math.min(m.maxMana, mana + gain - drain));
  if (held.length > 0 && mana <= 0) for (const z of held) out.push({ type: 'magic.zone.update', payload: { id: z.id, changes: { until: at, note: 'it collapsed when the mana ran out' } } });
  const delta = Math.round((mana - m.mana) * 10) / 10;
  out.push({ type: 'magic.mana', payload: { delta, at, spend: false } });
  return out;
}

/* ---------- casting ---------- */

export interface CastInput {
  /** A known spell, or an improvised one (raw mana users only). */
  spell: Spell | null;
  /** For improvised casting: what the player wants, in components. */
  improvised?: Components & { name: string };
  /** Who or what it is aimed at, in words ('' = themself). */
  target: string;
  /** For Unweave: which spell it is meant to cancel. */
  counter?: string | null;
  /** Read off a scroll: no mana, one use. */
  scrollId?: string | null;
}

export interface CastResult {
  impossible: string | null;
  grade: Grade;
  chance: number;
  seconds: number;
  /** For the narrator. */
  facts: string[];
  patches: Patch[];
}

const SELF = /^(|me|myself|self|yourself|himself|herself|themself|themselves)$/i;

function fail(why: string): CastResult {
  return { impossible: why, grade: 'failure', chance: 0, seconds: 0, facts: [], patches: [] };
}

/** Resolve one cast with a live roll. */
export function castSpell(world: Readonly<World>, input: CastInput, rng: RandomSource): CastResult {
  const spell = input.spell;
  const imp = input.improvised;
  if (!spell && !imp) return fail('they know no spell for that');
  if (!spell && world.magic.path !== 'raw') return fail('only raw mana can be shaped freely without a learned spell');
  let c: Components = spell ? componentsOf(spell) : componentsOf(imp!);
  const name = spell?.name ?? imp!.name;
  const scroll = input.scrollId ? world.items[input.scrollId] : undefined;
  const why = incoherence(c);
  if (why) return fail(`the spell makes no sense: ${why}`);
  // What stands in the way.
  const b = world.body.status;
  if (b !== 'awake') return fail(`they are ${b}`);
  const r = restraints(world);
  if (r.wrists === 'behind' && !c.extras.includes('still')) return fail('their bound hands cannot shape the gestures');
  if (r.gagged && !c.extras.includes('silent')) return fail('the gag stops the words of the spell');
  const anti = antiMagicWorn(world);
  if (anti?.charged) return fail(`${anti.name} drinks the mana before it can take shape`);
  const holding = world.magic.zones.find((z) => z.by === 'player' && z.kind === 'jam' && (z.until === null || z.until > world.clock.seconds));
  if (holding && !(c.effect === 'nullify' && c.form === 'zone')) return fail('they cannot cast while holding the jam');
  if (c.essence === 'divine') {
    if (!world.faith.god) return fail('they have no god to answer');
    if (world.faith.cutOff) return fail('their god has turned away from them for good');
  }
  if (c.essence === 'dark' && world.faith.god && !world.faith.cutOff) return fail('dark and divine never mix: their god would not allow it');
  const zones = zonesHere(world);
  const holy = strongest(zones, 'holy')?.strength ?? 0;
  const darkPlace = strongest(zones, 'dark')?.strength ?? 0;
  const cost = spellCost(world, c, { place: { holy, dark: darkPlace } });
  if (input.counter) {
    const target = knownSpell(world, input.counter);
    if (!target) return fail(`they do not know how ${input.counter} is cast, so they cannot unweave it`);
    const tc = spellCost(world, componentsOf(target));
    cost.mana = Math.round(Math.max(cost.mana, tc.mana * 1.5 * (1 + target.power * 0.05)) * 10) / 10;
    cost.need = Math.max(cost.need, tc.need + 0.3);
    cost.seconds = Math.max(cost.seconds, tc.seconds);
  }
  const mana = scroll ? 0 : cost.mana;
  if (mana > world.magic.mana) return fail(`not enough mana (it would take ${mana > world.magic.maxMana ? 'more than their whole pool' : 'more than they have left'}); there is no overcasting`);
  if (c.essence === 'divine' && cost.favor > world.faith.favor) return fail('their god does not answer: not enough Favor');
  const at = world.clock.seconds;
  const key = `${world.id}|${at}|${world.magic.seq}|${name}`;
  const facts: string[] = [];
  const patches: Patch[] = [];
  const spend = (amount: number) => {
    if (scroll) return;
    if (amount > 0) patches.push({ type: 'magic.mana', payload: { delta: -Math.round(amount * 10) / 10, at: null, spend: true } });
  };
  if (scroll) patches.push(scroll.uses !== null && scroll.uses > 1 ? { type: 'item.use', payload: { id: scroll.id, uses: 1 } } : { type: 'item.remove', payload: { id: scroll.id } });
  // A jam: the spell fizzles unless it is strong enough to punch through.
  const jam = strongest(zones, 'jam');
  let through = false;
  if (jam && !(c.effect === 'nullify' && c.form === 'zone')) {
    if (c.power >= jam.strength + 2) {
      through = true;
      cost.mana = Math.round(cost.mana * 1.3 * 10) / 10;
      facts.push(`${name} has to force its way through the disrupted mana here.`);
    } else {
      spend(mana);
      patches.push(echo(world, name, c, true));
      return { impossible: null, grade: 'failure', chance: 0, seconds: cost.seconds, facts: [`${name} fizzles: the mana here is jammed and theirs scatters before it takes shape (the mana is spent).`], patches };
    }
  }
  // Wild magic twists one part of it.
  const wild = strongest(zones, 'wild');
  if (wild) {
    const t = wildTwist(c, wild.strength, key);
    if (t) {
      c = t.components;
      facts.push(`Wild magic catches the spell: ${t.what}.`);
    }
  }
  const base = rating(world, 'spellcraft', c.essence === 'raw' || c.effect === 'reveal' ? 'intellect' : 'willpower');
  const pre = blockers(world, { hands: !c.extras.includes('still'), sight: c.form === 'bolt' || c.form === 'cone' });
  const value = base.value + pre.modifiers.reduce((s, m) => s + m.value, 0);
  const need = cost.need + (spell ? 0 : 0.6) + (through ? 0.4 : 0);
  const chance = normalCdf(value - need + 0.35);
  const roll = normalRoll(() => rng.next());
  const grade = gradeFromMargin(roll + value - need);
  const seconds = cost.seconds;
  patches.push({ type: 'body.skill.use', payload: { skill: 'spellcraft', difficulty: need > 1 ? 'hard' : need > 0.3 ? 'normal' : 'easy', success: grade === 'success' || grade === 'triumph', teacher: false } });
  patches.push(echo(world, name, c, c.extras.includes('subtle')));
  if (spell) patches.push({ type: 'magic.casts', payload: { id: spell.id } });
  const self = SELF.test(input.target.trim());
  if (grade === 'disaster') {
    spend(cost.mana);
    facts.push(`${name} backfires.`, ...backfire(world, c, patches));
  } else if (grade === 'failure') {
    spend(cost.mana / 2);
    facts.push(`${name} fails to take shape; half the mana is lost.`);
  } else {
    spend(grade === 'triumph' ? cost.mana * 0.8 : cost.mana);
    const power = grade === 'partial' ? Math.max(1, c.power - 1) : grade === 'triumph' ? c.power + 1 : c.power;
    facts.push(`${name} (${componentWords(c)}) ${grade === 'partial' ? 'works, but weaker than meant' : grade === 'triumph' ? 'works beautifully, stronger and cleaner than meant' : 'works'}${input.target && !self ? ` on ${input.target}` : ''}.`);
    facts.push(...effectPatches(world, { ...c, power }, name, input, self, patches));
  }
  if (c.essence === 'dark') {
    patches.push(...sanityLoss(world, cost.sanity, `cast ${name}`));
    if (cost.sanity > 0) facts.push('Something cold slides into their mind as the dark magic answers.');
    // Dark magic is a crime: anyone who sees it may tell the watch.
    if (!c.extras.includes('subtle') && world.scene.present.length > 0) patches.push(...crimePatches(world, { offense: 'sorcery', victim: { npcId: null, name: '' }, what: `cast dark magic (${name})`, hidden: false, evidence: [], goods: [] }));
  }
  if (c.essence === 'divine' && grade !== 'failure') patches.push({ type: 'faith.favor', payload: { delta: -cost.favor, why: `spent on ${name}`, prayer: false, ritual: false } });
  return { impossible: null, grade, chance, seconds, facts, patches };
}

function echo(world: Readonly<World>, name: string, c: Components, subtle: boolean): Patch {
  return { type: 'magic.echo', payload: { at: world.clock.seconds, placeId: world.player.placeId, by: 'player', essence: c.essence, power: c.power, spellName: name.slice(0, 80), subtle } };
}

/** What a backfire does to the caster, by essence. */
function backfire(world: Readonly<World>, c: Components, out: Patch[]): string[] {
  const kind = MAGIC.essences[c.essence]?.backfire ?? 'drain';
  const sev = Math.max(1, Math.min(4, Math.round(c.power / 2.5)));
  switch (kind) {
    case 'burn':
      out.push({ type: 'body.wound.add', payload: { type: 'burn', part: 'right hand', severity: sev, cause: 'a spell that backfired' } });
      return ['It burns their own hand.'];
    case 'bruise':
      out.push({ type: 'body.wound.add', payload: { type: 'bruise', part: 'chest', severity: sev, cause: 'a spell that backfired' } });
      return ['The force slams back into them.'];
    case 'chill':
      out.push({ type: 'body.needs', payload: { coreC: Math.max(32, world.body.needs.coreC - 1.2 * sev) } });
      return ['Cold floods back up their arms and into their chest.'];
    case 'drench':
      out.push({ type: 'body.wet', payload: { wet: 90 } });
      return ['They are soaked to the skin.'];
    case 'breathless':
      out.push({ type: 'body.needs', payload: { fatigue: Math.min(100, world.body.needs.fatigue + 25 * sev) } });
      return ['The air goes out of them; they are left gasping and spent.'];
    case 'fever':
    case 'migraine':
    case 'blind':
      out.push({ type: 'body.condition.add', payload: { id: `c-backfire-${kind}`, name: kind === 'fever' ? 'Backfire fever' : kind === 'blind' ? 'Dazzled' : 'Splitting headache', kind: 'other', about: 'from a spell that went wrong', durationS: (kind === 'blind' ? 1 : 6) * HOUR * sev, permanent: false, known: true, effects: kind === 'blind' ? { attributes: { perception: 0.5 } } : { attributes: { intellect: 0.8, willpower: 0.85 } } } });
      return [kind === 'blind' ? 'White light sears their own eyes.' : kind === 'fever' ? 'A sick heat runs through their blood.' : 'A splitting pain drives through their skull.'];
    case 'sanity':
      out.push(...sanityLoss(world, c.power * 3, 'a dark spell turned on its caster'));
      return ['The dark turns on them and something in their mind gives way.'];
    case 'favor':
      out.push({ type: 'faith.favor', payload: { delta: -c.power * 2, why: 'a botched prayer-spell', prayer: false, ritual: false } });
      return ['Their god is displeased by the clumsy plea.'];
    default:
      out.push({ type: 'magic.mana', payload: { delta: -world.magic.mana, at: null, spend: false } });
      return ['The mana tears out of them all at once and leaves them empty.'];
  }
}

/** The parts of a working spell the engine owns; the rest is the narrator's to describe. */
function effectPatches(world: Readonly<World>, c: Components, name: string, input: CastInput, self: boolean, out: Patch[]): string[] {
  const facts: string[] = [];
  const at = world.clock.seconds;
  if (c.effect === 'heal' && self) {
    const open = world.body.wounds.filter((w) => w.healed < 1).sort((a, b) => b.severity - a.severity);
    const amount = 0.12 * c.power;
    for (const w of open.slice(0, Math.max(1, Math.round(c.power / 3)))) out.push({ type: 'body.wound.update', payload: { id: w.id, changes: { healed: Math.min(1, Math.round((w.healed + amount / w.severity) * 100) / 100), bleeding: 0 } } });
    if (open.length) facts.push('Their wounds knit visibly.');
  }
  if (c.effect === 'cleanse' && self && c.essence === 'divine') {
    out.push({ type: 'psyche.sanity', payload: { delta: c.power * 4, why: `cleansed by ${name}` } });
    facts.push('The fog in their mind thins.');
  }
  if (c.effect === 'reveal' && c.essence === 'raw' && (c.form === 'self' || /sense/i.test(name))) {
    const sensed = senseMagic(world, skillTier(world.body, 'arcana'));
    out.push({ type: 'magic.sensed', payload: { facts: sensed } });
    facts.push(...sensed);
  }
  if (c.effect === 'nullify' && c.form === 'zone') {
    const placeId = world.player.placeId;
    if (placeId) {
      const radius = Math.max(1, c.areaM);
      out.push({ type: 'magic.zone', payload: { placeId, kind: 'jam', strength: c.power, radiusM: radius, by: 'player', drainPerHour: Math.round(((radius * radius * c.power) / 50 + c.power) * 10) / 10, until: at + Math.max(60, c.durationS), known: true, note: `held by the player (${name})` } });
      facts.push(`The mana in about ${radius} meters around them churns; no one can cast in it while they hold it (and neither can they).`);
    }
  }
  if (c.effect === 'nullify' && c.form !== 'zone' && input.counter) {
    const n = input.counter.toLowerCase();
    const act = world.magic.active.find((a) => a.name.toLowerCase().includes(n));
    if (act) out.push({ type: 'magic.active.remove', payload: { id: act.id } });
    const ench = world.magic.enchantments.find((e) => e.spellName.toLowerCase().includes(n));
    if (ench) out.push({ type: 'magic.enchant.remove', payload: { id: ench.id } });
    facts.push(`${input.counter} comes apart thread by thread.`);
  }
  if (c.form === 'item') {
    const target = held(world).find((i) => !input.target || input.target.toLowerCase().includes(i.name.toLowerCase())) ?? held(world)[0];
    if (target) {
      out.push({ type: 'magic.enchant', payload: { itemId: target.id, spellName: name, effect: c.effect, essence: c.essence, power: c.power, charge: 1, paused: false, since: at, by: 'player' } });
      facts.push(`${target.name} now holds the spell; the charge will fade with the days.`);
    } else facts.push('There is nothing in their hands to hold the spell; it bleeds away.');
  }
  if (c.durationS >= 30 && (c.effect === 'shield' || c.effect === 'cloak' || c.effect === 'light' || c.effect === 'warm' || c.effect === 'charm' || c.effect === 'bind' || c.effect === 'illusion' || c.effect === 'move')) {
    out.push({ type: 'magic.active', payload: { name, effect: c.effect, essence: c.essence, power: c.power, target: self ? 'self' : input.target.slice(0, 80), until: at + c.durationS } });
  }
  return facts;
}

/* ---------- sensing ---------- */

/** What Sense Magic tells by skill: presence, then direction and strength, essence, structure, the caster's signature. */
export function senseMagic(world: Readonly<World>, tier: number): string[] {
  const out: string[] = [];
  const now = world.clock.seconds;
  const chain = placeIds(world);
  const depth = tier <= 1 ? 1 : tier === 2 ? 2 : tier === 3 ? 3 : tier === 4 ? 4 : 5;
  const things: { strength: number; essence: EssenceId | null; what: string; structure: string; by: string }[] = [];
  for (const z of zonesHere(world)) things.push({ strength: z.strength, essence: z.kind === 'holy' ? 'divine' : z.kind === 'dark' ? 'dark' : z.kind === 'jam' ? 'raw' : null, what: z.kind === 'jam' ? 'churning, disrupted mana' : z.kind === 'wild' ? 'mana running wild' : z.kind === 'ley' ? 'a ley line' : z.kind === 'holy' ? 'a holy place' : 'a place soaked in darkness', structure: z.by === 'runes' ? 'held by inscribed runes' : z.by === 'land' ? 'part of the land itself' : `kept up by ${z.by === 'player' ? 'themself' : z.by}`, by: z.by });
  for (const e of world.magic.echoes.filter((x) => now - x.at < 2 * HOUR && x.by !== 'player' && (x.placeId === null || chain.includes(x.placeId)))) {
    things.push({ strength: e.subtle ? Math.max(1, e.power - 3) : e.power, essence: e.essence, what: 'the trace of a recent spell', structure: `a spell like ${e.spellName}`, by: e.by });
  }
  for (const en of world.magic.enchantments.filter((x) => !x.paused && x.charge > 0.02)) {
    const it = world.items[en.itemId];
    if (!it) continue;
    const near = isCarried(world, it) || (it.loc.at === 'place' && it.loc.placeId !== null && chain.includes(it.loc.placeId)) || (it.loc.at === 'npc' && world.scene.present.includes(it.loc.npcId));
    if (near) things.push({ strength: Math.max(1, Math.round(en.power * en.charge)), essence: en.essence, what: `an enchantment on ${isCarried(world, it) ? it.name : 'something nearby'}`, structure: `${en.spellName} (${Math.round(en.charge * 100)}% of its charge)`, by: en.by });
  }
  for (const id of world.scene.present) for (const it of Object.values(world.items)) if (it.loc.at === 'npc' && it.loc.npcId === id && it.tags.includes('magic')) things.push({ strength: 3, essence: null, what: `something magical ${world.npcs[id]?.name ?? 'someone'} carries`, structure: it.name, by: world.npcs[id]?.name ?? '' });
  if (things.length === 0) return ['Sense Magic: no magic here that they can feel.'];
  for (const t of things.slice(0, 6)) {
    const str = t.strength >= 7 ? 'strong' : t.strength >= 4 ? 'clear' : 'faint';
    let line = depth >= 2 ? `${str} magic: ${t.what}` : 'magic, somewhere close';
    if (depth >= 3 && t.essence) line += `, of ${MAGIC.essences[t.essence]?.name ?? t.essence}`;
    if (depth >= 4) line += `; ${t.structure}`;
    if (depth >= 5 && t.by && t.by !== 'land' && t.by !== 'runes') line += `; the mana signature of ${t.by === 'player' ? 'their own' : t.by}`;
    out.push(`Sense Magic: ${line}.`);
  }
  return out;
}

/** Feeling magic without a spell is hard: a hidden Perception and affinity check, vague words only. */
export function naturalSense(world: Readonly<World>): string[] {
  const now = world.clock.seconds;
  const chain = placeIds(world);
  const per = currentAttributes(world.body, now).perception.value;
  const aff = Math.max(0, ...ESSENCE_IDS.map((e) => affinityFor(world, e)));
  const gift = Object.entries(world.character.draft?.esoteric ?? {}).some(([k, v]) => k === 'senses' && /magic/.test(v));
  const out: string[] = [];
  for (const e of world.magic.echoes.filter((x) => x.by !== 'player' && now - x.at < 15 * 60 && (x.placeId === null || chain.includes(x.placeId)))) {
    const p = (per / 10 - 0.7) * 0.15 + aff * 0.08 + (gift ? 0.35 : 0) + e.power * 0.03 - (e.subtle ? 0.2 : 0);
    if (stableRoll(world.id, 'feel', e.at, e.spellName) < p) out.push(`${e.power >= 6 ? 'The air prickles hard' : 'Their skin prickles'}; someone worked magic close by.`);
  }
  return out.slice(0, 2);
}

/* ---------- research ---------- */

export interface ResearchStep {
  grade: Grade;
  progress: number;
  note: string;
  patches: Patch[];
  hours: number;
}

/** One sitting of research (a menu action): time, mana, fatigue, and a check by Arcana and Intellect. */
export function researchStep(world: Readonly<World>, hours: number, rng: RandomSource): ResearchStep | { error: string } {
  const r: Research | null = world.magic.research;
  if (!r) return { error: 'No research project.' };
  if (world.body.status !== 'awake') return { error: `You are ${world.body.status}.` };
  const why = incoherence(r.draft);
  if (why) return { error: `The draft makes no sense: ${why}.` };
  const base = r.baseId ? world.magic.grimoire[r.baseId] : null;
  const merged = r.mergeId ? world.magic.grimoire[r.mergeId] : null;
  const size = changeSize(base ?? null, r.draft) + (merged ? 1 : 0);
  const cost = spellCost(world, r.draft);
  const mana = Math.min(world.magic.mana, Math.round(cost.mana * 0.25 * hours * 10) / 10);
  const { value } = rating(world, 'arcana', 'intellect');
  const need = -0.6 + size * 0.35 + cost.need * 0.5;
  const margin = normalRoll(() => rng.next()) + value - need + Math.min(1, r.hours / 20) * 0.4;
  const grade = gradeFromMargin(margin);
  const per = Math.max(0.04, 0.5 / Math.max(1, size)) * hours;
  const gain = { disaster: -per * 0.5, failure: per * 0.1, partial: per * 0.6, success: per, triumph: per * 1.8 }[grade];
  const progress = Math.max(0, Math.min(1, Math.round((r.progress + gain) * 1000) / 1000));
  const essence = MAGIC.essences[r.draft.essence]?.name ?? r.draft.essence;
  const note = { disaster: `The experiment with ${essence} goes wrong and burns away part of the notes.`, failure: 'Nothing comes of it today.', partial: 'A small step: one part of the weave holds.', success: 'The pattern holds together better than before.', triumph: 'A flash of insight: the whole shape of it comes clear.' }[grade];
  const patches: Patch[] = [
    { type: 'clock.advance', payload: { seconds: Math.round(hours * HOUR) } },
    { type: 'magic.mana', payload: { delta: -mana, at: null, spend: true } },
    { type: 'body.needs', payload: { fatigue: Math.min(100, world.body.needs.fatigue + 6 * hours) } },
    { type: 'magic.research.step', payload: { progress, hours, note } },
    { type: 'body.skill.use', payload: { skill: 'arcana', difficulty: need > 1 ? 'hard' : 'normal', success: grade === 'success' || grade === 'triumph', teacher: false } },
  ];
  if (grade === 'disaster') backfire(world, { ...r.draft, power: Math.max(1, Math.round(r.draft.power / 2)) }, patches);
  if (progress >= 1) {
    const id = `sp-${slug(r.name)}-${world.magic.seq + 1}`.slice(0, 80);
    const spell: Spell = { id, name: r.name, ...componentsOf(r.draft), school: r.draft.essence === 'dark' ? 'eldritch' : '', about: `researched: ${componentWords(r.draft)}`, source: 'research', learned: world.clock.seconds + Math.round(hours * HOUR), casts: 0 };
    patches.push({ type: 'magic.learn', payload: { spell } }, { type: 'magic.research.set', payload: { research: null } });
  }
  return { grade, progress, note, patches, hours };
}

/** Grade meaning for the menu, short. */
export function gradeNote(g: Grade): string {
  return GRADE_MEANING[g];
}

/* ---------- prayer and meditation (menu actions) ---------- */

export function prayerRoll(world: Readonly<World>, minutes: number, ritual: boolean, rng: RandomSource): { grade: Grade; patches: Patch[] } {
  const holy = strongest(zonesHere(world), 'holy')?.strength ?? 0;
  const { value } = rating(world, 'devotion', 'willpower');
  const margin = normalRoll(() => rng.next()) + value + holy * 0.1 + (ritual ? 0.3 : 0);
  const grade = gradeFromMargin(margin);
  const patches: Patch[] = [
    { type: 'clock.advance', payload: { seconds: minutes * 60 } },
    ...prayerPatches(world, grade, minutes, ritual),
    { type: 'body.skill.use', payload: { skill: 'devotion', difficulty: 'normal', success: grade === 'success' || grade === 'triumph', teacher: false } },
  ];
  return { grade, patches };
}

/** Meditation: breathing as an inverted hold; mends sanity and settles stress. */
export function meditationRoll(world: Readonly<World>, minutes: number, rng: RandomSource): { grade: Grade; patches: Patch[] } {
  const { value } = rating(world, 'devotion', 'willpower');
  const stress = world.body.needs.stress;
  const margin = normalRoll(() => rng.next()) + value - stress / 60;
  const grade = gradeFromMargin(margin);
  const mend = { disaster: -1, failure: 0, partial: 1, success: 2.5, triumph: 4 }[grade] * Math.min(2, minutes / 30);
  const patches: Patch[] = [{ type: 'clock.advance', payload: { seconds: minutes * 60 } }, { type: 'body.needs', payload: { stress: Math.max(0, stress - Math.max(0, mend) * 5) } }];
  if (mend !== 0) patches.push({ type: 'psyche.sanity', payload: { delta: mend, why: 'meditation' } });
  patches.push({ type: 'body.skill.use', payload: { skill: 'devotion', difficulty: 'normal', success: grade === 'success' || grade === 'triumph', teacher: false } });
  return { grade, patches };
}
