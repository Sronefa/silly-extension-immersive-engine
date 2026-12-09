import { z } from 'zod';
import type { Patch, PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import { ageOf } from '../life/lives';
import { PLAYER } from '../people/schema';
import type { TrackerModule } from '../tracker/framework';
import { findNpc } from '../tracker/delta';
import { playerRef } from '../time';

/**
 * The spicy module (optional, off by default; explicit when on). Built-in rules the engine enforces before anything
 * reaches the narrator: every participant must be an adult (the engine checks the ages it knows and blocks the scene
 * when one is a minor or reads as one), explicit scenes only between willing participants (captivity stays in the
 * story, never in an explicit scene), and the player's hard-limits list is never crossed. Per partner it tracks
 * arousal, comfort, trust and stamina and a hidden profile of likes, dislikes and limits that is discovered in play or
 * told outright. Explicit scenes have their own prose length. Afterglow lasts: bonds change and a mood stays.
 */

export const SPICY = 'spicy';
const Id = z.string().min(1).max(80);
const Text = z.string().max(200);
const Time = z.number().int().nonnegative();

export const PartnerSchema = z.object({
  arousal: z.number().min(0).max(100),
  comfort: z.number().min(0).max(100),
  trust: z.number().min(0).max(100),
  stamina: z.number().min(0).max(100),
  likes: z.array(Text).max(12),
  dislikes: z.array(Text).max(12),
  limits: z.array(Text).max(12),
  /** Preferences the player has found out (or was told), by text. */
  known: z.array(Text).max(36),
  scenes: z.number().int().nonnegative(),
});
export type Partner = z.infer<typeof PartnerSchema>;

export const PROSE = ['short', 'medium', 'long'] as const;

export const SpicyStateSchema = z.object({
  hardLimits: z.array(Text.min(1)).max(30),
  prose: z.enum(PROSE),
  fertility: z.boolean(),
  partners: z.record(Id, PartnerSchema),
  scene: z.object({ with: z.array(Id).max(6), since: Time, willing: z.boolean(), blocked: Text }).nullable(),
  afterglow: z.object({ at: Time, with: z.array(Id).max(6), told: z.boolean() }).nullable(),
});
export type SpicyState = z.infer<typeof SpicyStateSchema>;

export function spicyState(world: Readonly<World>): SpicyState {
  const r = SpicyStateSchema.safeParse(world.tracker.modules[SPICY]?.state);
  return r.success ? r.data : { hardLimits: [], prose: 'medium', fertility: false, partners: {}, scene: null, afterglow: null };
}

function write(d: World, s: SpicyState): void {
  const m = (d.tracker.modules[SPICY] ??= { enabled: false, state: null });
  m.state = s;
}

function partner(s: SpicyState, id: string): Partner {
  return (s.partners[id] ??= { arousal: 0, comfort: 40, trust: 40, stamina: 100, likes: [], dislikes: [], limits: [], known: [], scenes: 0 });
}

const MINOR = /\b(child|kid|little girl|little boy|schoolgirl|schoolboy|toddler|infant|minor|underage|1[0-7][- ]year|teen(?:age)?r?\b|young girl|young boy)\b/i;

/** Who may not take part: anyone the engine knows or reads to be under 18. Unknown ages must be played as adults. */
export function minorsAmong(world: Readonly<World>, ids: string[]): string[] {
  const out: string[] = [];
  if (world.body.ageYears < 18 || (world.character.draft && world.character.draft.look.apparentAge < 18)) out.push(playerRef(world));
  for (const id of ids) {
    const n = world.npcs[id];
    if (!n) continue;
    const rec = world.life.records[id];
    const age = rec ? ageOf(rec, world.clock.seconds) : null;
    if ((age !== null && age < 18) || MINOR.test(`${n.description} ${n.knownAs}`)) out.push(n.name);
  }
  return out;
}

export const spicyConfig: PatchDefinition<{ hardLimits?: string[]; prose?: (typeof PROSE)[number]; fertility?: boolean }> = {
  type: 'spicy.config',
  payload: z.object({ hardLimits: z.array(Text.min(1)).max(30).optional(), prose: z.enum(PROSE).optional(), fertility: z.boolean().optional() }),
  apply: (d, p) => {
    const s = spicyState(d);
    if (p.hardLimits) s.hardLimits = p.hardLimits;
    if (p.prose) s.prose = p.prose;
    if (p.fertility !== undefined) s.fertility = p.fertility;
    write(d, s);
  },
};

export const spicyScene: PatchDefinition<{ with: string[]; willing: boolean; blocked: string }> = {
  type: 'spicy.scene',
  payload: z.object({ with: z.array(Id).max(6), willing: z.boolean(), blocked: Text }),
  apply: (d, p) => {
    const s = spicyState(d);
    if (!s.scene) s.scene = { with: p.with, since: d.clock.seconds, willing: p.willing, blocked: p.blocked };
    else s.scene = { ...s.scene, with: [...new Set([...s.scene.with, ...p.with])].slice(0, 6), willing: p.willing, blocked: p.blocked };
    for (const id of p.with) {
      const pt = partner(s, id);
      pt.arousal = Math.min(100, pt.arousal + 25);
      pt.stamina = Math.max(0, pt.stamina - 15);
    }
    write(d, s);
  },
};

/** A preference found out in play (or told outright): it joins the partner's hidden profile and the known list. */
export const spicyPref: PatchDefinition<{ npcId: string; kind: 'like' | 'dislike' | 'limit'; what: string }> = {
  type: 'spicy.pref',
  payload: z.object({ npcId: Id, kind: z.enum(['like', 'dislike', 'limit']), what: Text.min(1) }),
  apply: (d, p) => {
    const s = spicyState(d);
    const pt = partner(s, p.npcId);
    const list = p.kind === 'like' ? pt.likes : p.kind === 'dislike' ? pt.dislikes : pt.limits;
    if (!list.includes(p.what)) list.push(p.what);
    const tag = `${p.kind}: ${p.what}`;
    if (!pt.known.includes(tag)) pt.known.push(tag);
    write(d, s);
  },
};

export const spicyEnd: PatchDefinition<Record<string, never>> = {
  type: 'spicy.end',
  payload: z.object({}),
  apply: (d) => {
    const s = spicyState(d);
    if (s.scene) {
      for (const id of s.scene.with) {
        const pt = partner(s, id);
        pt.scenes++;
        pt.arousal = 10;
        if (s.scene.willing) {
          pt.comfort = Math.min(100, pt.comfort + 8);
          pt.trust = Math.min(100, pt.trust + 5);
        }
      }
      s.afterglow = { at: d.clock.seconds, with: s.scene.with, told: false };
    }
    s.scene = null;
    write(d, s);
  },
};

export const spicyTold: PatchDefinition<Record<string, never>> = {
  type: 'spicy.told',
  payload: z.object({}),
  apply: (d) => {
    const s = spicyState(d);
    if (s.afterglow) s.afterglow.told = true;
    write(d, s);
  },
};

type IntimacyDelta = {
  intimacy: {
    with: string[];
    willing: boolean;
    ended: boolean;
    found: { who: string; kind: string; what: string }[];
  } | null;
};

/** Turn the extraction's intimacy report into the scene, discovered preferences and the afterglow. */
export function spicyAfter(world: Readonly<World>, raw: Record<string, unknown>): Patch[] {
  const d = (raw as unknown as IntimacyDelta).intimacy;
  if (!d) return [];
  const out: Patch[] = [];
  const ids = d.with.map((n) => findNpc(world, n)?.id).filter((x): x is string => Boolean(x));
  const minors = minorsAmong(world, ids);
  if (ids.length > 0) out.push({ type: 'spicy.scene', payload: { with: ids, willing: d.willing, blocked: minors.length ? `minor: ${minors.join(', ')}` : '' } });
  for (const f of d.found) {
    const id = findNpc(world, f.who)?.id;
    const kind = /limit|never|refus/.test(f.kind) ? 'limit' : /dislike|hate|not/.test(f.kind) ? 'dislike' : 'like';
    if (id && f.what) out.push({ type: 'spicy.pref', payload: { npcId: id, kind, what: f.what.slice(0, 200) } });
  }
  if (d.ended && (ids.length > 0 || spicyState(world).scene)) {
    const scene = spicyState(world).scene;
    const all = [...new Set([...(scene?.with ?? []), ...ids])];
    const willing = d.willing && (scene?.willing ?? true);
    out.push({ type: 'spicy.end', payload: {} });
    if (willing && minors.length === 0) {
      for (const id of all) {
        out.push({ type: 'people.bond', payload: { from: id, to: PLAYER, changes: { affection: 6, trust: 4 }, why: 'shared an intimate night', cause: null } });
        out.push({ type: 'people.bond', payload: { from: PLAYER, to: id, changes: { affection: 5 }, why: 'shared an intimate night', cause: null } });
        out.push({ type: 'life.moodlet', payload: { subject: id, key: 'afterglow', label: 'afterglow', weight: 3, hours: 18, cause: `a night with ${playerRef(world)}` } });
      }
      out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: 'afterglow', label: 'afterglow', weight: 3, hours: 18, cause: 'an intimate night' } });
      // Jealousy: anyone else the player is with, who knows.
      for (const [key, b] of Object.entries(world.people.bonds)) {
        const [from, to] = key.split('>');
        if (to !== PLAYER || !from || all.includes(from)) continue;
        if (b.labels.some((l) => /lover|spouse|wife|husband|partner|betrothed/.test(l)) && world.scene.present.includes(from)) out.push({ type: 'people.bond', payload: { from, to: PLAYER, changes: { trust: -10, affection: -6 }, why: 'jealous of another lover', cause: null } });
      }
    }
  }
  return out;
}

/** The rules and what the engine knows, for the narrator, while the module is relevant. */
export function spicyLines(world: Readonly<World>): string[] {
  const s = spicyState(world);
  const who = playerRef(world);
  const out: string[] = [];
  const ids = s.scene?.with ?? world.scene.present;
  const minors = minorsAmong(world, ids);
  out.push('Intimate content rules (engine-enforced): every participant is an adult (18 or older); explicit detail only between willing participants, otherwise keep it in the story without explicit detail and move on; never write anything on the hard-limits list.');
  if (minors.length > 0) out.push(`BLOCKED: ${minors.join(', ')} ${minors.length > 1 ? 'are' : 'is'} under 18 or reads as a minor. No sexual or romantic-physical content involving them at all; steer the scene elsewhere.`);
  if (s.scene && !s.scene.willing) out.push('Not every participant is willing: no explicit scene. Keep it in the story (fear, aftermath) without explicit detail.');
  if (s.hardLimits.length) out.push(`Hard limits (never include): ${s.hardLimits.join('; ')}.`);
  if (s.scene && s.scene.willing && minors.length === 0) {
    out.push(`An intimate scene is under way with ${s.scene.with.map((id) => world.npcs[id]?.name ?? 'someone').join(', ')}. Prose length for it: ${s.prose === 'short' ? 'brief, a paragraph' : s.prose === 'long' ? 'long and unhurried' : 'a few paragraphs'}.`);
    for (const id of s.scene.with) {
      const p = s.partners[id];
      const n = world.npcs[id];
      if (!p || !n) continue;
      out.push(`${n.name}: ${p.arousal >= 70 ? 'very aroused' : p.arousal >= 35 ? 'warming up' : 'not yet roused'}, ${p.comfort >= 60 ? 'at ease' : 'a little guarded'}, ${p.stamina <= 30 ? 'tiring' : 'with energy left'}. Hidden likes: ${p.likes.join(', ') || 'unknown yet'}; dislikes: ${p.dislikes.join(', ') || 'unknown yet'}; limits they will refuse: ${p.limits.join(', ') || 'none known'}.`);
    }
    if (s.fertility) out.push('The fertility tracker is on: the Life screen follows the chance of a child.');
  }
  if (s.afterglow && !s.afterglow.told) out.push(`${who} and ${s.afterglow.with.map((id) => world.npcs[id]?.name ?? 'their partner').join(', ')} are still in the afterglow.`);
  return out;
}

export const spicyModule: TrackerModule = {
  id: SPICY,
  label: 'Spicy (adults only, explicit)',
  about: 'Off by default. Explicit intimate scenes between willing adults, with hard limits, discovered preferences and afterglow.',
  optional: true,
  keywords: ['kiss', 'bed', 'undress', 'naked', 'intimate', 'lover', 'seduce', 'caress', 'make love', 'sex'],
  ask: {
    instructions: 'Is an intimate or sexual moment between the player character and someone starting or going on?',
    true: 'Kissing, undressing, touching with desire, or sex is happening or clearly about to.',
    false: 'No intimacy is happening; flirting from a distance, talk about love or past nights do not count.',
  },
  defaultState: (w) => spicyState(w),
  relevance: (w) => {
    const s = spicyState(w);
    if (s.scene) return 1;
    if (s.afterglow && !s.afterglow.told) return 0.6;
    return 0;
  },
  patches: [spicyConfig, spicyScene, spicyPref, spicyEnd, spicyTold],
  delta: {
    shape: {
      intimacy: z
        .object({
          with: z.array(z.string().transform((s) => s.trim().slice(0, 80))).max(6).default([]).describe('Names of the partners'),
          willing: z.boolean().default(true).describe('Every participant clearly willing'),
          ended: z.boolean().default(false),
          found: z.array(z.object({ who: z.string().max(80), kind: z.string().max(20).describe('like | dislike | limit'), what: z.string().max(200) })).max(4).default([]).describe('Preferences shown or told in this exchange'),
        })
        .nullable()
        .default(null)
        .describe('Only if an intimate scene happens, goes on or ends in this exchange; else null'),
    },
    instructions: ['- intimacy: only for an intimate scene in this exchange.'],
    before: (w) => (spicyState(w).afterglow && !spicyState(w).afterglow!.told ? [{ type: 'spicy.told', payload: {} }] : []),
    after: (w, d) => spicyAfter(w, d),
  },
  prompt: (world) => spicyLines(world),
};
