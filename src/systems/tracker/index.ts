import { z } from 'zod';
import type { Patch } from '../../core/patch';
import { applyPatches } from '../../core/patch';
import type { World } from '../../core/world';
import { bodyModule } from '../body';
import { characterModule } from '../creator';
import { inventoryModule } from '../inventory';
import { mechanicsModule } from '../mechanics';
import { bladderModule } from '../modules/bladder';
import { memoryModule } from '../people';
import { timeModule } from '../time';
import { lightModule } from '../light';
import { travelModule } from '../travel';
import { weatherModule } from '../weather';
import { economyModule } from '../economy';
import { factionsModule, newsModule } from '../factions';
import { lawModule } from '../law';
import { threadsModule } from '../threads';
import { directorModule } from '../director';
import { lifeModule } from '../life';
import { livingModule } from '../living';
import { magicModule } from '../magic';
import { stealthModule } from '../stealth';
import { vehiclesModule } from '../vehicles';
import { craftingModule } from '../crafting';
import { scaleModule } from '../scale';
import { spicyModule } from '../modules/spicy';
import { peopleModule, placeModule, playerModule, sceneModule } from '../world';
import type { Delta, DeltaOptions, DeltaResult, Fix } from './delta';
import { DeltaSchema, deltaToPatches, FixSchema } from './delta';
import type { TrackerContext } from './framework';
import { ModuleRegistry } from './framework';

export * from './framework';
export * from './views';

/** The tracker with every core module (Phases 1 to 4) and the optional modules registered. */
export function createTracker(): ModuleRegistry {
  return new ModuleRegistry()
    .register(timeModule)
    .register(playerModule)
    .register(placeModule)
    .register(sceneModule)
    .register(peopleModule)
    .register(bodyModule)
    .register(characterModule)
    .register(inventoryModule)
    .register(memoryModule)
    .register(mechanicsModule)
    .register(weatherModule)
    .register(lightModule)
    .register(travelModule)
    .register(economyModule)
    .register(lawModule)
    .register(factionsModule)
    .register(newsModule)
    .register(threadsModule)
    .register(directorModule)
    .register(lifeModule)
    .register(livingModule)
    .register(magicModule)
    .register(stealthModule)
    .register(vehiclesModule)
    .register(craftingModule)
    .register(scaleModule)
    .register(bladderModule)
    .register(spicyModule);
}

export const PROMPT_HEADER = '[Immersive Engine: the current state of the story. It is the truth; never contradict it. Hidden notes are for you as narrator only.]';

/**
 * The state in words for the narrating LLM. Off fields are left out; hidden ones are included and marked.
 * Optional modules pass the relevance gate first (`text` is the latest exchange).
 */
export function stateInWords(world: Readonly<World>, registry: ModuleRegistry, ctx: TrackerContext, text = ''): string {
  const lines = registry.relevant(world, text).flatMap((m) => m.prompt?.(world, ctx, text) ?? []);
  return [PROMPT_HEADER, ...lines].join('\n');
}

/** The extraction schema for this turn: the base delta plus the fields of every relevant module. */
export function deltaSchemaFor(world: Readonly<World>, registry: ModuleRegistry, text = '', fix = false) {
  const shape: Record<string, z.ZodType> = {};
  for (const m of registry.relevant(world, text)) Object.assign(shape, m.delta?.shape ?? {});
  // A plain (stripping) object for the model: strict JSON schema modes reject open objects.
  return z.object({ ...(fix ? FixSchema : DeltaSchema).shape, ...shape });
}

/** Extraction instructions from every relevant module. */
export function deltaInstructions(world: Readonly<World>, registry: ModuleRegistry, text = ''): string[] {
  return registry.relevant(world, text).flatMap((m) => m.delta?.instructions ?? []);
}

/**
 * Turn one reported delta into the full patch list for a reply: module "before" patches (activity, eating),
 * the base patches (time, place, people), module "after" patches (wounds, items), the clear of told menu
 * actions, and then time expanded through the scheduler so needs and healing move hour by hour.
 */
export function turnPatches(world: World, delta: Delta | Fix, registry: ModuleRegistry, ctx: TrackerContext, options: DeltaOptions): DeltaResult {
  // Parse once more so hand-written or cached deltas get their defaults; module fields pass through.
  const parsed = (options.fix ? FixSchema : DeltaSchema).safeParse(delta);
  if (parsed.success) delta = parsed.data;
  const raw = delta as Record<string, unknown>;
  const modules = registry.active(world).filter((m) => m.delta);
  const notes: string[] = [];
  const before = options.fix ? [] : modules.flatMap((m) => m.delta!.before?.(world, raw, ctx) ?? []);
  let minutes: number | undefined;
  if (!options.fix) for (const m of modules) {
    const own = m.delta!.minutes?.(world, raw);
    if (own !== null && own !== undefined) minutes = own;
  }
  const base = deltaToPatches(world, delta, minutes === undefined ? options : { ...options, minutes });
  notes.push(...base.notes);
  let preview = world;
  const step = (batch: Patch[]) => {
    const r = applyPatches(preview, batch, registry.patches);
    if (r.ok) preview = r.world;
    else for (const p of batch) {
      const one = applyPatches(preview, [p], registry.patches);
      if (one.ok) preview = one.world;
    }
  };
  step([...before, ...base.patches]);
  const after: Patch[] = [];
  for (const m of modules) {
    const ps = m.delta!.after?.(preview, raw, ctx, notes) ?? [];
    step(ps);
    after.push(...ps);
  }
  const clear: Patch[] = !options.fix && world.actions.length > 0 ? [{ type: 'player.actions.clear', payload: {} }] : [];
  const patches = registry.expandTime(world, [...before, ...base.patches, ...after, ...clear]);
  return { patches, notes };
}

