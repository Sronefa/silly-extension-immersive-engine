import type { World } from '../../core/world';
import { formatDate } from '../time/calendar';
import type { CalendarPack } from '../time/calendar';
import { npcLabel, placeChain, placeLabel } from '../tracker/views';
import { confidenceWord, holdingBeliefs, isDisguise, recall, subjectName } from './memory';
import type { Bond, BondAxis, Episode, Mind } from './schema';
import { bondKey, PLAYER } from './schema';

/** Words for bonds, memories and reunions: for the narrator (the truth) and for the player (only what shows). */

type Band = [upTo: number, word: string];

const AXIS_WORDS: Record<BondAxis, Band[]> = {
  trust: [[-60, 'deeply distrusts'], [-20, 'is wary of'], [19, ''], [59, 'trusts'], [100, 'trusts completely']],
  affection: [[-60, 'hates'], [-20, 'dislikes'], [19, ''], [59, 'is fond of'], [100, 'loves']],
  respect: [[-60, 'despises'], [-20, 'looks down on'], [19, ''], [59, 'respects'], [100, 'admires']],
  fear: [[19, ''], [59, 'is afraid of'], [100, 'is terrified of']],
  familiarity: [[9, 'barely knows'], [39, 'knows a little'], [69, 'knows well'], [100, 'knows intimately']],
  obligation: [[-20, 'is owed by'], [19, ''], [59, 'feels indebted to'], [100, 'owes everything to']],
  attraction: [[-20, 'is put off by'], [24, ''], [59, 'is drawn to'], [100, 'burns for']],
};

export function axisWord(axis: BondAxis, value: number): string {
  for (const [upTo, word] of AXIS_WORDS[axis]) if (value <= upTo) return word;
  return '';
}

/** "trusts, is fond of, knows a little" (strongest first); empty bond -> "". */
export function bondWords(bond: Bond | undefined, options: { attraction?: boolean; max?: number } = {}): string {
  if (!bond) return '';
  const axes = (Object.keys(bond.axes) as BondAxis[])
    .filter((a) => a !== 'familiarity' && (a !== 'attraction' || options.attraction))
    .map((a) => ({ a, v: bond.axes[a], w: axisWord(a, bond.axes[a]) }))
    .filter((x) => x.w)
    .sort((x, y) => Math.abs(y.v) - Math.abs(x.v));
  const words = axes.slice(0, options.max ?? 4).map((x) => x.w);
  const fam = axisWord('familiarity', bond.axes.familiarity);
  if (fam) words.push(fam);
  const labels = bond.labels.length > 0 ? ` (${bond.labels.join(', ')})` : '';
  return words.join(', ') + labels;
}

export function bondOf(world: Readonly<World>, from: string, to: string): Bond | undefined {
  return world.people.bonds[bondKey(from, to)];
}

/** "3 hours", "2 days", "5 weeks" */
export function gapWords(seconds: number): string {
  const h = seconds / 3600;
  if (h < 1.5) return 'an hour';
  if (h < 36) return `${Math.round(h)} hours`;
  const d = h / 24;
  if (d < 14) return `${Math.round(d)} days`;
  if (d < 60) return `${Math.round(d / 7)} weeks`;
  return `${Math.round(d / 30)} months`;
}

function whenWords(world: Readonly<World>, at: number, calendar: CalendarPack): string {
  const days = Math.floor(world.clock.seconds / 86400) - Math.floor(at / 86400);
  const hour = Math.floor((at % 86400) / 3600);
  const part = hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night';
  if (days === 0) return `today (${part})`;
  if (days === 1) return `yesterday ${part === 'night' ? 'night' : part}`;
  if (days < 14) return `${days} days ago (${formatDate(at, calendar)}, ${part})`;
  return formatDate(at, calendar);
}

function placeWords(world: Readonly<World>, placeId: string | null): string {
  const p = placeChain(world, placeId)[0];
  return p ? p.name : '';
}

/** One memory as the narrator reads it, from the NPC's point of view. */
export function episodeLine(world: Readonly<World>, e: Episode, calendar: CalendarPack): string {
  const where = placeWords(world, e.placeId);
  const how = e.source === 'saw' ? 'saw' : e.source === 'heard' ? 'heard' : e.source === 'told' ? 'was told' : e.source === 'rumor' ? 'heard a rumor' : 'concluded';
  const sure = confidenceWord(e.confidence);
  const feel = e.emotion ? `, felt ${e.emotion}` : '';
  const faded = e.faded ? ' (only the gist is left)' : '';
  const core = e.core ? ' [never forgotten]' : '';
  return `${whenWords(world, e.at, calendar)}${where ? ` at ${where}` : ''}, ${how}: ${e.text.replace(/\.$/, '')} (${sure}${feel})${faded}${core}`;
}

export interface RecallBlock {
  npcId: string;
  lines: string[];
}

/**
 * What one NPC brings into the scene: recalled memories, beliefs and bonds, within `chars` characters.
 * Only ever what this NPC perceived or was told; disguised encounters stay unlinked to the player.
 */
export function recallBlock(world: Readonly<World>, npcId: string, query: string, calendar: CalendarPack, chars: number): RecallBlock | null {
  const n = world.npcs[npcId];
  const mind: Mind | undefined = world.people.minds[npcId];
  if (!n) return null;
  const who = subjectName(world, PLAYER);
  const lines: string[] = [];
  const toPlayer = bondOf(world, npcId, PLAYER);
  const feel = bondWords(toPlayer, { attraction: true });
  if (feel) lines.push(`Toward ${who}: ${n.name} ${feel}.`);
  if (mind) {
    if (mind.emotion) lines.push(`Feels ${mind.emotion} right now.`);
    if (mind.traits.length > 0) lines.push(`Traits: ${mind.traits.join(', ')}${mind.memoryQuality < 0.35 ? ' (forgets things easily)' : ''}.`);
    const beliefs = holdingBeliefs(mind).slice(0, 4);
    for (const b of beliefs) lines.push(`Believes${b.opinion ? ' (own opinion)' : ''}: ${b.text.replace(/\.$/, '')} (${confidenceWord(b.confidence)}).`);
    const was = mind.beliefs.filter((b) => b.until !== null && b.about === PLAYER).slice(-1);
    for (const b of was) lines.push(`Used to believe: ${b.text.replace(/\.$/, '')}.`);
    const recalled = recall(mind, { query: `${query} ${who} ${n.name}`, now: world.clock.seconds, limit: 8 });
    const memLines: string[] = [];
    for (const r of recalled) memLines.push(`- ${episodeLine(world, r.episode, calendar)}`);
    if (memLines.length > 0) lines.push(`Remembers (their own view, may be wrong or incomplete):`, ...memLines);
    const disguises = [...new Set(mind.episodes.map((e) => e.about).filter((a): a is string => isDisguise(a)))];
    if (disguises.length > 0) lines.push(`[Hidden: "${disguises.map((d) => subjectName(world, d)).join('", "')}" was ${who} in disguise; ${n.name} does not know that.]`);
  }
  const pledges = world.people.pledges.filter((p) => p.status === 'open' && (p.from === npcId || p.to === npcId));
  for (const p of pledges) {
    const due = p.due !== null ? `, due ${whenWords(world, p.due, calendar).replace(/ ago.*/, '')}` : '';
    lines.push(`Open ${p.kind}: ${subjectName(world, p.from)} to ${subjectName(world, p.to)}: ${p.text.replace(/\.$/, '')}${due}.`);
  }
  // Keep within the budget: drop memories from the end first, the header lines last.
  let total = lines.reduce((s, l) => s + l.length + 1, 0);
  while (total > chars && lines.length > 1) {
    const i = lines.map((l) => l.startsWith('- ')).lastIndexOf(true);
    const [removed] = lines.splice(i >= 0 ? i : lines.length - 1, 1);
    total -= (removed?.length ?? 0) + 1;
  }
  return lines.length > 0 ? { npcId, lines } : null;
}

/** "Since Ari last saw Mira (9 days ago): ..." for a reunion this turn. */
export function reunionLines(world: Readonly<World>, npcId: string, lastSeen: number): string[] {
  const n = world.npcs[npcId];
  const mind = world.people.minds[npcId];
  if (!n) return [];
  const who = subjectName(world, PLAYER);
  const gap = gapWords(world.clock.seconds - lastSeen);
  const events = (mind?.offscreen ?? []).filter((o) => o.at > lastSeen);
  const shown = events.filter((o) => o.visible).map((o) => o.text.replace(/\.$/, ''));
  const hidden = events.filter((o) => !o.visible).map((o) => o.text.replace(/\.$/, ''));
  const lines = [`Since ${who} last saw ${n.name} (${gap} ago): ${shown.length > 0 ? shown.join('; ') : 'nothing ' + who + ' knows of'}.`];
  if (hidden.length > 0) lines.push(`[Hidden from ${who}: ${hidden.join('; ')}.]`);
  return lines;
}

/** Names (true and known-as) that make an absent NPC "mentioned" in a text. */
export function mentioned(world: Readonly<World>, text: string): string[] {
  const t = text.toLowerCase();
  const out: string[] = [];
  for (const n of Object.values(world.npcs)) {
    if (world.scene.present.includes(n.id)) continue;
    const names = [n.name, ...(n.nameKnown ? [] : [n.knownAs])].map((x) => x.trim().toLowerCase()).filter((x) => x.length >= 3);
    const first = n.name.split(/\s+/)[0]!.toLowerCase();
    if (first.length >= 3) names.push(first);
    if (names.some((x) => new RegExp(`\\b${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t))) out.push(n.id);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Player-facing (diegetic) views

export interface PersonView {
  id: string;
  label: string;
  /** "with you", "last seen 3 days ago at the market" */
  seen: string;
  looks: string;
  /** How they seem to treat you, in words (what shows). */
  attitude: string;
  /** Insight hints (empty without the skill). */
  hints: string[];
  /** Meters, only with expert Insight. */
  meters: { axis: BondAxis; value: number }[] | null;
  pledges: string[];
  emotion: string;
  dead: boolean;
}

/**
 * What the player knows about a person. `insight` is the player's Insight tier (0 untrained .. 6 master):
 * Apprentice reads the strongest feeling, Adept reads more and hints at what they remember, Expert sees meters.
 */
export function personView(world: Readonly<World>, npcId: string, insight: number): PersonView | null {
  const n = world.npcs[npcId];
  if (!n) return null;
  const mind = world.people.minds[npcId];
  const here = world.scene.present.includes(npcId);
  const place = placeChain(world, n.placeId)[0];
  const seen = here ? 'with you' : `last seen ${gapWords(Math.max(0, world.clock.seconds - n.lastSeen))} ago${place ? ` at ${placeLabel(place)}` : ''}`;
  const bond = bondOf(world, npcId, PLAYER);
  // Without Insight you only read the obvious: the strongest feeling, and only when it is strong.
  let attitude = '';
  if (bond) {
    const strongest = (Object.keys(bond.axes) as BondAxis[])
      .filter((a) => a !== 'familiarity' && a !== 'obligation')
      .map((a) => ({ a, v: bond.axes[a] }))
      .sort((x, y) => Math.abs(y.v) - Math.abs(x.v));
    const limit = insight >= 4 ? 3 : insight >= 2 ? 2 : 1;
    const threshold = insight >= 2 ? 20 : 45;
    attitude = strongest
      .filter((x) => Math.abs(x.v) >= threshold)
      .slice(0, limit)
      .map((x) => axisWord(x.a, x.v))
      .filter(Boolean)
      .map((w) => w.replace(/^is /, ''))
      .join(', ');
  }
  const hints: string[] = [];
  if (mind && insight >= 4) {
    const about = mind.episodes.filter((e) => e.about === PLAYER).sort((a, b) => b.importance - a.importance)[0];
    if (about) hints.push(`They seem to remember: ${about.text.replace(/\.$/, '')}.`);
    const b = holdingBeliefs(mind, PLAYER)[0];
    if (b && insight >= 5) hints.push(`You sense they think: ${b.text.replace(/\.$/, '')}.`);
  }
  if (mind?.emotion && insight >= 2) hints.unshift(`They look ${mind.emotion}.`);
  const meters = insight >= 5 && bond ? (Object.keys(bond.axes) as BondAxis[]).filter((a) => a !== 'attraction').map((a) => ({ axis: a, value: bond.axes[a] })) : null;
  const pledges = world.people.pledges
    .filter((p) => p.status === 'open' && ((p.from === PLAYER && p.to === npcId) || (p.to === PLAYER && p.from === npcId)))
    .map((p) => (p.from === PLAYER ? `You ${p.kind === 'debt' ? 'owe' : 'promised'}: ${p.text}` : `They ${p.kind === 'debt' ? 'owe you' : 'promised'}: ${p.text}`));
  return {
    id: npcId,
    label: npcLabel(n),
    seen,
    looks: n.description,
    attitude,
    hints,
    meters,
    pledges,
    emotion: mind?.emotion ?? '',
    dead: n.status === 'dead',
  };
}
