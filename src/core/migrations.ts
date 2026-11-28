import { WORLD_SCHEMA_VERSION, WorldSchema } from './world';
import type { World } from './world';

/**
 * Migration functions keyed by the version they upgrade FROM. `migrations[1]` turns a v1 world into v2.
 * They work on plain JSON, never on typed objects, because old data does not match the current types.
 */
export type Migration = (data: Record<string, unknown>) => Record<string, unknown>;

export const migrations: Record<number, Migration> = {
  // 1: (w) => ({ ...w, schemaVersion: 2, newField: defaultValue }),
};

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
