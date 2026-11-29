import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { GODS } from './packs';
import type { God } from './packs';

/**
 * Faith (W6): one god for life (you can never change), Favor gained by prayer, rituals and keeping the tenets, lost by
 * breaking them. Gods are not all kind: harsh and cruel ones punish hard and can cut a follower off for good, and any
 * god can speak directly (the narrator writes the words). Divine magic spends Favor as well as mana.
 */

const DAY = 86400;

/** The follower's god, from the pack or a god the player named themselves (stern, with general tenets). */
export function godOf(world: Readonly<World>): (God & { id: string }) | null {
  const f = world.faith;
  if (!f.god) return null;
  const g = GODS[f.god];
  if (g) return { ...g, id: f.god };
  return { id: f.god, name: f.godName || 'their god', title: '', domains: [], temperament: 'stern', keep: ['pray every day', 'honour the god’s name'], forbid: ['blasphemy', 'dark magic'], voice: 'a voice that is felt more than heard' };
}

const HARSH: Record<God['temperament'], number> = { kind: 0.6, capricious: 0.9, stern: 1, manipulative: 1.1, harsh: 1.4, cruel: 1.7 };

export function favorWord(favor: number, cutOff: boolean): string {
  if (cutOff) return 'cut off: the god has turned away for good';
  if (favor >= 85) return 'held close, a favourite';
  if (favor >= 65) return 'in good favour';
  if (favor >= 40) return 'noticed';
  if (favor >= 20) return 'a face among many';
  if (favor > 0) return 'nearly forgotten';
  return 'without favour';
}

/** A prayer: Favor by devotion skill and the grade, less each time today; a triumph may bring the god's voice. */
export function prayerPatches(world: Readonly<World>, grade: 'disaster' | 'failure' | 'partial' | 'success' | 'triumph', minutes: number, ritual: boolean): Patch[] {
  const f = world.faith;
  const g = godOf(world);
  if (!g || f.cutOff) return [];
  const base = { disaster: -1, failure: 0.3, partial: 1, success: 2, triumph: 3.5 }[grade] * Math.min(2, minutes / 15);
  const dim = ritual ? 1 : 1 / (1 + f.prayedToday / 3);
  const gain = Math.round(base * dim * (ritual ? 3 : 1) * 10) / 10;
  const out: Patch[] = [{ type: 'faith.favor', payload: { delta: gain, why: ritual ? 'a ritual' : 'prayer', prayer: !ritual, ritual } }];
  const day = Math.floor(world.clock.seconds / DAY);
  const speaks = grade === 'triumph' ? stableRoll(world.id, 'voice', day) < 0.45 : grade === 'success' && f.favor + gain >= 80 ? stableRoll(world.id, 'voice', day) < 0.15 : false;
  if (speaks && (!f.voice || world.clock.seconds - f.voice.at > 7 * DAY)) out.push({ type: 'faith.voice', payload: { about: ritual ? 'answers the ritual' : 'answers the prayer' } });
  return out;
}

/** Breaking a tenet: Favor lost by how harsh the god is; repeated sins at no Favor can mean being cut off. */
export function tenetBroken(world: Readonly<World>, text: string, severity: number): Patch[] {
  const f = world.faith;
  const g = godOf(world);
  if (!g || f.cutOff) return [];
  const loss = Math.round(Math.max(3, severity * 5) * HARSH[g.temperament] * 10) / 10;
  const out: Patch[] = [{ type: 'faith.broken', payload: { text: text.slice(0, 300), loss } }];
  const recent = f.broken.filter((b) => b.at > world.clock.seconds - 30 * DAY).length + 1;
  const left = f.favor - loss;
  if (left <= 0 && (recent >= 3 || g.temperament === 'cruel' || g.temperament === 'harsh') && stableRoll(world.id, 'cutoff', recent, Math.floor(world.clock.seconds / DAY)) < 0.5 + severity * 0.1) {
    out.push({ type: 'faith.cutoff', payload: { why: text.slice(0, 300) } });
  } else if (severity >= 3 && (g.temperament === 'cruel' || g.temperament === 'harsh' || g.temperament === 'manipulative')) {
    out.push({ type: 'faith.voice', payload: { about: `is angered: ${text}`.slice(0, 300) } });
  }
  return out;
}

/** Once a day: gods want attention; long silence costs a little Favor (the demanding ones more). */
export function faithDay(world: Readonly<World>, at: number): Patch[] {
  const f = world.faith;
  const day = Math.floor(at / DAY);
  if (day <= f.lastDay) return [];
  const out: Patch[] = [];
  const g = godOf(world);
  if (g && !f.cutOff && f.favor > 0) {
    const silent = f.lastPrayer === null ? Infinity : (at - f.lastPrayer) / DAY;
    if (silent > 3) out.push({ type: 'faith.favor', payload: { delta: -Math.round(0.5 * HARSH[g.temperament] * 10) / 10, why: 'no prayer for days', prayer: false, ritual: false } });
  }
  out.push({ type: 'faith.day', payload: { day } });
  return out;
}

export function faithLines(world: Readonly<World>, who: string): string[] {
  const f = world.faith;
  const g = godOf(world);
  if (!g) return [];
  const out: string[] = [];
  out.push(`${who} worships ${g.name}${g.title ? ` ${g.title}` : ''}${g.domains.length ? ` (${g.domains.join(', ')}; ${g.temperament})` : ''}: ${favorWord(f.favor, f.cutOff)}. Tenets: ${g.keep.join('; ')}. Forbidden: ${g.forbid.join('; ')}.`);
  if (f.voice && !f.voice.told) out.push(`[${g.name} speaks directly to ${who} now and ${f.voice.about}. Write the god's own words, ${g.voice}; a god is not a friend.]`);
  return out;
}
