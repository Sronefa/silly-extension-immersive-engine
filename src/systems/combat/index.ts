import type { Patch } from '../../core/patch';
import type { PatchRegistry } from '../../core/patch';
import { applyPatches } from '../../core/patch';
import type { World } from '../../core/world';
import { aiAction, isOver, nextActor } from './engine';
import type { ActionSpec } from './rules';

export * from './packs';
export * from './schema';
export * from './build';
export * from './rules';
export * from './engine';
export * from './patches';
export * from './views';

/**
 * Run a fight headless until it is over (or `maxActions`), every action as a patch. `choose` picks the player's
 * actions (default: the same rule AI the enemies use). Returns the world and every patch, ready to log.
 */
export function runFight(
  world: World,
  registry: PatchRegistry,
  options: { maxActions?: number; choose?: (w: World, actorId: string) => ActionSpec | null; endReason?: string; end?: boolean } = {},
): { world: World; patches: Patch[]; actions: number } {
  const patches: Patch[] = [];
  let w = world;
  let n = 0;
  const max = options.maxActions ?? 400;
  while (w.mechanics.combat && !isOver(w.mechanics.combat) && n < max) {
    const c = w.mechanics.combat;
    const actor = nextActor(c);
    if (!actor) break;
    const spec = (actor.id === 'player' ? options.choose?.(w, actor.id) : null) ?? aiAction(c, actor.id);
    const p: Patch = { type: 'combat.act', payload: { actor: actor.id, action: spec } };
    const r = applyPatches(w, [p], registry);
    if (!r.ok) throw r.error;
    w = r.world;
    patches.push(p);
    n++;
  }
  if (w.mechanics.combat && options.end !== false) {
    const end: Patch = { type: 'combat.end', payload: { reason: options.endReason ?? (n >= max ? 'broken off' : 'one side is beaten'), recover: true } };
    const r = applyPatches(w, [end], registry);
    if (!r.ok) throw r.error;
    w = r.world;
    patches.push(end);
  }
  return { world: w, patches, actions: n };
}
