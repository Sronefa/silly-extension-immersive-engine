import type { World } from '../../core/world';
import { SKILLS } from '../body/packs';
import { playerRef } from '../time';
import type { TrackerModule } from '../tracker/framework';
import { esotericAllowed, knobChoices, startOf } from './draft';
import { courageWord, currentLookWords } from './look';
import { LOOKS, OPTIONS } from './packs';
import { CREATOR_PATCHES } from './patches';

export * from './schema';
export * from './packs';
export * from './look';
export * from './draft';
export * from './build';
export * from './patches';

/** How long after the start the start's situation (knob texts) stays in the prompt: three game days. */
const START_PROMPT_S = 3 * 86400;

/**
 * The character module: who the player character is beyond the body (look, background, mind, magic, esoteric
 * picks) for the narrator. Hidden picks (a secret, a birth bargain, a true name) are marked for the narrator only.
 */
export const characterModule: TrackerModule = {
  id: 'character',
  label: 'Character',
  fields: [
    { id: 'character.look', label: 'Your look', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'character.background', label: 'Background and mind', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden', 'off'] },
    { id: 'character.secrets', label: 'Hidden picks (secret, bargain, true name)', owner: 'engine', visibility: 'hidden', allowed: ['hidden', 'off'] },
  ],
  patches: CREATOR_PATCHES,
  prompt(world, ctx) {
    return characterPrompt(world, {
      background: ctx.visibility('character.background') !== 'off',
      secrets: ctx.visibility('character.secrets') !== 'off',
    });
  },
};

function list(xs: readonly string[]): string {
  return xs.filter(Boolean).join(', ');
}

export function characterPrompt(world: Readonly<World>, show: { background: boolean; secrets: boolean } = { background: true, secrets: true }): string[] {
  const c = world.character;
  const d = c.draft;
  if (!c.created || !d) return [];
  const who = playerRef(world);
  const lines: string[] = [];
  const words = currentLookWords(world).map((w) => w.word);
  if (words.length > 0) lines.push(`Looks: ${who} is ${list(words)}.`);
  if (show.background) {
    const bg = d.background;
    const up = OPTIONS.upbringings.find((u) => u.id === bg.upbringing)?.name;
    const cls = OPTIONS.classes.find((x) => x.id === bg.class)?.name;
    const rep = OPTIONS.reputations.find((r) => r.id === bg.reputation);
    const lit = OPTIONS.literacy.find((l) => l.id === bg.literacy)?.name;
    const back = [up && `${up.toLowerCase()}`, cls && `${cls.toLowerCase()} by birth`, bg.region && `from ${bg.region}`].filter(Boolean);
    if (back.length) lines.push(`Background: ${list(back as string[])}. Legal status: ${bg.legal || 'free'}.${rep && rep.id !== 'unknown' ? ` Reputation: ${rep.name.toLowerCase()}.` : ''}${bg.titles ? ` Titles: ${bg.titles}.` : ''}`);
    lines.push(`Speaks ${list(bg.languages) || 'Common'}; ${(lit ?? 'reads a little').toLowerCase()}.`);
    if (bg.story.trim()) lines.push(`History: ${bg.story.trim().slice(0, 600)}`);
    const m = d.mind;
    const temper = m.temperament.map((t) => OPTIONS.temperaments.find((x) => x.id === t)?.name.toLowerCase() ?? t);
    const mind = [temper.length ? `${list(temper)} temperament` : '', `${courageWord(m.courage, OPTIONS.courage)} in danger`];
    lines.push(`Mind: ${list(mind)}.${m.beliefs.length ? ` Believes ${list(m.beliefs)}.` : ''}${m.quirks.length ? ` Quirks: ${list(m.quirks)}.` : ''}${m.fears.length ? ` Fears ${list(m.fears)}.` : ''}${m.notes ? ` ${m.notes.slice(0, 300)}` : ''}`);
    const school = OPTIONS.schools.find((s) => s.id === m.school);
    if (school && school.id !== 'none') lines.push(`Fighting: trained in ${school.name.toLowerCase()}.`);
    const mg = d.magic;
    const path = OPTIONS.magic.paths.find((p) => p.id === mg.path);
    const aff = Object.entries(mg.essences).filter(([, v]) => v > 0).map(([e, v]) => `${e} (${OPTIONS.magic.affinities[v]?.name.toLowerCase()})`);
    if (path && path.id !== 'none') lines.push(`Magic: ${path.name.toLowerCase()}${aff.length ? `; affinities: ${list(aff)}` : ''}${mg.god ? `; serves ${mg.god}` : ''}.`);
    const x = d.extras;
    const extras = [x.handedness, x.diet !== 'anything' ? `eats ${x.diet}` : '', x.aging !== 'normal for the race' ? `ages ${x.aging}` : '', x.climate !== 'none' ? `${x.climate}-hardy` : ''].filter(Boolean);
    if (extras.length) lines.push(`Also: ${list(extras)}.`);
    const senses = d.esoteric.senses?.trim();
    if (senses) lines.push(`${who} has an unusual sense: ${senses}.`);
    const fam = d.esoteric.familiar?.trim();
    if (fam) lines.push(`${who} has a familiar: a ${fam}.`);
  }
  // The start's situation, for the first days only.
  if (c.createdAt !== null && world.clock.seconds - c.createdAt < START_PROMPT_S) {
    const start = startOf(d);
    const texts = knobChoices(d, start).map((k) => k.option.text).filter(Boolean);
    if (texts.length) lines.push(`Start (${start.name.toLowerCase()}): ${who} ${list(texts)}.`);
  }
  if (show.secrets) {
    const hidden: string[] = [];
    const e = d.esoteric;
    if (e.secret?.trim()) hidden.push(`their secret: ${e.secret.trim()}`);
    if (e.bargain?.trim()) hidden.push(`a birth bargain: ${e.bargain.trim()}`);
    if (e.trueName?.trim() && esotericAllowed(d, 'trueName')) hidden.push(`their true name is "${e.trueName.trim()}" (whoever learns it can command them)`);
    if (e.bloodline?.trim()) hidden.push(`a dormant ${e.bloodline.trim()} bloodline that may wake`);
    if (e.dream?.trim()) hidden.push(`a recurring dream: ${e.dream.trim()}`);
    if (e.signature?.trim()) hidden.push(`mana signature: ${e.signature.trim()}`);
    if (hidden.length) lines.push(`[Hidden from ${who} or from the world: ${hidden.join('; ')}.]`);
  }
  return lines;
}

/** Skill names and tiers in words, for the review step. */
export function skillWords(skills: Record<string, number>): string[] {
  return Object.entries(skills).map(([k, t]) => `${SKILLS.skills[k]?.name ?? k} (${SKILLS.tiers[t]?.name ?? t})`);
}

export function presetName(id: string): string {
  return LOOKS.presets[id]?.name ?? id;
}
