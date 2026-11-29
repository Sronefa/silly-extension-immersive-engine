import type { World } from '../../core/world';
import { stableRoll } from '../../core/rng';
import { MAGIC } from './packs';
import type { SpellTemplate } from './packs';
import type { Components, EssenceId, Spell } from './schema';
import { EFFECTS, FORMS } from './schema';

/**
 * Spells are component data. The engine works out what a spell costs in mana (and in sanity or Favor), how long it
 * takes to cast and how hard it is; the narrator only names and describes it. The same numbers drive research.
 */

export const AFFINITY_WORDS = ['none', 'faint', 'good', 'strong', 'exceptional'] as const;

/** How well the caster's affinity carries an essence: 0..4. Raw, dark and divine follow the path the caster walks. */
export function affinityFor(world: Readonly<World>, essence: EssenceId): number {
  const m = world.magic;
  if (essence === 'raw') return m.path === 'raw' ? 3 : m.path === 'none' ? 0 : 1;
  if (essence === 'dark') return m.path === 'dark' ? Math.max(2, m.affinity.dark ?? 2) : 0;
  if (essence === 'divine') return m.path === 'divine' ? Math.max(2, m.affinity.divine ?? 2) : 0;
  return m.affinity[essence] ?? 0;
}

const AFF_COST = [1.6, 1.2, 1, 0.85, 0.7];

/** A short id-able name for a component draft ("a fire bolt to harm"). */
export function componentWords(c: Components): string {
  const e = MAGIC.essences[c.essence]?.name ?? c.essence;
  const f = MAGIC.forms[c.form]?.name ?? c.form;
  const ef = MAGIC.effects[c.effect]?.name ?? c.effect;
  const extras = c.extras.map((x) => MAGIC.extras[x]?.name ?? x);
  return `${e}, ${f}, to ${ef}${extras.length ? ` (${extras.join(', ')})` : ''}`;
}

/** Combinations that make no sense (heal and harm at once, a bolt cast on yourself). */
export function incoherence(c: Components): string | null {
  for (const [a, b] of MAGIC.incoherent) {
    const has = (k: string) => c.form === k || c.effect === k || (c.extras as string[]).includes(k);
    if (has(a) && has(b)) return `${a} and ${b} do not go together`;
  }
  if (c.form === 'zone' && c.areaM <= 0) return 'a zone needs an area';
  if ((c.form === 'bolt' || c.form === 'cone') && c.rangeM <= 0) return `a ${c.form} needs a range`;
  if (c.essence === 'divine' && c.effect === 'curse') return 'gods do not lend their power to curses this way';
  return null;
}

export interface SpellCost {
  /** Mana to cast. */
  mana: number;
  /** Sanity lost (dark magic, unless the caster's race is exempt). */
  sanity: number;
  /** Favor spent (divine magic). */
  favor: number;
  /** Seconds to cast. */
  seconds: number;
  /** What the check has to beat (same scale as action checks: 0 normal, 1.2 hard, 3 extreme). */
  need: number;
}

/** The cost of a spell for this caster, here and now. */
export function spellCost(world: Readonly<World>, c: Components, opts: { place?: { holy: number; dark: number } } = {}): SpellCost {
  const form = MAGIC.forms[c.form]!;
  const effect = MAGIC.effects[c.effect]!;
  const aff = affinityFor(world, c.essence);
  const extras = c.extras.map((x) => MAGIC.extras[x]!);
  const rangeF = 1 + c.rangeM / 40;
  const areaF = 1 + (c.areaM * c.areaM) / 40;
  const durF = c.durationS <= 10 ? 1 : 1 + Math.log10(c.durationS / 10) * 0.5;
  let essF = 1;
  if (c.essence === 'raw') essF = effect.offensive ? 1.8 : 0.9;
  if (c.essence === 'dark') essF = 0.6;
  if (c.essence === 'divine') essF = 0.7;
  const extraF = extras.reduce((s, x) => s * x.cost, 1);
  const mana = 2 * Math.pow(c.power, 1.4) * form.cost * effect.cost * rangeF * areaF * durF * essF * extraF * (AFF_COST[aff] ?? 1);
  const holy = opts.place?.holy ?? 0;
  const dark = opts.place?.dark ?? 0;
  const exempt = MAGIC.darkExempt.includes(world.body.race);
  const sanity = c.essence === 'dark' && !exempt ? c.power * 1.5 * (1 + holy * 0.05) * Math.max(0.5, 1 - dark * 0.05) : 0;
  const favor = c.essence === 'divine' ? c.power * 0.8 * Math.max(0.5, 1 - holy * 0.05) : 0;
  const seconds = (1.5 + c.power * 0.9) * (c.form === 'item' ? 20 : c.form === 'zone' ? 4 : 1) * extras.reduce((s, x) => s * x.time, 1);
  const need = -1 + c.power * 0.28 + form.difficulty + effect.difficulty + extras.reduce((s, x) => s + x.difficulty, 0) + (c.areaM > 0 ? Math.log10(1 + c.areaM) * 0.4 : 0) - (aff - 1) * 0.45;
  const darkBoost = c.essence === 'dark' ? dark * 0.08 : c.essence === 'divine' ? holy * 0.08 : 0;
  return { mana: round1(mana * (c.essence === 'dark' ? Math.max(0.6, 1 - dark * 0.04) : 1)), sanity: round1(sanity), favor: round1(favor), seconds: Math.round(seconds), need: Math.round((need - darkBoost) * 100) / 100 };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** A word for an amount of mana against the pool ("a trickle", "most of it"). */
export function manaShareWord(cost: number, max: number): string {
  if (max <= 0) return 'more than you have';
  const s = cost / max;
  if (s <= 0.05) return 'a trickle';
  if (s <= 0.15) return 'a little';
  if (s <= 0.35) return 'a fair part';
  if (s <= 0.6) return 'a great deal';
  if (s <= 1) return 'nearly all of it';
  return 'more than you have';
}

export function manaWord(mana: number, max: number): string {
  if (max <= 0) return 'no mana';
  const s = mana / max;
  if (s >= 0.9) return 'brimming';
  if (s >= 0.6) return 'strong';
  if (s >= 0.35) return 'ebbing';
  if (s >= 0.12) return 'low';
  if (s > 0) return 'nearly dry';
  return 'empty';
}

/** A spell from a pack template. */
export function spellFromTemplate(id: string, t: SpellTemplate, source: string, at: number): Spell {
  return { id, name: t.name, essence: t.essence, school: t.school ?? '', form: t.form, effect: t.effect, power: t.power, rangeM: t.rangeM, areaM: t.areaM, durationS: t.durationS, extras: [...t.extras], about: t.about, source, learned: at, casts: 0 };
}

export function componentsOf(s: Components): Components {
  return { essence: s.essence, form: s.form, effect: s.effect, power: s.power, rangeM: s.rangeM, areaM: s.areaM, durationS: s.durationS, extras: [...s.extras] };
}

/** A known spell by name (or a close match). */
export function knownSpell(world: Readonly<World>, name: string): Spell | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  const all = Object.values(world.magic.grimoire);
  return all.find((s) => s.name.toLowerCase() === n || s.id === n) ?? all.find((s) => n.includes(s.name.toLowerCase()) || s.name.toLowerCase().includes(n)) ?? null;
}

/** How far a research draft is from what it starts from (0 = the same spell): drives the research difficulty. */
export function changeSize(from: Components | null, to: Components): number {
  if (!from) return 3 + to.power * 0.3;
  let d = 0;
  if (from.essence !== to.essence) d += 1.5;
  if (from.form !== to.form) d += 1;
  if (from.effect !== to.effect) d += 1.5;
  d += Math.abs(from.power - to.power) * 0.35;
  d += Math.abs(Math.log2((1 + to.rangeM) / (1 + from.rangeM))) * 0.25;
  d += Math.abs(Math.log2((1 + to.areaM) / (1 + from.areaM))) * 0.3;
  d += Math.abs(Math.log2((1 + to.durationS) / (1 + from.durationS))) * 0.15;
  const ex = new Set([...from.extras, ...to.extras]);
  for (const x of ex) if (from.extras.includes(x) !== to.extras.includes(x)) d += 0.4;
  return Math.round(d * 100) / 100;
}

/** Inside wild magic one part of the spell comes out different (stable per cast, so replays agree). */
export function wildTwist(c: Components, strength: number, key: string): { components: Components; what: string } | null {
  if (stableRoll('wild', key) > Math.min(0.9, 0.2 + strength * 0.08)) return null;
  const pick = stableRoll('wild-part', key);
  const out = componentsOf(c);
  if (pick < 0.35) {
    const effects = EFFECTS.filter((e) => e !== c.effect && e !== 'nullify');
    out.effect = effects[Math.floor(stableRoll('wild-effect', key) * effects.length)]!;
    return { components: out, what: `it comes out as a spell to ${MAGIC.effects[out.effect]!.name} instead` };
  }
  if (pick < 0.65) {
    const forms = FORMS.filter((f) => f !== c.form && f !== 'item' && f !== 'zone');
    out.form = forms[Math.floor(stableRoll('wild-form', key) * forms.length)]!;
    if ((out.form === 'bolt' || out.form === 'cone') && out.rangeM <= 0) out.rangeM = 10;
    if (out.form === 'burst' && out.areaM <= 0) out.areaM = 3;
    return { components: out, what: `it takes the shape of ${MAGIC.forms[out.form]!.name}` };
  }
  const up = stableRoll('wild-power', key) < 0.5;
  out.power = Math.max(1, Math.min(10, c.power + (up ? 2 : -2)));
  return { components: out, what: up ? 'it surges far stronger than meant' : 'it sputters out weaker than meant' };
}
