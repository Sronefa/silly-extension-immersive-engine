import type { z } from 'zod';
import type { Patch, PatchDefinition } from '../../core/patch';
import type { PatchRegistry } from '../../core/patch';
import { applyPatches } from '../../core/patch';
import type { Json } from '../../core/json';
import { createCoreRegistry } from '../../core/corePatches';
import type { Ticker } from '../../core/scheduler';
import { Scheduler } from '../../core/scheduler';
import type { World } from '../../core/world';
import type { CalendarPack } from '../time/calendar';

/**
 * The tracker framework: every system and optional module describes its fields, word scales, patches,
 * clock hooks, prompt snippet and HUD words through one `TrackerModule` contract. Adding a module is a
 * new folder that registers one of these; the core never changes.
 */

/** shown: tracked and displayed. hidden: tracked and told to the narrator, never displayed. off: not tracked. */
export type Visibility = 'shown' | 'hidden' | 'off';
export const VISIBILITIES: readonly Visibility[] = ['shown', 'hidden', 'off'];

export interface FieldDef {
  /** Stable id, e.g. "scene.tension". Used for visibility settings. */
  id: string;
  label: string;
  /** Who owns the truth: the engine (hard stats) or the story (soft details read by extraction). */
  owner: 'engine' | 'story';
  visibility: Visibility;
  /** Which visibilities the player may pick (core fields cannot be switched off). */
  allowed: readonly Visibility[];
  /** Word scale used to describe it, for numeric fields. */
  scale?: string;
  help?: string;
}

/** Numbers for the engine, words for the player: ascending bands, each up to and including `upTo`. */
export interface WordScale {
  id: string;
  bands: { upTo: number; word: string }[];
}

export function describe(scale: WordScale, value: number): string {
  for (const b of scale.bands) if (value <= b.upTo) return b.word;
  return scale.bands[scale.bands.length - 1]?.word ?? String(value);
}

/** The value a word stands for (the middle of its band), for when the model answers in words. */
export function valueOf(scale: WordScale, word: string): number | null {
  const w = word.trim().toLowerCase();
  let lower = 0;
  for (const b of scale.bands) {
    if (b.word.toLowerCase() === w) return Math.round((lower + b.upTo) / 2);
    lower = b.upTo;
  }
  return null;
}

/** What a module gets when it renders prompt lines or HUD words. */
export interface TrackerContext {
  calendar: CalendarPack;
  visibility(fieldId: string): Visibility;
  scale(id: string): WordScale;
}

export interface HudWord {
  word: string;
  /** 0..100; the HUD shows the 2 or 3 most urgent. */
  urgency: number;
}

/** What a module reads from each extraction: extra fields in the delta, and how they become patches. */
export interface ModuleDelta {
  /** Fields this module adds to the extraction schema (merged into the delta object). */
  shape: Record<string, z.ZodType>;
  /** Instructions for the extraction call, one line per field. */
  instructions: string[];
  /**
   * Turn this module's fields into patches. `before` runs before time moves (what the body did during the
   * exchange: eating, its activity), `after` once the time and the scene are in place (wounds, items).
   * `after` is called with the world as it is after the base patches and earlier modules' `after` patches.
   */
  before?(world: Readonly<World>, delta: Record<string, unknown>, ctx: TrackerContext): Patch[];
  /**
   * The engine owns the exchange's minutes this turn (a travel beat already walked them): return the minutes the
   * clock moves instead of the model's estimate, or null to keep it.
   */
  minutes?(world: Readonly<World>, delta: Record<string, unknown>): number | null;
  after?(world: Readonly<World>, delta: Record<string, unknown>, ctx: TrackerContext, notes: string[]): Patch[];
}

export interface TrackerModule {
  id: string;
  label: string;
  /** Optional modules are off until switched on per chat (world.tracker.modules). */
  optional?: boolean;
  /** Short description for the module list. */
  about?: string;
  /** Initial state when an optional module is switched on. */
  defaultState?(world: Readonly<World>): Json;
  /**
   * The relevance gate (0..1) for optional modules: only relevant ones are told to the narrator and read by
   * the extraction this turn. `text` is the latest player message and reply. Core modules are always relevant.
   */
  relevance?(world: Readonly<World>, text: string): number;
  /** Words in the story that make the module relevant this turn. */
  keywords?: string[];
  /**
   * A yes/no question for a decision model (Jev) that wakes the module when the story touches it in words the
   * keywords miss. Its answer only adds to the keywords and the state gate; it never switches a module off.
   */
  ask?: { instructions: string; true: string; false: string };
  delta?: ModuleDelta;
  /**
   * Macro patches this module expands when time is expanded (a travel beat becomes the walk, the clock move and the
   * journey's new state). The expansion runs against the world at that point, so a replay expands it the same way.
   */
  expand?: Record<string, (world: Readonly<World>, payload: unknown) => Patch[]>;
  /** Catch-up patches after time moved (the remainder after the last scheduled tick). */
  settle?(world: Readonly<World>): Patch[];
  fields?: FieldDef[];
  scales?: WordScale[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  patches?: PatchDefinition<any>[];
  tickers?: Ticker[];
  /**
   * Lines for the narrator: the truth, in words. Hidden fields are included and marked; off fields are not.
   * `text` is the latest exchange, for modules that recall by relevance (memories).
   */
  prompt?(world: Readonly<World>, ctx: TrackerContext, text?: string): string[];
  /** Urgent state words for the HUD. Must only use what the character could know. */
  hudWords?(world: Readonly<World>, ctx: TrackerContext): HudWord[];
}

/** Relevance at or above this puts an optional module into the prompt and the extraction. */
export const RELEVANCE_THRESHOLD = 0.5;
/** A decision model's yes (0..1) at or above this wakes a module (see TrackerModule.ask). */
export const HINT_THRESHOLD = 0.6;

export class ModuleRegistry {
  private readonly modules: TrackerModule[] = [];
  private readonly scaleMap = new Map<string, WordScale>();
  /** A decision model's answers per text it judged (newest last, a few kept): module id -> probability. */
  private readonly hintCache = new Map<string, Record<string, number>>();
  readonly patches: PatchRegistry = createCoreRegistry();
  readonly scheduler = new Scheduler();

  register(module: TrackerModule): this {
    if (this.modules.some((m) => m.id === module.id)) throw new Error(`Tracker module already registered: ${module.id}`);
    this.modules.push(module);
    this.expanderMap = null;
    for (const s of module.scales ?? []) this.scaleMap.set(s.id, s);
    for (const p of module.patches ?? []) this.patches.register(p);
    for (const t of module.tickers ?? []) this.scheduler.register(t);
    return this;
  }

  list(): readonly TrackerModule[] {
    return this.modules;
  }

  fields(): FieldDef[] {
    return this.modules.flatMap((m) => m.fields ?? []);
  }

  field(id: string): FieldDef | undefined {
    return this.fields().find((f) => f.id === id);
  }

  scale(id: string): WordScale {
    const s = this.scaleMap.get(id);
    if (!s) throw new Error(`Unknown word scale: ${id}`);
    return s;
  }

  /** Modules that run for this world: every core module plus the optional ones switched on. */
  active(world: Readonly<World>): TrackerModule[] {
    return this.modules.filter((m) => !m.optional || world.tracker.modules[m.id]?.enabled === true);
  }

  /**
   * The relevance gate: active core modules, plus switched-on optional modules whose state or the latest
   * text makes them matter this turn. Their prompt lines and extraction fields are used; the rest only tick.
   */
  relevant(world: Readonly<World>, text = ''): TrackerModule[] {
    const t = text.toLowerCase();
    const hints = this.hintCache.get(text);
    return this.active(world).filter((m) => {
      if (!m.optional) return true;
      if (m.keywords?.some((k) => new RegExp(`\\b${k.toLowerCase()}`).test(t))) return true;
      if ((hints?.[m.id] ?? 0) >= HINT_THRESHOLD) return true;
      return (m.relevance?.(world, text) ?? 0) >= RELEVANCE_THRESHOLD;
    });
  }

  /** Switched-on optional modules that have a question for the decision model. */
  askable(world: Readonly<World>): TrackerModule[] {
    return this.active(world).filter((m) => m.optional && m.ask);
  }

  /** Remember a decision model's answers for this exact text (used by relevant()). */
  setHints(text: string, hints: Record<string, number>): void {
    this.hintCache.delete(text);
    this.hintCache.set(text, hints);
    while (this.hintCache.size > 8) this.hintCache.delete(this.hintCache.keys().next().value!);
  }

  hasHints(text: string): boolean {
    return this.hintCache.has(text);
  }

  /** Catch-up patches from every active module after the clock moved. */
  settle(world: Readonly<World>): Patch[] {
    return this.active(world).flatMap((m) => m.settle?.(world) ?? []);
  }

  /**
   * Expand every `clock.advance` in a batch into the scheduler's interleaved ticks plus the modules' catch-up,
   * so time acts on the body hour by hour. Other patches pass through in order.
   */
  expandTime(world: World, patches: readonly Patch[]): Patch[] {
    let cur = world;
    const out: Patch[] = [];
    const apply = (batch: Patch[]): boolean => {
      if (batch.length === 0) return true;
      const r = applyPatches(cur, batch, this.patches);
      if (!r.ok) return false;
      cur = r.world;
      return true;
    };
    const queue = [...patches];
    let guard = 0;
    while (queue.length > 0) {
      const p = queue.shift()!;
      const expander = this.expanders().get(p.type);
      if (expander) {
        if (++guard > 200) continue;
        queue.unshift(...expander(cur, p.payload));
        continue;
      }
      if (p.type === 'clock.advance') {
        const seconds = Number((p.payload as { seconds?: unknown }).seconds) || 0;
        let r;
        try {
          r = this.scheduler.advance(cur, seconds, this.patches);
        } catch {
          out.push(p);
          apply([p]);
          continue;
        }
        cur = r.world;
        out.push(...r.patches);
        const settle = this.settle(cur);
        if (apply(settle)) out.push(...settle);
      } else {
        out.push(p);
        apply([p]);
      }
    }
    return out;
  }

  private expanderMap: Map<string, (world: Readonly<World>, payload: unknown) => Patch[]> | null = null;

  /** Macro patch expanders from every module. */
  expanders(): Map<string, (world: Readonly<World>, payload: unknown) => Patch[]> {
    if (!this.expanderMap) {
      this.expanderMap = new Map();
      for (const m of this.modules) for (const [type, fn] of Object.entries(m.expand ?? {})) this.expanderMap.set(type, fn);
    }
    return this.expanderMap;
  }

  context(calendar: CalendarPack, overrides: Record<string, Visibility>): TrackerContext {
    return {
      calendar,
      visibility: (id) => {
        const f = this.field(id);
        const v = overrides[id] ?? f?.visibility ?? 'shown';
        return f && !f.allowed.includes(v) ? f.visibility : v;
      },
      scale: (id) => this.scale(id),
    };
  }
}
