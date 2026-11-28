import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import type { Item } from '../inventory/schema';
import { access, isReachable, restraints } from '../inventory/rules';
import { WOUNDS } from './packs';
import { currentAttributes, isLimb } from './profile';
import type { Treatment, Wound } from './schema';
import { skillTier } from './skills';
import { woundWords } from './views';

/**
 * Treatment menus: each option is backed by skill, needs real supplies within reach and free hands, takes
 * time, and its quality comes from Medicine, Dexterity and a stable roll. No mini game.
 */

export type TreatAction = Treatment | 'amputate';

export interface TreatOption {
  action: TreatAction;
  label: string;
  minutes: number;
  /** Why it cannot be done now, or null. */
  blocked: string | null;
  /** Supplies it would use. */
  uses: Item[];
  /** Medicine-backed: quality grows with skill. */
  fine: boolean;
}

function supply(world: Readonly<World>, tags: string[], exclude: string[] = []): Item | undefined {
  const usable = Object.values(world.items).filter((i) => isReachable(world, i) && !exclude.includes(i.id) && (i.uses === null || i.uses > 0));
  for (const t of tags) {
    const hit = usable.find((i) => i.tags.includes(t) && i.loc.at !== 'worn');
    if (hit) return hit;
  }
  return undefined;
}

export function treatOptions(world: Readonly<World>, wound: Wound): TreatOption[] {
  const type = WOUNDS.types[wound.type]!;
  const a = access(world);
  const hands = a.treat;
  const fineHands = a.fine;
  const done = (t: Treatment) => wound.treatments.includes(t);
  const fire = world.body.exposure.shelter === 'hearth' && world.body.exposure.placeId === world.player.placeId;
  const out: TreatOption[] = [];
  const opt = (action: TreatAction, label: string, minutes: number, fine: boolean, need: string[][], why: string | null) => {
    const uses: Item[] = [];
    let missing: string | null = null;
    for (const group of need) {
      const s = supply(world, group, uses.map((u) => u.id));
      if (s) uses.push(s);
      else missing ??= `You need ${group[0]}`;
    }
    out.push({ action, label, minutes, fine, uses, blocked: why ?? (fine ? fineHands : hands) ?? missing });
  };
  if (type.open && !done('cleaned')) opt('cleaned', 'Clean the wound', 5, false, [['spirits', 'water']], null);
  if ((type.open || wound.bleeding > 0) && !done('bandaged')) opt('bandaged', 'Bandage it', 5, false, [['bandage', 'cloth']], null);
  if (type.stitch && wound.severity >= 2 && !done('stitched')) opt('stitched', 'Stitch it closed', 20, true, [['needle'], ['thread']], wound.healed > 0.5 ? 'It has already closed' : null);
  if (type.splint && !done('splinted')) opt('splinted', 'Splint the bone', 15, true, [['splint', 'wood']], null);
  if (wound.bleeding > 30 && !done('cauterized')) {
    const why = fire ? null : supply(world, ['fire']) ? null : 'You need fire to heat a blade';
    opt('cauterized', 'Cauterize it', 5, false, [['blade']], why);
  }
  if (type.open && !done('salved')) opt('salved', 'Put salve on it', 5, false, [['salve']], null);
  if (isLimb(wound.part) && wound.infection >= 75) opt('amputate', `Cut off the ${wound.part}`, 30, true, [['blade']], null);
  return out;
}

/** Quality 0..1 from Medicine, Dexterity, how awkward the spot is, and a stable roll. */
export function treatQuality(world: Readonly<World>, wound: Wound, action: TreatAction): number {
  const tier = skillTier(world.body, 'medicine');
  const dex = currentAttributes(world.body, world.clock.seconds).dexterity.value;
  let q = 0.35 + tier * 0.1 + (dex - 10) * 0.02 + (stableRoll(world.id, wound.id, action, world.clock.seconds) - 0.5) * 0.25;
  if (wound.part === 'back') q -= 0.2;
  if (restraints(world).wrists === 'front') q -= 0.2;
  return Math.min(1, Math.max(0.05, q));
}

const DONE_TEXT: Record<TreatAction, string> = {
  cleaned: 'cleaned', bandaged: 'bandaged', stitched: 'stitched closed', splinted: 'splinted', cauterized: 'cauterized with a hot blade', salved: 'put salve on', amputate: 'cut off',
};

/** The patches for one treatment: the time it takes, the supplies, the treatment itself, the practice and a line for the narrator. */
export function treatPatches(world: Readonly<World>, wound: Wound, option: TreatOption): Patch[] {
  if (option.blocked) return [];
  const q = treatQuality(world, wound, option.action);
  const out: Patch[] = [{ type: 'body.activity', payload: { activity: 'craft' } }, { type: 'clock.advance', payload: { seconds: option.minutes * 60 } }];
  for (const u of option.uses) {
    if (u.tags.includes('blade') || u.tags.includes('needle') || u.tags.includes('fire')) continue;
    if (u.tags.includes('thread') && u.tags.includes('needle')) continue;
    out.push({ type: 'item.use', payload: { id: u.id, uses: 1 } });
  }
  const thread = option.uses.find((u) => u.tags.includes('thread'));
  if (thread) out.push({ type: 'item.use', payload: { id: thread.id, uses: 1 } });
  if (option.action === 'amputate') out.push({ type: 'body.amputate', payload: { part: wound.part } });
  else out.push({ type: 'body.wound.treat', payload: { id: wound.id, treatment: option.action, quality: Math.round(q * 100) / 100 } });
  const difficulty = option.action === 'amputate' ? 'extreme' : option.fine ? 'hard' : 'easy';
  out.push({ type: 'body.skill.use', payload: { skill: 'medicine', difficulty, success: q >= 0.4, teacher: false } });
  const how = q >= 0.75 ? 'neatly' : q >= 0.45 ? '' : 'clumsily';
  const what = option.action === 'amputate' ? `cut off their own ${wound.part}` : `${how ? `${how} ` : ''}${DONE_TEXT[option.action]} the ${woundWords(wound).split(',')[0]}`;
  out.push({ type: 'player.action', payload: { text: what.slice(0, 200) } });
  return out;
}
