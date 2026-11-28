import type { TrackerModule, WordScale } from '../tracker/framework';
import { describe } from '../tracker/framework';
import { npcLabel, placeChain, placeLabel } from '../tracker/views';
import { playerRef } from '../time';
import {
  moduleState,
  moduleToggle,
  npcRemove,
  npcUpdate,
  npcUpsert,
  placeRemove,
  placeUpdate,
  placeUpsert,
  playerMove,
  playerSet,
  scenePresent,
  sceneSet,
  trackingFrom,
  worldConfigure,
} from './patches';

export * from './patches';

export const TENSION_SCALE: WordScale = {
  id: 'tension',
  bands: [
    { upTo: 15, word: 'calm' },
    { upTo: 35, word: 'uneasy' },
    { upTo: 60, word: 'tense' },
    { upTo: 85, word: 'dangerous' },
    { upTo: 100, word: 'deadly' },
  ],
};

export const playerModule: TrackerModule = {
  id: 'player',
  label: 'You',
  fields: [
    { id: 'player.identity', label: 'Name, race and looks', owner: 'story', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'player.activity', label: 'What you are doing', owner: 'story', visibility: 'shown', allowed: ['shown', 'hidden', 'off'] },
  ],
  patches: [playerSet, playerMove, worldConfigure, trackingFrom, moduleToggle, moduleState],
  prompt(world, ctx) {
    const p = world.player;
    const who = playerRef(world);
    const bits = [p.race && `${p.race}`, p.appearance && p.appearance].filter(Boolean);
    const lines: string[] = [];
    if (bits.length > 0) lines.push(`${who}: ${bits.join('; ')}.`);
    if (p.activity && ctx.visibility('player.activity') !== 'off') lines.push(`${who} is ${p.activity.replace(/\.$/, '')}.`);
    return lines;
  },
};

export const placeModule: TrackerModule = {
  id: 'place',
  label: 'Place',
  fields: [{ id: 'place.current', label: 'Where you are', owner: 'story', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  patches: [placeUpsert, placeUpdate, placeRemove],
  prompt(world) {
    const chain = placeChain(world, world.player.placeId);
    if (chain.length === 0) return [];
    const who = playerRef(world);
    const parts = chain.map((p) => (p.nameKnown || !p.knownAs ? p.name : `${p.name} (${who} only knows it as "${p.knownAs}")`));
    const here = chain[0]!;
    const desc = here.description ? ` ${here.description.replace(/\s+$/, '')}` : '';
    return [`Place: ${parts.join(', in ')}.${desc}`];
  },
};

export const sceneModule: TrackerModule = {
  id: 'scene',
  label: 'Scene',
  scales: [TENSION_SCALE],
  fields: [
    { id: 'scene.present', label: 'Who is here', owner: 'story', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'scene.mood', label: 'Mood of the scene', owner: 'story', visibility: 'shown', allowed: ['shown', 'hidden', 'off'] },
    { id: 'scene.tension', label: 'Tension', owner: 'story', visibility: 'shown', allowed: ['shown', 'hidden', 'off'], scale: 'tension' },
  ],
  patches: [scenePresent, sceneSet],
  prompt(world, ctx) {
    const who = playerRef(world);
    const people = world.scene.present.flatMap((id) => (world.npcs[id] ? [world.npcs[id]!] : []));
    const lines: string[] = [];
    if (people.length === 0) lines.push(`Present: nobody but ${who}.`);
    else {
      lines.push(`Present with ${who}:`);
      for (const n of people) {
        const known = n.nameKnown ? '' : ` (${who} does not know this name and thinks of them as "${n.knownAs || 'a stranger'}")`;
        const desc = n.description && ctx.visibility('npc.description') !== 'off' ? `: ${n.description}` : '';
        const secret = n.secret && ctx.visibility('npc.secret') !== 'off' ? ` [Hidden from ${who}: ${n.secret}]` : '';
        lines.push(`- ${n.name}${known}${desc}${secret}`);
      }
    }
    const mood = ctx.visibility('scene.mood') !== 'off' && world.scene.mood ? `mood ${world.scene.mood}` : '';
    const tension = ctx.visibility('scene.tension') !== 'off' ? `tension ${describe(ctx.scale('tension'), world.scene.tension)}` : '';
    const atmo = [mood, tension].filter(Boolean).join(', ');
    if (atmo) lines.push(`Scene: ${atmo}.`);
    return lines;
  },
  hudWords(world, ctx) {
    if (ctx.visibility('scene.tension') !== 'shown') return [];
    const t = world.scene.tension;
    return t > 35 ? [{ word: describe(ctx.scale('tension'), t).replace(/^./, (c) => c.toUpperCase()), urgency: t }] : [];
  },
};

export const peopleModule: TrackerModule = {
  id: 'people',
  label: 'People',
  fields: [
    { id: 'npc.description', label: 'How people look', owner: 'story', visibility: 'shown', allowed: ['shown', 'hidden', 'off'] },
    {
      id: 'npc.secret',
      label: 'Secrets and intentions',
      owner: 'story',
      visibility: 'hidden',
      allowed: ['hidden', 'off'],
      help: 'Told to the narrator so people stay consistent, never shown to you.',
    },
  ],
  patches: [npcUpsert, npcUpdate, npcRemove],
};

/** Words for a place without leaking an unknown name; used by sheets. */
export function placeWords(world: Parameters<typeof placeChain>[0], id: string | null): string {
  return placeChain(world, id)
    .map((p) => placeLabel(p))
    .join(', ');
}

export { npcLabel };
