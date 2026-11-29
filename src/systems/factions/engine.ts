import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { realmOf } from '../economy/money';
import { siteOf } from '../travel/geo';
import { placeChain } from '../tracker/views';
import type { Faction, FactionKind, Plan, PlanKind, Power } from './schema';
import { POWERS } from './schema';

/**
 * Politics at level of detail. Near factions (seat within a few days' travel, or the player's own) act every day;
 * far ones every week on a lighter sum, but wars and successions always run. Plans cost and can fail; their
 * results move power, relations and prices, and become news that travels from the seat at the speed of travellers.
 */

const DAY = 86400;
const NEAR_KM = 150;

const VALUES = ['order', 'faith', 'gold', 'glory', 'kin', 'freedom', 'tradition', 'knowledge', 'conquest', 'mercy'];

export function powerOf(f: Faction, p: Power): number {
  return f.power[p] ?? 30;
}

/** A realm's own faction, made when the story first reaches the realm. */
export function realmFaction(world: Readonly<World>, realm: string): Faction {
  const name = world.places[realm]?.name ?? 'the realm';
  const r = (k: string) => stableRoll(world.id, 'realm', realm, k);
  const power = Object.fromEntries(POWERS.map((p) => [p, Math.round(25 + r(p) * 50)])) as Faction['power'];
  const v1 = VALUES[Math.floor(r('v1') * VALUES.length)]!;
  const v2 = VALUES[Math.floor(r('v2') * VALUES.length)]!;
  return {
    id: `f-${realm}`,
    name,
    kind: world.places[realm]?.kind === 'settlement' ? 'city' : 'realm',
    seat: realm,
    leader: { npcId: null, name: '' },
    heir: '',
    power,
    values: [...new Set([v1, v2])],
    face: '',
    secret: '',
    jurisdiction: realm,
    relations: {},
    plans: [],
    members: [],
    ranks: ['subject', 'sworn', 'officer', 'lord'],
    playerFounded: false,
    known: 'known',
    lastTick: world.clock.seconds,
    fallen: false,
  };
}

export function ensureFactions(world: Readonly<World>): Patch[] {
  const realm = realmOf(world);
  if (!realm || world.factions.list[`f-${realm}`]) return [];
  return [{ type: 'faction.add', payload: realmFaction(world, realm) }];
}

/** Where a faction sits on the map. */
export function seatPos(world: Readonly<World>, f: Faction): { x: number; y: number } | null {
  if (!f.seat) return null;
  const s = siteOf(world, f.seat);
  if (s) return { x: s.x, y: s.y };
  // A realm's seat is a region: the first town on the map inside it.
  for (const site of Object.values(world.geo.sites)) if (placeChain(world, site.placeId).some((p) => p.id === f.seat)) return { x: site.x, y: site.y };
  return null;
}

export function isNear(world: Readonly<World>, f: Faction): boolean {
  if (world.factions.standing[f.id]?.member) return true;
  const p = seatPos(world, f);
  if (!p) return true;
  return Math.hypot(p.x - world.geo.pos.x, p.y - world.geo.pos.y) <= NEAR_KM;
}

const PLAN_DAYS: Record<PlanKind, number> = { grow: 30, recruit: 20, ally: 25, marry: 40, tax: 10, raid: 7, embargo: 10, war: 20, peace: 15, assassinate: 30, bless: 5, curse: 5, build: 60, crusade: 45 };

const PLAN_WORDS: Record<PlanKind, string> = {
  grow: 'grow its coffers',
  recruit: 'raise more swords',
  ally: 'seek an alliance with',
  marry: 'arrange a marriage with',
  tax: 'raise taxes',
  raid: 'raid',
  embargo: 'close its markets to',
  war: 'prepare for war against',
  peace: 'seek peace with',
  assassinate: 'have the leader of',
  bless: 'bless',
  curse: 'curse',
  build: 'raise great works',
  crusade: 'preach a holy war against',
};

/** A new plan for an idle faction: shaped by its values and its enemies and friends. */
export function choosePlan(world: Readonly<World>, f: Faction, at: number): Plan | null {
  const others = Object.values(world.factions.list).filter((o) => o.id !== f.id && !o.fallen);
  const roll = (k: string) => stableRoll(world.id, 'plan', f.id, Math.floor(at / DAY), k);
  const foe = others.map((o) => ({ o, s: f.relations[o.id]?.stance ?? 0 })).sort((a, b) => a.s - b.s)[0];
  const friend = others.map((o) => ({ o, s: f.relations[o.id]?.stance ?? 0 })).sort((a, b) => b.s - a.s)[0];
  const atWar = Object.entries(f.relations).find(([, r]) => r.war);
  const options: { kind: PlanKind; target: Faction | null; w: number }[] = [];
  if (f.kind === 'god') {
    if (foe) options.push({ kind: 'curse', target: foe.o, w: 2 });
    if (friend) options.push({ kind: 'bless', target: friend.o, w: 2 });
  } else {
    options.push({ kind: 'grow', target: null, w: 2 + (f.values.includes('gold') ? 2 : 0) });
    options.push({ kind: 'recruit', target: null, w: 1 + (f.values.includes('conquest') || f.values.includes('glory') ? 2 : 0) });
    options.push({ kind: 'tax', target: null, w: f.kind === 'realm' || f.kind === 'city' ? 1.5 : 0 });
    options.push({ kind: 'build', target: null, w: f.values.includes('tradition') || f.values.includes('faith') ? 1.5 : 0.5 });
    if (atWar) {
      const t = world.factions.list[atWar[0]];
      if (t) options.push({ kind: 'peace', target: t, w: powerOf(f, 'force') < powerOf(t, 'force') ? 3 : 0.5 });
    }
    if (foe && foe.s < -30) {
      options.push({ kind: 'raid', target: foe.o, w: 1.5 });
      options.push({ kind: 'embargo', target: foe.o, w: f.values.includes('gold') ? 1.5 : 0.5 });
      if (!f.relations[foe.o.id]?.war && (f.kind === 'realm' || f.kind === 'city')) options.push({ kind: 'war', target: foe.o, w: foe.s < -60 ? 2 : 0.4 });
      options.push({ kind: 'assassinate', target: foe.o, w: f.values.includes('order') || f.values.includes('mercy') ? 0.1 : 0.4 });
      if (f.kind === 'temple' || f.values.includes('faith')) options.push({ kind: 'crusade', target: foe.o, w: 0.8 });
    }
    if (friend && friend.s > 20) {
      options.push({ kind: 'ally', target: friend.o, w: 1 });
      if (f.kind === 'realm' || f.kind === 'house') options.push({ kind: 'marry', target: friend.o, w: 0.8 });
    }
  }
  const total = options.reduce((s, o) => s + o.w, 0);
  if (total <= 0) return null;
  let pick = roll('kind') * total;
  const o = options.find((x) => (pick -= x.w) < 0) ?? options[0]!;
  const target = o.target;
  return {
    id: `pl-${f.id}-${Math.floor(at / DAY)}`,
    kind: o.kind,
    target: target?.id ?? null,
    text: `${f.name} means to ${PLAN_WORDS[o.kind]}${target ? ` ${target.name}` : ''}${o.kind === 'assassinate' ? ' killed' : ''}`.slice(0, 400),
    progress: 0,
    startedAt: at,
    days: PLAN_DAYS[o.kind],
    open: !['assassinate', 'war', 'marry'].includes(o.kind) || roll('open') < 0.3,
  };
}

const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

interface Effect {
  patches: Patch[];
  news: { text: string; kind: 'politics' | 'war' | 'omen' | 'market'; open: boolean }[];
}

/** What a finished plan does (or a failed one). */
export function planEffect(world: Readonly<World>, f: Faction, plan: Plan, at: number): Effect {
  const t = plan.target ? world.factions.list[plan.target] : undefined;
  const out: Effect = { patches: [], news: [] };
  const pow = (fac: Faction, changes: Partial<Record<Power, number>>) => {
    const next = { ...fac.power };
    for (const [k, v] of Object.entries(changes)) next[k as Power] = clamp((next[k as Power] ?? 30) + (v ?? 0));
    out.patches.push({ type: 'faction.update', payload: { id: fac.id, changes: { power: next } } });
  };
  const rel = (a: Faction, b: Faction, delta: number, war?: boolean) => out.patches.push({ type: 'faction.relation', payload: { a: a.id, b: b.id, delta, war } });
  const shock = (seat: string | null, category: string, factor: number, days: number, reason: string) => {
    if (seat) out.patches.push({ type: 'economy.shock', payload: { where: seat, category, factor, from: at, until: at + days * DAY, reason } });
  };
  const success = stableRoll(world.id, 'success', plan.id) < 0.45 + (powerOf(f, 'wealth') + powerOf(f, 'force') + powerOf(f, 'info')) / 600 - (t ? (powerOf(t, 'force') + powerOf(t, 'info')) / 900 : 0);
  if (!success) {
    pow(f, { wealth: -3, legitimacy: -2 });
    if (plan.open) out.news.push({ text: `${f.name} tried to ${PLAN_WORDS[plan.kind]}${t ? ` ${t.name}` : ''} and failed.`, kind: 'politics', open: true });
    if (t && ['raid', 'assassinate', 'war', 'embargo', 'crusade'].includes(plan.kind)) rel(t, f, -15);
    return out;
  }
  switch (plan.kind) {
    case 'grow':
      pow(f, { wealth: 6 });
      break;
    case 'recruit':
      pow(f, { force: 6, wealth: -3 });
      out.news.push({ text: `${f.name} is raising more men under arms.`, kind: 'politics', open: true });
      break;
    case 'tax':
      pow(f, { wealth: 7, popular: -5 });
      out.news.push({ text: `${f.name} has raised taxes; people grumble.`, kind: 'politics', open: true });
      break;
    case 'build':
      pow(f, { legitimacy: 4, popular: 3, wealth: -6 });
      out.news.push({ text: `${f.name} has finished great works that people come to see.`, kind: 'politics', open: true });
      break;
    case 'ally':
      if (t) {
        rel(f, t, 30);
        out.news.push({ text: `${f.name} and ${t.name} have sworn an alliance.`, kind: 'politics', open: true });
      }
      break;
    case 'marry':
      if (t) {
        rel(f, t, 45);
        pow(f, { legitimacy: 3 });
        out.news.push({ text: `A marriage binds ${f.name} to ${t.name}.`, kind: 'politics', open: true });
      }
      break;
    case 'embargo':
      if (t) {
        rel(t, f, -20);
        shock(t.seat, 'all', 1.25, 30, `${f.name} closed its markets to ${t.name}`);
        out.news.push({ text: `${f.name} has closed its markets to ${t.name}; goods grow dear there.`, kind: 'market', open: true });
      }
      break;
    case 'raid':
      if (t) {
        pow(t, { wealth: -6, food: -6, popular: -3 });
        pow(f, { wealth: 3 });
        rel(t, f, -25);
        shock(t.seat, 'food', 1.35, 21, `raiders from ${f.name} burned the fields`);
        out.news.push({ text: `Raiders from ${f.name} struck the lands of ${t.name}, burning farms.`, kind: 'war', open: true });
      }
      break;
    case 'crusade':
    case 'war':
      if (t) {
        rel(f, t, -40, true);
        for (const seat of [f.seat, t.seat]) {
          shock(seat, 'arms', 1.6, 120, `war between ${f.name} and ${t.name}`);
          shock(seat, 'food', 1.3, 120, `war between ${f.name} and ${t.name}`);
        }
        out.news.push({ text: `${f.name} has declared ${plan.kind === 'crusade' ? 'a holy war' : 'war'} on ${t.name}. Levies are being called.`, kind: 'war', open: true });
      }
      break;
    case 'peace':
      if (t) {
        out.patches.push({ type: 'faction.relation', payload: { a: f.id, b: t.id, delta: 20, war: false } });
        out.news.push({ text: `${f.name} and ${t.name} have made peace.`, kind: 'war', open: true });
      }
      break;
    case 'assassinate':
      if (t) {
        out.patches.push({ type: 'faction.leader', payload: { id: t.id, died: true } });
        out.news.push({ text: `The leader of ${t.name} is dead${plan.open ? `, and people whisper that ${f.name} paid for it` : ', and nobody knows by whose hand'}.`, kind: 'politics', open: true });
      }
      break;
    case 'bless':
      if (t) {
        pow(t, { legitimacy: 10, popular: 6 });
        out.news.push({ text: `Omens favour ${t.name}: ${f.name} has blessed them, people say.`, kind: 'omen', open: true });
      }
      break;
    case 'curse':
      if (t) {
        pow(t, { legitimacy: -10, food: -6 });
        shock(t.seat, 'food', 1.25, 30, `a blight on the lands of ${t.name}`);
        out.news.push({ text: `A curse lies on ${t.name}: blight and ill omens, and the priests name ${f.name}.`, kind: 'omen', open: true });
      }
      break;
  }
  return out;
}

/** One faction's day (or week, far away): plans move, wars grind, a dead leader is replaced. */
export function factionStep(world: Readonly<World>, f: Faction, at: number, days: number): Patch[] {
  const out: Patch[] = [];
  const origin = seatPos(world, f);
  const news = (text: string, kind: string) => out.push({ type: 'news.add', payload: { kind, text, origin, play: false } });
  // Succession.
  if (f.leader.npcId && world.npcs[f.leader.npcId]?.status === 'dead') {
    const crisis = !f.heir && stableRoll(world.id, 'crisis', f.id, f.leader.npcId) < 0.5;
    out.push({ type: 'faction.leader', payload: { id: f.id, died: true } });
    if (crisis) {
      out.push({ type: 'faction.update', payload: { id: f.id, changes: { power: { ...f.power, legitimacy: clamp(powerOf(f, 'legitimacy') - 15), popular: clamp(powerOf(f, 'popular') - 10) } } } });
      out.push({ type: 'economy.shock', payload: { where: f.seat, category: 'all', factor: 1.15, from: at, until: at + 30 * DAY, reason: `a succession crisis in ${f.name}` } });
      news(`${f.name} has no clear heir: rivals gather and the streets are uneasy.`, 'politics');
    } else news(`${f.heir || 'A new leader'} now leads ${f.name}.`, 'politics');
  }
  // Wars grind on.
  for (const [oid, r] of Object.entries(f.relations)) {
    if (!r.war) continue;
    const o = world.factions.list[oid];
    if (!o || o.fallen) continue;
    const ours = powerOf(f, 'force') + powerOf(f, 'food') / 2 + powerOf(f, 'wealth') / 3;
    const theirs = powerOf(o, 'force') + powerOf(o, 'food') / 2 + powerOf(o, 'wealth') / 3;
    const loss = Math.max(0.3, (theirs / Math.max(1, ours)) * 0.6) * days;
    out.push({ type: 'faction.update', payload: { id: f.id, changes: { power: { ...f.power, force: clamp(powerOf(f, 'force') - loss), food: clamp(powerOf(f, 'food') - 0.3 * days), wealth: clamp(powerOf(f, 'wealth') - 0.4 * days) } } } });
    const long = (at - r.since) / DAY;
    if (powerOf(f, 'force') - loss < 12) {
      // Beaten: peace on the victor's terms (a realm that cannot fight falls).
      out.push({ type: 'faction.relation', payload: { a: f.id, b: oid, delta: -10, war: false } });
      if (powerOf(f, 'force') - loss < 5 && f.kind !== 'god') {
        out.push({ type: 'faction.update', payload: { id: f.id, changes: { fallen: true } } });
        news(`${f.name} has fallen to ${o.name}.`, 'war');
      } else news(`${f.name} sues for peace with ${o.name}, beaten.`, 'war');
    } else if (long > 120 && stableRoll(world.id, 'truce', f.id, oid, Math.floor(at / (7 * DAY))) < 0.15 * days) {
      out.push({ type: 'faction.relation', payload: { a: f.id, b: oid, delta: 10, war: false } });
      news(`${f.name} and ${o.name}, both bled white, agree to a truce.`, 'war');
    }
  }
  // Plans.
  const plans = f.plans.map((p) => ({ ...p }));
  const done: Plan[] = [];
  for (const p of plans) {
    const speed = 0.6 + (powerOf(f, 'wealth') + powerOf(f, 'force')) / 250;
    p.progress = Math.min(1, p.progress + (days / p.days) * speed);
    if (p.progress >= 1) done.push(p);
  }
  let left = plans.filter((p) => p.progress < 1);
  for (const p of done) {
    const eff = planEffect(world, f, p, at);
    out.push(...eff.patches);
    for (const n of eff.news) news(n.text, n.kind);
  }
  if (left.length === 0 && stableRoll(world.id, 'idle', f.id, Math.floor(at / DAY)) < Math.min(1, 0.12 * days)) {
    const np = choosePlan(world, f, at);
    if (np) left = [...left, np];
  }
  out.push({ type: 'faction.update', payload: { id: f.id, changes: { plans: left.slice(0, 6), lastTick: at } } });
  return out;
}

/** The daily round of politics, at level of detail. */
export function factionsTick(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  const day = Math.floor(at / DAY);
  for (const f of Object.values(world.factions.list)) {
    if (f.fallen) continue;
    const near = isNear(world, f);
    const atWar = Object.values(f.relations).some((r) => r.war);
    const leaderDead = f.leader.npcId ? world.npcs[f.leader.npcId]?.status === 'dead' : false;
    // Far: a weekly sum, unless a war or a succession needs the day.
    if (!near && !atWar && !leaderDead && (day + Math.floor(stableRoll(f.id) * 7)) % 7 !== 0) continue;
    out.push(...factionStep(world, f, at, near || atWar ? 1 : 7));
  }
  out.push(...levyTick(world, at));
  return out;
}

/** In a realm at war, a free person in town may be pressed into the levy; a levied one far away is a deserter. */
export function levyTick(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  const realm = realmOf(world);
  const f = realm ? world.factions.list[`f-${realm}`] : undefined;
  for (const [fid, s] of Object.entries(world.factions.standing)) {
    if (!s.levied) continue;
    const lf = world.factions.list[fid];
    if (lf?.seat && realm !== lf.seat && (at - s.since) / DAY > 2 && !Object.values(world.law.crimes).some((c) => c.offense === 'desertion' && c.jurisdiction === lf.seat)) {
      out.push({ type: 'faction.standing', payload: { id: fid, changes: { levied: false, member: false, standing: Math.max(-100, s.standing - 40) } } });
      if (world.law.jurisdictions[lf.seat]) out.push({ type: 'law.crime', payload: { offense: 'desertion', jurisdiction: lf.seat, placeId: null, culprit: 'player', victim: { npcId: null, name: lf.name }, what: `deserted the levy of ${lf.name}`, witnesses: [], evidence: ['the muster roll'], state: 'reported' } });
    }
  }
  if (!f || world.factions.standing[f.id]?.member || world.body.status === 'dead') return out;
  const atWar = Object.values(f.relations).some((r) => r.war);
  const free = ['free', 'citizen', 'foreigner', 'outlaw'].includes(world.law.status.kind);
  const inTown = world.places[world.player.placeId ?? '']?.kind !== 'outdoors' && Boolean(siteOf(world, world.player.placeId));
  if (atWar && free && inTown && !world.law.custody && stableRoll(world.id, 'levy', Math.floor(at / DAY)) < 0.04) {
    out.push({ type: 'news.add', payload: { kind: 'levy', text: `A ${world.law.status.kind === 'foreigner' ? 'press gang' : 'levy officer'} of ${f.name} is rounding up able bodies for the war and has an eye on the player. Play it: they can go, hide, bribe, or run.`, origin: null, play: true } });
  }
  return out;
}

export function standingWord(s: number): string {
  return s <= -60 ? 'an enemy' : s <= -25 ? 'distrusted' : s < 15 ? 'unknown to them' : s < 45 ? 'well regarded' : s < 75 ? 'trusted' : 'one of their own';
}

export function kindOf(raw: string): FactionKind {
  const k = raw.trim().toLowerCase();
  const map: [RegExp, FactionKind][] = [
    [/kingdom|realm|empire|duchy|county|principality|nation|crown/, 'realm'],
    [/city|town|republic|council/, 'city'],
    [/guild|union|league/, 'guild'],
    [/temple|church|faith|priest|clergy/, 'temple'],
    [/house|family|clan|dynasty/, 'house'],
    [/gang|thieves|syndicate|crew|mob/, 'gang'],
    [/cult|coven/, 'cult'],
    [/order|knights|brotherhood|circle|mage/, 'order'],
    [/company|merchant|trading|bank/, 'company'],
    [/god|goddess|deity|divine/, 'god'],
    [/dragon|undead|demon|fey|monster|lich/, 'monster'],
    [/band|mercenar|warband|bandit/, 'band'],
  ];
  for (const [re, kind] of map) if (re.test(k)) return kind;
  return 'guild';
}
