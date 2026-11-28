import { z } from 'zod';
import type { Patch, PatchDefinition } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { bondKey, PLAYER } from '../people/schema';
import { EncounterSchema, SocialProfileSchema } from './schema';

/** Patch types for the social engine. The engine computes each line's result; the patch carries it. */

export const socialProfile: PatchDefinition<{ npcId: string; profile: z.infer<typeof SocialProfileSchema> }> = {
  type: 'social.profile',
  payload: z.object({ npcId: z.string().min(1), profile: SocialProfileSchema }),
  validate: (w, p) => (w.npcs[p.npcId] ? null : `Unknown person ${p.npcId}`),
  apply: (d, p) => {
    const old = d.mechanics.social.profiles[p.npcId];
    // What the player already found stays found.
    const keep = (list: typeof p.profile.soft, before: typeof p.profile.soft | undefined) => list.map((s) => ({ ...s, found: s.found || Boolean(before?.find((b) => b.text === s.text)?.found) }));
    d.mechanics.social.profiles[p.npcId] = { ...p.profile, soft: keep(p.profile.soft, old?.soft), walls: keep(p.profile.walls, old?.walls), learned: old ? [...new Set([...old.learned, ...p.profile.learned])].slice(-20) : p.profile.learned };
  },
};

/** Set the encounter in progress (start, every line, the end). A finished one moves into the history. */
export const socialEncounter: PatchDefinition<z.infer<typeof EncounterSchema>> = {
  type: 'social.encounter',
  payload: EncounterSchema,
  validate: (w, p) => (w.npcs[p.npcId] ? null : `Unknown person ${p.npcId}`),
  apply: (d, p) => {
    const s = d.mechanics.social;
    if (!s.encounter || s.encounter.id !== p.id) d.mechanics.seq++;
    // Spots the engine reported this line become found on the profile.
    const prof = s.profiles[p.npcId];
    const last = p.beats[p.beats.length - 1];
    if (prof && last) {
      for (const spot of [...prof.soft, ...prof.walls]) if (spot.approach === last.approach) spot.found = true;
    }
    if (p.outcome) {
      s.history.push({ npcId: p.npcId, game: p.game, grade: p.outcome.grade, at: p.outcome.at });
      if (s.history.length > 40) s.history.splice(0, s.history.length - 40);
      s.encounter = null;
    } else s.encounter = p;
  },
};

/** Drop the encounter without an outcome (the scene moved on). */
export const socialClear: PatchDefinition<Record<string, never>> = {
  type: 'social.clear',
  payload: z.object({}).strict(),
  apply: (d) => {
    d.mechanics.social.encounter = null;
  },
};

/** A lie goes into the ledger. */
export const socialLie: PatchDefinition<{ npcId: string; text: string; plausibility: number }> = {
  type: 'social.lie',
  payload: z.object({ npcId: z.string().min(1), text: z.string().min(1).max(300), plausibility: z.number().min(0).max(1) }),
  apply: (d, p) => {
    d.mechanics.seq++;
    d.mechanics.social.lies.push({ id: `l-${d.mechanics.seq}`, npcId: p.npcId, text: p.text, at: d.clock.seconds, plausibility: p.plausibility, status: 'standing', checked: d.clock.seconds });
    if (d.mechanics.social.lies.length > 60) d.mechanics.social.lies.splice(0, d.mechanics.social.lies.length - 60);
  },
};

/**
 * The lie ledger's nightly check: people ask around and find evidence. Weak lies and stacked lies to the same
 * person are found out sooner; a lie that held for a month is believed for good. Uses stable rolls, so replays agree.
 */
export const socialLiesCheck: PatchDefinition<{ day: number }> = {
  type: 'social.lies.check',
  payload: z.object({ day: z.number().int().nonnegative() }),
  apply: (d, p) => {
    const now = d.clock.seconds;
    for (const lie of d.mechanics.social.lies) {
      if (lie.status !== 'standing') continue;
      lie.checked = now;
      if (now - lie.at > 30 * 86400) {
        lie.status = 'believed';
        continue;
      }
      const wary = d.mechanics.social.profiles[lie.npcId]?.wariness ?? 0.5;
      const stacked = d.mechanics.social.lies.filter((l) => l.npcId === lie.npcId && l.status === 'standing').length;
      const chance = (1 - lie.plausibility) * 0.22 * (0.5 + wary) * (1 + 0.35 * (stacked - 1));
      if (stableRoll(lie.id, p.day) < chance) {
        lie.status = 'caught';
        caught(d, lie.npcId, lie.text);
      }
    }
  },
};

function caught(d: World, npcId: string, text: string): void {
  if (!d.npcs[npcId]) return;
  const mind = d.people.minds[npcId];
  if (mind) {
    d.people.seq++;
    mind.beliefs.push({ id: `b-${d.people.seq}`, about: PLAYER, text: `lied to me: ${text}`.slice(0, 400), since: d.clock.seconds, until: null, supersededBy: null, source: 'inferred', confidence: 0.8, cause: null, opinion: false });
    if (mind.beliefs.length > 150) mind.beliefs.shift();
  }
  const key = bondKey(npcId, PLAYER);
  const bond = d.people.bonds[key];
  if (bond) {
    bond.axes.trust = Math.max(-100, bond.axes.trust - 20);
    bond.history.push({ at: d.clock.seconds, axis: 'trust', delta: -20, cause: null, why: 'found out a lie' });
    if (bond.history.length > 40) bond.history.shift();
  }
}

/** Daily ticker: check the ledger when lies are standing. */
export function liesTicker(world: Readonly<World>, at: number): Patch[] {
  return world.mechanics.social.lies.some((l) => l.status === 'standing') ? [{ type: 'social.lies.check', payload: { day: Math.floor(at / 86400) } }] : [];
}

export const SOCIAL_PATCHES = [socialProfile, socialEncounter, socialClear, socialLie, socialLiesCheck];
