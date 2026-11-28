import type { Patch } from '../../core/patch';
import { applyPatches } from '../../core/patch';
import type { World } from '../../core/world';
import { needViews } from '../body/views';
import type { ModuleRegistry } from '../tracker/framework';
import { npcLabel } from '../tracker/views';
import { HOUR, within } from './engine';

/**
 * The wait control: let time pass (resting, or following the daily routine) and stop on anything interesting: a
 * letter, pay day, a visitor, a gathering, news played out here, the body in need, a thread running out. The plan
 * runs hour by hour on a copy of the world; the real wait is then dispatched for exactly the time that passed.
 */

export const MAX_WAIT_SECONDS = 7 * 86400;

export interface WaitPlan {
  seconds: number;
  reason: string | null;
}

/** Why a batch of patches is worth stopping for, or null. */
export function interruptOf(before: Readonly<World>, after: Readonly<World>, patches: readonly Patch[]): string | null {
  for (const p of patches) {
    const pl = p.payload as Record<string, unknown>;
    switch (p.type) {
      case 'life.letter.arrive': {
        const l = after.life.letters[String(pl.id)];
        if (l && l.toPlayer && l.state === 'arrived' && (l.toPlaceId === null || within(after, l.toPlaceId))) return `a letter from ${l.from.name} has come`;
        break;
      }
      case 'life.job.pay': {
        const j = after.life.jobs[String(pl.id)];
        if (j && j.readySg > (before.life.jobs[j.id]?.readySg ?? 0)) return `pay day as ${j.title}`;
        break;
      }
      case 'life.event': {
        if (pl.known && ['birth', 'death', 'betrothal', 'parting'].includes(String(pl.kind))) return String(pl.text);
        break;
      }
      case 'life.job.day': {
        const j = after.life.jobs[String(pl.id)];
        if (j && j.status === 'fired' && before.life.jobs[j.id]?.status === 'employed') return `${j.employer.name} let you go`;
        break;
      }
      case 'news.add':
        if (pl.play) return String(pl.text).slice(0, 120);
        break;
      case 'thread.close':
        if (pl.status === 'failed') return `time ran out: ${String(pl.epilogue ?? '').slice(0, 100)}`;
        break;
      case 'npc.goto': {
        const n = after.npcs[String(pl.id)];
        if (n && within(after, String(pl.placeId)) && n.importance !== 'background') return `${npcLabel(n)} arrives`;
        break;
      }
      case 'law.arrest':
        return 'the watch comes for you';
      case 'living.outbreak': {
        if (!before.living.outbreaks.some((o) => o.id === pl.id) && within(after, String(pl.placeId))) return 'a sickness has started going round';
        break;
      }
      case 'body.disease.add':
        return 'you feel unwell';
    }
  }
  if (after.body.status !== before.body.status && (after.body.status === 'unconscious' || after.body.status === 'dead')) return after.body.statusReason || 'you collapse';
  const was = new Map(needViews(before).map((n) => [n.id, n.urgency]));
  // Hunger, thirst, cold, bleeding and pain stop a wait; tiredness from the day's work does not.
  for (const n of needViews(after)) if (n.urgency >= 60 && (was.get(n.id) ?? 0) < 60 && ['hunger', 'thirst', 'warmth', 'blood', 'pain'].includes(n.id)) return `you are ${n.word}`;
  for (const e of after.life.events) {
    if (!e.attendable || !e.known) continue;
    if (e.when > before.clock.seconds && e.when <= after.clock.seconds + HOUR && within(after, e.placeId)) return `${e.text.replace(/\.$/, '')} is about to begin`;
  }
  return null;
}

/** Plan a wait of up to `seconds`: where it would stop, and why. Pure (works on a copy). */
export function planWait(registry: ModuleRegistry, world: World, seconds: number, routine: boolean, step = HOUR): WaitPlan {
  const total = Math.max(60, Math.min(MAX_WAIT_SECONDS, Math.round(seconds)));
  let cur = world;
  let done = 0;
  while (done < total) {
    const chunk = Math.min(step, total - done);
    const patches = registry.expandTime(cur, [{ type: 'life.wait', payload: { seconds: chunk, routine } }]);
    const r = applyPatches(cur, patches, registry.patches);
    if (!r.ok) return { seconds: done, reason: `something got in the way (${r.error.message})` };
    done += chunk;
    const reason = interruptOf(cur, r.world, patches);
    cur = r.world;
    if (reason) return { seconds: done, reason };
    if (cur.body.status === 'dead') return { seconds: done, reason: 'death' };
  }
  return { seconds: done, reason: null };
}
