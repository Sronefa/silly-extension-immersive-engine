import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { skillTier } from '../body/skills';
import { payPatches, purseWorth, realmOf } from '../economy/money';
import { ECON } from '../economy/packs';
import { itemId, makeItem } from '../inventory/make';
import { isCarried, items } from '../inventory/rules';
import { PLAYER } from '../people/schema';
import { siteOf } from '../travel/geo';
import { calendarFor } from '../time';
import { lightView } from '../light/model';
import { sunAltitude } from '../light/model';
import { LAW } from './packs';
import type { Punishment, SentenceRow } from './packs';
import type { Crime, Custody, Jurisdiction, LegalStatus, StatusKind } from './schema';

/**
 * The law engine. A crime is known to the law only through witnesses and evidence; witnesses tell the watch after
 * a while (or never, if they like the culprit); reports raise the heat; enough heat or a grave crime puts up a
 * notice that spreads at the speed of travellers; the watch may recognise the player from it; an arrest leads to
 * custody, a trial on the code's terms and a sentence. Every chance is a stable roll, so replays land the same.
 */

const HOUR = 3600;
const DAY = 86400;
/** News and notices travel about this far a day. */
export const NEWS_KM_PER_DAY = 30;

export function codeOf(j: Jurisdiction) {
  return LAW.codes[j.code] ?? LAW.codes.lawful!;
}

export function severityOf(offense: string): number {
  return LAW.offenses[offense]?.severity ?? 2;
}

/** The jurisdiction for the realm the player is in (made on first visit, from the code odds). */
export function newJurisdiction(world: Readonly<World>, realm: string): Jurisdiction {
  const roll = stableRoll(world.id, 'code', realm);
  let acc = 0;
  let code = 'lawful';
  const total = Object.values(LAW.codeOdds).reduce((s, v) => s + v, 0);
  for (const [id, p] of Object.entries(LAW.codeOdds)) {
    acc += p / total;
    if (roll < acc) {
      code = id;
      break;
    }
  }
  const c = LAW.codes[code]!;
  const wobble = (k: string) => (stableRoll(world.id, k, realm) - 0.5) * 0.2;
  return {
    id: realm,
    name: world.places[realm]?.name ?? 'these lands',
    code,
    quirks: [],
    corruption: Math.max(0, Math.min(1, Math.round((c.corruption + wobble('corrupt')) * 100) / 100)),
    harsh: Math.max(0, Math.min(1, Math.round((c.harsh + wobble('harsh')) * 100) / 100)),
    heat: 0,
    known: [],
    exiledUntil: null,
  };
}

/** The legal status the created character starts with, read from their words. */
export function statusFromWords(words: string, at: number): LegalStatus {
  const t = words.toLowerCase();
  const of = /\bof ([A-Z][\w' -]+)/.exec(words)?.[1]?.trim() ?? '';
  let kind: StatusKind = 'free';
  if (/slave|property|\bpet\b/.test(t)) kind = 'slave';
  else if (/serf/.test(t)) kind = 'serf';
  else if (/indentur|bonded|bond.?servant/.test(t)) kind = 'bonded';
  else if (/outlaw|price on/.test(t)) kind = 'outlaw';
  else if (/convict|penal/.test(t)) kind = 'convict';
  else if (/noble/.test(t)) kind = 'noble';
  else if (/clergy|priest|nun|monk/.test(t)) kind = 'clergy';
  else if (/foreign/.test(t)) kind = 'foreigner';
  else if (/citizen/.test(t)) kind = 'citizen';
  return { kind, owner: kind === 'slave' || kind === 'bonded' || kind === 'serf' ? { npcId: null, name: of } : null, since: at, until: null, jurisdiction: null, why: words.slice(0, 300) };
}

/** Jurisdiction for where the player is, and the status from the created character, once. */
export function ensureLaw(world: Readonly<World>): Patch[] {
  const out: Patch[] = [];
  const realm = realmOf(world);
  if (realm && !world.law.jurisdictions[realm]) out.push({ type: 'law.jurisdiction', payload: newJurisdiction(world, realm) });
  if (!world.law.statusSet && world.character.created && world.character.draft) {
    const st = statusFromWords(world.character.draft!.background.legal || 'free', world.clock.seconds);
    // The owner named in the story's cast, if any.
    if (st.owner && !st.owner.name) {
      const owner = Object.values(world.npcs).find((n) => /owner|master|mistress|slaver|overseer|keeper/i.test(n.description));
      if (owner) st.owner = { npcId: owner.id, name: owner.name };
    }
    out.push({ type: 'law.status', payload: { status: { ...st, jurisdiction: realm }, set: true } });
  }
  return out;
}

/** How the culprit looks to someone who saw them (a disguise hides them; some witnesses get it wrong). */
export function accountOf(world: Readonly<World>, npcId: string, crimeKey: string): { text: string; wrong: boolean } {
  const disguise = world.people.disguise;
  const look = disguise || [world.player.race, world.player.appearance.split(/[.;]/)[0]].filter(Boolean).join(', ') || 'a stranger';
  const wrong = stableRoll(world.id, 'wrong', crimeKey, npcId) < 0.25;
  if (!wrong) return { text: look.slice(0, 300), wrong };
  const swaps: [RegExp, string[]][] = [
    [/\b(red|black|blond|blonde|brown|grey|gray|white|golden|dark|fair)\b/i, ['black', 'red', 'fair', 'brown']],
    [/\b(tall|short|small|large|big|slim|thin|stout)\b/i, ['tall', 'short', 'stout', 'thin']],
    [/\b(young|old|elderly)\b/i, ['young', 'old']],
  ];
  for (const [re, alts] of swaps) {
    const m = re.exec(look);
    if (m) {
      const alt = alts.find((a) => a !== m[1]!.toLowerCase()) ?? alts[0]!;
      return { text: look.replace(re, alt).slice(0, 300), wrong };
    }
  }
  return { text: `${look}, with a scar on the face`.slice(0, 300), wrong };
}

export interface CrimeInput {
  offense: string;
  victim: { npcId: string | null; name: string };
  what: string;
  hidden: boolean;
  evidence: string[];
  /** Items taken (they become stolen goods). */
  goods: string[];
}

/** Who saw it: everyone present (and awake) unless it was done in secret, then a stealth and darkness check each. */
export function witnessesOf(world: Readonly<World>, input: CrimeInput, key: string): { npcId: string; saw: boolean }[] {
  const light = (() => {
    try {
      return lightView(world, calendarFor(world)).level;
    } catch {
      return sunAltitude(world.clock.seconds, world.settings.latitude) > 0 ? 'lit' : 'dark';
    }
  })();
  const dark = light === 'pitch black' ? 0.15 : light === 'dark' ? 0.4 : light === 'dim' ? 0.7 : 1;
  const sneak = skillTier(world.body, input.offense === 'pickpocketing' ? 'pickpocket' : 'stealth');
  return world.scene.present
    .filter((id) => world.npcs[id]?.status === 'alive')
    .map((npcId) => {
      // Done openly: everyone with light enough to see saw it, the victim most of all.
      if (!input.hidden) return { npcId, saw: dark > 0.3 || stableRoll(world.id, 'see', key, npcId) < dark * (npcId === input.victim.npcId ? 2.4 : 2) };
      const p = (0.55 - sneak * 0.07) * dark;
      return { npcId, saw: stableRoll(world.id, 'see', key, npcId) < p };
    })
    .filter((w) => w.saw);
}

/** Will a witness tell the watch? Friends and accomplices keep quiet; victims nearly always tell. */
export function reports(world: Readonly<World>, npcId: string, victimId: string | null, key: string): boolean {
  const bond = world.people.bonds[`${npcId}>${PLAYER}`];
  const fond = bond ? (bond.axes.affection + bond.axes.trust) / 2 : 0;
  if (npcId === victimId) return fond < 40 || stableRoll(world.id, 'tell', key, npcId) < 0.3;
  const p = 0.65 - fond / 120 - (bond?.axes.fear ?? 0) / 300;
  return stableRoll(world.id, 'tell', key, npcId) < p;
}

/** Patches for a crime the player just did: the record, the witnesses' memories, the marked goods. */
export function crimePatches(world: Readonly<World>, input: CrimeInput): Patch[] {
  const realm = realmOf(world);
  if (!realm) return [];
  const key = `${input.offense}|${world.clock.seconds}|${world.law.seq}`;
  const seen = witnessesOf(world, input, key);
  const out: Patch[] = [];
  const witnesses = seen.map((s) => {
    const a = accountOf(world, s.npcId, key);
    const tells = reports(world, s.npcId, input.victim.npcId, key);
    const delay = (1 + stableRoll(world.id, 'delay', key, s.npcId) * 5) * HOUR;
    return { npcId: s.npcId, account: a.text, reports: tells, at: world.clock.seconds + Math.round(delay), wrong: a.wrong };
  });
  for (const w of witnesses) {
    const victim = input.victim.npcId === w.npcId ? 'them' : input.victim.name || 'someone';
    out.push({
      type: 'people.remember',
      payload: { npcId: w.npcId, placeId: world.player.placeId, who: [world.people.disguise ? `disguise:${world.people.disguise}` : PLAYER], about: world.people.disguise ? `disguise:${world.people.disguise}` : PLAYER, text: `Saw ${w.account} commit ${LAW.offenses[input.offense]?.name ?? input.offense} against ${victim}: ${input.what}`.slice(0, 400), emotion: 'shocked', importance: Math.min(10, 4 + severityOf(input.offense)), source: 'saw', confidence: w.wrong ? 0.6 : 0.85, core: severityOf(input.offense) >= 4 },
    });
  }
  const state = witnesses.length > 0 || input.evidence.length > 0 ? 'unreported' : 'unseen';
  out.push({ type: 'law.crime', payload: { offense: input.offense, jurisdiction: realm, placeId: world.player.placeId, culprit: 'player', victim: input.victim, what: input.what, witnesses, evidence: input.evidence, state } });
  return out;
}

/** Where a place is on the map, for news (the site of its town, else the player). */
export function originOf(world: Readonly<World>, placeId: string | null): { x: number; y: number } {
  const s = siteOf(world, placeId);
  return s ? { x: s.x, y: s.y } : { x: world.geo.pos.x, y: world.geo.pos.y };
}

/** Has news from `origin` posted at `at` reached the player yet? */
export function newsReached(world: Readonly<World>, origin: { x: number; y: number } | null, at: number, now = world.clock.seconds): boolean {
  if (!origin) return true;
  const km = Math.hypot(origin.x - world.geo.pos.x, origin.y - world.geo.pos.y);
  return km < 1 || ((now - at) / DAY) * NEWS_KM_PER_DAY >= km;
}

/** The hourly round of the law: reports reach the watch, heat builds, notices go up, the watch looks around. */
export function lawHourly(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  const law = world.law;
  for (const c of Object.values(law.crimes)) {
    if (c.state !== 'unreported') continue;
    const told = c.witnesses.some((w) => w.reports && w.at <= at) || (c.evidence.length > 0 && at - c.at > 12 * HOUR && stableRoll(world.id, 'found', c.id) < 0.5);
    if (!told) continue;
    out.push({ type: 'law.crime.update', payload: { id: c.id, changes: { state: 'reported' } } });
    const j = law.jurisdictions[c.jurisdiction];
    if (!j) continue;
    const sev = severityOf(c.offense);
    const named = c.witnesses.filter((w) => w.reports).length;
    const heat = Math.min(100, j.heat + sev * 8 + named * 4);
    out.push({ type: 'law.heat', payload: { jurisdiction: j.id, heat } });
    if (c.culprit === 'player' && (heat >= 25 || sev >= 3) && (named > 0 || c.evidence.length > 0)) {
      const active = Object.values(law.notices).find((n) => n.active && n.culprit === 'player' && n.jurisdiction === j.id);
      const desc = c.witnesses.find((w) => w.reports)?.account ?? 'a stranger seen near the place';
      const bounty = Math.round(sev * sev * ECON.dayWage * 3 * (0.5 + j.harsh) * 100) / 100;
      out.push({
        type: 'law.notice',
        payload: {
          id: active?.id ?? null,
          jurisdiction: j.id,
          culprit: 'player',
          crimes: [...new Set([...(active?.crimes ?? []), c.id])],
          description: active?.description ?? desc,
          bounty: (active?.bounty ?? 0) + bounty,
          origin: originOf(world, c.placeId),
        },
      });
      out.push({ type: 'news.add', payload: { kind: 'law', text: `Notices go up in ${j.name}: wanted for ${LAW.offenses[c.offense]?.name ?? c.offense}, "${desc}", with a reward.`, origin: originOf(world, c.placeId), play: false } });
    }
  }
  // An arrest the story never played out fades after a few hours.
  if (law.arrest && at - law.arrest.at > 3 * HOUR) out.push({ type: 'law.arrest.clear', payload: {} });
  // The watch: a wanted player in a town where the notice has arrived may be recognised.
  const realm = realmOf(world);
  const j = realm ? law.jurisdictions[realm] : undefined;
  if (j && !law.custody && !law.arrest && world.body.status === 'awake') {
    const here = world.places[world.player.placeId ?? '']?.kind;
    const town = siteOf(world, world.player.placeId) && here !== 'outdoors';
    const notice = Object.values(law.notices).find((n) => n.active && n.culprit === 'player' && n.jurisdiction === j.id && newsReached(world, n.origin, n.postedAt, at));
    const exiled = j.exiledUntil !== null && j.exiledUntil > at;
    if (town && (notice || exiled)) {
      const wrong = notice ? law.crimes[notice.crimes[0] ?? '']?.witnesses.every((w) => w.wrong) ?? false : false;
      const p = (Math.max(j.heat, exiled ? 40 : 0) / 100) * 0.12 * (world.people.disguise ? 0.3 : 1) * (wrong ? 0.4 : 1) * (here === 'room' ? 0.3 : 1);
      if (stableRoll(world.id, 'recognise', Math.floor(at / HOUR)) < p) {
        out.push({ type: 'law.arrest', payload: { at, jurisdiction: j.id, text: `Watchmen of ${j.name} recognise the player${notice ? ` from the wanted notice ("${notice.description}")` : ' as an exile come back'} and move to arrest them. Let the player choose: surrender, flee, fight, bribe or talk.` } });
      }
    }
  }
  // Custody: the trial sits, a term ends, the execution day comes.
  const cu = law.custody;
  if (cu && at >= cu.until) out.push(...custodyDue(world, cu, at));
  return out;
}

/** Heat cools by the day; old notices come down. */
export function lawDaily(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  for (const j of Object.values(world.law.jurisdictions)) if (j.heat > 0) out.push({ type: 'law.heat', payload: { jurisdiction: j.id, heat: Math.max(0, Math.round((j.heat - 1.5) * 10) / 10) } });
  for (const n of Object.values(world.law.notices)) {
    const j = world.law.jurisdictions[n.jurisdiction];
    if (n.active && j && j.heat < 5 && at - n.postedAt > 60 * DAY) out.push({ type: 'law.notice.update', payload: { id: n.id, changes: { active: false } } });
  }
  const st = world.law.status;
  if (st.until !== null && st.until <= at && (st.kind === 'bonded' || st.kind === 'convict')) {
    out.push({ type: 'law.status', payload: { status: { kind: 'free', owner: null, since: at, until: null, jurisdiction: st.jurisdiction, why: `served out: ${st.why}`.slice(0, 400) }, set: true } });
    out.push({ type: 'news.add', payload: { kind: 'law', text: `The player's term is over: they are free again.`, origin: null, play: true } });
  }
  return out;
}

/** When the trial comes (by how justice is done there). */
export function trialDelay(world: Readonly<World>, j: Jurisdiction): number {
  const r = stableRoll(world.id, 'trial', j.id, world.law.seq);
  switch (codeOf(j).justice) {
    case 'summary':
      return HOUR;
    case 'magistrate':
      return Math.round((1 + r * 2) * DAY);
    case 'noble':
      return Math.round((3 + r * 7) * DAY);
    case 'ordeal':
      return DAY;
    case 'combat':
      return Math.round((1 + r) * DAY);
    case 'absent':
      return Math.round((1 + r * 2) * DAY);
  }
}

/** The custody's due moment: the trial opens (or is held without them), a prison term ends, the execution. */
function custodyDue(world: Readonly<World>, cu: Custody, at: number): Patch[] {
  const j = world.law.jurisdictions[cu.jurisdiction];
  if (!j) return [{ type: 'law.custody', payload: { custody: null } }];
  if (cu.stage === 'held') {
    if (codeOf(j).attend) {
      return [
        { type: 'law.custody', payload: { custody: { ...cu, stage: 'trial', trialOpen: true, until: at + DAY } } },
        { type: 'news.add', payload: { kind: 'law', text: `The trial sits today: ${LAW.justiceWords[codeOf(j).justice]}. Play it as a scene: the charges, the witnesses and their (possibly wrong) accounts, the player's defence. The engine gives the verdict once the defence is heard.`, origin: null, play: true } },
      ];
    }
    return judge(world, cu, { defense: 'none', confessed: false, bribe: 0 }, at, false);
  }
  if (cu.stage === 'trial') return judge(world, cu, { defense: 'none', confessed: false, bribe: 0 }, at, true);
  if (cu.stage === 'prison') return [{ type: 'law.custody', payload: { custody: null } }, { type: 'news.add', payload: { kind: 'law', text: 'The term is served: the gaolers let the player go.', origin: null, play: true } }];
  if (cu.stage === 'execution') {
    if (world.body.status === 'dead') return [];
    return [
      { type: 'body.status', payload: { status: 'dead', reason: `executed by the law of ${j.name}` } },
      { type: 'news.add', payload: { kind: 'law', text: `At dawn the sentence of ${j.name} is carried out: the player is executed. This is the end of the story unless the player escaped before.`, origin: null, play: true } },
    ];
  }
  return [];
}

export interface Defense {
  defense: 'none' | 'weak' | 'fair' | 'strong';
  confessed: boolean;
  /** Bribe paid to the court, sg. */
  bribe: number;
}

/** How strong the case is: witnesses who told, evidence, a confession. 0..1+ */
export function caseStrength(world: Readonly<World>, crimes: Crime[], d: Defense): number {
  const told = new Set(crimes.flatMap((c) => c.witnesses.filter((w) => w.reports).map((w) => w.npcId))).size;
  const evidence = new Set(crimes.flatMap((c) => c.evidence)).size;
  let s = Math.min(0.75, told * 0.25) + Math.min(0.45, evidence * 0.15) + (d.confessed ? 1 : 0);
  // A crime nobody can tie to the player still lands on someone caught: a little suspicion stays.
  if (told === 0 && evidence === 0) s += 0.1;
  return s;
}

/** Pick a sentence row by weight with a stable roll. */
function pickRow(rows: SentenceRow[], roll: number): SentenceRow {
  const total = rows.reduce((s, r) => s + r.weight, 0);
  let acc = 0;
  for (const r of rows) {
    acc += r.weight / total;
    if (roll < acc) return r;
  }
  return rows[rows.length - 1]!;
}

const STATUS_WEIGHT: Partial<Record<StatusKind, number>> = { noble: -0.2, clergy: -0.1, citizen: -0.05, foreigner: 0.1, serf: 0.1, slave: 0.2, outlaw: 0.3 };

/** The verdict and the sentence carried out. */
export function judge(world: Readonly<World>, cu: Custody, d: Defense, at: number, attended: boolean): Patch[] {
  const j = world.law.jurisdictions[cu.jurisdiction]!;
  const code = codeOf(j);
  const crimes = cu.crimes.map((id) => world.law.crimes[id]).filter((c): c is Crime => Boolean(c));
  const worst = crimes.reduce((m, c) => Math.max(m, severityOf(c.offense)), 1);
  const defense = { none: 0, weak: 0.1, fair: 0.25, strong: 0.45 }[d.defense];
  const bribeEffect = (d.bribe / Math.max(1, worst * worst * ECON.dayWage * 4)) * j.corruption;
  const key = `${cu.since}|${cu.crimes.join(',')}`;
  const noise = (stableRoll(world.id, 'verdict', key) - 0.5) * 0.2;
  const score = caseStrength(world, crimes, d) - defense - bribeEffect + (STATUS_WEIGHT[world.law.status.kind] ?? 0) + (code.justice === 'absent' ? 0.25 : 0) + noise;
  const guilty = score >= 0.45;
  const names = crimes.map((c) => LAW.offenses[c.offense]?.name ?? c.offense);
  const out: Patch[] = [];
  for (const c of crimes) out.push({ type: 'law.crime.update', payload: { id: c.id, changes: { state: guilty ? 'judged' : 'dropped' } } });
  if (!guilty) {
    out.push({ type: 'law.custody', payload: { custody: null } });
    out.push({ type: 'law.verdict', payload: { at, jurisdiction: j.id, crimes: names, guilty: false, sentence: 'acquitted', attended } });
    out.push({ type: 'law.heat', payload: { jurisdiction: j.id, heat: Math.max(0, j.heat - 15) } });
    out.push({ type: 'news.add', payload: { kind: 'law', text: `Verdict of ${j.name}: not guilty of ${names.join(', ')}. The player walks free.`, origin: null, play: true } });
    return out;
  }
  // A default goes to debt bondage where the code allows it and the purse cannot pay.
  const debtCrime = crimes.find((c) => c.offense === 'default');
  const debt = debtCrime ? Object.values(world.economy.debts).find((x) => x.owing && x.state === 'court' && (x.creditor.npcId === debtCrime.victim.npcId || x.creditor.name === debtCrime.victim.name)) : undefined;
  let row: SentenceRow;
  if (debt && code.debtSlavery && worst <= 2 && purseWorth(world) < debt.owed) row = { kind: 'slavery', weight: 1 };
  else row = pickRow(code.sentences[String(worst)] ?? code.sentences['2']!, stableRoll(world.id, 'sentence', key));
  const amount = row.min !== undefined && row.max !== undefined ? row.min + (row.max - row.min) * Math.min(1, stableRoll(world.id, 'amount', key) * (0.5 + j.harsh)) : 0;
  const { patches, words } = sentencePatches(world, j, row.kind, amount, at, debt?.id ?? null);
  out.push(...patches);
  out.push({ type: 'law.verdict', payload: { at, jurisdiction: j.id, crimes: names, guilty: true, sentence: words, attended } });
  out.push({ type: 'news.add', payload: { kind: 'law', text: `Verdict of ${j.name}${attended ? '' : ', given without hearing the player'}: guilty of ${names.join(', ')}. Sentence: ${words}.`, origin: null, play: true } });
  for (const n of Object.values(world.law.notices)) if (n.active && n.culprit === 'player' && n.jurisdiction === j.id) out.push({ type: 'law.notice.update', payload: { id: n.id, changes: { active: false } } });
  out.push({ type: 'law.heat', payload: { jurisdiction: j.id, heat: Math.max(0, j.heat - 30) } });
  return out;
}

/** Carry out a punishment. */
export function sentencePatches(world: Readonly<World>, j: Jurisdiction, kind: Punishment, amount: number, at: number, debtId: string | null): { patches: Patch[]; words: string } {
  const out: Patch[] = [];
  const court = `the court of ${j.name}`;
  const restrain = (tpl: string, name: string) => {
    if (items(world).some((i) => i.template === tpl && i.loc.at === 'worn')) return;
    const id = itemId(world, `${tpl}-sentence`);
    out.push({ type: 'item.add', payload: { ...makeItem(world, id, tpl, { at: 'worn' }, { name, locked: true }), loc: { at: 'worn' } } });
  };
  // Restitution: stolen goods the player still carries go back to their owners.
  for (const [id, s] of Object.entries(world.law.stolen)) {
    const item = world.items[id];
    if (!item || !isCarried(world, item) || s.jurisdiction !== j.id) continue;
    out.push(s.owner.npcId && world.npcs[s.owner.npcId] ? { type: 'item.move', payload: { id, loc: { at: 'npc', npcId: s.owner.npcId } } } : { type: 'item.remove', payload: { id } });
  }
  let words = '';
  switch (kind) {
    case 'fine': {
      const sg = Math.round(Math.max(1, amount) * ECON.dayWage * 100) / 100;
      const paid = payPatches(world, sg, { npcId: null, merchant: null });
      if ('error' in paid) out.push({ type: 'economy.debt.add', payload: { creditor: { npcId: null, factionId: null, name: court }, owing: true, principal: sg, rate: 0, dueAt: at + 30 * DAY, collateral: '', jurisdiction: j.id, why: 'a court fine' } });
      else out.push(...paid.patches);
      out.push({ type: 'law.custody', payload: { custody: null } });
      words = `a fine of ${Math.round(amount)} days' wages${'error' in paid ? ', owed to the court' : ', taken from the purse'}`;
      break;
    }
    case 'stocks': {
      const hours = Math.max(2, Math.round(amount || 6));
      out.push({ type: 'law.custody', payload: { custody: { jurisdiction: j.id, crimes: [], since: at, stage: 'prison', until: at + hours * HOUR, trialOpen: false, placeId: world.player.placeId } } });
      words = `${hours} hours in the stocks before the crowd`;
      break;
    }
    case 'flogging': {
      const lashes = Math.max(5, Math.round(amount || 10));
      out.push({ type: 'body.wound.add', payload: { type: 'cut', part: 'back', severity: Math.min(4, 1 + Math.floor(lashes / 15)), cause: `${lashes} lashes by order of ${court}` } });
      out.push({ type: 'law.custody', payload: { custody: null } });
      words = `${lashes} lashes`;
      break;
    }
    case 'branding': {
      out.push({ type: 'body.wound.add', payload: { type: 'burn', part: 'face', severity: 2, cause: `branded by order of ${court}` } });
      out.push({ type: 'body.marks.set', payload: { marks: [...world.body.marks, `a felon's brand of ${j.name} on the cheek`].slice(-60) } });
      out.push({ type: 'law.custody', payload: { custody: null } });
      words = 'branding on the cheek';
      break;
    }
    case 'mutilation': {
      const lost = world.body.conditions.some((c) => c.id === 'c-lost-right-hand') ? 'left hand' : 'right hand';
      out.push({ type: 'body.amputate', payload: { part: lost } });
      out.push({ type: 'law.custody', payload: { custody: null } });
      words = `the loss of the ${lost}`;
      break;
    }
    case 'prison': {
      const days = Math.max(3, Math.round(amount || 30));
      out.push({ type: 'law.custody', payload: { custody: { jurisdiction: j.id, crimes: [], since: at, stage: 'prison', until: at + days * DAY, trialOpen: false, placeId: world.player.placeId } } });
      words = `${days} days in prison`;
      break;
    }
    case 'labor': {
      const years = Math.max(1, Math.round(amount || 3));
      const where = LAW.laborPlaces[Math.floor(stableRoll(world.id, 'labor', at) * LAW.laborPlaces.length)]!;
      out.push({ type: 'law.custody', payload: { custody: null } });
      out.push({ type: 'law.status', payload: { status: { kind: 'convict', owner: { npcId: null, name: where }, since: at, until: at + Math.round(years * 365.25 * DAY), jurisdiction: j.id, why: `sentenced by ${court} to ${years} years at ${where}` }, set: true } });
      restrain('leg-irons', 'convict leg irons');
      words = `${years} years of forced labor at ${where}`;
      break;
    }
    case 'slavery': {
      const debt = debtId ? world.economy.debts[debtId] : undefined;
      if (debt) {
        const years = Math.max(1, Math.min(15, Math.ceil(debt.owed / (ECON.dayWage * 365 * 0.4))));
        out.push({ type: 'law.status', payload: { status: { kind: 'bonded', owner: { npcId: debt.creditor.npcId, name: debt.creditor.name }, since: at, until: at + Math.round(years * 365.25 * DAY), jurisdiction: j.id, why: `bound by ${court} to work off a debt to ${debt.creditor.name}` }, set: true } });
        out.push({ type: 'economy.debt.update', payload: { id: debt.id, changes: { state: 'forgiven' } } });
        restrain('iron-collar', 'debt-slave collar');
        words = `debt slavery to ${debt.creditor.name} for ${years} years`;
      } else {
        out.push({ type: 'law.status', payload: { status: { kind: 'slave', owner: { npcId: null, name: 'whoever buys them at the court sale' }, since: at, until: null, jurisdiction: j.id, why: `sold into slavery for life by ${court}` }, set: true } });
        restrain('iron-collar', 'slave collar');
        words = 'slavery for life: sold at the court auction';
      }
      out.push({ type: 'law.custody', payload: { custody: null } });
      break;
    }
    case 'exile': {
      const years = Math.max(1, Math.round(amount || 10));
      out.push({ type: 'law.exile', payload: { jurisdiction: j.id, until: at + Math.round(years * 365.25 * DAY) } });
      out.push({ type: 'law.custody', payload: { custody: null } });
      words = `exile from ${j.name} for ${years} years`;
      break;
    }
    case 'death': {
      const days = 3 + Math.floor(stableRoll(world.id, 'gallows', at) * 5);
      const dawn = Math.floor(at / DAY) * DAY + days * DAY + 6 * HOUR;
      const cu = world.law.custody;
      out.push({ type: 'law.custody', payload: { custody: { jurisdiction: j.id, crimes: cu?.crimes ?? [], since: cu?.since ?? at, stage: 'execution', until: dawn, trialOpen: false, placeId: cu?.placeId ?? world.player.placeId } } });
      words = `death, at dawn in ${days} days`;
      break;
    }
  }
  return { patches: out, words };
}

/** The player is taken: custody until the trial, for every reported crime of theirs here. */
export function arrestPatches(world: Readonly<World>, jurisdiction: string, at: number): Patch[] {
  const j = world.law.jurisdictions[jurisdiction];
  if (!j) return [];
  const crimes = Object.values(world.law.crimes).filter((c) => c.culprit === 'player' && c.jurisdiction === jurisdiction && (c.state === 'reported' || c.state === 'charged'));
  const exiled = j.exiledUntil !== null && j.exiledUntil > at;
  const out: Patch[] = [{ type: 'law.arrest.clear', payload: {} }];
  const ids = crimes.map((c) => c.id);
  if (exiled && !crimes.some((c) => c.offense === 'exile-breach')) {
    ids.push(`cr${world.law.seq + 1}`);
    out.push({ type: 'law.crime', payload: { offense: 'exile-breach', jurisdiction, placeId: world.player.placeId, culprit: 'player', victim: { npcId: null, name: j.name }, what: 'came back from exile', witnesses: [], evidence: ['seen by the watch'], state: 'charged' } });
  }
  if (crimes.length === 0 && !exiled) return [...out, { type: 'news.add', payload: { kind: 'law', text: 'The watch holds the player a while, finds no charge that sticks, and lets them go.', origin: null, play: true } }];
  for (const c of crimes) out.push({ type: 'law.crime.update', payload: { id: c.id, changes: { state: 'charged' } } });
  out.push({ type: 'law.custody', payload: { custody: { jurisdiction, crimes: ids, since: at, stage: 'held', until: at + trialDelay(world, j), trialOpen: false, placeId: world.player.placeId } } });
  return out;
}
