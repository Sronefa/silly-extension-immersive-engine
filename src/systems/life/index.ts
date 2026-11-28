import { z } from 'zod';
import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { coinsSg } from '../economy/delta';
import { PLAYER } from '../people/schema';
import { snapshot } from '../threads/engine';
import { calendarFor } from '../time';
import type { TrackerModule } from '../tracker/framework';
import { findNpc, findPlace, slug } from '../tracker/delta';
import { capitalize } from '../tracker/views';
import { mapPlaceFor } from '../travel/geo';
import { DAY, fairWage, homeDay, HOUR, jobSkill, LEISURE_KINDS, parseDays, parseHours, spendSegment, waitSegment, within } from './engine';
import type { LeisureKind, SpendPayload, WaitPayload } from './engine';
import { lettersTick, planLetter } from './letters';
import { conceptionChance, familyDay, livesDay, newRecord, playerRecord, YEAR } from './lives';
import { moodKey } from './mood';
import { LIFE_PATCHES } from './patches';
import type { AmbitionKind, Job, LifeRecord, PartnerState, Tenure, WhoRef } from './schema';
import { AMBITION_KINDS, PARTNER_STATES, TENURES } from './schema';
import { lifeHud, lifeLines } from './views';

export * from './schema';
export * from './mood';
export * from './engine';
export * from './lives';
export * from './letters';
export * from './patches';
export * from './views';
export * from './pressures';
export * from './wait';

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

export const LifeDeltaShape = {
  moodlets: z
    .array(
      z.object({
        who: Str(80).describe('Whose feeling: "player" or a person\'s name'),
        feeling: Str(80).describe('A short lasting feeling in their own terms ("proud of the new roof", "stung by the insult")'),
        strength: z.coerce.number().default(1).describe('-3 crushing .. 3 elated'),
        hours: z.coerce.number().default(12).describe('How long it will linger, hours'),
      }),
    )
    .max(4)
    .nullable()
    .default(null)
    .describe('Small lasting feelings this exchange left (not passing emotions); else null'),
  ambitions: z
    .array(
      z.object({
        who: Str(80).describe('"player" or a person\'s name'),
        wants: Str(200).describe('The life goal, in a few words ("to own a boat", "to marry Tobin")'),
        kind: z.string().default('other').describe(`One of: ${AMBITION_KINDS.join(', ')}`),
        status: z.string().default('open').describe('open, achieved or abandoned'),
      }),
    )
    .max(3)
    .nullable()
    .default(null)
    .describe('Life goals someone revealed, set, reached or gave up in this exchange; else null'),
  job: z
    .object({
      event: z.string().describe('hired, worked, quit, fired or paid'),
      title: Str(80).describe('The work, e.g. "barmaid", "dock hand"'),
      employer: Str(80).nullable().default(null),
      place: Str(120).nullable().default(null).describe('Where the work is, a known place name'),
      days: Str(80).nullable().default(null).describe('Which days, in words ("every day", "Moonday to Freeday")'),
      hours: Str(80).nullable().default(null).describe('Shift hours in words ("dawn to dusk", "6 to 14")'),
      wage: z.coerce.number().nullable().default(null).describe('Pay amount as named, else null'),
      coin: Str(60).nullable().default(null),
      per: Str(10).default('day').describe('day, week or month'),
      payEveryDays: z.coerce.number().nullable().default(null),
      hoursWorked: z.coerce.number().nullable().default(null).describe('For worked: hours worked in this exchange'),
    })
    .nullable()
    .default(null)
    .describe('The player took, worked, left or lost a job, or was paid for it; else null'),
  home: z
    .object({
      event: z.string().default('moved in').describe('moved in, or left'),
      place: Str(120).describe('The home, a place name'),
      tenure: z.string().default('rent').describe(`${TENURES.join(', ')}`),
      bed: z.coerce.number().nullable().default(null).describe('0 the floor, 1 straw, 2 a decent bed, 3 a fine bed'),
      lock: z.coerce.number().nullable().default(null).describe('0 none, 1 latch, 2 good lock, 3 strong'),
      hearth: z.boolean().nullable().default(null),
    })
    .nullable()
    .default(null)
    .describe('The player made a place their home (rented, bought, a lodging) or gave it up; else null'),
  couples: z
    .array(z.object({ a: Str(80), b: Str(80), state: z.string().describe(`${PARTNER_STATES.join(', ')}`) }))
    .max(3)
    .nullable()
    .default(null)
    .describe('A change between two people (either may be "player"): courting, betrothed, married, parted, widowed; else null'),
  intimacy: z
    .object({ with: Str(80), protected: z.boolean().default(false), pregnancyPossible: z.boolean().default(false), carrier: z.string().default('player').describe('Who could get pregnant: player or partner') })
    .nullable()
    .default(null)
    .describe('The player had sex in this exchange; else null'),
  letters: z
    .array(z.object({ kind: z.string().describe('received (handed to the player now), sent (the player sends one off)'), from: Str(80), to: Str(80), text: Str(1200).describe('What it says, short') }))
    .max(2)
    .nullable()
    .default(null)
    .describe('Letters handed over or sent in this exchange; else null'),
  ages: z
    .array(z.object({ who: Str(80), years: z.coerce.number() }))
    .max(4)
    .nullable()
    .default(null)
    .describe('Ages the text states or makes clear for people; else null'),
  chores: z.boolean().default(false).describe('The player did housework at home in this exchange'),
  leisure: Str(20).nullable().default(null).describe(`Leisure the player enjoyed in this exchange (${LEISURE_KINDS.filter((k) => k !== 'chores' && k !== 'rest').join(', ')}); else null`),
};

export const LIFE_INSTRUCTIONS = [
  '- moodlets: lasting feelings only (pride, grief, shame, a warm evening), not the moment\'s emotion. ambitions: real life goals, not today\'s errand.',
  '- job/home/couples/letters/intimacy: only when it happens in this exchange.',
];

type LifeDelta = {
  moodlets: { who: string; feeling: string; strength: number; hours: number }[] | null;
  ambitions: { who: string; wants: string; kind: string; status: string }[] | null;
  job: { event: string; title: string; employer: string | null; place: string | null; days: string | null; hours: string | null; wage: number | null; coin: string | null; per: string; payEveryDays: number | null; hoursWorked: number | null } | null;
  home: { event: string; place: string; tenure: string; bed: number | null; lock: number | null; hearth: boolean | null } | null;
  couples: { a: string; b: string; state: string }[] | null;
  intimacy: { with: string; protected: boolean; pregnancyPossible: boolean; carrier: string } | null;
  letters: { kind: string; from: string; to: string; text: string }[] | null;
  ages: { who: string; years: number }[] | null;
  chores: boolean;
  leisure: string | null;
};

const PLAYER_WORDS = ['player', 'you', 'user', '{{user}}', 'the player', 'me', 'i'];

function subjectOf(world: Readonly<World>, raw: string): string | null {
  const k = raw.trim().toLowerCase();
  if (!k) return null;
  if (PLAYER_WORDS.includes(k) || (world.player.name && k === world.player.name.trim().toLowerCase())) return PLAYER;
  return findNpc(world, raw, raw)?.id ?? null;
}

function whoRef(world: Readonly<World>, raw: string): WhoRef {
  const id = subjectOf(world, raw);
  if (id === PLAYER) return { npcId: null, name: world.player.name || 'the player' };
  if (id) return { npcId: id, name: world.npcs[id]!.name };
  return { npcId: null, name: raw.trim().slice(0, 80) || 'someone' };
}

function kindOf(raw: string | undefined, text: string): AmbitionKind {
  const k = (raw ?? '').trim().toLowerCase();
  if ((AMBITION_KINDS as readonly string[]).includes(k)) return k as AmbitionKind;
  const t = `${k} ${text}`.toLowerCase();
  if (/rich|money|gold|wealth|fortune/.test(t)) return 'wealth';
  if (/marry|love|wed|court/.test(t)) return 'love';
  if (/child|family|son|daughter/.test(t)) return 'family';
  if (/master|craft|smith|guild/.test(t)) return 'craft';
  if (/power|rule|lord|throne|captain/.test(t)) return 'power';
  if (/god|faith|temple|priest/.test(t)) return 'faith';
  if (/learn|know|study|read/.test(t)) return 'knowledge';
  if (/reveng|aveng|kill/.test(t)) return 'revenge';
  if (/home|house|farm|land/.test(t)) return 'home';
  if (/free|escape|slave/.test(t)) return 'freedom';
  if (/famous|fame|renown|known/.test(t)) return 'fame';
  return 'other';
}

const sameGoal = (a: string, b: string) => {
  const n = (s: string) => s.toLowerCase().replace(/^to\s+/, '').replace(/[^a-z0-9 ]+/g, '').trim();
  const x = n(a);
  const y = n(b);
  return x === y || (x.length >= 8 && (x.includes(y) || y.includes(x)));
};

/** Everyday life from one exchange. */
export function lifeAfter(world: Readonly<World>, raw: Record<string, unknown>, notes: string[], minutes: number): Patch[] {
  const d = raw as unknown as LifeDelta;
  const out: Patch[] = [];
  const now = world.clock.seconds;
  const calendar = calendarFor(world);
  let seq = world.life.seq;
  for (const m of d.moodlets ?? []) {
    const subject = subjectOf(world, m.who);
    if (!subject || !m.feeling) continue;
    const s = Math.max(-3, Math.min(3, Number(m.strength ?? 1) || 0));
    if (s === 0) continue;
    out.push({ type: 'life.moodlet', payload: { subject, key: moodKey(m.feeling), label: m.feeling.slice(0, 80), weight: s * 3, hours: Math.max(1, Math.min(720, Number(m.hours) || 12)), cause: 'the story', stack: true } });
  }
  for (const a of d.ambitions ?? []) {
    const subject = subjectOf(world, a.who);
    if (!subject || !a.wants) continue;
    const st = String(a.status ?? 'open').toLowerCase();
    const status = /achiev|done|reach|fulfil/.test(st) ? 'achieved' : /abandon|gave up|give up|drop/.test(st) ? 'abandoned' : 'open';
    const have = Object.values(world.life.ambitions).find((x) => x.subject === subject && sameGoal(x.text, a.wants));
    if (have) {
      if (have.status !== status) out.push({ type: 'life.ambition', payload: { ...have, status, progress: status === 'achieved' ? 1 : have.progress } });
      if (have.threadId && status !== 'open' && world.threads.list[have.threadId]?.status === 'active')
        out.push({ type: 'thread.close', payload: { id: have.threadId, status: status === 'achieved' ? 'done' : 'dropped', epilogue: `${status === 'achieved' ? 'Reached' : 'Gave up'}: ${a.wants}.`.slice(0, 400), changes: [] } });
      continue;
    }
    if (status !== 'open') continue;
    const id = `amb-${slug(subject)}-${slug(a.wants)}`.slice(0, 80);
    let threadId: string | null = null;
    if (subject === PLAYER) {
      threadId = `th-goal-${slug(a.wants)}`.slice(0, 80);
      if (!world.threads.list[threadId])
        out.push({
          type: 'thread.add',
          payload: { id: threadId, title: capitalize(a.wants).slice(0, 120), goal: `A life goal: ${a.wants}`.slice(0, 300), origin: 'goal', giver: null, stakeholders: [], facts: [], hidden: [], leads: [], deadline: null, deadlineText: '', reward: '', status: 'active', openedAt: now, closedAt: null, lastProgress: now, progress: [], notes: '', epilogue: '', changes: [], start: snapshot(world, []), rivals: [] },
        });
    }
    out.push({ type: 'life.ambition', payload: { id, subject, text: a.wants, kind: kindOf(a.kind, a.wants), progress: 0, status: 'open', since: now, threadId } });
  }
  if (d.job?.title) {
    const j = d.job;
    const ev = String(j.event ?? 'hired').toLowerCase();
    const have = Object.values(world.life.jobs).find((x) => x.status === 'employed' && (x.title.toLowerCase() === j.title.toLowerCase() || (j.employer && x.employer.name.toLowerCase() === j.employer.toLowerCase())));
    if (/hire|took|start|new/.test(ev) && !have) {
      const employer = j.employer ? whoRef(world, j.employer) : { npcId: null, name: 'an employer' };
      const place = j.place ? findPlace(world, j.place) : undefined;
      const days = parseDays(j.days, calendar.weekdays);
      const hours = parseHours(j.hours);
      const per = /week/.test(j.per ?? '') ? 7 : /month/.test(j.per ?? '') ? 30 : 1;
      const named = j.wage != null && j.wage > 0 ? coinsSg(world, j.wage, j.coin ?? null) : 0;
      const skill = jobSkill(j.title);
      const perShift = named > 0 ? named / Math.max(1, per === 1 ? 1 : (days.length * per) / 7) : fairWage(j.title, skill);
      const id = `job-${slug(j.title)}-${seq + 1}`.slice(0, 80);
      seq++;
      const job: Job = {
        id,
        title: j.title,
        employer,
        placeId: place?.id ?? world.player.placeId,
        skill,
        days,
        from: hours.from,
        to: hours.to,
        wageSg: Math.round(perShift * 100) / 100,
        payEveryDays: Math.max(1, Math.min(60, Math.round(j.payEveryDays ?? (per === 1 ? 7 : per)))),
        owedSg: 0,
        readySg: 0,
        nextPayAt: now + Math.max(1, Math.round(j.payEveryDays ?? (per === 1 ? 7 : per))) * DAY,
        standing: 10,
        shifts: 0,
        missed: 0,
        hoursToday: 0,
        lastShift: null,
        rank: 0,
        coworkers: [],
        status: 'employed',
        since: now,
        lastDay: Math.floor(now / DAY),
      };
      out.push({ type: 'life.job.add', payload: job });
    } else if (have && /work/.test(ev)) {
      const h = Math.max(0.25, Math.min(16, j.hoursWorked ?? minutes / 60));
      out.push({ type: 'life.work', payload: { jobId: have.id, hours: Math.round(h * 100) / 100, played: true } });
    } else if (have && /quit|left|leave/.test(ev)) out.push({ type: 'life.job.update', payload: { id: have.id, changes: { status: 'quit' } } });
    else if (have && /fire|sack|dismiss/.test(ev)) out.push({ type: 'life.job.update', payload: { id: have.id, changes: { status: 'fired', standing: -80 } } });
    else if (have && /paid/.test(ev)) out.push({ type: 'life.job.update', payload: { id: have.id, changes: { readySg: 0 } } });
    else if (!have && !/hire|took|start|new/.test(ev)) notes.push(`Job "${j.title}" (${ev}) is not on record; skipped`);
  }
  if (d.home?.place) {
    const h = d.home;
    const place = findPlace(world, h.place) ?? (world.player.placeId ? world.places[world.player.placeId] : undefined);
    if (/left|leave|gave up|moved out|evict/.test(String(h.event ?? '').toLowerCase())) {
      if (world.life.home) out.push({ type: 'life.home.set', payload: { home: null } });
    } else if (place) {
      const tn = String(h.tenure ?? 'rent').toLowerCase();
      const tenure: Tenure = (TENURES as readonly string[]).includes(tn) ? (tn as Tenure) : /own|bought|built|inherit/.test(tn) ? 'own' : /lodg|board|room/.test(tn) ? 'lodging' : 'rent';
      const prop = Object.values(world.economy.property).find((p) => p.placeId === place.id);
      const due = Object.values(world.economy.dues).find((x) => /rent|room|lodging|board/.test(x.what.toLowerCase()));
      const prev = world.life.home?.placeId === place.id ? world.life.home : null;
      const clamp3 = (v: number | null, dflt: number) => Math.max(0, Math.min(3, Math.round(v ?? dflt)));
      out.push({
        type: 'life.home.set',
        payload: {
          home: {
            placeId: place.id,
            name: place.name,
            tenure,
            propertyId: prop?.id ?? null,
            rentDueId: tenure === 'own' ? null : (due?.id ?? null),
            bed: clamp3(h.bed, prev?.bed ?? (tenure === 'lodging' ? 1 : 2)),
            lock: clamp3(h.lock, prev?.lock ?? (tenure === 'lodging' ? 1 : 2)),
            hearth: h.hearth ?? prev?.hearth ?? tenure !== 'lodging',
            pantryKcal: prev?.pantryKcal ?? 0,
            tidy: prev?.tidy ?? 60,
            help: prev?.help ?? false,
            since: prev?.since ?? now,
            lastChores: prev?.lastChores ?? now,
            lastDay: Math.floor(now / DAY),
          },
        },
      });
      if (!prev) out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: 'new-home', label: 'a home of my own', weight: 5, hours: 24 * 7, cause: `moved into ${place.name}` } });
    }
  }
  const recs: Record<string, LifeRecord> = {};
  const rec = (id: string): LifeRecord => (recs[id] ??= id === PLAYER ? playerRecord(world) : (world.life.records[id] ?? newRecord(id, null)));
  for (const c of d.couples ?? []) {
    const cs = String(c.state ?? '').toLowerCase();
    const state: PartnerState | null = (PARTNER_STATES as readonly string[]).includes(cs) ? (cs as PartnerState) : /wed|marri/.test(cs) ? 'married' : /engag|betroth/.test(cs) ? 'betrothed' : /court|love|seeing/.test(cs) ? 'courting' : /part|split|broke/.test(cs) ? 'parted' : /widow/.test(cs) ? 'widowed' : null;
    const a = subjectOf(world, c.a);
    const b = subjectOf(world, c.b);
    if (!state || (!a && !b) || a === b) continue;
    for (const [me, other, otherRaw] of [
      [a, b, c.b],
      [b, a, c.a],
    ] as const) {
      if (!me) continue;
      const r = rec(me);
      const partner = other ? (other === PLAYER ? { npcId: null, name: world.player.name || 'the player' } : { npcId: other, name: world.npcs[other]!.name }) : whoRef(world, otherRaw);
      recs[me] = { ...r, partner: state === 'parted' && r.partner && r.partner.name !== partner.name ? r.partner : partner, partnerState: state, partnerSince: now, next: null };
    }
    if (a === PLAYER || b === PLAYER) {
      const label = { courting: 'in love', betrothed: 'betrothed', married: 'newly wed', parted: 'heartbroken', widowed: 'widowed' }[state];
      out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: `partner-${state}`, label, weight: state === 'parted' ? -9 : state === 'widowed' ? -14 : state === 'married' ? 12 : 7, hours: 24 * (state === 'widowed' ? 60 : 21), cause: 'the story' } });
    }
    if (state === 'married' || state === 'betrothed') {
      const names = [c.a, c.b].map((x) => (subjectOf(world, x) === PLAYER ? world.player.name || 'the player' : x));
      out.push({ type: 'life.event', payload: { kind: state === 'married' ? 'wedding' : 'betrothal', who: [a, b].filter((x): x is string => Boolean(x)), text: `${names[0]} and ${names[1]} ${state === 'married' ? 'were married' : 'are betrothed'}.`, at: now, when: now, placeId: world.player.placeId, attendable: false, known: true, attended: state === 'married' } });
    }
  }
  if (d.intimacy?.with && d.intimacy.pregnancyPossible) {
    const other = subjectOf(world, d.intimacy.with);
    const carrier = /partner|them|her|him/.test(String(d.intimacy.carrier ?? 'player').toLowerCase()) ? other : PLAYER;
    if (carrier && carrier !== PLAYER ? !!world.npcs[carrier] : true) {
      const id = carrier ?? PLAYER;
      const r = rec(id);
      const age = r.born === null ? 25 : (now - r.born) / YEAR;
      const fertile = id === PLAYER ? world.body.sex === 'female' && world.body.ageYears >= 13 && world.body.ageYears < 50 : age >= 14 && age < 48;
      const chance = id === PLAYER ? conceptionChance(world, now, d.intimacy.protected) : 0.08 * (d.intimacy.protected ? 0.15 : 1);
      if (fertile && !r.pregnancy && stableRoll(world.id, 'conceive', id, now) < chance) {
        const otherName = id === PLAYER ? (other ? world.npcs[other]?.name ?? d.intimacy.with : d.intimacy.with) : world.player.name || 'the player';
        recs[id] = { ...r, pregnancy: { since: now, due: now + 266 * DAY, other: otherName.slice(0, 80), known: false } };
      }
    }
  }
  for (const a of d.ages ?? []) {
    const id = subjectOf(world, a.who);
    if (!id || id === PLAYER || !(a.years > 0 && a.years < 1000)) continue;
    const r = rec(id);
    recs[id] = { ...r, born: Math.max(0, Math.round(now - a.years * YEAR)) };
  }
  for (const r of Object.values(recs)) out.push({ type: 'life.record', payload: r });
  for (const l of d.letters ?? []) {
    if (!l.text) continue;
    const sent = /sent|send|wrote|post/.test(String(l.kind ?? '').toLowerCase());
    const base = planLetter({ ...world, life: { ...world.life, seq } } as World, sent ? { to: whoRef(world, l.to), text: l.text, via: 'carrier' } : { to: { npcId: null, name: world.player.name || 'the player' }, from: whoRef(world, l.from), text: l.text, via: 'hand', toPlayer: true, toPlaceId: null });
    seq++;
    out.push({ type: 'life.letter.add', payload: sent ? base : { ...base, arriveAt: now, state: 'read', fate: 'arrives', interceptor: null } });
  }
  if (d.chores && within(world, world.life.home?.placeId ?? null)) out.push({ type: 'life.leisure', payload: { kind: 'chores', hours: Math.max(0.25, Math.min(8, minutes / 60)) } });
  const lk = (d.leisure ?? '').toLowerCase();
  const kind = (LEISURE_KINDS as string[]).find((k) => lk.includes(k)) as LeisureKind | undefined ?? (/book|read/.test(lk) ? 'read' : /sing|song|lute|music|danc/.test(lk) ? 'music' : /dice|card|chess|game/.test(lk) ? 'games' : /bath|soak/.test(lk) ? 'bath' : /pray|medit/.test(lk) ? 'prayer' : /ale|drink|tavern|inn/.test(lk) ? 'tavern' : undefined);
  if (kind && kind !== 'chores') out.push({ type: 'life.leisure', payload: { kind, hours: Math.max(0.25, Math.min(8, minutes / 60)) } });
  return out;
}

/** Hourly: feelings fade, the body's state becomes feelings, letters arrive, pay day comes. */
export function lifeHour(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  if (world.life.moodlets.some((m) => m.until <= at)) out.push({ type: 'life.moodlets.prune', payload: {} });
  const n = world.body.needs;
  const felt = (key: string) => world.life.moodlets.some((m) => m.subject === PLAYER && m.key === key && m.until > at + 1800);
  if (world.body.status !== 'dead') {
    if (n.dirt >= 70 && !felt('filthy')) out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: 'filthy', label: 'filthy', weight: -4, hours: 3, cause: 'dirt and sweat' } });
    if (n.wet >= 60 && !felt('soaked')) out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: 'soaked', label: 'soaked to the skin', weight: -3, hours: 2, cause: 'wet clothes' } });
    if (n.reserveKcal < -3000 && !felt('hungry-days')) out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: 'hungry-days', label: 'going hungry', weight: -6, hours: 6, cause: 'not enough to eat' } });
    if (n.sleepNeedH > 14 && !felt('exhausted')) out.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: 'exhausted', label: 'bone-tired', weight: -4, hours: 3, cause: 'too little sleep' } });
  }
  out.push(...lettersTick(world, at));
  for (const j of Object.values(world.life.jobs)) if (j.status === 'employed' && at >= j.nextPayAt) out.push({ type: 'life.job.pay', payload: { id: j.id } });
  return out;
}

/** Daily: the home, the working day just ended, the lives of others, the player's family. */
export function lifeDayTick(world: Readonly<World>, at: number): Patch[] {
  const day = Math.floor(at / DAY);
  if (day <= world.life.lastDay) return [];
  const out: Patch[] = [];
  const h = world.life.home;
  if (h && h.lastDay < day) {
    const area = world.living.areas[mapPlaceFor(world, h.placeId)?.id ?? ''];
    const c = homeDay(h, area?.pests ?? 0.1);
    out.push({ type: 'life.home.day', payload: { day, tidy: c.tidy!, pantryKcal: c.pantryKcal! } });
  }
  for (const j of Object.values(world.life.jobs)) if (j.lastDay < day) out.push({ type: 'life.job.day', payload: { id: j.id, dayStart: (day - 1) * DAY } });
  out.push(...livesDay(world, at), ...familyDay(world, at));
  out.push({ type: 'life.day', payload: { day } });
  return out;
}

/** Everyday life (W5): home, work, routine, moodlets, goals, other people's lives, family, letters. */
export const lifeModule: TrackerModule = {
  id: 'life',
  label: 'Everyday life',
  fields: [
    { id: 'life.mood', label: 'Mood and moodlets', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'life.home', label: 'Home and household', owner: 'story', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'life.jobs', label: 'Jobs and shifts', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
  ],
  patches: LIFE_PATCHES,
  tickers: [
    { id: 'life.hour', lod: 'region', run: (w, at) => lifeHour(w, at) },
    { id: 'life.daily', lod: 'world', run: (w, at) => lifeDayTick(w, at) },
  ],
  expand: {
    'life.wait': (world, payload) => waitSegment(world, payload as WaitPayload),
    'life.spend': (world, payload) => spendSegment(world, payload as SpendPayload),
  },
  delta: {
    shape: LifeDeltaShape,
    instructions: LIFE_INSTRUCTIONS,
    // The narrator was told the daily-life news with the reply just read.
    before: (w) => (w.life.news.length > 0 ? [{ type: 'life.told', payload: { n: w.life.news.length } }] : []),
    after: (w, d, _ctx, notes) => lifeAfter(w, d, notes, Math.max(1, Math.min(720, Number((d as { minutes?: unknown }).minutes) || 10))),
  },
  prompt: (world) => lifeLines(world),
  hudWords: (world) => lifeHud(world),
};

export const LIFE_HOUR = HOUR;
