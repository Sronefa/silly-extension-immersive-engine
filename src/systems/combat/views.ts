import { oddsWord } from '../mechanics/grades';
import { anatomy } from './packs';
import type { ActionSpec } from './rules';
import { attackOdds, painOf, weaponOf } from './rules';
import type { Combat, Combatant } from './schema';

/** Combat in words: parts as fine..destroyed, odds as words (numbers behind a toggle), moods from morale. */

export const PART_WORDS = ['fine', 'bruised', 'wounded', 'crippled', 'destroyed'] as const;
export type PartWord = (typeof PART_WORDS)[number];

export function partWord(hp: number, max: number, disabled: boolean): PartWord {
  if (hp <= 0) return 'destroyed';
  if (disabled) return 'crippled';
  const f = hp / max;
  if (f > 0.9) return 'fine';
  if (f > 0.6) return 'bruised';
  if (f > 0.25) return 'wounded';
  return 'crippled';
}

export function moraleWord(m: number): string {
  if (m >= 80) return 'eager';
  if (m >= 60) return 'steady';
  if (m >= 40) return 'wary';
  if (m >= 25) return 'shaken';
  if (m >= 10) return 'breaking';
  return 'broken';
}

export interface CombatantView {
  id: string;
  name: string;
  side: string;
  status: Combatant['status'];
  weapon: string;
  parts: { id: string; label: string; word: PartWord }[];
  mood: string;
  pain: string;
}

export function combatantView(cb: Combatant): CombatantView {
  const p = painOf(cb);
  return {
    id: cb.id,
    name: cb.name,
    side: cb.side,
    status: cb.status,
    weapon: cb.weapon.name,
    parts: anatomy(cb.anatomy).parts.map((d) => ({ id: d.id, label: d.label, word: partWord(cb.parts[d.id]?.hp ?? 0, cb.parts[d.id]?.max ?? 1, cb.parts[d.id]?.disabled ?? false) })),
    mood: moraleWord(cb.morale),
    pain: p < 15 ? 'unhurt' : p < 40 ? 'hurting' : p < 70 ? 'in bad pain' : 'in agony',
  };
}

/** What an attack would look like before you commit: odds in words, seconds, and warnings. */
export function preview(c: Combat, actorId: string, spec: ActionSpec): { odds: string; chance: number; seconds: number; notes: string[] } | null {
  const me = c.combatants[actorId];
  const target = spec.target ? c.combatants[spec.target] : undefined;
  if (!me || !target) return null;
  const o = attackOdds(c, me, target, spec);
  return { odds: oddsWord(o.hit), chance: o.hit, seconds: Math.round(o.seconds * 10) / 10, notes: o.notes };
}

/** Lines for the narrator while a fight runs: who stands, how they hold up, and the last things that happened. */
export function combatPrompt(c: Combat, playerName: string): string[] {
  const lines = [`A FIGHT is going on (${Math.round(c.t)} seconds in). The engine resolves every blow; narrate exactly the logged events, nothing more.`];
  for (const cb of Object.values(c.combatants)) {
    const v = combatantView(cb);
    const hurt = v.parts.filter((p) => p.word !== 'fine').map((p) => `${p.label} ${p.word}`);
    lines.push(`- ${cb.id === 'player' ? playerName : cb.name} (${cb.side}, ${weaponOf(cb).family === 'unarmed' ? 'unarmed' : cb.weapon.name}): ${cb.status}${cb.status === 'fighting' ? `, ${v.mood}` : ''}${hurt.length > 0 ? `; ${hurt.join(', ')}` : ''}.`);
  }
  const recent = c.log.slice(-6).map((l) => `  ${l.t}s: ${l.text}`);
  if (recent.length > 0) lines.push('Latest:', ...recent);
  return lines;
}
