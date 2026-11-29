import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { currentAttributes } from '../body/profile';
import { skillTier } from '../body/skills';
import { stowLocation } from '../inventory/actions';
import { itemId, makeItem } from '../inventory/make';
import { ITEM_TEMPLATES } from '../inventory/packs';
import { held, restraints } from '../inventory/rules';
import type { Item } from '../inventory/schema';
import type { Grade } from '../mechanics/grades';
import { gradeFromMargin, normalCdf, normalRoll } from '../mechanics/grades';
import { rating } from '../mechanics/resolve';
import type { MiniGame, MiniGameInput, MiniGameResult, Stakes } from '../minigames/framework';
import { PLAYER } from '../people/schema';
import { exposure, hearingClarity, playSneak, sneakChance, suspicionPatch, theftCrime, watchers } from './engine';

/**
 * The attention-vs-NPC family (agreed): sneaking, pickpocketing (the victim's real inventory sets the difficulty;
 * failure is graded: caught on the spot, or noticed later and maybe remembered by face), eavesdropping (the narrator
 * writes the whole talk, the engine says how much of it reaches the listener) and sleight of hand (plant, swap, palm,
 * poison; shared with gambling cheats).
 */

const HOUR = 3600;
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : d);

function npcNamed(world: Readonly<World>, name: string): string | null {
  const n = name.trim().toLowerCase();
  const pool = world.scene.present.map((id) => world.npcs[id]).filter((x): x is NonNullable<typeof x> => Boolean(x));
  if (!n) return pool[0]?.id ?? null;
  return (pool.find((x) => x.name.toLowerCase() === n || x.knownAs.toLowerCase() === n) ?? pool.find((x) => n.includes(x.name.toLowerCase()) || x.name.toLowerCase().includes(n) || (x.knownAs && n.includes(x.knownAs.toLowerCase()))))?.id ?? null;
}

/* ---------- sneaking ---------- */

interface SneakParams {
  distanceM: number;
  cover: number;
  pace: 'creep' | 'walk' | 'run';
  target: string;
}

export const sneaking: MiniGame<SneakParams> = {
  id: 'sneaking',
  name: 'Sneaking',
  core: 'attention',
  skill: 'stealth',
  playedBy: 'both',
  mode: 'turn',
  triggers: ['sneak', 'creep past', 'slip past', 'stay hidden', 'hide from', 'tiptoe', 'unseen', 'unnoticed'],
  skins: ['shadowing someone', 'slipping past a guard'],
  params: (_w, input) => {
    const d = input.details ?? {};
    const pace = str(d.pace) === 'run' ? 'run' : str(d.pace) === 'walk' ? 'walk' : 'creep';
    return { distanceM: Math.max(2, Math.min(200, num(d.distanceM, 20))), cover: Math.max(0, Math.min(1, num(d.cover, 0.4))), pace, target: input.target };
  },
  requirements: (w) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : restraints(w).ankles ? 'Your ankles are bound' : null),
  stakes: (w, p): Stakes => ({ risk: ['being seen', 'raising the alarm'], gain: [`reaching ${p.target || 'your goal'} unseen`], seconds: [p.distanceM, p.distanceM * 8], chance: sneakChance(w, p.distanceM, p.cover) }),
  autoResolve: (w, p, rng): MiniGameResult => {
    const r = playSneak(w, p, rng);
    return { grade: r.grade, seconds: r.seconds, facts: r.facts, patches: r.patches };
  },
};

/* ---------- pickpocketing ---------- */

interface PocketParams {
  npcId: string | null;
  name: string;
  item: Item | null;
  wanted: string;
  /** Size and weight of what is lifted: 0 a ring .. 1 a heavy purse on a belt. */
  bulk: number;
  crowd: number;
}

function pocketParams(world: Readonly<World>, input: MiniGameInput): PocketParams {
  const d = input.details ?? {};
  const npcId = npcNamed(world, str(d.npc, str(d.victim, input.target)));
  const wanted = str(d.item, /purse|coin|money/.test(input.target.toLowerCase()) ? 'purse' : input.target).toLowerCase();
  const theirs = npcId ? Object.values(world.items).filter((i) => i.loc.at === 'npc' && i.loc.npcId === npcId) : [];
  const item = theirs.find((i) => wanted && (i.name.toLowerCase().includes(wanted) || wanted.includes(i.name.toLowerCase()))) ?? (wanted ? null : theirs.find((i) => i.kind === 'valuable') ?? null);
  const bulk = item ? Math.min(1, item.weightKg / 1.5 + (item.size[0] * item.size[1]) / 12) : /purse|pouch/.test(wanted) ? 0.4 : /ring|coin|key|note|letter/.test(wanted) ? 0.1 : 0.3;
  return { npcId, name: npcId ? world.npcs[npcId]!.name : 'them', item, wanted: wanted || 'something', bulk, crowd: Math.max(0, world.scene.present.length - 1) };
}

function pocketValue(world: Readonly<World>, p: PocketParams): number {
  const { value } = rating(world, 'pickpocket', 'dexterity');
  const sus = p.npcId ? (world.stealth.suspicion[p.npcId]?.level ?? 0) : 0;
  const guard = p.npcId ? /guard|watch|thief|soldier/.test(`${world.npcs[p.npcId]?.description ?? ''}`.toLowerCase()) : false;
  return value - p.bulk * 1.3 - sus / 50 - (guard ? 0.7 : 0) + Math.min(0.6, p.crowd * 0.15);
}

export const pickpocketing: MiniGame<PocketParams> = {
  id: 'pickpocketing',
  name: 'Pickpocketing',
  core: 'attention',
  skill: 'pickpocket',
  playedBy: 'both',
  mode: 'touch',
  triggers: ['pickpocket', 'pick his pocket', 'pick her pocket', 'pick their pocket', 'lift his purse', 'lift her purse', 'cut purse', 'cutpurse', 'steal from his belt', 'steal from her belt', 'filch', 'swipe the'],
  params: pocketParams,
  requirements: (w, p) => {
    if (w.body.status !== 'awake') return `You are ${w.body.status}`;
    if (restraints(w).wrists !== 'free') return 'Your hands are bound';
    if (!p.npcId) return 'There is no one here to rob';
    return null;
  },
  stakes: (w, p): Stakes => ({ risk: [`${p.name} catching your hand`, 'being remembered later', 'the watch'], gain: [`${p.item?.name ?? p.wanted}`], seconds: [3, 20], chance: Math.max(0.02, Math.min(0.98, normalCdf(pocketValue(w, p) + 0.35))) }),
  autoResolve: (world, p, rng): MiniGameResult => {
    const margin = normalRoll(() => rng.next()) + pocketValue(world, p);
    const grade: Grade = gradeFromMargin(margin);
    const patches: Patch[] = [];
    const facts: string[] = [];
    const victim = { npcId: p.npcId, name: p.name };
    const take = () => {
      let it = p.item;
      if (!it) {
        const tpl = Object.entries(ITEM_TEMPLATES).find(([id, t]) => p.wanted.includes(id) || t.name === p.wanted || (t.aliases ?? []).some((a) => p.wanted.includes(a)))?.[0] ?? null;
        it = makeItem(world, itemId(world, p.wanted), tpl ?? (/purse|pouch/.test(p.wanted) ? 'belt-pouch' : null), { at: 'npc', npcId: p.npcId! }, { name: p.wanted.slice(0, 80) });
        patches.push({ type: 'item.add', payload: it });
      }
      patches.push({ type: 'item.move', payload: { id: it.id, loc: stowLocation(world, it) } });
      return it;
    };
    if (grade === 'disaster') {
      facts.push(`${p.name} catches their hand in the act.`);
      patches.push(suspicionPatch(world, p.npcId!, 100, 'caught a thief at their purse'), ...theftCrime(world, victim, `tried to pick the pocket of ${p.name}`, false));
      patches.push({ type: 'people.bond', payload: { from: p.npcId!, to: PLAYER, changes: { trust: -30, affection: -15 }, why: 'caught them picking a pocket', cause: null } });
    } else if (grade === 'failure') {
      facts.push(`They fumble and pull back with nothing; ${p.name} feels a brush and looks round.`);
      patches.push(suspicionPatch(world, p.npcId!, (world.stealth.suspicion[p.npcId!]?.level ?? 0) + 45, 'felt a hand at their belt'));
    } else {
      const it = take();
      if (grade === 'partial') {
        const later = Math.round((0.5 + stableRoll(world.id, 'later', world.clock.seconds, p.npcId!) * 5) * HOUR);
        let face: boolean;
        try {
          face = exposure(world).sight * 0.6 > stableRoll(world.id, 'face', world.clock.seconds, p.npcId!);
        } catch {
          face = false;
        }
        patches.push({ type: 'stealth.later', payload: { npcId: p.npcId!, at: world.clock.seconds + later, done: world.clock.seconds, what: `${it.name} was taken from them`, face, placeId: world.player.placeId } });
        facts.push(`They get ${it.name}, but clumsily: ${p.name} will notice it is gone before long${face ? ', and may remember a face' : ''}.`);
      } else facts.push(`They lift ${it.name} without ${p.name} feeling a thing${grade === 'triumph' ? ', smooth as silk' : ''}.`);
      patches.push(...theftCrime(world, victim, `picked the pocket of ${p.name} (${it.name})`, true));
      patches.push({ type: 'law.stolen', payload: { itemId: it.id, record: { owner: victim, at: world.clock.seconds, jurisdiction: null, marked: false } } });
    }
    return { grade, seconds: grade === 'triumph' ? 3 : 8, facts, patches };
  },
};

/* ---------- eavesdropping ---------- */

interface EarParams {
  distanceM: number;
  noise: number;
  wall: boolean;
  seesLips: boolean;
  who: string;
}

export const eavesdropping: MiniGame<EarParams> = {
  id: 'eavesdropping',
  name: 'Eavesdropping',
  core: 'attention',
  skill: 'stealth',
  playedBy: 'character',
  mode: 'llm',
  triggers: ['eavesdrop', 'listen in', 'overhear', 'listen at the door', 'listen through the wall', 'listen to their conversation'],
  skins: ['lip reading'],
  params: (_w, input) => {
    const d = input.details ?? {};
    return { distanceM: Math.max(0.5, Math.min(40, num(d.distanceM, 5))), noise: Math.max(0, Math.min(2, num(d.noise, 0.5))), wall: d.wall === true || /door|wall/.test(input.target.toLowerCase()), seesLips: d.seesLips === true, who: input.target || 'them' };
  },
  requirements: (w) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : null),
  stakes: (w, p): Stakes => ({ risk: ['being caught listening'], gain: ['what they say'], seconds: [60, 600], chance: hearingClarity(w, p) }),
  autoResolve: (world, p, rng): MiniGameResult => {
    const clarity = hearingClarity(world, p);
    const caught = rng.next() < Math.max(0, 0.15 - skillTier(world.body, 'stealth') * 0.025) * (p.distanceM < 3 ? 2 : 1);
    const grade: Grade = caught ? 'disaster' : clarity >= 0.85 ? 'triumph' : clarity >= 0.6 ? 'success' : clarity >= 0.3 ? 'partial' : 'failure';
    const pct = Math.round(clarity * 100);
    const facts = [
      `ENGINE (eavesdropping on ${p.who}): about ${pct}% of the words reach them. Write the talk in full as it is said, but show only the words that reach them and replace the missed ones with "…"${p.seesLips && clarity > 0.5 ? '; what they miss by ear they read from lips' : ''}.`,
    ];
    if (caught) facts.push('Someone notices them listening.');
    const patches: Patch[] = caught ? watchers(world).slice(0, 1).map((w) => suspicionPatch(world, w.id, 70, 'caught someone listening')) : [];
    return { grade, seconds: 300, facts, patches };
  },
};

/* ---------- sleight of hand ---------- */

interface SleightParams {
  action: 'palm' | 'plant' | 'swap' | 'poison';
  what: string;
  item: Item | null;
}

export const sleightOfHand: MiniGame<SleightParams> = {
  id: 'sleight-of-hand',
  name: 'Sleight of hand',
  core: 'attention',
  skill: 'pickpocket',
  playedBy: 'both',
  mode: 'touch',
  triggers: ['palm the', 'plant the', 'slip it into', 'swap the', 'switch the', 'poison the drink', 'poison his cup', 'poison her cup', 'slip something into', 'sleight of hand', 'hide it up my sleeve', 'cheat at cards'],
  skins: ['card cheating'],
  params: (w, input) => {
    const t = `${str(input.details?.action)} ${input.target}`.toLowerCase();
    const action = /poison/.test(t) ? 'poison' : /plant|slip .* into/.test(t) ? 'plant' : /swap|switch/.test(t) ? 'swap' : 'palm';
    const item = held(w).find((i) => t.includes(i.name.toLowerCase())) ?? held(w)[0] ?? null;
    return { action, what: input.target || 'it', item };
  },
  requirements: (w) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : restraints(w).wrists !== 'free' ? 'Your hands are bound' : null),
  stakes: (w): Stakes => {
    const best = Math.max(0, ...watchers(w).map((x) => x.sharp + x.suspicion / 50));
    const { value } = rating(w, 'pickpocket', 'dexterity');
    return { risk: ['being seen doing it'], gain: ['nobody noticing'], seconds: [2, 15], chance: Math.max(0.02, Math.min(0.98, normalCdf(value - best * 0.6 + 0.35))) };
  },
  autoResolve: (world, p, rng): MiniGameResult => {
    const ws = watchers(world);
    const best = Math.max(0, ...ws.map((x) => x.sharp + x.suspicion / 50));
    const { value } = rating(world, 'pickpocket', 'dexterity');
    const dex = currentAttributes(world.body, world.clock.seconds).dexterity.value;
    const grade = gradeFromMargin(normalRoll(() => rng.next()) + value - best * 0.6 + (dex - 10) * 0.03 - (p.action === 'poison' ? 0.3 : 0));
    const verb = { palm: 'palm', plant: 'plant', swap: 'swap', poison: 'poison' }[p.action];
    const facts: string[] = [];
    const patches: Patch[] = [];
    if (grade === 'disaster') {
      const w = ws.sort((a, b) => b.sharp - a.sharp)[0];
      facts.push(`They try to ${verb} ${p.what} and ${w ? `${w.name} sees it plainly` : 'botch it in plain view'}.`);
      if (w) patches.push(suspicionPatch(world, w.id, 100, `saw them ${verb} something`));
    } else if (grade === 'failure') facts.push(`They cannot find the moment to ${verb} ${p.what} unseen and hold back.`);
    else if (grade === 'partial') {
      facts.push(`They ${verb} ${p.what}, but not cleanly; someone may have half-seen something.`);
      const w = ws[0];
      if (w) patches.push(suspicionPatch(world, w.id, w.suspicion + 30, 'half-saw a quick movement'));
    } else facts.push(`They ${verb} ${p.what} without anyone seeing${grade === 'triumph' ? ', perfectly' : ''}.`);
    return { grade, seconds: 6, facts, patches };
  },
};

export const STEALTH_GAMES = [sneaking, pickpocketing, eavesdropping, sleightOfHand];
