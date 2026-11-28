import type { Patch, PatchLogEntry, PatchRegistry, PatchSource } from './patch';
import { applyPatches, PatchError } from './patch';
import type { World } from './world';

export interface Checkpoint {
  /** Sequence number of the last patch included in this checkpoint (0 = before any patch). */
  seq: number;
  world: World;
}

export interface TimelineData {
  checkpoints: Checkpoint[];
  log: PatchLogEntry[];
}

export interface TimelineOptions {
  /** Take a full checkpoint after this many patches. */
  checkpointEvery?: number;
  /** Keep at most this many checkpoints (the oldest one is always kept as the replay base). */
  maxCheckpoints?: number;
  now?: () => number;
}

/**
 * Checkpoints plus the patch log in between. The current world is always
 * `last checkpoint + replay of later log entries`, which is what makes rewinds exact.
 */
export class Timeline {
  private checkpoints: Checkpoint[];
  private log: PatchLogEntry[];
  private current: World;
  private readonly checkpointEvery: number;
  private readonly maxCheckpoints: number;
  private readonly now: () => number;

  constructor(
    private readonly registry: PatchRegistry,
    data: TimelineData,
    options: TimelineOptions = {},
  ) {
    if (data.checkpoints.length === 0) throw new Error('Timeline needs at least one checkpoint');
    this.checkpoints = [...data.checkpoints].sort((a, b) => a.seq - b.seq);
    this.log = [...data.log].sort((a, b) => a.seq - b.seq);
    this.checkpointEvery = options.checkpointEvery ?? 50;
    this.maxCheckpoints = options.maxCheckpoints ?? 20;
    this.now = options.now ?? Date.now;
    this.current = this.rebuild(this.lastSeq());
  }

  static fresh(registry: PatchRegistry, world: World, options?: TimelineOptions): Timeline {
    return new Timeline(registry, { checkpoints: [{ seq: 0, world }], log: [] }, options);
  }

  get world(): World {
    return this.current;
  }

  lastSeq(): number {
    const lastLog = this.log[this.log.length - 1]?.seq ?? 0;
    const lastCp = this.checkpoints[this.checkpoints.length - 1]?.seq ?? 0;
    return Math.max(lastLog, lastCp);
  }

  entries(): readonly PatchLogEntry[] {
    return this.log;
  }

  /** Apply a batch atomically and record it. Throws PatchError if any patch is refused. */
  dispatch(patches: readonly Patch[], meta: { source: PatchSource; messageId?: number | null }): World {
    if (patches.length === 0) return this.current;
    const result = applyPatches(this.current, patches, this.registry);
    if (!result.ok) throw result.error;
    let seq = this.lastSeq();
    const at = this.now();
    for (const patch of patches) {
      this.log.push({ seq: ++seq, messageId: meta.messageId ?? null, source: meta.source, clock: result.world.clock.seconds, at, patch });
    }
    this.current = result.world;
    if (seq - this.lastCheckpoint().seq >= this.checkpointEvery) this.checkpoint();
    return this.current;
  }

  /**
   * Drop every patch tied to a message id >= `messageId` (and every untagged patch after the first dropped one),
   * then rebuild the world. Used for swipes, edits and deletes in classic chat mode.
   */
  rewindToBefore(messageId: number): World {
    const firstDropped = this.log.find((e) => e.messageId !== null && e.messageId >= messageId);
    if (!firstDropped) return this.current;
    const keepUntil = firstDropped.seq - 1;
    this.log = this.log.filter((e) => e.seq <= keepUntil);
    this.checkpoints = this.checkpoints.filter((c) => c.seq <= keepUntil);
    if (this.checkpoints.length === 0) throw new Error('Rewind went past the oldest checkpoint');
    this.current = this.rebuild(keepUntil);
    return this.current;
  }

  /** Force a checkpoint at the current state and prune old ones. */
  checkpoint(): void {
    const seq = this.lastSeq();
    if (this.lastCheckpoint().seq !== seq) this.checkpoints.push({ seq, world: structuredClone(this.current) });
    while (this.checkpoints.length > this.maxCheckpoints) {
      // Keep the base checkpoint; drop the second oldest and the log entries only it needed.
      this.checkpoints.splice(1, 1);
    }
  }

  /** Collapse everything into one checkpoint at the current state (after migrations, or to save space). */
  compact(): void {
    this.checkpoints = [{ seq: this.lastSeq(), world: structuredClone(this.current) }];
    this.log = [];
  }

  toData(): TimelineData {
    return { checkpoints: this.checkpoints, log: this.log };
  }

  private lastCheckpoint(): Checkpoint {
    const cp = this.checkpoints[this.checkpoints.length - 1];
    if (!cp) throw new Error('Timeline has no checkpoint');
    return cp;
  }

  private rebuild(untilSeq: number): World {
    let base: Checkpoint | undefined;
    for (const cp of this.checkpoints) if (cp.seq <= untilSeq) base = cp;
    if (!base) throw new Error(`No checkpoint at or before seq ${untilSeq}`);
    const start = base.seq;
    const replay = this.log.filter((e) => e.seq > start && e.seq <= untilSeq);
    const result = applyPatches(base.world, replay.map((e) => e.patch), this.registry);
    if (!result.ok) {
      const failed = replay[result.error.index];
      throw new PatchError(`Replay failed at seq ${failed?.seq}: ${result.error.message}`, result.error.patch, result.error.index);
    }
    return result.world;
  }
}
