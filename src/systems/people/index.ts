import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import { playerRef } from '../time';
import type { TrackerModule } from '../tracker/framework';
import { PEOPLE_INSTRUCTIONS, PeopleDeltaShape, peopleAfter, peopleBefore } from './delta';
import { PEOPLE_PATCHES, scopeOf } from './patches';
import { PLAYER } from './schema';
import { mentioned, recallBlock, reunionLines } from './views';

export * from './schema';
export * from './memory';
export * from './patches';
export * from './delta';
export * from './views';
export * from './tick';

/** Characters of recalled memory the narrator gets per turn (about 600 tokens), shared by the people in view. */
export const RECALL_BUDGET_CHARS = 2400;

/** Where a routine puts someone at this hour of the day, or undefined when the routine says nothing. */
export function routineSlot(world: Readonly<World>, npcId: string, at: number): { placeId: string | null; activity: string } | undefined {
  const routine = world.people.minds[npcId]?.routine ?? [];
  const hour = (at % 86400) / 3600;
  return routine.find((s) => (s.from <= s.to ? hour >= s.from && hour < s.to : hour >= s.from || hour < s.to));
}

/** Background NPCs follow their routine, by plain code (no AI cost). */
function routineTick(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  for (const [id, mind] of Object.entries(world.people.minds)) {
    if (mind.routine.length === 0) continue;
    const n = world.npcs[id];
    if (!n || n.status !== 'alive' || world.scene.present.includes(id)) continue;
    const slot = routineSlot(world, id, at);
    if (slot && slot.placeId !== n.placeId && (slot.placeId === null || world.places[slot.placeId])) out.push({ type: 'npc.goto', payload: { id, placeId: slot.placeId } });
  }
  return out;
}

function gossipTick(world: Readonly<World>, at: number): Patch[] {
  const due = world.people.rumors.some((r) => Object.entries(r.reach).some(([scope, when]) => when <= at && !r.landed.includes(scope)));
  return due ? [{ type: 'people.gossip', payload: { until: at } }] : [];
}

function fameWord(f: number): string {
  return f >= 70 ? 'famous' : f >= 40 ? 'well known' : f >= 15 ? 'talked about' : 'barely known';
}
function standingWord(s: number): string {
  return s <= -50 ? 'hated' : s <= -15 ? 'disliked' : s < 15 ? 'neither liked nor disliked' : s < 50 ? 'liked' : 'loved';
}

/** People, memory and bonds: what everyone remembers and feels, gossip, promises and routines. */
export const memoryModule: TrackerModule = {
  id: 'memory',
  label: 'People and memory',
  fields: [
    { id: 'people.memory', label: 'What people remember and feel', owner: 'story', visibility: 'hidden', allowed: ['hidden', 'off'], help: 'Each person only remembers what they saw or were told.' },
    { id: 'people.reputation', label: 'Reputation and gossip', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden', 'off'] },
  ],
  patches: PEOPLE_PATCHES,
  tickers: [
    { id: 'people.routine', lod: 'region', run: routineTick },
    { id: 'people.gossip', lod: 'region', run: gossipTick },
    { id: 'people.night', lod: 'world', run: (_w, at) => [{ type: 'people.night', payload: { day: Math.floor(at / 86400) } }] },
  ],
  delta: {
    shape: PeopleDeltaShape,
    instructions: PEOPLE_INSTRUCTIONS,
    before: (w, d) => peopleBefore(w, d),
    after: (w, d, ctx, notes) => (ctx.visibility('people.memory') === 'off' ? [] : peopleAfter(w, d, notes)),
  },
  prompt(world, ctx, text = '') {
    const lines: string[] = [];
    const who = playerRef(world);
    if (world.people.disguise) lines.push(`${who} is disguised: people see "${world.people.disguise}" and do not know who it is.`);
    for (const r of world.people.reunions) lines.push(...reunionLines(world, r.npcId, r.lastSeen));
    if (ctx.visibility('people.memory') !== 'off') {
      const ids = [...world.scene.present, ...mentioned(world, text).slice(0, 3)];
      const per = Math.max(300, Math.floor(RECALL_BUDGET_CHARS / Math.max(1, ids.length)));
      for (const id of ids) {
        const block = recallBlock(world, id, text, ctx.calendar, per);
        if (!block) continue;
        const n = world.npcs[id]!;
        const away = world.scene.present.includes(id) ? '' : ' (not here, mentioned)';
        lines.push(`[Mind of ${n.name}${away}; narrator only:]`, ...block.lines);
      }
    }
    if (ctx.visibility('people.reputation') !== 'off') {
      const scope = scopeOf(world, world.player.placeId);
      const subject = world.people.disguise ? `disguise:${world.people.disguise}` : PLAYER;
      const rep = scope ? world.people.reputation[`${scope}|${subject}`] : undefined;
      if (rep && rep.fame >= 5) {
        const said = rep.known.slice(-2).map((k) => `"${k.text}"`).join(' ');
        lines.push(`Reputation here: ${world.people.disguise ? `"${world.people.disguise}"` : who} is ${fameWord(rep.fame)} and ${standingWord(rep.standing)}.${said ? ` People say: ${said}` : ''}`);
      }
    }
    return lines;
  },
};
