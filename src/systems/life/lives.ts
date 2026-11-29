import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { PLAYER } from '../people/schema';
import { siteOf } from '../travel/geo';
import { npcLabel } from '../tracker/views';
import { DAY, pick, sameArea } from './engine';
import { moodOf } from './mood';
import type { LifeEvent, LifeRecord, WhoRef } from './schema';

/**
 * The full lives of the people around: they court, marry, quarrel, have children, age and die, on the daily tick
 * at realistic (pre-modern) rates. Weddings and funerals are set for a date and can be attended. The player has a
 * record too: a partner, a pregnancy (a fertility cycle decides conception), children raised with personalities.
 */

export const YEAR = 365.25 * DAY;

const NAMES = ['Alda', 'Bren', 'Cass', 'Dorran', 'Edda', 'Fen', 'Garrick', 'Hilde', 'Ivo', 'Jessa', 'Kel', 'Lisbet', 'Maren', 'Niall', 'Osric', 'Petra', 'Quill', 'Rowan', 'Sabine', 'Tamsin', 'Ulric', 'Vesna', 'Wynn', 'Ysolde'];
const TRADES = ['a weaver', 'a carter', 'a baker', 'a fisher', 'a cooper', 'a farmhand', 'a chandler', 'a dyer', 'a miller', 'a potter'];
const TRAITS = ['curious', 'stubborn', 'gentle', 'bold', 'shy', 'cheerful', 'clever', 'restless', 'kind', 'quick-tempered', 'dreamy', 'watchful'];

export function ageOf(rec: Pick<LifeRecord, 'born'>, at: number): number | null {
  return rec.born === null ? null : (at - rec.born) / YEAR;
}

/** Pre-modern adult mortality per year by age (a Gompertz curve: about 1% at 30, 6% at 55, 20% at 70). */
export function yearlyDeath(age: number): number {
  if (age < 5) return 0.03;
  if (age < 15) return 0.006;
  return Math.min(0.6, 0.0035 * Math.exp(0.068 * (age - 18)));
}

export function newRecord(subject: string, born: number | null): LifeRecord {
  return { subject, born, partner: null, partnerState: null, partnerSince: null, children: [], pregnancy: null, next: null };
}

/** A stable age for someone the story never aged: 18 to 55. */
export function guessBorn(world: Readonly<World>, npcId: string, at: number): number {
  const age = 18 + Math.floor(stableRoll(world.id, 'age', npcId) * 38);
  return Math.max(0, Math.round(at - age * YEAR));
}

export function nameOf(world: Readonly<World>, id: string): string {
  if (id === PLAYER) return world.player.name || 'you';
  const n = world.npcs[id];
  return n ? npcLabel(n) : id;
}

/** The player learns of it: it happens in their settlement, or to someone they know well. */
function heard(world: Readonly<World>, npcId: string): boolean {
  const n = world.npcs[npcId];
  if (!n) return false;
  const fam = world.people.bonds[`${npcId}>${PLAYER}`]?.axes.familiarity ?? 0;
  return sameArea(world, n.placeId) || fam >= 40;
}

/** Where news of a life event starts (for the news to travel to the player). */
function originOf(world: Readonly<World>, npcId: string): { x: number; y: number } | null {
  const s = siteOf(world, world.npcs[npcId]?.placeId ?? null);
  return s ? { x: s.x, y: s.y } : null;
}

type EventIn = Omit<LifeEvent, 'id'>;

function event(world: Readonly<World>, kind: LifeEvent['kind'], who: string[], text: string, when: number, placeId: string | null, attendable: boolean, known: boolean): EventIn {
  return { kind, who, text: text.slice(0, 300), at: world.clock.seconds, when, placeId, attendable, known, attended: false };
}

function bondBetween(world: Readonly<World>, a: string, b: string): number {
  const x = world.people.bonds[`${a}>${b}`]?.axes;
  return x ? x.affection + x.attraction : 0;
}

/** Someone single for a person to court: another single person they care for, else a stranger from around. */
function suitorFor(world: Readonly<World>, id: string, day: number): WhoRef {
  let best: { id: string; v: number } | null = null;
  for (const r of Object.values(world.life.records)) {
    if (r.subject === id || r.subject === PLAYER || (r.partner && r.partnerState !== 'parted' && r.partnerState !== 'widowed')) continue;
    const n = world.npcs[r.subject];
    if (!n || n.status !== 'alive') continue;
    const age = ageOf(r, world.clock.seconds);
    if (age !== null && age < 16) continue;
    const v = bondBetween(world, id, r.subject) + bondBetween(world, r.subject, id);
    if (v >= 30 && (!best || v > best.v)) best = { id: r.subject, v };
  }
  if (best) return { npcId: best.id, name: world.npcs[best.id]!.name };
  return { npcId: null, name: `${pick(NAMES, world.id, 'suitor', id, day)}, ${pick(TRADES, world.id, 'trade', id, day)}` };
}

/**
 * One day in the lives of the people on record. Returns the patches: new records for important people, partnerships
 * moving on, births, deaths, quarrels, and what of it reaches the player (news that travels, or known at once here).
 */
export function livesDay(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  const day = Math.floor(at / DAY);
  const recs = { ...world.life.records };
  const set = (r: LifeRecord) => {
    recs[r.subject] = r;
    out.push({ type: 'life.record', payload: r });
  };
  // Important people get a life on record the first day the engine sees them.
  for (const n of Object.values(world.npcs)) {
    if (n.importance === 'background' || n.status !== 'alive' || recs[n.id]) continue;
    set(newRecord(n.id, guessBorn(world, n.id, at)));
  }
  const ambitious = (id: string, kind: string) => Object.values(world.life.ambitions).some((a) => a.subject === id && a.kind === kind && a.status === 'open');
  for (const key of Object.keys(recs)) {
    const r0 = recs[key]!;
    if (r0.subject === PLAYER) continue;
    const n = world.npcs[r0.subject];
    if (!n || n.status !== 'alive') continue;
    const id = n.id;
    const name = npcLabel(n);
    const age = ageOf(r0, at) ?? 30;
    const roll = (what: string) => stableRoll(world.id, what, id, day);
    let r = r0;
    const known = heard(world, id);
    // Death, never while the player is with them (the story decides that).
    if (!world.scene.present.includes(id) && roll('death') < yearlyDeath(age) / 365) {
      out.push({ type: 'npc.update', payload: { id, changes: { status: 'dead' } } });
      out.push({ type: 'life.event', payload: event(world, 'death', [id], `${name} died${age >= 60 ? ' of old age' : ' after a short illness'}.`, at, n.placeId, false, known) });
      out.push({ type: 'life.event', payload: event(world, 'funeral', [id], `${name}'s funeral.`, at + 2 * DAY + 10 * 3600 - (at % DAY), n.placeId, true, known) });
      if (r.partner?.npcId && recs[r.partner.npcId]) set({ ...recs[r.partner.npcId]!, partnerState: 'widowed', next: null });
      const affection = world.people.bonds[`${PLAYER}>${id}`]?.axes.affection ?? world.people.bonds[`${id}>${PLAYER}`]?.axes.affection ?? 0;
      if (known && affection >= 20) out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: `grief-${id}`, label: `grieving ${name}`, weight: affection >= 50 ? -14 : -7, hours: affection >= 50 ? 24 * 30 : 24 * 10, cause: `${name} died` } });
      if (known) out.push({ type: 'life.news', payload: { text: `${name} has died.` } });
      else out.push({ type: 'news.add', payload: { kind: 'street', text: `${name} has died.`, origin: originOf(world, id), play: false } });
      continue;
    }
    // Pregnancy and birth.
    if (r.pregnancy && at >= r.pregnancy.due) {
      const child = { name: pick(NAMES, world.id, 'child', id, day), npcId: null, born: at, traits: [pick(TRAITS, world.id, 't1', id, day), pick(TRAITS, world.id, 't2', id, day + 3)].filter((t, i, a) => a.indexOf(t) === i) };
      r = { ...r, pregnancy: null, children: [...r.children, child].slice(-16) };
      set(r);
      out.push({ type: 'life.event', payload: event(world, 'birth', [id], `${name} had a baby, ${child.name}.`, at, n.placeId, false, known) });
      out.push({ type: 'life.moodlet', payload: { subject: id, key: 'newborn', label: 'a newborn child', weight: 10, hours: 24 * 21, cause: `${child.name} was born` } });
      if (known) out.push({ type: 'life.news', payload: { text: `${name} had a baby, ${child.name}.` } });
      continue;
    }
    // A partnership moves on when its next step falls due.
    if (r.next && at >= r.next.at && r.partner) {
      const p = r.partner;
      if (r.next.kind === 'betrothal') {
        if (roll('betroth') < 0.7) {
          const wedding = at + Math.round((20 + roll('wdate') * 40) * DAY);
          const when = wedding - (wedding % DAY) + 11 * 3600;
          r = { ...r, partnerState: 'betrothed', next: { kind: 'wedding', at: when } };
          set(r);
          out.push({ type: 'life.event', payload: event(world, 'betrothal', [id, ...(p.npcId ? [p.npcId] : [])], `${name} and ${p.name} are betrothed.`, at, n.placeId, false, known) });
          out.push({ type: 'life.event', payload: event(world, 'wedding', [id, ...(p.npcId ? [p.npcId] : [])], `The wedding of ${name} and ${p.name}.`, when, n.placeId, true, known) });
          out.push({ type: 'life.moodlet', payload: { subject: id, key: 'betrothed', label: 'betrothed', weight: 8, hours: 24 * 30, cause: `${p.name} said yes` } });
          if (p.npcId && recs[p.npcId]) set({ ...recs[p.npcId]!, partner: { npcId: id, name: n.name }, partnerState: 'betrothed', partnerSince: recs[p.npcId]!.partnerSince ?? at, next: null });
        } else {
          r = { ...r, partner: null, partnerState: 'parted', partnerSince: at, next: null };
          set(r);
          out.push({ type: 'life.event', payload: event(world, 'parting', [id], `${name} and ${p.name} have gone their separate ways.`, at, n.placeId, false, known) });
          out.push({ type: 'life.moodlet', payload: { subject: id, key: 'heartbreak', label: 'heartbroken', weight: -8, hours: 24 * 21, cause: `${p.name} and they parted` } });
          if (p.npcId && recs[p.npcId]) set({ ...recs[p.npcId]!, partner: null, partnerState: 'parted', partnerSince: at, next: null });
        }
      } else {
        r = { ...r, partnerState: 'married', partnerSince: at, next: null };
        set(r);
        out.push({ type: 'life.moodlet', payload: { subject: id, key: 'wed', label: 'newly wed', weight: 10, hours: 24 * 30, cause: `married ${p.name}` } });
        if (p.npcId && recs[p.npcId]) set({ ...recs[p.npcId]!, partnerState: 'married', partnerSince: at, next: null });
        if (known) out.push({ type: 'life.news', payload: { text: `${name} and ${p.name} are married today.` } });
      }
      continue;
    }
    // Singles court (faster when they long for it); couples have children and quarrels.
    const single = !r.partner || r.partnerState === 'parted' || r.partnerState === 'widowed';
    const free = r.partnerSince === null || at - r.partnerSince > 0.5 * YEAR;
    if (single && free && age >= 16 && age < 60 && roll('court') < (ambitious(id, 'love') || ambitious(id, 'family') ? 1 / 90 : 1 / 420)) {
      const suitor = suitorFor(world, id, day);
      if (suitor.npcId && recs[suitor.npcId]?.next) continue;
      r = { ...r, partner: suitor, partnerState: 'courting', partnerSince: at, next: { kind: 'betrothal', at: at + Math.round((30 + roll('bdate') * 120) * DAY) } };
      set(r);
      out.push({ type: 'life.event', payload: event(world, 'courtship', [id, ...(suitor.npcId ? [suitor.npcId] : [])], `${name} is courting ${suitor.name}.`, at, n.placeId, false, known) });
      out.push({ type: 'life.moodlet', payload: { subject: id, key: 'courting', label: 'in love', weight: 6, hours: 24 * 20, cause: `courting ${suitor.name}` } });
      if (suitor.npcId && recs[suitor.npcId]) set({ ...recs[suitor.npcId]!, partner: { npcId: id, name: n.name }, partnerState: 'courting', partnerSince: at, next: null });
      continue;
    }
    if (r.partnerState === 'married' && r.partner) {
      const lastChild = r.children.reduce((m, c) => Math.max(m, c.born), 0);
      const fertile = age >= 17 && age < 42 && !r.pregnancy && at - lastChild > 1.2 * YEAR && !(r.partner.npcId && recs[r.partner.npcId]?.pregnancy);
      if (fertile && roll('conceive') < 1 / 420) {
        set({ ...r, pregnancy: { since: at, due: at + 266 * DAY, other: r.partner.name, known: true } });
        if (known) out.push({ type: 'life.news', payload: { text: `${name} and ${r.partner.name} are expecting a child.` } });
        continue;
      }
      if (moodOf(world, id) <= -10 && roll('quarrel') < 1 / 20) {
        out.push({ type: 'life.event', payload: event(world, 'quarrel', [id, ...(r.partner.npcId ? [r.partner.npcId] : [])], `${name} and ${r.partner.name} had a bitter quarrel.`, at, n.placeId, false, known && sameArea(world, n.placeId)) });
        out.push({ type: 'life.moodlet', payload: { subject: id, key: 'quarrel', label: 'quarrelled at home', weight: -5, hours: 48, cause: `a quarrel with ${r.partner.name}`, stack: true } });
      }
    }
  }
  return out;
}

/* ---------- the player's own family ---------- */

/** Day in a 28-day cycle, stable per world. */
export function cycleDay(world: Readonly<World>, at: number): number {
  const offset = Math.floor(stableRoll(world.id, 'cycle') * 28);
  return (Math.floor(at / DAY) + offset) % 28;
}

/** Chance that one time conceives, by the cycle (fertile days about a quarter, else a few in a hundred). */
export function conceptionChance(world: Readonly<World>, at: number, protectedSex: boolean): number {
  const d = cycleDay(world, at);
  const base = d >= 10 && d <= 16 ? 0.25 : d >= 8 && d <= 18 ? 0.08 : 0.02;
  return base * (protectedSex ? 0.15 : 1);
}

export function fertileWord(world: Readonly<World>, at: number): string {
  const d = cycleDay(world, at);
  if (d < 5) return 'bleeding';
  if (d >= 10 && d <= 16) return 'fertile days';
  if (d >= 8 && d <= 18) return 'near the fertile days';
  return 'not fertile';
}

/** The player's record (age from the body). */
export function playerRecord(world: Readonly<World>): LifeRecord {
  return world.life.records[PLAYER] ?? newRecord(PLAYER, Math.max(0, Math.round(world.clock.seconds - world.body.ageYears * YEAR)));
}

/** The player's pregnancy and family over a day: the late courses noticed, the birth. */
export function familyDay(world: Readonly<World>, at: number): Patch[] {
  const r = world.life.records[PLAYER];
  if (!r?.pregnancy) return [];
  const out: Patch[] = [];
  const p = r.pregnancy;
  if (!p.known && at - p.since >= 30 * DAY) {
    out.push({ type: 'life.record', payload: { ...r, pregnancy: { ...p, known: true } } });
    out.push({ type: 'body.condition.add', payload: { id: 'c-with-child', name: 'with child', kind: 'other', about: 'Your courses have stopped; a child is on the way.', durationS: null, permanent: false, known: true, effects: { needs: { food: 1.12 } } } });
    out.push({ type: 'life.news', payload: { text: 'Your courses are weeks late, and your body feels different: you are with child.' } });
    out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: 'with-child', label: 'with child', weight: 2, hours: 24 * 30, cause: 'a child on the way' } });
  }
  if (at >= p.due) {
    const day = Math.floor(at / DAY);
    const name = pick(NAMES, world.id, 'pchild', day);
    const child = { name, npcId: `kin-${world.life.seq + 1}`, born: at, traits: [pick(TRAITS, world.id, 'pt1', day), pick(TRAITS, world.id, 'pt2', day + 5)].filter((t, i, a) => a.indexOf(t) === i) };
    out.push({ type: 'life.record', payload: { ...r, pregnancy: null, children: [...r.children, child].slice(-16) } });
    out.push({ type: 'life.child', payload: { npcId: child.npcId, name, traits: child.traits, placeId: world.life.home?.placeId ?? world.player.placeId } });
    if (world.body.conditions.some((c) => c.id === 'c-with-child')) out.push({ type: 'body.condition.remove', payload: { id: 'c-with-child' } });
    out.push({ type: 'life.event', payload: event(world, 'birth', [PLAYER], `${world.player.name || 'You'} gave birth to ${name}.`, at, world.player.placeId, false, true) });
    out.push({ type: 'life.news', payload: { text: `The child is born: ${name}, small and loud and alive.` } });
    out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: 'newborn', label: 'a newborn child', weight: 12, hours: 24 * 30, cause: `${name} was born` } });
  }
  return out;
}

/** Words for someone's partnership. */
export function partnerWords(r: LifeRecord): string {
  if (!r.partner || !r.partnerState) return '';
  const s = r.partnerState;
  return s === 'married' ? `married to ${r.partner.name}` : s === 'betrothed' ? `betrothed to ${r.partner.name}` : s === 'courting' ? `courting ${r.partner.name}` : s === 'widowed' ? `widowed (was ${r.partner.name})` : `parted from ${r.partner.name}`;
}

/** Upcoming known gatherings (weddings, funerals) in the next days. */
export function upcomingEvents(world: Readonly<World>, days = 30): LifeEvent[] {
  const now = world.clock.seconds;
  return world.life.events.filter((e) => e.attendable && e.known && e.when >= now - 6 * 3600 && e.when - now <= days * DAY).sort((a, b) => a.when - b.when);
}
