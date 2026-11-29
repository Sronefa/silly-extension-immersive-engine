import type { World } from '../../core/world';
import type { HudWord } from '../tracker/framework';
import { amountWords } from '../economy/money';
import { PLAYER } from '../people/schema';
import { calendarFor, playerRef } from '../time';
import { formatClockTime } from '../time/calendar';
import { npcLabel } from '../tracker/views';
import { atHome, BED_WORDS, DAY, daysWords, LOCK_WORDS, pantryDays, shiftNow, standingWord, tidyWord, within } from './engine';
import { letterHere, inbox } from './letters';
import { ageOf, partnerWords, playerRecord, upcomingEvents } from './lives';
import { moodOf, moodReasons, moodWord } from './mood';
import type { Ambition, Job } from './schema';

/** Everyday life in words for the narrator and the screens. */

const TENURE_WORDS = { own: 'their own', rent: 'rented', lodging: 'a lodging', staying: 'where they are staying' } as const;

export function hourWords(h: number): string {
  const hh = Math.floor(h) % 24;
  const mm = Math.round((h - Math.floor(h)) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function jobLine(world: Readonly<World>, j: Job): string {
  const names = calendarFor(world).weekdays;
  const pay = j.readySg > 0.005 ? `; ${amountWords(world, j.readySg)} in wages waiting to be collected` : '';
  return `${j.title} for ${j.employer.name}, ${daysWords(j.days, names)} ${hourWords(j.from)}-${hourWords(j.to)}; ${standingWord(j.standing)}${pay}`;
}

export function ageWords(years: number | null): string {
  if (years === null) return '';
  if (years < 1 / 12) return 'newborn';
  if (years < 1) return Math.round(years * 12) <= 1 ? 'a month old' : `${Math.round(years * 12)} months old`;
  if (years < 2) return 'a year old';
  return `${Math.floor(years)} years old`;
}

function ambitionsOf(world: Readonly<World>, subject: string): Ambition[] {
  return Object.values(world.life.ambitions).filter((a) => a.subject === subject && a.status === 'open');
}

/** Lines for the narrator. Hidden things (an unnoticed pregnancy, other people's goals) are marked. */
export function lifeLines(world: Readonly<World>): string[] {
  const out: string[] = [];
  const who = playerRef(world);
  const now = world.clock.seconds;
  if (world.life.news.length > 0) out.push(`[Daily life since the last reply, weave in naturally: ${world.life.news.map((n) => n.text).join(' ')}]`);
  const mood = moodOf(world, PLAYER);
  if (Math.abs(mood) >= 5) out.push(`${who}'s mood: ${moodWord(mood)} (${moodReasons(world, PLAYER).join(', ')}).`);
  for (const id of world.scene.present.slice(0, 6)) {
    const n = world.npcs[id];
    if (!n) continue;
    const m = moodOf(world, id);
    const parts: string[] = [];
    if (Math.abs(m) >= 5) parts.push(`mood ${moodWord(m)} (${moodReasons(world, id, 2).join(', ')})`);
    const rec = world.life.records[id];
    if (rec) {
      const pw = partnerWords(rec);
      if (pw) parts.push(pw);
      if (rec.children.length > 0) parts.push(`${rec.children.length} child${rec.children.length > 1 ? 'ren' : ''}`);
      if (rec.pregnancy) parts.push('expecting a child');
    }
    const goals = ambitionsOf(world, id).map((a) => a.text);
    let line = parts.length ? `${npcLabel(n)}: ${parts.join('; ')}.` : '';
    if (goals.length) line += ` [Hidden: ${npcLabel(n)} wants ${goals.slice(0, 2).join('; ')}.]`;
    if (line) out.push(line.trim());
  }
  const goals = ambitionsOf(world, PLAYER).map((a) => a.text);
  if (goals.length) out.push(`${who}'s own life goals: ${goals.slice(0, 3).join('; ')}.`);
  const h = world.life.home;
  if (h) {
    if (atHome(world)) out.push(`Home (${TENURE_WORDS[h.tenure]}): ${h.name}, ${tidyWord(h.tidy)}; sleeping on ${BED_WORDS[h.bed]}; ${LOCK_WORDS[h.lock]}${h.hearth ? '; a hearth' : ''}; pantry: ${pantryDays(h) >= 1 ? `about ${Math.round(pantryDays(h))} days of food` : 'nearly bare'}.`);
    else out.push(`Home: ${h.name} (away from it).`);
  }
  for (const j of Object.values(world.life.jobs)) if (j.status === 'employed') out.push(`Works as ${jobLine(world, j)}.`);
  const shift = shiftNow(world);
  if (shift && !(shift.lastShift !== null && now - shift.lastShift < 2 * 3600)) out.push(`[It is ${formatClockTime(now)}: ${who} is due at work as ${shift.title}${shift.placeId && !within(world, shift.placeId) ? ` at ${world.places[shift.placeId]?.name ?? 'the workplace'}` : ''}; ${shift.employer.name} expects them.]`);
  const r = playerRecord(world);
  const fam: string[] = [];
  const pw = partnerWords(r);
  if (pw) fam.push(pw);
  for (const c of r.children) fam.push(`child ${c.name}, ${ageWords(ageOf({ born: c.born }, now))}${c.traits.length ? ` (${c.traits.join(', ')})` : ''}`);
  if (r.pregnancy) {
    const weeks = Math.floor((now - r.pregnancy.since) / (7 * DAY));
    if (r.pregnancy.known) fam.push(`with child (about ${Math.max(1, Math.round(weeks / 4.3))} months along)`);
    else out.push(`[Hidden: ${who} is pregnant (${weeks} weeks) and does not know it yet.]`);
  }
  if (world.life.heir) fam.push(`named heir: ${world.life.heir.name}`);
  if (fam.length) out.push(`${who}'s family: ${fam.join('; ')}.`);
  for (const e of upcomingEvents(world, 10).slice(0, 3)) {
    const d = (e.when - now) / DAY;
    out.push(`Coming up: ${e.text.replace(/\.$/, '')}, ${d < 0.5 ? 'today' : d < 1.5 ? 'tomorrow' : `in ${Math.round(d)} days`}${e.placeId && world.places[e.placeId] ? ` at ${world.places[e.placeId]!.name}` : ''}.`);
  }
  const mail = inbox(world).filter((l) => letterHere(world, l));
  if (mail.length > 0) out.push(`Waiting for ${who} here: ${mail.length === 1 ? `a letter from ${mail[0]!.from.name}` : `${mail.length} letters (${mail.map((l) => l.from.name).join(', ')})`}.`);
  return out;
}

export function lifeHud(world: Readonly<World>): HudWord[] {
  const out: HudWord[] = [];
  const mood = moodOf(world, PLAYER);
  if (mood <= -15 || mood >= 30) out.push({ word: moodWord(mood), urgency: mood <= -30 ? 45 : mood <= -15 ? 25 : 10 });
  const shift = shiftNow(world);
  if (shift && !(shift.lastShift !== null && world.clock.seconds - shift.lastShift < 2 * 3600)) out.push({ word: 'due at work', urgency: 40 });
  if (inbox(world).some((l) => letterHere(world, l))) out.push({ word: 'a letter waits', urgency: 20 });
  return out;
}
