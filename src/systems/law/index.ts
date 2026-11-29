import { z } from 'zod';
import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import { realmOf } from '../economy/money';
import { findItem } from '../inventory/delta';
import { isCarried } from '../inventory/rules';
import type { TrackerModule } from '../tracker/framework';
import { findNpc } from '../tracker/delta';
import { playerRef } from '../time';
import { arrestPatches, codeOf, crimePatches, ensureLaw, judge, lawDaily, lawHourly, newsReached, originOf, severityOf } from './engine';
import type { Defense } from './engine';
import { LAW, resolveOffense } from './packs';
import { LAW_PATCHES } from './patches';

export * from './schema';
export * from './packs';
export * from './engine';
export * from './patches';

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));
const DAY = 86400;

export const LawDeltaShape = {
  crimes: z
    .array(
      z.object({
        offense: Str(60).describe('What the PLAYER did against the law: theft, pickpocketing, burglary, robbery, assault, wounding, murder, trespass, smuggling, fraud, false coin, arson, kidnapping, sorcery...'),
        victim: Str(80).nullable().default(null),
        what: Str(200).default(''),
        hidden: z.boolean().default(false).describe('Done in secret (sneaking, sleight of hand) rather than openly?'),
        goods: z.array(Str(80)).max(6).default([]).describe('Things taken'),
        marked: z.boolean().default(false).describe("Do the goods bear an owner's mark or crest?"),
        evidence: z.array(z.string()).max(6).default([]).describe('Left behind: blood, tracks, a body, a dropped item, a mana trace'),
      }),
    )
    .max(4)
    .nullable()
    .default(null)
    .describe('Crimes the player committed in THIS exchange; else null'),
  arrest: z.string().nullable().default(null).describe('Only when guards or the watch confront the player: arrested (taken or surrendered), fled, fought, bribed, talked (talked their way out); else null'),
  trial: z
    .object({ defense: z.string().default('none').describe('none, weak, fair or strong: how well the player defended themselves'), confessed: z.boolean().default(false), bribe: z.coerce.number().default(0).describe('Coins slipped to the judge, if any') })
    .nullable()
    .default(null)
    .describe('Only when the trial scene is played to its end in this exchange; else null'),
  escaped: z.boolean().default(false).describe('Did the player escape from custody (a cell, a chain gang, the gallows)?'),
  lawLearned: z.array(Str(160)).max(3).nullable().default(null).describe('Laws or local rules the player learned in this exchange ("no blades inside the walls"); else null'),
  reports: z
    .array(z.object({ culprit: Str(80), offense: Str(60) }))
    .max(2)
    .nullable()
    .default(null)
    .describe('Crimes by others that the player reported to the watch or pressed charges for; else null'),
};

export const LAW_INSTRUCTIONS = [
  '- crimes: only what the player did; the engine decides who saw it and whether anyone tells. arrest/trial/escaped only when the scene shows them.',
];

const DEFENSES = ['none', 'weak', 'fair', 'strong'] as const;

function lawAfter(world: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const out: Patch[] = [];
  const realm = realmOf(world);
  const j = realm ? world.law.jurisdictions[realm] : undefined;
  const at = world.clock.seconds;
  let view = world as World;
  for (const c of (raw.crimes as { offense: string; victim: string | null; what: string; hidden: boolean; goods: string[]; marked: boolean; evidence: string[] }[] | null) ?? []) {
    const offense = resolveOffense(c.offense) ?? resolveOffense(c.what);
    if (!offense) {
      notes.push(`Unknown crime "${c.offense}"`);
      continue;
    }
    const victim = c.victim ? findNpc(view, c.victim) : undefined;
    const ps = crimePatches(view, { offense, victim: { npcId: victim?.id ?? null, name: victim?.name ?? c.victim ?? '' }, what: c.what || c.offense, hidden: c.hidden, evidence: c.evidence.map((e) => e.slice(0, 40)), goods: c.goods });
    out.push(...ps);
    view = { ...view, law: { ...view.law, seq: view.law.seq + 1 } } as World;
    for (const g of c.goods) {
      const item = findItem(world, g, (i) => isCarried(world, i));
      if (item) out.push({ type: 'law.stolen', payload: { itemId: item.id, record: { owner: { npcId: victim?.id ?? null, name: victim?.name ?? c.victim ?? '' }, at, jurisdiction: realm, marked: c.marked } } });
    }
  }
  const arrest = String(raw.arrest ?? '').trim().toLowerCase();
  if (arrest && j) {
    if (/arrest|surrender|taken|caught|seized|captured/.test(arrest)) out.push(...arrestPatches(world, j.id, at));
    else {
      out.push({ type: 'law.arrest.clear', payload: {} });
      if (/fled|flee|ran|escape/.test(arrest)) {
        out.push({ type: 'law.heat', payload: { jurisdiction: j.id, heat: Math.min(100, j.heat + 15) } });
        out.push({ type: 'law.crime', payload: { offense: 'resisting', jurisdiction: j.id, placeId: world.player.placeId, culprit: 'player', victim: { npcId: null, name: 'the watch' }, what: 'fled from the watch', witnesses: [], evidence: ['seen by the watch'], state: 'reported' } });
      } else if (/fought|fight|attack/.test(arrest)) {
        out.push({ type: 'law.heat', payload: { jurisdiction: j.id, heat: Math.min(100, j.heat + 25) } });
        out.push({ type: 'law.crime', payload: { offense: 'assault', jurisdiction: j.id, placeId: world.player.placeId, culprit: 'player', victim: { npcId: null, name: 'the watch' }, what: 'fought the watch', witnesses: [], evidence: ['wounded watchmen'], state: 'reported' } });
      } else if (/brib/.test(arrest)) out.push({ type: 'law.heat', payload: { jurisdiction: j.id, heat: Math.max(0, j.heat - 10) } });
      else out.push({ type: 'law.heat', payload: { jurisdiction: j.id, heat: Math.max(0, j.heat - 5) } });
    }
  }
  const cu = world.law.custody;
  const trial = raw.trial as { defense: string; confessed: boolean; bribe: number } | null | undefined;
  if (trial && cu && (cu.stage === 'trial' || cu.stage === 'held')) {
    const defense = (DEFENSES as readonly string[]).includes(trial.defense.trim().toLowerCase()) ? (trial.defense.trim().toLowerCase() as Defense['defense']) : 'weak';
    out.push(...judge(world, cu, { defense, confessed: trial.confessed, bribe: Math.max(0, trial.bribe || 0) }, at, true));
  }
  if (raw.escaped === true && cu) {
    const jj = world.law.jurisdictions[cu.jurisdiction];
    out.push({ type: 'law.custody', payload: { custody: null } });
    if (jj) {
      out.push({ type: 'law.crime', payload: { offense: 'escape', jurisdiction: jj.id, placeId: world.player.placeId, culprit: 'player', victim: { npcId: null, name: jj.name }, what: 'escaped from custody', witnesses: [], evidence: ['an empty cell'], state: 'reported' } });
      out.push({ type: 'law.heat', payload: { jurisdiction: jj.id, heat: Math.min(100, jj.heat + 30) } });
    }
  } else if (raw.escaped === true && (world.law.status.kind === 'slave' || world.law.status.kind === 'convict' || world.law.status.kind === 'bonded')) {
    const st = world.law.status;
    out.push({ type: 'law.status', payload: { status: { kind: 'outlaw', owner: null, since: at, until: null, jurisdiction: st.jurisdiction, why: `escaped (${st.kind})` }, set: true } });
    if (st.jurisdiction && world.law.jurisdictions[st.jurisdiction]) out.push({ type: 'law.crime', payload: { offense: 'escape', jurisdiction: st.jurisdiction, placeId: world.player.placeId, culprit: 'player', victim: { npcId: st.owner?.npcId ?? null, name: st.owner?.name ?? '' }, what: `escaped from being a ${st.kind}`, witnesses: [], evidence: ['gone missing'], state: 'reported' } });
  }
  for (const l of (raw.lawLearned as string[] | null) ?? []) {
    if (!j) break;
    const off = resolveOffense(l);
    out.push({ type: 'law.learn', payload: off && LAW.offenses[off]?.local ? { jurisdiction: j.id, offense: off } : { jurisdiction: j.id, quirk: l } });
  }
  for (const r of (raw.reports as { culprit: string; offense: string }[] | null) ?? []) {
    const npc = findNpc(world, r.culprit);
    const off = resolveOffense(r.offense);
    if (!npc || !off || !j) continue;
    const sev = severityOf(off);
    out.push({ type: 'law.crime', payload: { offense: off, jurisdiction: j.id, placeId: world.player.placeId, culprit: npc.id, victim: { npcId: null, name: 'the player' }, what: `${npc.name}: ${LAW.offenses[off]!.name}, reported by the player`, witnesses: [], evidence: ['the player\'s word'], state: 'reported' } });
    if (sev >= 2) out.push({ type: 'law.notice', payload: { id: null, jurisdiction: j.id, culprit: npc.id, crimes: [], description: npc.description.slice(0, 300) || npc.name, bounty: sev * sev * 3, origin: originOf(world, world.player.placeId) } });
  }
  return out;
}

export function statusWords(world: Readonly<World>): string {
  const s = world.law.status;
  const owner = s.owner?.name ? ` (${s.owner.npcId ? world.npcs[s.owner.npcId]?.name ?? s.owner.name : s.owner.name})` : '';
  const term = s.until ? `, until ${Math.max(0, Math.round((s.until - world.clock.seconds) / (365.25 * DAY) * 10) / 10)} more years pass` : s.kind === 'slave' ? ', for life' : '';
  const word: Record<string, string> = { free: 'free', citizen: 'a free citizen', noble: 'of noble rank', clergy: 'of the clergy', foreigner: 'a free foreigner', serf: 'a serf bound to the land', bonded: 'in debt bondage', convict: 'a convict', slave: 'a slave', outlaw: 'an outlaw' };
  return `${word[s.kind] ?? s.kind}${owner}${term}`;
}

/** Crime and law (W3). */
export const lawModule: TrackerModule = {
  id: 'law',
  label: 'Crime and law',
  fields: [
    { id: 'law.status', label: 'Legal status and custody', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'law.watch', label: 'Who is looking for you (hidden until you know)', owner: 'engine', visibility: 'hidden', allowed: ['hidden'] },
  ],
  patches: LAW_PATCHES,
  tickers: [
    { id: 'law.hour', lod: 'region', run: (w, at) => lawHourly(w, at) },
    { id: 'law.day', lod: 'world', run: (w, at) => lawDaily(w, at) },
  ],
  delta: { shape: LawDeltaShape, instructions: LAW_INSTRUCTIONS, after: (w, d, _ctx, notes) => lawAfter(w, d, notes) },
  settle: (w) => ensureLaw(w),
  prompt(world) {
    const lines: string[] = [];
    const who = playerRef(world);
    const realm = realmOf(world);
    const j = realm ? world.law.jurisdictions[realm] : undefined;
    const law = world.law;
    if (law.status.kind !== 'free' && law.status.kind !== 'citizen') lines.push(`${who} is ${statusWords(world)}.`);
    if (j) {
      const code = codeOf(j);
      const known = [...code.illegal.filter((o) => j.known.includes(o)), ...j.quirks];
      lines.push(`Law here (${j.name}): ${code.name}; the accused are ${LAW.justiceWords[code.justice]}.${known.length > 0 ? ` ${who} knows: ${known.map((k) => LAW.offenses[k]?.name ?? k).join('; ')} are forbidden here.` : ''}`);
      const unknown = code.illegal.filter((o) => !j.known.includes(o));
      if (unknown.length > 0) lines.push(`[Hidden: also forbidden here, which ${who} has not learned: ${unknown.map((o) => LAW.offenses[o]?.name ?? o).join(', ')}.]`);
      const wanted = Object.values(law.notices).find((n) => n.active && n.culprit === 'player' && n.jurisdiction === j.id);
      if (wanted) {
        const arrived = newsReached(world, wanted.origin, wanted.postedAt);
        lines.push(`[Hidden: ${who} is wanted in ${j.name}${arrived ? ', and the notice has reached this place' : ', but the notice has not reached this place yet'}: "${wanted.description}". The watch is ${j.heat > 60 ? 'hunting hard' : j.heat > 25 ? 'on the lookout' : 'only half looking'}.]`);
      }
    }
    if (law.arrest) lines.push(`Now: ${law.arrest.text}`);
    const cu = law.custody;
    if (cu) {
      const cj = law.jurisdictions[cu.jurisdiction];
      const charges = cu.crimes.map((id) => law.crimes[id]).filter(Boolean).map((c) => LAW.offenses[c!.offense]?.name ?? c!.offense);
      const days = Math.max(0, (cu.until - world.clock.seconds) / DAY);
      if (cu.stage === 'held') lines.push(`${who} is held by ${cj?.name ?? 'the law'}${charges.length ? ` on charges of ${charges.join(', ')}` : ''}; the trial comes in about ${days < 1 ? `${Math.round(days * 24)} hours` : `${Math.round(days)} days`}.`);
      else if (cu.stage === 'trial') {
        const witnesses = cu.crimes.flatMap((id) => law.crimes[id]?.witnesses.filter((w) => w.reports) ?? []);
        lines.push(`The trial of ${who} is in session${charges.length ? ` for ${charges.join(', ')}` : ''}. Witnesses for the charge: ${witnesses.length > 0 ? witnesses.map((w) => `${world.npcs[w.npcId]?.name ?? 'someone'} ("${w.account}")`).join('; ') : 'none'}.`);
      } else if (cu.stage === 'prison') lines.push(`${who} is serving a sentence for ${days < 1 ? `${Math.round(days * 24)} more hours` : `${Math.round(days)} more days`}.`);
      else lines.push(`${who} is condemned to die in ${Math.max(0, Math.round(days * 10) / 10)} days. Only escape or rescue can stop it.`);
    }
    return lines;
  },
  hudWords(world) {
    const out: { word: string; urgency: number }[] = [];
    const cu = world.law.custody;
    if (cu) out.push({ word: cu.stage === 'execution' ? 'Condemned' : cu.stage === 'prison' ? 'Imprisoned' : 'In custody', urgency: cu.stage === 'execution' ? 95 : 70 });
    else if (world.law.arrest) out.push({ word: 'The watch!', urgency: 85 });
    else if (Object.values(world.law.notices).some((n) => n.active && n.seen && n.culprit === 'player')) out.push({ word: 'Wanted', urgency: 60 });
    return out;
  },
};
