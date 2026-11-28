import type { TrackerModule } from '../tracker/framework';
import { COMBAT_PATCHES } from '../combat/patches';
import { combatPrompt } from '../combat/views';
import { playerRef } from '../time';
import { MECHANICS_PATCHES } from './patches';
import { liesTicker, SOCIAL_PATCHES } from '../social/patches';
import { socialPrompt } from '../social/engine';
import '../minigames';
import { gearTicker, gearWeather } from '../inventory/gear';

export * from './grades';
export * from './resolve';
export * from './schema';
export * from './patches';

/** The mechanics module (W1): checks, mini games, the social engine and combat rules share one module. */
export const mechanicsModule: TrackerModule = {
  id: 'mechanics',
  label: 'Mechanics',
  fields: [{ id: 'mechanics.reads', label: 'How people react to you in talks (words only)', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  patches: [...MECHANICS_PATCHES, ...COMBAT_PATCHES, ...SOCIAL_PATCHES, gearWeather],
  tickers: [
    { id: 'social.lies', lod: 'world', run: liesTicker },
    { id: 'gear.weather', lod: 'world', run: gearTicker },
  ],
  prompt(world) {
    const lines: string[] = [];
    const c = world.mechanics.combat;
    if (c && !c.ended) lines.push(...combatPrompt(c, playerRef(world)));
    lines.push(...socialPrompt(world));
    return lines;
  },
};
