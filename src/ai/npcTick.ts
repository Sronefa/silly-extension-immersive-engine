import type { World } from '../core/world';
import type { TickPlan, TickResult } from '../systems/people';
import { bondOf, bondWords, gapWords, holdingBeliefs, PLAYER, TickResultSchema } from '../systems/people';
import type { CalendarPack } from '../systems/time';
import { formatClockTime, formatDate } from '../systems/time';
import { placeChain } from '../systems/tracker/views';
import type { JobSpec } from './gateway';
import { moodOf, moodReasons, moodWord, partnerWords, unanswered } from '../systems/life';

export const NPC_TICK_MARKER = '[Immersive Engine · world tick]';

const SYSTEM = [
  'You run the off-screen lives of the important people in a roleplay world and their nightly reflection.',
  'Be realistic and grounded: most hours are ordinary (work, meals, errands, sleep). People act on their own goals, and they may act against the player.',
  'A person only knows what they perceived or were told; never give them knowledge they could not have.',
  'Answer with one JSON object and nothing else.',
].join(' ');

/** One batched call for the people in the plan: off-screen lives for those away, reflection for the night. */
export function npcTickJob(world: Readonly<World>, plan: TickPlan, calendar: CalendarPack): JobSpec<TickResult> {
  const now = world.clock.seconds;
  const who = world.player.name.trim() || 'the player';
  const sections: string[] = [];
  for (const { id, reflect, live } of plan.npcs) {
    const n = world.npcs[id];
    const mind = world.people.minds[id];
    if (!n || !mind) continue;
    const letter = unanswered(world, id);
    const marks = [live ? `AWAY (last moved on ${gapWords(now - mind.lastTick)} ago)` : '', reflect ? 'REFLECT' : '', letter ? 'LETTER' : ''].filter(Boolean).join(', ');
    const where = placeChain(world, n.placeId).map((p) => p.name).join(', in ') || 'unknown';
    const lines = [`## ${n.name} [${marks}]`, `Tier: ${n.importance}. Last known place: ${where}.`];
    if (n.description) lines.push(`Looks: ${n.description}`);
    if (n.secret) lines.push(`Secret goals: ${n.secret}`);
    const goals = Object.values(world.life.ambitions).filter((a) => a.subject === id && a.status === 'open').map((a) => a.text);
    if (goals.length > 0) lines.push(`Life goals (they act on these): ${goals.join('; ')}`);
    const rec = world.life.records[id];
    if (rec && partnerWords(rec)) lines.push(`Life: ${partnerWords(rec)}${rec.children.length ? `, ${rec.children.length} children` : ''}${rec.pregnancy ? ', expecting a child' : ''}.`);
    const mood = moodOf(world, id);
    if (Math.abs(mood) >= 5) lines.push(`Mood: ${moodWord(mood)} (${moodReasons(world, id, 2).join(', ')})`);
    if (letter) lines.push(`LETTER from ${who}, received: "${letter.text}"`);
    if (mind.traits.length > 0) lines.push(`Traits: ${mind.traits.join(', ')}`);
    if (mind.routine.length > 0) lines.push(`Routine: ${mind.routine.map((s) => `${s.from}-${s.to}h ${s.activity}${s.placeId ? ` at ${world.places[s.placeId]?.name ?? '?'}` : ''}`).join('; ')}`);
    const bond = bondWords(bondOf(world, id, PLAYER), { attraction: true });
    if (bond) lines.push(`Toward ${who}: ${bond}`);
    for (const b of holdingBeliefs(mind).slice(0, 4)) lines.push(`Believes: ${b.text}`);
    const recent = mind.episodes.filter((e) => (reflect ? e.at > mind.lastReflected : true)).slice(-8);
    if (recent.length > 0) lines.push('Recent memories (id: text):', ...recent.map((e) => `- ${e.id}: ${e.text} (importance ${e.importance}${e.core ? ', core' : ''})`));
    if (reflect) {
      const old = mind.episodes.filter((e) => !e.core && !e.faded && e.importance <= 4 && now - e.at > 2 * 86400).slice(0, 6);
      if (old.length > 0) lines.push('Old minor memories that may fade to a gist:', ...old.map((e) => `- ${e.id}: ${e.text}`));
    }
    const off = mind.offscreen.slice(-3);
    if (off.length > 0) lines.push(`Lately did: ${off.map((o) => o.text).join('; ')}`);
    sections.push(lines.join('\n'));
  }
  const places = Object.values(world.places)
    .map((p) => p.name)
    .slice(0, 40);
  const prompt = [
    NPC_TICK_MARKER,
    `Now: ${formatDate(now, calendar)}, ${formatClockTime(now)}. The player character is ${who}${world.player.placeId ? `, at ${world.places[world.player.placeId]?.name ?? 'somewhere'}` : ''}.`,
    `Known places: ${places.join('; ') || 'none'}.`,
    '',
    ...sections,
    '',
    'For every person above, give one entry in "people" (same name):',
    '- AWAY: "did" lists 1 to 3 short things they did since they last moved on, in past tense; visible=true when the player could notice or hear of it. "nowAt" is a known place name or null.',
    '- REFLECT: "opinions" are lasting conclusions from the recent memories (about the player or others), "gists" shorten old minor memories by id.',
    '- mood: how they feel now.',
    '- LETTER: "reply" is the letter they write back, in their own voice and knowledge (or null if they would not answer).',
  ].join('\n');
  return { type: 'npc-tick', schema: TickResultSchema, system: SYSTEM, prompt, maxTokens: 900, priority: 5, attempts: 2 };
}
