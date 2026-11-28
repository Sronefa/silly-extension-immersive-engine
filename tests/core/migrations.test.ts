import { describe, expect, it } from 'vitest';
import { createWorld, migrateWorld, MigrationError, runMigrations } from '../../src/core';
import type { Migration } from '../../src/core';

describe('migrations', () => {
  it('passes a current world through unchanged', () => {
    const w = createWorld('a');
    expect(migrateWorld(w)).toEqual({ world: w, migrated: false });
  });

  it('runs the chain step by step up to the target', () => {
    const table: Record<number, Migration> = {
      1: (d) => ({ ...d, schemaVersion: 2, a: 1 }),
      2: (d) => ({ ...d, schemaVersion: 3, b: 2 }),
    };
    expect(runMigrations({ schemaVersion: 1 }, table, 3)).toEqual({ data: { schemaVersion: 3, a: 1, b: 2 }, migrated: true });
    expect(runMigrations({ schemaVersion: 2, a: 1 }, table, 3).data).toEqual({ schemaVersion: 3, a: 1, b: 2 });
  });

  it('refuses newer data, gaps, and steps that skip a version', () => {
    expect(() => migrateWorld({ schemaVersion: 99, id: 'x', clock: { seconds: 0 }, flags: {} })).toThrow(/newer version/);
    expect(() => runMigrations({ schemaVersion: 1 }, {}, 3)).toThrow(/No migration from schema 1/);
    expect(() => runMigrations({ schemaVersion: 1 }, { 1: (d) => ({ ...d, schemaVersion: 3 }) }, 3)).toThrow(/produced version 3/);
    expect(() => migrateWorld('nope')).toThrow(MigrationError);
    expect(() => migrateWorld({ id: 'x' })).toThrow(MigrationError);
  });

  it('validates the migrated result', () => {
    expect(() => migrateWorld({ schemaVersion: 1, id: '', clock: { seconds: 0 }, flags: {} })).toThrow();
  });
});
