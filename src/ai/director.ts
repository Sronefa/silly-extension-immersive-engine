import type { World } from '../core/world';
import type { Pressure } from '../systems/director';
import { DirectorProposalSchema, THEMES } from '../systems/director';
import type { DirectorProposal } from '../systems/director';
import { activeThreads } from '../systems/threads';
import type { CalendarPack } from '../systems/time';
import { formatClockTime, formatDate } from '../systems/time';
import { npcLabel, placeChain } from '../systems/tracker/views';
import type { JobSpec } from './gateway';

export const DIRECTOR_MARKER = '[Immersive Engine · director]';

const SYSTEM = [
  'You are the director of a realistic, grounded roleplay world. You never invent events out of nothing: every event you propose must grow out of one of the listed pressure points, through a believable chain of causes.',
  'Most days are ordinary; propose only what could really happen next. Do not make things easier or harder to suit the player.',
  'Mark an event as a coincidence when it needs luck beyond its causes (someone happening to be there, a chance find). Those are rare.',
  'Answer with one JSON object and nothing else.',
].join(' ');

/** The cheap side call: up to three candidate events grounded in the pressure points; the engine scores and picks. */
export function directorJob(world: Readonly<World>, pressures: readonly Pressure[], calendar: CalendarPack): JobSpec<DirectorProposal> {
  const c = world.director.config;
  const now = world.clock.seconds;
  const where = placeChain(world, world.player.placeId).map((p) => p.name).join(', in ') || 'somewhere';
  const present = world.scene.present.map((id) => world.npcs[id]).filter(Boolean).map((n) => npcLabel(n!));
  const threads = activeThreads(world).slice(0, 4).map((t) => `- "${t.title}": ${t.goal}`);
  const themes = THEMES.map((t) => `${t} ${c.themes[t] ?? 1}`).join(', ');
  const prompt = [
    DIRECTOR_MARKER,
    `Now: ${formatDate(now, calendar)}, ${formatClockTime(now)}. The player character is ${world.player.name || 'the player'}, at ${where}${present.length ? `, with ${present.join(', ')}` : ''}.`,
    `Style: ${c.preset}. Darkness ${Math.round(c.darkness * 10)}/10. Theme weights (0 never, 1 normal, 2 more): ${themes}.`,
    c.direction ? `The player's wish for the story: ${c.direction}` : '',
    c.neverTouch.length ? `Never bring in: ${c.neverTouch.join(', ')}.` : '',
    threads.length ? ['Open threads:', ...threads].join('\n') : '',
    '',
    'Pressure points (id: what is simmering, heat 0-100):',
    ...pressures.slice(0, 16).map((p) => `- ${p.id}: ${p.text}${p.who ? ` [${p.who}]` : ''} (heat ${Math.round(p.heat)})`),
    '',
    'Propose 0 to 3 events in "events". Each: text (what happens, one or two sentences), causes (the pressure ids it grows from), chain (the steps from cause to event),',
    'kind (event, or nudge for a small reminder), theme, darkness 0-1, plausibility 0-1, coincidence (true only if it needs luck), signs (0-2 small hints that could come first), inDays (0 now .. 14).',
  ]
    .filter((l) => l !== '')
    .join('\n');
  return { type: 'director', schema: DirectorProposalSchema, system: SYSTEM, prompt, maxTokens: 700, priority: 3, attempts: 2 };
}
