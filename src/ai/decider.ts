import type { World } from '../core/world';
import { SKILLS } from '../systems/body/packs';
import type { Decision } from '../systems/mechanics/decision';
import { DecisionSchema } from '../systems/mechanics/decision';
import { miniGames } from '../systems/minigames/framework';
import { APPROACHES, SOCIAL_GAMES } from '../systems/social/schema';
import type { JobSpec } from './gateway';

export const DECIDER_MARKER = '[Immersive Engine · decider]';

const SYSTEM = [
  'You read one message of the player in a roleplay and decide whether the rules engine must resolve it before the story goes on.',
  'Most messages need nothing (kind "none"): talk, looking around, moving, ordinary actions that cannot fail.',
  'Use "check" for an attempt that can fail and matters (climbing, sneaking, forcing, spotting, healing, riding).',
  'Use "minigame" when a listed mini game fits. Use "social" when the player tries to get something out of a person by talking: a price, a favour, a lie believed, a threat obeyed.',
  'Use "fight" for an attack. Use "spell" when the player casts magic (a known spell, raw mana, unweaving a spell, reading a scroll). Never decide the outcome yourself; you only tag it.',
  'Answer with one JSON object and nothing else.',
].join(' ');

export interface DeciderInput {
  world: Readonly<World>;
  playerName: string;
  /** The player message to judge. */
  message: string;
  /** The reply before it, for context. */
  before: string;
  /** The approach chip the player tapped, if any. */
  approach?: string | null;
  /** What the decision model (Jev) already read from the move, as a hint. */
  hint?: string;
}

/** The hidden call that tags a player message for the engine (step 1 of a turn in classic chat). */
export function deciderJob(input: DeciderInput): JobSpec<Decision> {
  const { world } = input;
  const who = input.playerName || 'the player';
  const present = world.scene.present.map((id) => world.npcs[id]).filter((n): n is NonNullable<typeof n> => Boolean(n));
  const enc = world.mechanics.social.encounter;
  const encNpc = enc ? world.npcs[enc.npcId] : undefined;
  const lines: string[] = [DECIDER_MARKER];
  lines.push(`Player character: ${who}.`);
  lines.push(`People here: ${present.map((n) => n.name).join(', ') || 'nobody'}.`);
  const profiled = present.filter((n) => world.mechanics.social.profiles[n.id]).map((n) => n.name);
  if (enc && encNpc) {
    lines.push(`A talk is going on: ${enc.game} with ${encNpc.name}${enc.goal ? ` (goal: ${enc.goal})` : ''}.`);
    if (enc.haggle) lines.push(`Price on the table: ${enc.haggle.counter} ${enc.haggle.currency} for ${enc.haggle.item}${enc.haggle.playerSells ? ' (the player sells)' : ''}.`);
    const open = enc.objections.map((o, i) => ({ o, i })).filter(({ o }) => !o.cleared);
    if (open.length > 0) lines.push(`Their doubts (by index): ${open.map(({ o, i }) => `${i}: ${o.text}`).join('; ')}.`);
  }
  lines.push(`Skills: ${Object.keys(SKILLS.skills).join(', ')}.`);
  lines.push(`Mini games: ${miniGames().map((g) => `${g.id} (${g.triggers.slice(0, 4).join(', ')})`).join('; ') || 'none'}.`);
  lines.push(`Social games: ${SOCIAL_GAMES.join(', ')}. Approaches: ${APPROACHES.join(', ')}.`);
  const spells = Object.values(world.magic.grimoire).map((s) => s.name);
  if (spells.length > 0 || world.magic.path === 'raw') lines.push(`Spells the player knows: ${spells.join(', ') || 'none'}${world.magic.path === 'raw' ? ' (they can also shape raw mana freely)' : ''}.`);
  lines.push('');
  if (input.before.trim()) lines.push('The story just before:', input.before.trim().slice(-1200), '');
  lines.push(`${who} writes:`, input.message.trim().slice(0, 1500), '');
  if (input.approach) lines.push(`The player marked this line's approach as "${input.approach}".`);
  if (input.hint) lines.push(input.hint);
  lines.push(
    'Fields: kind; what (the attempt, a few words); for check: skill (an id above), attribute, difficulty, modifiers (real circumstances, -2..2), hands, sight; for minigame: game and difficulty; for social: social { npc, game, goal, approach, fit, wording, offer, asked, item, currency, playerSells, objection, lie, insult, leave }; for spell: spell { name, target, counter, essence, effect, form, power, scroll }.',
    'fit and wording judge the line itself: does this approach suit this person now, and is it well put?',
    profiled.length > 0 ? `Known people: ${profiled.join(', ')}. For anyone else spoken to in a social move, also give "profile": how they can be reached (wants, fears, values, soft, walls, greed, courage, compassion, wariness 0..1, patience 2..12).` : 'For a social move, also give "profile": how the person spoken to can be reached (wants, fears, values, soft, walls, greed, courage, compassion, wariness 0..1, patience 2..12).',
  );
  return { type: 'decider', schema: DecisionSchema, system: SYSTEM, prompt: lines.join('\n'), maxTokens: 500, priority: 10, attempts: 2 };
}
