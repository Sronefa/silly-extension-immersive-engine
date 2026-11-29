import type { World } from '../../core/world';
import { PLAYER } from '../people/schema';
import { playerRef } from '../time';
import { npcLabel } from '../tracker/views';
import { DAY, standingWord, within } from './engine';

/**
 * What everyday life gives the director to work with: a home left unguarded, a boss losing patience, people's own
 * life goals (they act on them), letters read by the wrong eyes. Each comes with the event it could plausibly
 * cause, so the director's cause chain stays grounded.
 */

export interface LifePressure {
  id: string;
  text: string;
  who: string;
  theme: 'danger' | 'intrigue' | 'hardship' | 'romance' | 'mystery' | 'faith' | 'war' | 'crime' | 'fortune' | 'kin';
  heat: number;
  candidate: {
    kind: 'event' | 'nudge';
    text: string;
    cause: string;
    darkness: number;
    plausibility: number;
    signs: string[];
    inDays: number;
  };
}

const AMBITION_THEME = { wealth: 'fortune', love: 'romance', family: 'kin', craft: 'fortune', power: 'intrigue', faith: 'faith', knowledge: 'mystery', revenge: 'danger', home: 'kin', freedom: 'hardship', fame: 'fortune', other: 'kin' } as const;

export function lifePressures(world: Readonly<World>): LifePressure[] {
  const out: LifePressure[] = [];
  const who = playerRef(world);
  const now = world.clock.seconds;
  const h = world.life.home;
  if (h && !within(world, h.placeId) && h.lock <= 1) {
    const goods = Object.values(world.items).some((i) => i.loc.at === 'place' && i.loc.placeId === h.placeId && (i.kind === 'valuable' || i.kind === 'weapon' || i.kind === 'tool'));
    if (goods || h.pantryKcal > 20000) {
      out.push({
        id: 'life:burglary',
        text: `${who}'s home ${h.name} stands empty with ${h.lock === 0 ? 'no lock' : 'only a latch'} on the door`,
        who: 'thieves',
        theme: 'crime',
        heat: 20 + (2 - h.lock) * 15,
        candidate: { kind: 'event', text: `While ${who} was away, someone got into ${h.name} and helped themselves.`, cause: 'an empty house with a poor lock draws thieves', darkness: 0.35, plausibility: h.lock === 0 ? 0.7 : 0.5, signs: ['A neighbour mentions a stranger loitering near the door.'], inDays: 1 },
      });
    }
  }
  for (const j of Object.values(world.life.jobs)) {
    if (j.status !== 'employed' || j.standing > -30) continue;
    out.push({
      id: `life:job:${j.id}`,
      text: `${j.employer.name} is losing patience with ${who} as ${j.title} (${standingWord(j.standing)})`,
      who: j.employer.name,
      theme: 'hardship',
      heat: Math.min(70, Math.round(-j.standing)),
      candidate: { kind: 'nudge', text: `${j.employer.name} takes ${who} aside: one more slip and they can find work elsewhere.`, cause: 'missed shifts and poor work', darkness: 0.15, plausibility: 0.85, signs: [], inDays: 0 },
    });
  }
  for (const a of Object.values(world.life.ambitions)) {
    if (a.status !== 'open' || a.subject === PLAYER) continue;
    const n = world.npcs[a.subject];
    if (!n || n.status !== 'alive' || n.importance === 'background') continue;
    out.push({
      id: `life:ambition:${a.id}`,
      text: `${npcLabel(n)} wants ${a.text}`,
      who: npcLabel(n),
      theme: AMBITION_THEME[a.kind],
      heat: 15 + Math.round(a.progress * 30),
      candidate: { kind: 'event', text: `${npcLabel(n)} takes a real step toward what they want (${a.text}), and it touches ${who}'s life.`, cause: `${npcLabel(n)} acts on their own goal`, darkness: a.kind === 'revenge' || a.kind === 'power' ? 0.45 : 0.15, plausibility: 0.6, signs: [], inDays: 2 },
    });
  }
  for (const l of Object.values(world.life.letters)) {
    if (l.toPlayer || l.readBy.length === 0 || now - l.arriveAt > 30 * DAY) continue;
    const reader = l.readBy[0]!;
    out.push({
      id: `life:letter:${l.id}`,
      text: `${reader} secretly read ${who}'s letter to ${l.to.name}`,
      who: reader,
      theme: 'intrigue',
      heat: 40,
      candidate: { kind: 'event', text: `${reader} acts on what was in ${who}'s letter to ${l.to.name}.`, cause: `${reader} opened the letter on its way`, darkness: 0.4, plausibility: 0.6, signs: [`${l.to.name} mentions the seal on the letter looked odd.`], inDays: 2 },
    });
  }
  return out;
}
