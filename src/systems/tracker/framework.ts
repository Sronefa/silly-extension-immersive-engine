import type { PatchDefinition } from '../../core/patch';
import type { PatchRegistry } from '../../core/patch';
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

export interface TrackerModule {
  id: string;
  label: string;
  /** Optional modules are off until switched on per chat (world.tracker.modules). */
  optional?: boolean;
  fields?: FieldDef[];
  scales?: WordScale[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  patches?: PatchDefinition<any>[];
  tickers?: Ticker[];
  /** Lines for the narrator: the truth, in words. Hidden fields are included and marked; off fields are not. */
  prompt?(world: Readonly<World>, ctx: TrackerContext): string[];
  /** Urgent state words for the HUD. Must only use what the character could know. */
  hudWords?(world: Readonly<World>, ctx: TrackerContext): HudWord[];
}

export class ModuleRegistry {
  private readonly modules: TrackerModule[] = [];
  private readonly scaleMap = new Map<string, WordScale>();
  readonly patches: PatchRegistry = createCoreRegistry();
  readonly scheduler = new Scheduler();

  register(module: TrackerModule): this {
    if (this.modules.some((m) => m.id === module.id)) throw new Error(`Tracker module already registered: ${module.id}`);
    this.modules.push(module);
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
