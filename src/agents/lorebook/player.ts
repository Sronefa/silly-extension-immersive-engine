import type { World } from '../../core/world';
import { raceById } from '../../systems/body/packs';
import type { Draft } from '../../systems/creator';
import { appearanceText, castOf, courageWord, eventWords, knobChoices, OPTIONS, presetName, roleOf, startOf } from '../../systems/creator';
import type { CalendarPack } from '../../systems/time';
import type { EntryRecord } from './records';
import { stampOf } from './agent';

/** The player character's lorebook entry, drafted by code from the creator (the narrator reads it every turn). */
export function playerRecord(world: Readonly<World>, draft: Draft, calendar: CalendarPack, npcIds: readonly string[] = []): EntryRecord {
  const name = draft.name.trim() || world.player.name || 'The player';
  const race = raceById(draft.race);
  const bg = draft.background;
  const up = OPTIONS.upbringings.find((u) => u.id === bg.upbringing);
  const cls = OPTIONS.classes.find((c) => c.id === bg.class);
  const m = draft.mind;
  const temper = m.temperament.map((t) => OPTIONS.temperaments.find((x) => x.id === t)?.name.toLowerCase() ?? t);
  const people = castOf(draft)
    .map((seat, i) => `${roleOf(seat.role).name}: ${world.npcs[npcIds[i] ?? '']?.name ?? (seat.name || 'unknown')}`)
    .slice(0, 8);
  const start = startOf(draft);
  const e = draft.esoteric;
  const secrets = [
    e.secret?.trim() && `Secret: ${e.secret.trim()}`,
    e.bargain?.trim() && `Birth bargain: ${e.bargain.trim()}`,
    e.trueName?.trim() && draft.race === 'demon' && `True name: ${e.trueName.trim()}`,
    e.bloodline?.trim() && `Dormant ${e.bloodline.trim()} bloodline`,
    e.dream?.trim() && `Recurring dream: ${e.dream.trim()}`,
  ].filter(Boolean);
  const sections: Record<string, string> = {
    Identity: `${name}, ${presetName(draft.preset)} (${race.name} body), ${draft.sex === 'other' ? '' : `${draft.sex}, `}${Math.round(draft.ageYears)} years old. Legal status: ${bg.legal || 'free'}.${bg.titles ? ` Titles: ${bg.titles}.` : ''} The player character.`,
    Personality: [temper.length ? `${temper.join(', ')} temperament` : '', `${courageWord(m.courage, OPTIONS.courage)} in danger`, m.beliefs.length ? `believes ${m.beliefs.join(', ')}` : '', m.quirks.length ? `quirks: ${m.quirks.join(', ')}` : '', m.fears.length ? `fears ${m.fears.join(', ')}` : ''].filter(Boolean).join('; ') + '.',
    Background: [up?.name, cls ? `${cls.name.toLowerCase()} by birth` : '', bg.region ? `from ${bg.region}` : '', bg.story.trim(), people.length ? `People: ${people.join('; ')}.` : ''].filter(Boolean).join('. ').replace(/\.\./g, '.'),
    Appearance: appearanceText(draft, eventWords(world)),
    Current: `${start.name} at the start of the story. ${knobChoices(draft, start).map((k) => k.option.text).filter(Boolean).join('; ')}`.trim(),
  };
  if (secrets.length) sections.Secrets = secrets.join('. ') + '.';
  return { type: 'npc', title: name, aliases: [], updated: stampOf(world, calendar), sections };
}
