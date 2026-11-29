import { z } from 'zod';
import type { Patch } from '../../core/patch';
import type { RandomSource } from '../../core/rng';
import type { World } from '../../core/world';
import { resolveSkill, SKILLS } from '../body/packs';
import { normalizeDifficulty } from '../body/skills';
import { findMiniGame, miniGame, playAuto } from '../minigames/framework';
import '../minigames';
import { closingPatches, playLine, profileOf, startEncounter } from '../social/engine';
import type { SocialLine } from '../social/engine';
import { APPROACHES, SOCIAL_GAMES, SocialProfileSchema } from '../social/schema';
import type { Approach, SocialGame } from '../social/schema';
import { GRADE_MEANING, GRADE_WORD } from './grades';
import type { Grade } from './grades';
import type { Modifier } from './resolve';
import { clampMod, isAttribute, resolveCheck } from './resolve';
import { isCarried } from '../inventory/rules';
import { castSpell } from '../magic/engine';
import { MAGIC } from '../magic/packs';
import { EFFECTS, ESSENCE_IDS, FORMS } from '../magic/schema';
import { knownSpell, spellFromTemplate } from '../magic/spells';

/**
 * The decider's answer for one player message, and how the engine turns it into an outcome before the narrator
 * writes. Step 1 and 2 of a classic-chat turn: tag the intent, then let the rules resolve what needs resolving.
 */

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));
const Num = z.number().transform((n) => (Number.isFinite(n) ? n : 0));

const ApproachIn = z.string().transform((s): Approach => {
  const t = s.trim().toLowerCase();
  return ((APPROACHES as readonly string[]).includes(t) ? t : t.startsWith('threat') || t.includes('intimid') ? 'threat' : t.includes('flatter') ? 'flattery' : t.includes('plead') || t.includes('beg') ? 'pleading' : 'reason') as Approach;
});
const GameIn = z.string().transform((s): SocialGame => {
  const t = s.trim().toLowerCase();
  if ((SOCIAL_GAMES as readonly string[]).includes(t)) return t as SocialGame;
  if (/barter|bargain|price/.test(t)) return 'haggle';
  if (/lie|bluff|decei/.test(t)) return 'deceive';
  if (/threat|intimid/.test(t)) return 'intimidate';
  if (/convinc|persua/.test(t)) return 'persuade';
  if (/flirt|seduc/.test(t)) return 'seduce';
  if (/beg|plead|mercy/.test(t)) return 'beg';
  return 'talk';
});

export const ProfileIn = z.object({
  wants: z.array(Str(120)).max(4).default([]),
  fears: z.array(Str(120)).max(4).default([]),
  values: z.array(Str(120)).max(4).default([]),
  soft: z.array(z.object({ text: Str(120), approach: ApproachIn.nullable().default(null) })).max(3).default([]).describe('Hidden soft spots, each with the approach that reaches it'),
  walls: z.array(z.object({ text: Str(120), approach: ApproachIn.nullable().default(null) })).max(3).default([]).describe('Hidden hard walls (what they will not stand), with the approach that hits them'),
  greed: Num.default(0.5),
  courage: Num.default(0.5),
  compassion: Num.default(0.5),
  wariness: Num.default(0.5),
  patience: Num.default(6),
});

export const SocialIn = z.object({
  npc: Str(80).describe('Name of the person spoken to (as in the scene list)'),
  game: GameIn.describe(`One of: ${SOCIAL_GAMES.join(', ')}`),
  goal: Str(200).default('').describe('What the player wants from them, a few words'),
  approach: ApproachIn.describe(`One of: ${APPROACHES.join(', ')}`),
  fit: Num.default(0).describe('-1 wrong approach for this person and moment .. 1 just right'),
  wording: Num.default(0).describe('-1 vague, rude or clumsy .. 1 sharp and well put'),
  offer: Num.nullable().default(null).describe('A price the player names now, as a number, else null'),
  asked: Num.nullable().default(null).describe("The other person's asking price if known, as a number, else null"),
  item: Str(120).nullable().default(null),
  currency: Str(30).nullable().default(null),
  playerSells: z.boolean().default(false),
  objection: z.number().int().nullable().default(null).describe('Index of the listed doubt the argument answers, else null'),
  lie: z.object({ text: Str(200), plausibility: Num }).nullable().default(null).describe('If the player lies: the lie and how plausible it is to them (0..1)'),
  insult: z.boolean().default(false),
  leave: z.boolean().default(false).describe('The player walks away or ends the talk'),
});

export const SpellIn = z.object({
  name: Str(80).describe('The known spell cast (as listed), or a few words for raw mana shaped freely'),
  target: Str(80).default('').describe('Who or what it is aimed at; empty = themself'),
  counter: Str(80).nullable().default(null).describe('For unweaving: the spell it is meant to cancel'),
  essence: Str(20).nullable().default(null),
  effect: Str(20).nullable().default(null),
  form: Str(20).nullable().default(null),
  power: Num.nullable().default(null).describe('1..10, only for raw mana shaped freely'),
  scroll: z.boolean().default(false).describe('Read off a scroll'),
});

export const DecisionSchema = z.object({
  kind: z
    .string()
    .transform((s) => {
      const t = s.trim().toLowerCase();
      return (['none', 'check', 'minigame', 'social', 'fight', 'spell'].includes(t) ? t : /cast|spell|magic/.test(t) ? 'spell' : 'none') as 'none' | 'check' | 'minigame' | 'social' | 'fight' | 'spell';
    })
    .describe('none | check | minigame | social | fight | spell'),
  what: Str(200).default('').describe('The attempt in a few words'),
  skill: Str(40).nullable().default(null),
  attribute: Str(20).nullable().default(null),
  difficulty: Str(20).nullable().default(null).describe('trivial | easy | normal | hard | extreme'),
  modifiers: z.array(z.object({ why: Str(80), value: Num })).max(3).default([]).describe('Circumstances that help (+) or hinder (-), -2..2'),
  hands: z.boolean().default(false),
  sight: z.boolean().default(false),
  game: Str(40).nullable().default(null).describe('Mini game id for kind minigame'),
  dark: z.boolean().default(false),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).nullable().default(null),
  social: SocialIn.nullable().default(null),
  profile: ProfileIn.nullable().default(null).describe('Only when asked: how the person spoken to can be reached'),
  spell: SpellIn.nullable().default(null).describe('For kind spell: which spell, at whom'),
});
export type Decision = z.infer<typeof DecisionSchema>;

/** What the engine decided for one player message: told to the narrator once, and patches tied to the reply. */
export interface Resolution {
  kind: Decision['kind'];
  /** The narrator's instruction, in words. */
  text: string;
  patches: Patch[];
}

function npcByName(world: Readonly<World>, name: string): string | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  const present = world.scene.present.map((id) => world.npcs[id]).filter(Boolean);
  const pool = present.length > 0 ? present : Object.values(world.npcs);
  const hit = pool.find((x) => x!.name.toLowerCase() === n || x!.knownAs.toLowerCase() === n) ?? pool.find((x) => x!.name.toLowerCase().includes(n) || n.includes(x!.name.toLowerCase()) || (x!.knownAs && n.includes(x!.knownAs.toLowerCase())));
  return hit?.id ?? null;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** Turn a decision into an outcome. Returns null when nothing needs resolving. */
export function resolveDecision(world: Readonly<World>, d: Decision, rng: RandomSource): Resolution | null {
  const at = world.clock.seconds;
  if (d.kind === 'check') {
    const skill = d.skill ? (SKILLS.skills[d.skill] ? d.skill : resolveSkill(d.skill)) : null;
    const attribute = d.attribute && isAttribute(d.attribute.toLowerCase()) ? (d.attribute.toLowerCase() as never) : undefined;
    const difficulty = normalizeDifficulty(d.difficulty);
    const mods: Modifier[] = d.modifiers.map((m) => ({ why: m.why, value: clampMod(m.value) }));
    const r = resolveCheck(world, { skill, attribute, difficulty, modifiers: mods, hands: d.hands, sight: d.sight }, rng);
    const what = d.what || 'the attempt';
    if (r.impossible) {
      return { kind: 'check', text: `ENGINE: ${what} cannot be done: ${r.impossible}. Narrate that it is impossible.`, patches: [outcome(at, 'check', what, 'failure', 0, `Impossible: ${r.impossible}`, r.factors)] };
    }
    const patches: Patch[] = [outcome(at, 'check', what, r.grade, r.chance, `${what}: ${GRADE_WORD[r.grade]}`, r.factors)];
    if (skill) patches.unshift({ type: 'body.skill.use', payload: { skill, difficulty, success: r.grade === 'success' || r.grade === 'triumph', teacher: false } });
    return { kind: 'check', text: `ENGINE RESULT for the player's attempt (${what}): ${r.grade.toUpperCase()}: ${GRADE_MEANING[r.grade]}. Narrate exactly this outcome.`, patches };
  }
  if (d.kind === 'minigame') {
    const game = (d.game && miniGame(d.game)) || findMiniGame(`${d.game ?? ''} ${d.what}`);
    if (!game) return null;
    const details = d.details ?? {};
    const r = playAuto(world, game.id, { target: d.what || (typeof details.target === 'string' ? details.target : ''), difficulty: normalizeDifficulty(d.difficulty), dark: d.dark, details }, rng);
    if (!r.ok) return { kind: 'minigame', text: `ENGINE: ${d.what || game.name} cannot be done: ${r.reason}. Narrate that.`, patches: [outcome(at, `minigame:${game.id}`, d.what || game.name, 'failure', 0, `Impossible: ${r.reason}`, [])] };
    return { kind: 'minigame', text: `ENGINE RESULT (${game.name}): ${r.grade.toUpperCase()}. ${r.facts.join(' ')} Narrate exactly this; about ${Math.max(1, Math.round(r.seconds / 60))} minute(s) pass.`, patches: r.patches };
  }
  if (d.kind === 'social' && d.social) {
    const s = d.social;
    const npcId = npcByName(world, s.npc);
    if (!npcId) return null;
    const patches: Patch[] = [];
    let w = world;
    if (d.profile && !world.mechanics.social.profiles[npcId]) {
      const p = d.profile;
      const profile = SocialProfileSchema.parse({
        wants: p.wants, fears: p.fears, values: p.values,
        soft: p.soft.filter((x) => x.text).map((x) => ({ ...x, found: false })),
        walls: p.walls.filter((x) => x.text).map((x) => ({ ...x, found: false })),
        greed: clamp01(p.greed), courage: clamp01(p.courage), compassion: clamp01(p.compassion), wariness: clamp01(p.wariness),
        patience: Math.max(2, Math.min(12, Math.round(p.patience))), learned: [],
      });
      patches.push({ type: 'social.profile', payload: { npcId, profile } });
      w = { ...world, mechanics: { ...world.mechanics, social: { ...world.mechanics.social, profiles: { ...world.mechanics.social.profiles, [npcId]: profile } } } };
    }
    const cur = w.mechanics.social.encounter;
    let enc = cur && cur.npcId === npcId && (cur.game === s.game || s.game === 'talk') ? cur : null;
    if (!enc) {
      if (cur) patches.push({ type: 'social.clear', payload: {} });
      const asked = s.asked ?? (s.offer && s.game === 'haggle' ? s.offer * 1.4 : null);
      enc = startEncounter(w, npcId, s.game, { goal: s.goal, haggle: s.game === 'haggle' && asked ? { item: s.item ?? 'it', asked, currency: s.currency ?? 'coins', playerSells: s.playerSells } : null, audience: Math.max(0, w.scene.present.length - 1) });
      // The asking price is on the table; a first offer in the same line is played below.
      if (s.game === 'haggle' && !s.offer && enc.haggle) {
        patches.push({ type: 'social.encounter', payload: enc });
        return { kind: 'social', text: `ENGINE: haggling with ${w.npcs[npcId]!.name} begins; they ask ${enc.haggle.counter} ${enc.haggle.currency}.`, patches };
      }
    }
    const line: SocialLine = { approach: s.approach, fit: s.fit, wording: s.wording, offer: s.offer, objection: s.objection, lie: s.lie, insult: s.insult, leave: s.leave };
    const r = playLine(w, enc, line, rng);
    patches.push(...r.patches, { type: 'social.encounter', payload: r.encounter });
    if (r.grade) {
      patches.push(...closingPatches(w, r.encounter), outcome(at, `social:${r.encounter.game}`, r.encounter.goal || r.encounter.game, r.grade, null, r.encounter.outcome?.text ?? r.grade, []));
      const skill = { haggle: 'haggling', deceive: 'deception', intimidate: 'intimidation', interrogate: 'intimidation' }[r.encounter.game as string] ?? 'persuasion';
      patches.push({ type: 'body.skill.use', payload: { skill, difficulty: 'normal', success: r.grade === 'success' || r.grade === 'triumph', teacher: false } });
    }
    const name = w.npcs[npcId]!.name;
    const prof = profileOf(w, npcId);
    const text = [`ENGINE (social, ${r.encounter.game} with ${name}): ${r.notes.join('; ')}.`, r.grade ? `Outcome: ${r.grade.toUpperCase()}: ${GRADE_MEANING[r.grade]}.` : '', r.fight ? `${name} turns violent.` : '', `Play ${name} reacting to exactly this${prof.wants.length > 0 ? ` (they want: ${prof.wants.join(', ')})` : ''}.`]
      .filter(Boolean)
      .join(' ');
    return { kind: 'social', text: text.slice(0, 900), patches };
  }
  if (d.kind === 'spell' && d.spell) {
    const s = d.spell;
    const scroll = s.scroll ? Object.values(world.items).find((i) => i.tags.includes('scroll') && isCarried(world, i) && (i.name.toLowerCase().includes(s.name.toLowerCase()) || i.description.toLowerCase().includes(s.name.toLowerCase()))) : undefined;
    const spellId = scroll?.tags.find((t) => t.startsWith('spell:'))?.slice(6);
    const known = (spellId ? world.magic.grimoire[spellId] : null) ?? knownSpell(world, s.name) ?? (scroll && spellId && MAGIC.spells[spellId] ? spellFromTemplate(spellId, MAGIC.spells[spellId]!, 'scroll', at) : null);
    const pickOf = <T extends string>(list: readonly T[], raw: string | null, fb: T): T => list.find((x) => x === (raw ?? '').toLowerCase()) ?? fb;
    const improvised = known
      ? undefined
      : { name: s.name || 'raw mana', essence: pickOf(ESSENCE_IDS, s.essence, 'raw'), effect: pickOf(EFFECTS, s.effect, 'harm'), form: pickOf(FORMS, s.form, 'bolt'), power: Math.max(1, Math.min(10, Math.round(s.power ?? 3))), rangeM: 15, areaM: 0, durationS: 0, extras: [] };
    if (improvised && (improvised.form === 'burst' || improvised.form === 'zone')) improvised.areaM = 3;
    const r = castSpell(world, { spell: known, improvised, target: s.target, counter: s.counter, scrollId: scroll?.id ?? null }, rng);
    const what = known?.name ?? s.name ?? 'a spell';
    if (r.impossible) return { kind: 'spell', text: `ENGINE: ${what} cannot be cast: ${r.impossible}. Narrate that.`, patches: [outcome(at, 'spell', what, 'failure', 0, `Impossible: ${r.impossible}`, [])] };
    const patches: Patch[] = [{ type: 'clock.advance', payload: { seconds: Math.max(1, r.seconds) } }, ...r.patches, outcome(at, 'spell', what, r.grade, r.chance, `${what}: ${GRADE_WORD[r.grade]}`, [])];
    return { kind: 'spell', text: `ENGINE RESULT (casting ${what}): ${r.grade.toUpperCase()}. ${r.facts.join(' ')} Narrate exactly this.`.slice(0, 1200), patches };
  }
  if (d.kind === 'fight') {
    // Fights are played on the iso map (G6). In classic chat the opening blow is resolved as a check.
    const r = resolveCheck(world, { skill: d.skill && SKILLS.skills[d.skill] ? d.skill : 'unarmed', difficulty: normalizeDifficulty(d.difficulty) }, rng);
    if (r.impossible) return { kind: 'fight', text: `ENGINE: ${r.impossible}; the player cannot fight now.`, patches: [] };
    return { kind: 'fight', text: `ENGINE RESULT for the player's attack (${d.what || 'an attack'}): ${r.grade.toUpperCase()}: ${GRADE_MEANING[r.grade]}. Narrate exactly this.`, patches: [outcome(at, 'fight', d.what || 'an attack', r.grade, r.chance, `${d.what || 'attack'}: ${GRADE_WORD[r.grade]}`, r.factors)] };
  }
  return null;
}

function outcome(at: number, kind: string, what: string, grade: Grade, chance: number | null, text: string, factors: string[]): Patch {
  return { type: 'mechanics.outcome', payload: { at, kind, what: what.slice(0, 300), grade, chance: chance === null ? null : Math.round(chance * 100) / 100, text: text.slice(0, 300), factors: factors.slice(0, 10).map((f) => f.slice(0, 120)) } };
}
