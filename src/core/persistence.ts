import { z } from 'zod';
import { createCoreRegistry } from './corePatches';
import { migrateWorld } from './migrations';
import type { PatchRegistry } from './patch';
import type { BulkPort, HeaderPort } from './ports';
import { randomId } from './rng';
import type { Checkpoint, TimelineData, TimelineOptions } from './timeline';
import { Timeline } from './timeline';
import { createWorld, WORLD_SCHEMA_VERSION } from './world';

/** Kept small on purpose: it is saved inside the chat file on every change. */
export const HeaderSchema = z.object({
  schemaVersion: z.number().int().positive(),
  worldId: z.string().min(1),
  /** Chat the bulk data was last saved for; a mismatch means the chat was renamed or branched. */
  chatId: z.string().min(1),
  lastSeq: z.number().int().nonnegative(),
  clock: z.number().int().nonnegative(),
  savedAt: z.number(),
});
export type Header = z.infer<typeof HeaderSchema>;

const BULK_VERSION = 2;
const BulkSchema = z.object({
  // v2 adds `sync` (the extraction cache and per-message corrections); v1 data simply has none yet.
  bulkVersion: z.union([z.literal(1), z.literal(BULK_VERSION)]),
  worldId: z.string(),
  checkpoints: z.array(z.object({ seq: z.number().int().nonnegative(), world: z.unknown() })),
  log: z.array(z.any()),
  sync: z.unknown().optional(),
  /** v2: the current world, so a schema migration can start from the latest state instead of the last checkpoint. */
  head: z.unknown().optional(),
});

export function bulkKey(chatId: string): string {
  return `iee:world:${chatId}`;
}

/**
 * new: no world yet. loaded: normal. forked: copied from the chat this one was branched or renamed from.
 * migrated: upgraded from an older schema. restored: bulk found but the chat header was missing.
 * recovered: data was missing or broken and a fresh world was started (see `warning`).
 */
export type LoadOutcome = 'new' | 'loaded' | 'forked' | 'migrated' | 'restored' | 'recovered';

export interface LoadResult {
  timeline: Timeline;
  outcome: LoadOutcome;
  /** Human-readable reason when the outcome is `recovered`. */
  warning?: string;
  /** Sidecar data saved next to the timeline (chat sync cache); undefined for a fresh world. */
  sync?: unknown;
}

export interface WorldStoreOptions {
  registry?: PatchRegistry;
  timeline?: TimelineOptions;
  now?: () => number;
  newId?: () => string;
}

/**
 * Loads and saves one chat's world. The header lives in chatMetadata (small, travels with the chat);
 * the bulk (checkpoints + patch log) lives in IndexedDB keyed by chat id.
 */
export class WorldStore {
  readonly registry: PatchRegistry;
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(
    private readonly header: HeaderPort,
    private readonly bulk: BulkPort,
    private readonly options: WorldStoreOptions = {},
  ) {
    this.registry = options.registry ?? createCoreRegistry();
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? (() => randomId());
  }

  async load(chatId: string): Promise<LoadResult> {
    const rawHeader = this.header.read();
    let raw = await this.bulk.get(bulkKey(chatId));
    const header = HeaderSchema.safeParse(rawHeader);
    if (!header.success) {
      // No usable header. If this device still has the bulk for this chat (the header save failed), keep it.
      if (raw !== undefined && raw !== null) return this.fromBulk(raw, 'restored');
      if (rawHeader === undefined || rawHeader === null) return { timeline: this.fresh(), outcome: 'new' };
      return { timeline: this.fresh(), outcome: 'recovered', warning: 'Chat header was unreadable; started a fresh world.' };
    }

    const h = header.data;
    let outcome: LoadOutcome = 'loaded';
    if ((raw === undefined || raw === null) && h.chatId !== chatId) {
      // Renamed or branched chat: copy the world from the chat it came from. A branch then lives on its own.
      raw = await this.bulk.get(bulkKey(h.chatId));
      outcome = 'forked';
    }
    if (raw === undefined || raw === null) {
      return { timeline: this.fresh(h.worldId), outcome: 'recovered', warning: 'World data for this chat was missing on this device; started a fresh world.' };
    }

    return this.fromBulk(raw, outcome, h.worldId);
  }

  private fromBulk(raw: unknown, outcome: LoadOutcome, worldId?: string): LoadResult {
    const bulk = BulkSchema.safeParse(raw);
    if (!bulk.success) return { timeline: this.fresh(worldId), outcome: 'recovered', warning: 'World data was corrupted; started a fresh world.' };

    let migrated = false;
    const checkpoints: Checkpoint[] = bulk.data.checkpoints.map((cp) => {
      const m = migrateWorld(cp.world);
      migrated ||= m.migrated;
      return { seq: cp.seq, world: m.world };
    });
    const data: TimelineData = { checkpoints, log: bulk.data.log };
    if (migrated) {
      // Old log entries may not replay under new rules, so collapse to the latest migrated checkpoint.
      const lastSeq = Math.max(0, ...bulk.data.log.map((e: { seq?: number }) => Number(e?.seq) || 0), ...checkpoints.map((c) => c.seq));
      const latest = bulk.data.head !== undefined ? { seq: lastSeq, world: migrateWorld(bulk.data.head).world } : checkpoints[checkpoints.length - 1];
      if (!latest) throw new Error('No checkpoints after migration');
      data.checkpoints = [latest];
      data.log = [];
      outcome = 'migrated';
    }
    return { timeline: new Timeline(this.registry, data, this.options.timeline), outcome, sync: bulk.data.sync };
  }

  /**
   * Save bulk and header. Pass `header: false` when the chat is no longer the open one: the header port
   * always writes to the open chat, but the bulk is keyed by id and is still safe to write.
   */
  async save(chatId: string, timeline: Timeline, options: { header?: boolean; sync?: unknown } = {}): Promise<void> {
    const data = timeline.toData();
    const world = timeline.world;
    // Bulk first: a header that points at missing bulk is recoverable, the reverse loses the world.
    await this.bulk.set(bulkKey(chatId), {
      bulkVersion: BULK_VERSION,
      worldId: world.id,
      checkpoints: data.checkpoints,
      log: data.log,
      head: world,
      ...(options.sync === undefined ? {} : { sync: options.sync }),
    });
    if (options.header === false) return;
    const header: Header = {
      schemaVersion: WORLD_SCHEMA_VERSION,
      worldId: world.id,
      chatId,
      lastSeq: timeline.lastSeq(),
      clock: world.clock.seconds,
      savedAt: this.now(),
    };
    await this.header.write(header);
  }

  async remove(chatId: string): Promise<void> {
    await this.bulk.remove(bulkKey(chatId));
  }

  private fresh(worldId?: string): Timeline {
    return Timeline.fresh(this.registry, createWorld(worldId ?? this.newId()), this.options.timeline);
  }
}
