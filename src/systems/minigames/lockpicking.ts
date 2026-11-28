import type { Patch } from '../../core/patch';
import type { RandomSource } from '../../core/rng';
import type { World } from '../../core/world';
import { currentAttributes, activeConditions } from '../body/profile';
import { skillTier } from '../body/skills';
import type { Difficulty } from '../body/skills';
import { isCarried, restraints, worn } from '../inventory/rules';
import type { Item } from '../inventory/schema';
import { slug } from '../tracker/delta';
import { normalCdf } from '../mechanics/grades';
import type { MiniGame, MiniGameInput, MiniGameResult, Stakes } from './framework';

/**
 * Lockpicking, the template of the tension core (agreed design): a lock has a quality tier, 1 to 6 pins, a condition
 * and maybe a trap; picks have durability and take stress when forced outside the sweet spot. The sweet spot's width
 * comes from skill and Dexterity, tremor from cold, fear, fatigue, drink and hurt hands; darkness leaves only touch and
 * sound. The phone screen (thumb arc and tension button) drives `pinChance` live; auto-resolve plays it by skill.
 */

export const LOCK_TIERS = ['crude', 'simple', 'good', 'fine', 'masterwork', 'warded'] as const;

export interface Lock {
  key: string;
  name: string;
  /** 0 crude .. 5 warded. */
  tier: number;
  pins: number;
  /** 0 smooth .. 1 rusted stiff. */
  rust: number;
  trap: boolean;
  /** The restraint item it belongs to, when the player works on their own cuffs. */
  restraintId: string | null;
}

export interface Pick {
  item: Item | null;
  /** What the tool is, in words. */
  name: string;
  /** Stress it takes before it snaps. */
  durability: number;
  /** Clumsy tools are louder and narrow the spot. */
  clumsy: number;
}

export interface LockParams {
  lock: Lock;
  pick: Pick | null;
  /** Sweet-spot width, 0..1 of the arc. */
  width: number;
  /** 0 steady .. 1 shaking. */
  tremor: number;
  dark: boolean;
  remembered: boolean;
  /** Hands bound: behind = only your own cuffs, and only at Expert or better. */
  bound: 'free' | 'front' | 'behind';
  tier: number;
}

const TIER_OF: Record<Difficulty, number> = { trivial: 0, easy: 1, normal: 2, hard: 3, extreme: 4 };

function bestPick(world: Readonly<World>): Pick | null {
  const mine = Object.values(world.items).filter((i) => isCarried(world, i) && !i.state.broken);
  const picks = mine.find((i) => i.tags.includes('lockpick') && (i.uses ?? 1) > 0);
  if (picks) return { item: picks, name: picks.name, durability: 1 + (picks.gear?.quality ?? 0) * 0.15, clumsy: 0 };
  const pin = mine.find((i) => i.tags.includes('hairpin'));
  if (pin) return { item: pin, name: pin.name, durability: 0.4, clumsy: 0.25 };
  const blade = mine.find((i) => i.template === 'knife' || i.template === 'dagger');
  if (blade) return { item: blade, name: `the tip of ${blade.name}`, durability: 0.7, clumsy: 0.45 };
  return null;
}

/** Tremor from the body: cold, fear and stress, fatigue, drink, wounded hands. */
export function tremorOf(world: Readonly<World>): { value: number; why: string[] } {
  const b = world.body;
  const why: string[] = [];
  let t = 0.05;
  if (b.needs.coreC < 36) {
    t += (36 - b.needs.coreC) * 0.12;
    why.push('cold hands');
  }
  if (b.needs.stress > 40) {
    t += (b.needs.stress - 40) / 200;
    why.push('nerves');
  }
  if (b.needs.fatigue > 50) {
    t += (b.needs.fatigue - 50) / 250;
    why.push('tired hands');
  }
  if (activeConditions(b, world.clock.seconds).some((c) => /drunk|tipsy|intoxicated/i.test(c.name))) {
    t += 0.18;
    why.push('drink');
  }
  const hands = b.wounds.filter((w) => /hand|arm|wrist|finger/.test(w.part) && w.healed < 0.8).length;
  if (hands > 0) {
    t += hands * 0.08;
    why.push('a hurt hand');
  }
  return { value: Math.min(0.9, t), why };
}

export function lockParams(world: Readonly<World>, input: MiniGameInput): LockParams {
  const d = input.details ?? {};
  const own = worn(world).find((i) => i.restraint?.locked && (input.target.toLowerCase().includes(i.name.toLowerCase()) || /cuff|manacle|shackle|collar|irons|chain/.test(input.target.toLowerCase())));
  const tier = Math.max(0, Math.min(5, Math.round(Number(d.tier ?? (own ? Math.min(4, own.restraint!.escape / 2) : TIER_OF[input.difficulty ?? 'normal'])))));
  const key = `${world.player.placeId ?? 'nowhere'}|${slug(input.target || 'lock')}`;
  const memory = world.mechanics.locks[key];
  const lock: Lock = {
    key,
    name: input.target || 'a lock',
    tier: memory?.tier ?? tier,
    pins: memory?.pins ?? Math.max(1, Math.min(6, Number(d.pins ?? tier + 1))),
    rust: Math.max(0, Math.min(1, Number(d.rust ?? 0))),
    trap: Boolean(d.trap),
    restraintId: own?.id ?? null,
  };
  const skill = skillTier(world.body, 'lockpicking');
  const dex = currentAttributes(world.body, world.clock.seconds).dexterity.value;
  const pick = bestPick(world);
  const tremor = tremorOf(world).value;
  const dark = Boolean(input.dark) || restraints(world).blind;
  let width = 0.1 + skill * 0.035 + (dex / 10 - 1) * 0.06 - lock.tier * 0.022 - lock.rust * 0.04 - (pick?.clumsy ?? 0) * 0.08;
  if (dark) width *= skill >= 4 ? 0.85 : 0.6;
  if (memory?.remembered) width *= 1.6;
  const r = restraints(world).wrists;
  if (r === 'front') width *= 0.75;
  return { lock, pick, width: Math.max(0.02, Math.min(0.45, width)), tremor, dark, remembered: Boolean(memory?.remembered), bound: r, tier: skill };
}

/** Chance one try sets the current pin: the spot's width against the shake. The screen uses the same number. */
export function pinChance(p: LockParams): number {
  return Math.max(0.02, Math.min(0.9, p.width * 3.2 * (1 - p.tremor * 0.75)));
}

function stakes(_w: Readonly<World>, p: LockParams): Stakes {
  const per = pinChance(p);
  // Expected tries per pin is 1/per; the attempt fails after 8 tries a pin on average.
  const chance = normalCdf((per * 8 - 1.5) * 1.2) ** Math.max(1, p.lock.pins / 2);
  const risk = [p.pick?.durability && p.pick.durability < 0.6 ? `${p.pick.name} may snap` : 'a pick may snap', 'noise someone may hear'];
  if (p.lock.trap) risk.push('a trap');
  return { risk, gain: [`${p.lock.name} opens`], seconds: [p.lock.pins * 6, p.lock.pins * 40], chance: Math.max(0.01, Math.min(0.99, chance)) };
}

function requirements(world: Readonly<World>, p: LockParams): string | null {
  const s = world.body.status;
  if (s !== 'awake') return `You are ${s}`;
  if (!p.pick) return 'You have nothing to pick it with (no picks, pin or knife)';
  if (p.bound === 'behind') {
    if (!p.lock.restraintId) return 'Your hands are bound behind your back';
    if (p.tier < 5) return 'Picking your own cuffs behind your back takes an expert';
  }
  return null;
}

/** Play the pins out: each try may set the pin, or stress the pick and make noise. */
export function autoResolve(world: Readonly<World>, p: LockParams, rng: RandomSource): MiniGameResult {
  const per = pinChance(p);
  let set = 0;
  let tries = 0;
  let noise = 0;
  let stress = 0;
  let snapped = false;
  let jammed = false;
  let trapped = false;
  const limit = p.lock.pins * 8;
  const loud = 1 + (p.pick?.clumsy ?? 0) * 2;
  while (set < p.lock.pins && tries < limit) {
    tries++;
    if (rng.next() < per) {
      set++;
      continue;
    }
    noise += loud * (p.dark ? 1.2 : 1);
    stress += 0.06 + p.tremor * 0.12 + p.lock.rust * 0.05;
    if (p.lock.trap && rng.next() < 0.04 + p.tremor * 0.08) {
      trapped = true;
      break;
    }
    if (p.pick && stress > p.pick.durability) {
      snapped = true;
      if (rng.next() < 0.3) jammed = true;
      break;
    }
  }
  const seconds = tries * (p.dark ? 9 : 6) * (p.bound === 'behind' ? 2 : p.bound === 'front' ? 1.4 : 1);
  const opened = set >= p.lock.pins;
  const patches: Patch[] = [];
  const facts: string[] = [];
  let grade: MiniGameResult['grade'];
  if (trapped) {
    grade = 'disaster';
    facts.push(`A trap in ${p.lock.name} goes off.`);
  } else if (jammed) {
    grade = 'disaster';
    facts.push(`${p.pick!.name} snaps off inside ${p.lock.name} and jams it; it will not open now without a key or force.`);
  } else if (!opened) {
    grade = 'failure';
    facts.push(snapped ? `${p.pick!.name} snaps and ${p.lock.name} stays shut.` : `${p.lock.name} will not give.`);
  } else if (snapped || noise > p.lock.pins * 2.5) {
    grade = 'partial';
    facts.push(`${p.lock.name} opens, but ${snapped ? `${p.pick!.name} snaps doing it` : 'it takes a lot of loud scraping and leaves scratches'}.`);
  } else if (tries <= p.lock.pins * 1.4 && noise <= 2) {
    grade = 'triumph';
    facts.push(`${p.lock.name} clicks open quickly and silently; you will know this lock next time.`);
  } else {
    grade = 'success';
    facts.push(`${p.lock.name} opens.`);
  }
  if (noise > 4) facts.push('The scraping was loud enough that someone nearby could have heard.');
  if (snapped && p.pick?.item) {
    const it = p.pick.item;
    if (it.tags.includes('lockpick')) patches.push({ type: 'item.use', payload: { id: it.id, uses: 1 } });
    else if (it.tags.includes('hairpin')) patches.push({ type: 'item.remove', payload: { id: it.id } });
    else if (it.gear) patches.push({ type: 'item.update', payload: { id: it.id, changes: { gear: { ...it.gear, damage: Math.min(1, it.gear.damage + 0.3), edge: Math.max(0, it.gear.edge - 0.3) } } } });
  }
  patches.push({ type: 'mechanics.lock', payload: { key: p.lock.key, name: p.lock.name.slice(0, 300), tier: p.lock.tier, pins: p.lock.pins, opened, remembered: grade === 'triumph', scratched: grade === 'partial' && !snapped } });
  if (opened && p.lock.restraintId) {
    const r = world.items[p.lock.restraintId];
    if (r?.restraint) patches.push({ type: 'item.update', payload: { id: r.id, changes: { restraint: { ...r.restraint, locked: false } } } });
  }
  return { grade, seconds, facts, patches };
}

export const lockpicking: MiniGame<LockParams> = {
  id: 'lockpicking',
  name: 'Lockpicking',
  core: 'tension',
  skill: 'lockpicking',
  playedBy: 'both',
  mode: 'touch',
  triggers: ['pick the lock', 'pick a lock', 'picks the lock', 'lockpick', 'lock pick', 'pick lock', 'unlock'],
  skins: ['trap disarming', 'safe cracking'],
  params: lockParams,
  requirements,
  stakes,
  autoResolve,
};
