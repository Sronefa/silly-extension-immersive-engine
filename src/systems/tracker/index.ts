import type { World } from '../../core/world';
import { timeModule } from '../time';
import { peopleModule, placeModule, playerModule, sceneModule } from '../world';
import type { TrackerContext } from './framework';
import { ModuleRegistry } from './framework';

export * from './framework';
export * from './views';

/** The tracker with every Phase 1 module registered. */
export function createTracker(): ModuleRegistry {
  return new ModuleRegistry().register(timeModule).register(playerModule).register(placeModule).register(sceneModule).register(peopleModule);
}

export const PROMPT_HEADER = '[Immersive Engine: the current state of the story. It is the truth; never contradict it. Hidden notes are for you as narrator only.]';

/** The state in words for the narrating LLM. Off fields are left out; hidden ones are included and marked. */
export function stateInWords(world: Readonly<World>, registry: ModuleRegistry, ctx: TrackerContext): string {
  const lines = registry.active(world).flatMap((m) => m.prompt?.(world, ctx) ?? []);
  return [PROMPT_HEADER, ...lines].join('\n');
}
