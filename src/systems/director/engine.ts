import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { realmOf } from '../economy/money';
import { bloodVolumeMl, profile, lethalWater, totalBleeding } from '../body/profile';
import { PLAYER } from '../people/schema';
import { playerRef } from '../time';
import { npcLabel, placeChain } from '../tracker/views';
import { activeThreads, bondScore, deadlineWords, stalledDays } from '../threads/engine';
import type { Beat, BeatKind, DirectorConfig, PressureKind, Theme } from './schema';
import { THEMES } from './schema';
import { lifePressures } from '../life/pressures';
import { livingPressures } from '../living';

/**
 * The director's rules, all deterministic for a given world (rolls are stable per world, day and pressure), so a
 * swipe replays the same choice. It reads pressure points out of the world, turns them into candidate events with a
 * cause chain, scores them and lets at most one through per run. Nothing here scales difficulty to the player.
 */

const DAY = 86400;
const HOUR = 3600;

export interface Pressure {
  id: string;
  kind: PressureKind;
  /** What is simmering, in words, for the cause chain. */
  text: string;
  /** Who is behind it (a name), if anyone. */
  who: string;
  theme: Theme;
  /** 0..100 */
  heat: number;
  threadId: string | null;
}

export interface Candidate {
  id: string;
  kind: 'event' | 'nudge';
  text: string;
  cause: string[];
  pressure: string;
  theme: Theme;
  /** 0 gentle .. 1 grim */
  darkness: number;
  /** 0..1 how likely this is, given the cause. */
  plausibility: number;
  /** Needs luck beyond the cause (paid from the coincidence budget). */
  coincidence: boolean;
  /** Signs that can come first. */
  signs: string[];
  /** Days from now it would happen. */
  inDays: number;
  threadId: string | null;
  source: 'engine' | 'ai';
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function themeOf(raw: string, fallback: Theme): Theme {
  const k = raw.trim().toLowerCase();
  if ((THEMES as readonly string[]).includes(k)) return k as Theme;
  if (/fight|attack|monster|threat|kill/.test(k)) return 'danger';
  if (/love|lust|court/.test(k)) return 'romance';
  if (/plot|scheme|secret|spy|politic/.test(k)) return 'intrigue';
  if (/god|omen|temple|prayer/.test(k)) return 'faith';
  if (/thief|theft|gang|law|watch|slaver/.test(k)) return 'crime';
  if (/money|poor|hunger|debt|hard/.test(k)) return 'hardship';
  if (/family|kin|friend|child/.test(k)) return 'kin';
  if (/luck|treasure|fortune/.test(k)) return 'fortune';
  return fallback;
}
export { themeOf };

/** Every pressure point in the world right now: what could plausibly come back at the player. */
export function pressurePoints(world: Readonly<World>): Pressure[] {
  const out: Pressure[] = [];
  const now = world.clock.seconds;
  const who = playerRef(world);
  // Debts the player owes.
  for (const d of Object.values(world.economy.debts)) {
    if (!d.owing || d.state === 'paid' || d.state === 'forgiven') continue;
    const days = (d.dueAt - now) / DAY;
    const heat = d.state === 'court' ? 90 : d.state === 'collectors' ? 80 : d.state === 'late' ? 60 : days < 3 ? 40 : 15;
    out.push({ id: `debt:${d.id}`, kind: 'debt', text: `${who} owes ${d.creditor.name} money (${d.state === 'open' ? (days < 0 ? 'overdue' : `due in ${Math.max(0, Math.round(days))} days`) : d.state})`, who: d.creditor.name, theme: d.state === 'collectors' || d.state === 'court' ? 'crime' : 'hardship', heat, threadId: null });
  }
  // The law where the player is.
  const realm = realmOf(world);
  const j = realm ? world.law.jurisdictions[realm] : undefined;
  if (j && j.heat >= 20) out.push({ id: `wanted:${j.id}`, kind: 'wanted', text: `the watch of ${j.name} is looking for ${who}`, who: `the watch of ${j.name}`, theme: 'crime', heat: Math.min(100, j.heat + 10), threadId: null });
  for (const n of Object.values(world.law.notices)) {
    if (!n.active || n.culprit !== 'player' || n.bounty <= 0) continue;
    out.push({ id: `bounty:${n.id}`, kind: 'wanted', text: `a bounty is out on ${who} in ${world.law.jurisdictions[n.jurisdiction]?.name ?? 'a realm'} ("${n.description}")`, who: 'bounty hunters', theme: 'danger', heat: Math.min(100, 40 + n.bounty / 2), threadId: null });
  }
  // Wars and plans of the realm here.
  const here = realm ? world.factions.list[`f-${realm}`] : undefined;
  if (here) {
    for (const [id, r] of Object.entries(here.relations)) {
      const foe = world.factions.list[id];
      if (r.war && foe && !foe.fallen) out.push({ id: `war:${here.id}:${id}`, kind: 'war', text: `${here.name} is at war with ${foe.name}`, who: foe.name, theme: 'war', heat: 70, threadId: null });
    }
  }
  for (const f of Object.values(world.factions.list)) {
    if (f.fallen) continue;
    for (const plan of f.plans) {
      if (!plan.open || plan.progress < 0.5 || !['raid', 'war', 'embargo', 'tax', 'crusade', 'recruit'].includes(plan.kind)) continue;
      const touches = plan.target === here?.id || f.id === here?.id;
      if (touches) out.push({ id: `plan:${plan.id}`, kind: 'faction', text: plan.text, who: f.name, theme: plan.kind === 'tax' || plan.kind === 'embargo' ? 'hardship' : 'war', heat: Math.round(30 + plan.progress * 40), threadId: null });
    }
  }
  // Shortages where the player is.
  const chain = new Set(placeChain(world, world.player.placeId).map((p) => p.id));
  for (const s of world.economy.shocks) {
    if (s.factor < 1.4 || s.from > now || s.until < now || (s.where !== null && !chain.has(s.where))) continue;
    out.push({ id: `shortage:${s.id}`, kind: 'shortage', text: `${s.category === 'all' ? 'everything' : s.category} costs ${s.factor >= 2 ? 'far ' : ''}more than it should here (${s.reason})`, who: '', theme: 'hardship', heat: Math.min(80, Math.round((s.factor - 1) * 50)), threadId: null });
  }
  // Grudges and rivals: people who think badly of the player.
  for (const b of Object.values(world.people.bonds)) {
    if (b.to !== PLAYER) continue;
    const n = world.npcs[b.from];
    if (!n || n.status !== 'alive' || n.importance === 'background') continue;
    const score = b.axes.trust + b.axes.affection + b.axes.respect;
    const rival = b.labels.some((l) => /rival|enemy|nemesis/.test(l));
    if (score > -60 && !rival) continue;
    out.push({ id: `grudge:${n.id}`, kind: 'grudge', text: `${npcLabel(n)} holds a grudge against ${who}`, who: npcLabel(n), theme: 'intrigue', heat: Math.min(100, Math.round(-score / 2) + (rival ? 30 : 0)), threadId: null });
  }
  // Promises and oaths the player made.
  for (const p of world.people.pledges) {
    if (p.status !== 'open' || p.from !== PLAYER) continue;
    const to = world.npcs[p.to];
    const late = p.due !== null && p.due < now;
    const near = p.due !== null && p.due - now < 3 * DAY;
    if (!to || to.status !== 'alive' || (!late && !near)) continue;
    out.push({ id: `promise:${p.id}`, kind: 'promise', text: `${who} promised ${npcLabel(to)} to ${p.text}${late ? ', and the time is past' : ''}`, who: npcLabel(to), theme: 'kin', heat: late ? 65 : 45, threadId: null });
  }
  // Threads: stalled ones and close deadlines.
  const stallAfter = Math.max(2, 9 * (1 - world.director.config.frequency));
  for (const t of activeThreads(world)) {
    if (t.deadline !== null && t.deadline - now < 2 * DAY && t.deadline > now) {
      out.push({ id: `deadline:${t.id}`, kind: 'deadline', text: `the deadline for "${t.title}" is ${deadlineWords(world, t)}`, who: t.giver?.name ?? '', theme: 'hardship', heat: 70, threadId: t.id });
    } else if (stalledDays(world, t) >= stallAfter) {
      out.push({ id: `stalled:${t.id}`, kind: 'stalled', text: `"${t.title}" has not moved for ${Math.round(stalledDays(world, t))} days`, who: t.giver?.name ?? t.rivals[0] ?? '', theme: 'mystery', heat: Math.min(70, 25 + Math.round(stalledDays(world, t) * 3)), threadId: t.id });
    } else out.push({ id: `thread:${t.id}`, kind: 'thread', text: `${who} is working on "${t.title}": ${t.goal}`, who: t.giver?.name ?? '', theme: 'mystery', heat: 20, threadId: t.id });
  }
  // Secrets of important people with the player now.
  for (const id of world.scene.present) {
    const n = world.npcs[id];
    if (n && n.secret && n.importance !== 'background') out.push({ id: `secret:${n.id}`, kind: 'secret', text: `${npcLabel(n)} hides something (${n.secret})`, who: npcLabel(n), theme: 'intrigue', heat: 20, threadId: null });
  }
  // What the story itself set up.
  for (const s of world.director.pressures) out.push({ id: `story:${s.id}`, kind: 'story', text: s.text, who: s.who, theme: s.theme, heat: s.heat, threadId: null });
  // Everyday life and the living world (W5): an empty house, a boss losing patience, people's own goals, sickness, wolves.
  for (const l of [...lifePressures(world), ...livingPressures(world)]) out.push({ id: l.id, kind: 'life', text: l.text, who: l.who, theme: l.theme, heat: l.heat, threadId: null });
  return out;
}

/** What could plausibly come of each pressure point, from the engine's own rules (the AI may add more). */
export function engineCandidates(world: Readonly<World>, pressures: readonly Pressure[]): Candidate[] {
  const who = playerRef(world);
  const out: Candidate[] = [];
  const add = (p: Pressure, c: Omit<Candidate, 'id' | 'pressure' | 'source' | 'threadId' | 'theme' | 'cause'> & { theme?: Theme; cause: string[] }) =>
    out.push({ ...c, id: `${p.id}#${out.length}`, pressure: p.id, source: 'engine', threadId: p.threadId, theme: c.theme ?? p.theme });
  for (const p of pressures) {
    switch (p.kind) {
      case 'debt': {
        const debt = world.economy.debts[p.id.slice(5)];
        if (!debt) break;
        if (debt.state === 'collectors' || debt.state === 'court') {
          add(p, { kind: 'event', text: `Two hard-faced men who work for ${debt.creditor.name} come looking for ${who} about the money.`, cause: [p.text, `${debt.creditor.name} has sent collectors`], darkness: 0.55, plausibility: 0.85, coincidence: false, signs: [`Someone has been asking after ${who} by name.`], inDays: 1 });
        } else add(p, { kind: 'nudge', text: `${debt.creditor.name} sends word: the money had better be ready.`, cause: [p.text], darkness: 0.15, plausibility: 0.85, coincidence: false, signs: [], inDays: 0 });
        break;
      }
      case 'wanted':
        if (p.id.startsWith('bounty:')) add(p, { kind: 'event', text: `A bounty hunter who read the notice has picked up ${who}'s trail and is closing in.`, cause: [p.text, 'bounty hunters follow notices for the money'], darkness: 0.65, plausibility: 0.55, coincidence: false, signs: ['A stranger studies the wanted notice, then the crowd, for a long moment.'], inDays: 2 });
        else add(p, { kind: 'event', text: `A watchman stops ${who} with questions and looks hard at their face.`, cause: [p.text], darkness: 0.4, plausibility: 0.6, coincidence: false, signs: [], inDays: 0 });
        break;
      case 'war':
        add(p, { kind: 'event', text: `Refugees from the fighting with ${p.who} crowd the roads and the town, with hungry children and ugly stories.`, cause: [p.text, 'war drives people from their homes'], darkness: 0.45, plausibility: 0.8, coincidence: false, signs: [], inDays: 0 });
        if (!Object.values(world.factions.standing).some((s) => s.levied)) add(p, { kind: 'event', text: `A recruiting party with a drum works the streets, and they are not asking politely.`, cause: [p.text, 'the realm needs men for the war'], darkness: 0.55, plausibility: 0.6, coincidence: false, signs: ['Fewer young men are about than usual.'], inDays: 1 });
        break;
      case 'faction':
        add(p, { kind: 'event', text: `Men wearing the colours of ${p.who} are seen on the roads; people say what they are about: ${p.text.toLowerCase()}.`, cause: [p.text, 'such plans need men moving'], darkness: 0.35, plausibility: 0.6, coincidence: false, signs: [], inDays: 0 });
        break;
      case 'shortage':
        add(p, { kind: 'event', text: `An angry crowd gathers where the goods are sold, shouting about the prices.`, cause: [p.text, 'hungry people get angry'], darkness: 0.4, plausibility: 0.6, coincidence: false, signs: [], inDays: 0 });
        break;
      case 'grudge': {
        const n = world.npcs[p.id.slice(7)];
        if (!n) break;
        const score = bondScore(world, n.id);
        add(p, { kind: 'event', text: `${npcLabel(n)} has been telling people ugly things about ${who}, and some believe it.`, cause: [p.text, 'bitter people talk'], darkness: 0.3, plausibility: 0.7, coincidence: false, signs: [], inDays: 0 });
        if (score <= -120) add(p, { kind: 'event', text: `${npcLabel(n)} has paid someone to hurt ${who}.`, cause: [p.text, `${npcLabel(n)} has the coin and the hate for it`], darkness: 0.75, plausibility: 0.45, coincidence: false, signs: [`${who} sees the same face in the crowd twice in one day.`], inDays: 2 });
        break;
      }
      case 'promise': {
        const pl = world.people.pledges.find((x) => x.id === p.id.slice(8));
        add(p, { kind: 'nudge', text: `${p.who} sends word asking about ${who}'s promise${pl ? `: to ${pl.text}` : ''}.`, cause: [p.text], darkness: 0.1, plausibility: 0.85, coincidence: false, signs: [], inDays: 0, theme: 'kin' });
        break;
      }
      case 'deadline':
        add(p, { kind: 'nudge', text: `The world reminds ${who} that time is short: ${p.text}.`, cause: [p.text], darkness: 0.15, plausibility: 0.9, coincidence: false, signs: [], inDays: 0 });
        break;
      case 'stalled': {
        const t = p.threadId ? world.threads.list[p.threadId] : undefined;
        if (!t) break;
        if (t.giver) add(p, { kind: 'nudge', text: `${t.giver.name} sends a message: they are growing impatient about "${t.title}".`, cause: [p.text, `${t.giver.name} still wants it done`], darkness: 0.15, plausibility: 0.85, coincidence: false, signs: [], inDays: 0 });
        if (t.rivals.length > 0) add(p, { kind: 'event', text: `Word comes that ${t.rivals[0]} is close to getting there first: ${t.goal}`, cause: [p.text, `${t.rivals[0]} is after the same thing and has not been idle`], darkness: 0.3, plausibility: 0.65, coincidence: false, signs: [], inDays: 0, theme: 'intrigue' });
        const lead = t.leads.find((l) => !l.done);
        if (!t.giver && lead) add(p, { kind: 'nudge', text: `Something brings "${t.title}" back to mind: ${lead.text}`, cause: [p.text], darkness: 0.05, plausibility: 0.5, coincidence: false, signs: [], inDays: 0 });
        break;
      }
      case 'secret': {
        const n = world.npcs[p.id.slice(7)];
        if (n) add(p, { kind: 'event', text: `A small slip from ${npcLabel(n)} hints at what they hide; only a sharp eye would catch it.`, cause: [p.text, 'secrets leak around the edges'], darkness: 0.2, plausibility: 0.4, coincidence: false, signs: [], inDays: 0 });
        break;
      }
      case 'life': {
        const l = [...lifePressures(world), ...livingPressures(world)].find((x) => x.id === p.id);
        if (l) add(p, { kind: l.candidate.kind, text: l.candidate.text, cause: [p.text, l.candidate.cause], darkness: l.candidate.darkness, plausibility: l.candidate.plausibility, coincidence: false, signs: l.candidate.signs, inDays: l.candidate.inDays });
        break;
      }
      case 'story':
        add(p, { kind: 'event', text: `What was brewing comes closer: ${p.text}${p.who ? ` (${p.who})` : ''}.`, cause: [p.text], darkness: 0.4, plausibility: clamp01(0.35 + p.heat / 200), coincidence: false, signs: [], inDays: 1 });
        break;
      default:
        break;
    }
  }
  return out;
}

/** Gap between events the frequency asks for, in days. */
export function gapDays(c: DirectorConfig): number {
  return 0.5 + (1 - c.frequency) * 5.5;
}

export interface Scored {
  c: Candidate;
  score: number;
  /** Why it was not allowed, if it was not. */
  refused: string | null;
}

function touches(c: Candidate, never: readonly string[]): string | null {
  const all = `${c.text} ${c.cause.join(' ')}`.toLowerCase();
  return never.find((w) => w.trim() && all.includes(w.trim().toLowerCase())) ?? null;
}

/** Score every candidate: plausibility, relevance, pacing need, theme weight, novelty; darkness beyond the knob counts against. */
export function scoreCandidates(world: Readonly<World>, candidates: readonly Candidate[], pressures: readonly Pressure[]): Scored[] {
  const d = world.director;
  const c = d.config;
  const now = world.clock.seconds;
  const need = clamp01((now - d.lastEvent) / (gapDays(c) * DAY));
  const heat = new Map(pressures.map((p) => [p.id, p]));
  return candidates
    .map((x) => {
      const p = heat.get(x.pressure);
      if (!p) return { c: x, score: 0, refused: 'no cause in the world' };
      const never = touches(x, c.neverTouch);
      if (never) return { c: x, score: 0, refused: `on the never-touch list (${never})` };
      const weight = c.themes[x.theme] ?? 1;
      if (weight <= 0) return { c: x, score: 0, refused: `theme ${x.theme} is switched off` };
      if (x.coincidence && d.budget < 1) return { c: x, score: 0, refused: 'needs a coincidence and the budget is spent' };
      const goal = c.followGoals && (p.threadId !== null || p.kind === 'promise') ? 0.25 : 0;
      const relevance = clamp01(p.heat / 100 + goal);
      const novelty = d.used[x.pressure] !== undefined ? clamp01((now - d.used[x.pressure]!) / (7 * DAY)) : 1;
      const pacing = x.kind === 'nudge' ? 0.6 : need;
      const dark = x.darkness > c.darkness + 0.15 ? (x.darkness - c.darkness) * 1.5 : 0;
      const busy = x.kind === 'event' && world.scene.tension >= 60 ? 0.25 : 0;
      const plaus = x.source === 'ai' ? Math.min(0.8, x.plausibility) : x.plausibility;
      const score = 0.35 * plaus + 0.25 * relevance + 0.2 * pacing + 0.1 * (weight / 2) + 0.1 * novelty - dark - busy - (x.coincidence ? 0.1 : 0);
      return { c: x, score: Math.round(score * 1000) / 1000, refused: null };
    })
    .sort((a, b) => b.score - a.score);
}

/** The bar a candidate must clear: lower when the story has been quiet for long, higher when it has been busy. */
export function threshold(world: Readonly<World>, kind: 'event' | 'nudge'): number {
  const d = world.director;
  const need = clamp01((world.clock.seconds - d.lastEvent) / (gapDays(d.config) * DAY));
  return kind === 'nudge' ? 0.5 : 0.62 - 0.12 * need;
}

/**
 * One director run: weigh the world, let at most one thing through (or a quiet day), schedule signs ahead of big
 * events when the foreshadow roll says so, and log the choice with its cause chain.
 */
export function directorRun(world: Readonly<World>, extra: readonly Candidate[] = []): Patch[] {
  const d = world.director;
  const c = d.config;
  const now = world.clock.seconds;
  const out: Patch[] = [];
  const roll = (k: string) => stableRoll(world.id, 'director', d.seq, Math.floor(now / HOUR), k);
  const pressures = pressurePoints(world);
  const scored = scoreCandidates(world, [...engineCandidates(world, pressures), ...extra], pressures);
  const nextRun = now + Math.max(4 * HOUR, Math.round(gapDays(c) * DAY * (0.5 + roll('gap') * 0.5)));
  for (const s of scored.filter((x) => x.refused && x.c.source === 'ai').slice(0, 3)) out.push({ type: 'director.log', payload: { kind: 'refused', text: s.c.text, cause: [`refused: ${s.refused}`, ...s.c.cause].slice(0, 8), score: null, from: 0 } });
  const allowed = scored.filter((x) => !x.refused);
  const pick = allowed.find((x) => x.score >= threshold(world, x.c.kind));
  // Quiet days are allowed: even with a candidate over the bar, a low frequency may keep the day quiet, less so the
  // longer nothing has happened.
  const need = clamp01((now - d.lastEvent) / (gapDays(c) * DAY));
  if (!pick || roll('quiet') < (1 - c.frequency) * 0.7 * (1 - need)) {
    out.push({ type: 'director.log', payload: { kind: 'quiet', text: pick ? `A quiet stretch; held back: ${pick.c.text}` : pressures.length === 0 ? 'Nothing is simmering.' : 'Nothing is ripe yet.', cause: pressures.slice(0, 4).map((p) => p.text), score: pick?.score ?? null, from: allowed.length } });
    out.push({ type: 'director.ran', payload: { nextRun } });
    return out;
  }
  const x = pick.c;
  const id = `b${d.seq + 1}`;
  if (x.coincidence) out.push({ type: 'director.spend', payload: { why: x.text.slice(0, 200) } });
  const at = now + Math.round(x.inDays * DAY);
  const bigOne = x.kind === 'event' && (x.darkness >= 0.35 || x.inDays >= 1);
  // Foreshadowing is not always: some events hit without warning.
  const warn = bigOne && x.signs.length > 0 && roll('sign') < c.foreshadow;
  const eventAt = warn ? Math.max(at, now + Math.round(DAY * (0.75 + roll('delay')))) : at;
  out.push({ type: 'director.beat', payload: { id, kind: x.kind, text: x.text, cause: x.cause.slice(0, 8), at: eventAt, until: eventAt + 3 * DAY, pressure: x.pressure, threadId: x.threadId, of: null } });
  if (warn) out.push({ type: 'director.beat', payload: { id: `${id}s`, kind: 'sign', text: x.signs[0]!, cause: [`foreshadows: ${x.text}`], at: now, until: eventAt, pressure: x.pressure, threadId: x.threadId, of: id } });
  out.push({ type: 'director.log', payload: { kind: x.kind, text: `${x.text}${warn ? ` (signs first; due in ${Math.max(1, Math.round((eventAt - now) / HOUR))} hours)` : ''}${x.coincidence ? ' [coincidence]' : ''}`, cause: x.cause.slice(0, 8), score: pick.score, from: allowed.length } });
  out.push({ type: 'director.ran', payload: { nextRun, event: x.kind === 'event', used: x.pressure } });
  return out;
}

/** In mortal danger right now, and why (bleeding out, freezing, dying of thirst, the gallows). */
export function mortalDanger(world: Readonly<World>): string | null {
  const b = world.body;
  if (b.status === 'dead') return null;
  const p = profile(b);
  const blood = b.needs.bloodLossMl / bloodVolumeMl(p);
  if (blood >= 0.25 && totalBleeding(b) > 0) return `${playerRef(world)} is bleeding to death`;
  if (b.needs.coreC < 31) return `${playerRef(world)} is freezing to death`;
  if (b.needs.coreC > 40.8) return `${playerRef(world)} is dying of heat`;
  if (b.needs.waterDeficitL >= 0.8 * lethalWater(p)) return `${playerRef(world)} is dying of thirst`;
  const cu = world.law.custody;
  if (cu?.stage === 'execution' && cu.until - world.clock.seconds < 3 * DAY) return `${playerRef(world)} is to be executed`;
  return null;
}

/**
 * The rare plausible last chance, before a death: only when someone could really be there (a friend present or
 * near, people around in a town, traffic on a road), never out of nothing, and paid from the coincidence budget.
 * Returns the beat patches, or a refusal note for the log, or nothing when there is no danger.
 */
export function lastChance(world: Readonly<World>): Patch[] {
  const danger = mortalDanger(world);
  const d = world.director;
  const now = world.clock.seconds;
  if (!danger) return [];
  if (d.beats.some((b) => b.kind === 'chance' && now - b.at < DAY)) return [];
  if (d.lastChance !== null && now - d.lastChance < 30 * DAY) return [];
  const who = playerRef(world);
  // A refusal is logged once a day, not after every message.
  const refuse = (text: string, cause: string[]): Patch[] => (d.log.some((l) => l.kind === 'refused' && l.text === text && now - l.at < DAY) ? [] : [{ type: 'director.log', payload: { kind: 'refused', text, cause, score: null, from: 0 } }]);
  if (d.budget < 1) return refuse(`No last chance: ${danger}, and the coincidence budget is spent.`, [danger]);
  const execution = world.law.custody?.stage === 'execution';
  // Who could plausibly be there.
  const friends = Object.values(world.npcs)
    .filter((n) => n.status === 'alive' && n.importance !== 'background')
    .map((n) => ({ n, s: bondScore(world, n.id) }))
    .filter((x) => x.s >= (execution ? 60 : 25))
    .sort((a, b) => b.s - a.s);
  const chain = placeChain(world, world.player.placeId);
  const present = friends.find((x) => world.scene.present.includes(x.n.id));
  const near = friends.find((x) => x.n.placeId && chain.some((p) => p.id === x.n.placeId));
  const town = chain.find((p) => p.kind === 'settlement');
  const road = Boolean(world.travel.journey) || chain.some((p) => p.id.startsWith('p-road-'));
  let text: string | null = null;
  const cause: string[] = [danger];
  if (execution) {
    const f = present ?? near ?? friends[0];
    if (f) {
      text = `${npcLabel(f.n)} has learned of the sentence and is trying something, at real risk, before the day comes.`;
      cause.push(`${npcLabel(f.n)} cares about ${who} enough to risk it`);
    }
  } else if (present) {
    text = `${npcLabel(present.n)} does not give up on ${who} and finds a way to help, if there is still time.`;
    cause.push(`${npcLabel(present.n)} is right here and cares`);
  } else if (near) {
    text = `${npcLabel(near.n)}, who is close by, happens to come looking for ${who}.`;
    cause.push(`${npcLabel(near.n)} was last known nearby and cares about ${who}`);
  } else if (town) {
    text = `Someone from ${town.name} comes along and sees ${who} in time to do something.`;
    cause.push(`people live and pass in ${town.name}`);
  } else if (road) {
    text = `A carter on the road comes along and sees ${who}.`;
    cause.push('people travel this road');
  }
  if (!text) return refuse(`No last chance: ${danger}, and no one could plausibly be near.`, cause);
  return [
    { type: 'director.spend', payload: { why: `last chance: ${danger}` } },
    { type: 'director.beat', payload: { id: `b${d.seq + 1}`, kind: 'chance', text, cause, at: now, until: now + DAY, pressure: 'danger', threadId: null, of: null } },
    { type: 'director.log', payload: { kind: 'chance', text: `${text} [coincidence]`, cause, score: null, from: 1 } },
    { type: 'director.ran', payload: { nextRun: d.nextRun, chance: true } },
  ];
}

/** Beats due now that the narrator has not been told yet. */
export function beatsDue(world: Readonly<World>): Beat[] {
  const now = world.clock.seconds;
  return world.director.beats.filter((b) => !b.told && b.at <= now && now <= b.until);
}

export const BEAT_WORDS: Record<BeatKind, string> = {
  event: 'Director: let this happen in this reply, grounded in what came before',
  nudge: 'Director: let this reach the player in this reply, briefly',
  sign: 'A small sign, in passing, nothing more',
  chance: 'A last chance, plausible and not a rescue; it can still fail',
};
