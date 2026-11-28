import type { Patch, PatchRegistry } from './patch';
import { applyPatches } from './patch';
import type { World } from './world';

/**
 * Level of detail a ticker runs at. scene: sub-second to seconds (combat, the iso map); local: minutes
 * (needs, schedules in town); region: hours (weather fronts, travel); world: daily (reflection, economy).
 */
export type Lod = 'scene' | 'local' | 'region' | 'world';

export const LOD_INTERVAL: Record<Lod, number> = { scene: 1, local: 60, region: 3600, world: 86400 };

/**
 * A system hook on the master clock. `run` is called at every multiple of `interval` the clock passes,
 * with the world as it is at that moment, and returns the patches that moment causes.
 */
export interface Ticker {
  id: string;
  lod: Lod;
  /** Seconds between runs; defaults to the LOD interval. */
  interval?: number;
  run(world: Readonly<World>, at: number): Patch[];
}

/** A patch the engine flagged as worth stopping a long wait for (a visitor, a fire, a festival). */
export interface Interrupt {
  at: number;
  tickerId: string;
  reason: string;
}

export interface AdvanceResult {
  world: World;
  /** Every patch applied, in order, clock moves included, ready to log. */
  patches: Patch[];
  /** Seconds actually advanced (less than asked when a wait was interrupted). */
  advanced: number;
  interrupt: Interrupt | null;
}

/**
 * One priority queue over all tickers. Advancing the clock interleaves `clock.advance` steps with the
 * ticks due in between, in time order, so a 6-hour wait drains needs hour by hour, not all at the end.
 */
export class Scheduler {
  private readonly tickers = new Map<string, Ticker>();

  register(ticker: Ticker): this {
    if (this.tickers.has(ticker.id)) throw new Error(`Ticker already registered: ${ticker.id}`);
    this.tickers.set(ticker.id, ticker);
    return this;
  }

  list(): Ticker[] {
    return [...this.tickers.values()];
  }

  /** Due ticks in (from, to], ordered by time then by LOD (finer first) then by id. */
  due(from: number, to: number): { at: number; ticker: Ticker }[] {
    const order: Lod[] = ['scene', 'local', 'region', 'world'];
    const out: { at: number; ticker: Ticker }[] = [];
    for (const t of this.tickers.values()) {
      const step = Math.max(1, t.interval ?? LOD_INTERVAL[t.lod]);
      for (let at = Math.floor(from / step) * step + step; at <= to; at += step) out.push({ at, ticker: t });
    }
    return out.sort((a, b) => a.at - b.at || order.indexOf(a.ticker.lod) - order.indexOf(b.ticker.lod) || a.ticker.id.localeCompare(b.ticker.id));
  }

  /**
   * Advance the clock by `seconds`, running due ticks on the way. `stopWhen` lets a wait control stop on
   * the first interesting tick. Pure: returns the new world and the patch list; nothing is logged here.
   */
  advance(
    world: World,
    seconds: number,
    registry: PatchRegistry,
    stopWhen?: (patches: Patch[], tickerId: string) => string | null,
  ): AdvanceResult {
    const start = world.clock.seconds;
    const end = start + Math.max(0, Math.round(seconds));
    let current = world;
    const patches: Patch[] = [];
    const step = (batch: Patch[]) => {
      if (batch.length === 0) return;
      const r = applyPatches(current, batch, registry);
      if (!r.ok) throw r.error;
      current = r.world;
      patches.push(...batch);
    };
    for (const { at, ticker } of this.due(start, end)) {
      if (at > current.clock.seconds) step([{ type: 'clock.advance', payload: { seconds: at - current.clock.seconds } }]);
      const caused = ticker.run(current, at);
      step(caused);
      const reason = caused.length > 0 ? (stopWhen?.(caused, ticker.id) ?? null) : null;
      if (reason) return { world: current, patches, advanced: current.clock.seconds - start, interrupt: { at, tickerId: ticker.id, reason } };
    }
    if (end > current.clock.seconds) step([{ type: 'clock.advance', payload: { seconds: end - current.clock.seconds } }]);
    return { world: current, patches, advanced: current.clock.seconds - start, interrupt: null };
  }
}
