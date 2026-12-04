import { defaultBody } from '../systems/body/schema';
import { defaultCharacter } from '../systems/creator/schema';
import { freshGear, gearFamily } from '../systems/combat/packs';
import { defaultMechanics } from '../systems/mechanics/schema';
import { defaultPeople } from '../systems/people/schema';
import { defaultLight } from '../systems/light/schema';
import { defaultGeo, defaultTravel } from '../systems/travel/schema';
import { defaultWeather } from '../systems/weather/schema';
import { defaultEconomy } from '../systems/economy/schema';
import { defaultFactions, defaultNews } from '../systems/factions/schema';
import { defaultLaw } from '../systems/law/schema';
import { defaultDirector } from '../systems/director/schema';
import { defaultThreads } from '../systems/threads/schema';
import { defaultLife } from '../systems/life/schema';
import { defaultLiving } from '../systems/living/schema';
import { defaultFaith, defaultMagic, defaultPsyche } from '../systems/magic/schema';
import { defaultCrafting } from '../systems/crafting/schema';
import { defaultStealth } from '../systems/stealth/schema';
import { defaultVehicles } from '../systems/vehicles/schema';
import { DEFAULT_START_SECONDS, WORLD_SCHEMA_VERSION, WorldSchema } from './world';
import type { World } from './world';

/**
 * Migration functions keyed by the version they upgrade FROM. `migrations[1]` turns a v1 world into v2.
 * They work on plain JSON, never on typed objects, because old data does not match the current types.
 */
export type Migration = (data: Record<string, unknown>) => Record<string, unknown>;

export const migrations: Record<number, Migration> = {
  // 1 -> 2 (Phase 1): the clock becomes a calendar date (Phase 0 counted from "Day 1, 00:00", which now maps to the
  // default start date), and the tracker areas arrive empty.
  1: (w) => {
    const clock = (w.clock ?? { seconds: 0 }) as { seconds: number };
    return {
      ...w,
      schemaVersion: 2,
      clock: { seconds: DEFAULT_START_SECONDS - 8 * 3600 + clock.seconds },
      settings: { calendarId: 'fantasy', latitude: 48 },
      player: { name: '', race: '', appearance: '', activity: '', placeId: null, knowsTime: false, knowsDate: true },
      places: {},
      scene: { present: [], mood: '', tension: 0 },
      npcs: {},
      tracker: { trackingFrom: null, modules: {} },
    };
  },
  // 2 -> 3 (Phase 2): the body, belongings and menu actions arrive; the body starts as an average rested adult.
  2: (w) => {
    const clock = (w.clock ?? { seconds: 0 }) as { seconds: number };
    return { ...w, schemaVersion: 3, body: defaultBody(clock.seconds), items: {}, actions: [] };
  },
  // 3 -> 4 (Phase 3): people get minds (memories, beliefs), bonds, gossip and pledges; nobody remembers anything yet.
  3: (w) => {
    const clock = (w.clock ?? { seconds: 0 }) as { seconds: number };
    return { ...w, schemaVersion: 4, people: defaultPeople(clock.seconds) };
  },
  // 4 -> 5 (Phase 4): the created character arrives; worlds made before the creator have none.
  4: (w) => ({ ...w, schemaVersion: 5, character: defaultCharacter() }),
  // 5 -> 6 (W1 mechanics): weapons and armor get a condition (keen, clean, sound), and the mechanics state arrives empty.
  5: (w) => {
    const items = (w.items ?? {}) as Record<string, Record<string, unknown>>;
    const next: Record<string, unknown> = {};
    for (const [id, item] of Object.entries(items)) {
      const family = gearFamily(String(item.template ?? ''), String(item.kind ?? ''), (item.tags as string[] | undefined) ?? []);
      next[id] = { ...item, gear: family ? freshGear(family) : null };
    }
    return { ...w, schemaVersion: 6, items: next, mechanics: defaultMechanics() };
  },
  // 6 -> 7 (W2 world clock): weather, light, the map and travel arrive. The place the player is in becomes the
  // centre of the map once the engine next sees it; the climate follows the latitude.
  6: (w) => {
    const clock = (w.clock ?? { seconds: 0 }) as { seconds: number };
    const lat = Number((w.settings as { latitude?: unknown } | undefined)?.latitude ?? 48);
    return { ...w, schemaVersion: 7, weather: defaultWeather(climateForLatitude(lat)), light: defaultLight(clock.seconds), geo: defaultGeo(), travel: defaultTravel() };
  },
  // 7 -> 8 (W3 society): money, law, factions and news arrive. The coins already carried become the home money the
  // next time the engine settles; the legal status is read from the created character once.
  7: (w) => {
    const clock = (w.clock ?? { seconds: 0 }) as { seconds: number };
    return { ...w, schemaVersion: 8, economy: defaultEconomy(), law: defaultLaw(clock.seconds), factions: defaultFactions(), news: defaultNews() };
  },
  // 8 -> 9 (W4 story): Threads and the director arrive; the director starts as the realistic Chronicler.
  8: (w) => {
    const clock = (w.clock ?? { seconds: 0 }) as { seconds: number };
    return { ...w, schemaVersion: 9, threads: defaultThreads(), director: defaultDirector(clock.seconds) };
  },
  // 9 -> 10 (W5 everyday life and the living world): no home, jobs or letters yet; the world's animals fill in as it is seen.
  9: (w) => {
    const clock = (w.clock ?? { seconds: 0 }) as { seconds: number };
    return { ...w, schemaVersion: 10, life: defaultLife(clock.seconds), living: defaultLiving(clock.seconds) };
  },
  // 10 -> 11 (W6 fantasy depth): magic, faith and the mind, stealth and crafting arrive. A character made in the creator
  // gets the magic it chose when the world is next opened (magic.init stays false until then).
  10: (w) => {
    const clock = (w.clock ?? { seconds: 0 }) as { seconds: number };
    return { ...w, schemaVersion: 11, magic: defaultMagic(clock.seconds), faith: defaultFaith(clock.seconds), psyche: defaultPsyche(clock.seconds), stealth: defaultStealth(), crafting: defaultCrafting() };
  },
  // 11 -> 12 (G7 vehicles and ships): no mounts, carts, boats or ships yet.
  11: (w) => ({ ...w, schemaVersion: 12, vehicles: defaultVehicles() }),
};

/** A plausible climate for a latitude when nothing else is known. */
export function climateForLatitude(lat: number): string {
  const a = Math.abs(lat);
  if (a < 12) return 'jungle';
  if (a < 22) return 'savanna';
  if (a < 32) return 'desert';
  if (a < 42) return 'mediterranean';
  if (a < 56) return 'temperate';
  if (a < 66) return 'subarctic';
  return 'tundra';
}

export class MigrationError extends Error {
  override name = 'MigrationError';
}

export function readVersion(data: unknown): number {
  if (typeof data !== 'object' || data === null) throw new MigrationError('World data is not an object');
  const v = (data as { schemaVersion?: unknown }).schemaVersion;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new MigrationError('World data has no valid schemaVersion');
  return v;
}

/** Run the migration chain on raw data up to `target`, without validating the result. */
export function runMigrations(raw: unknown, table: Record<number, Migration>, target: number): { data: Record<string, unknown>; migrated: boolean } {
  let data = structuredClone(raw) as Record<string, unknown>;
  let version = readVersion(data);
  if (version > target) throw new MigrationError(`World was saved by a newer version (schema ${version} > ${target}). Update the extension.`);
  const migrated = version < target;
  while (version < target) {
    const step = table[version];
    if (!step) throw new MigrationError(`No migration from schema ${version}`);
    data = step(data);
    const next = readVersion(data);
    if (next !== version + 1) throw new MigrationError(`Migration from ${version} produced version ${next}`);
    version = next;
  }
  return { data, migrated };
}

/** Bring raw stored world data up to the current schema and validate it. */
export function migrateWorld(raw: unknown, table: Record<number, Migration> = migrations): { world: World; migrated: boolean } {
  const { data, migrated } = runMigrations(raw, table, WORLD_SCHEMA_VERSION);
  return { world: WorldSchema.parse(data), migrated };
}
