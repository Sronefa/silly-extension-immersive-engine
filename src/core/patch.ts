import type { z } from 'zod';
import type { World } from './world';
import { WorldSchema } from './world';

/** Who proposed a patch. Shown in the Backstage log. */
export type PatchSource = 'engine' | 'extraction' | 'user' | 'ai-fix' | 'migration' | 'world-tick' | 'director';

export interface Patch<TType extends string = string, TPayload = unknown> {
  type: TType;
  payload: TPayload;
}

/** Result of a rule check: `null` means allowed, a string is the reason it was refused. */
export type RuleResult = string | null;

/**
 * A patch type. Systems register these; nothing else may change the world.
 * `apply` mutates the draft it is given (a private clone), so it can be written plainly.
 */
export interface PatchDefinition<TPayload = unknown> {
  type: string;
  payload: z.ZodType<TPayload>;
  validate?: (world: Readonly<World>, payload: TPayload) => RuleResult;
  apply: (draft: World, payload: TPayload) => void;
}

export interface PatchLogEntry {
  /** Monotonic sequence number within one timeline. */
  seq: number;
  /** Chat message id this patch belongs to (for swipe/edit/delete rewinds); null for engine-only changes. */
  messageId: number | null;
  source: PatchSource;
  /** Game clock after the batch was applied. */
  clock: number;
  /** Real time in ms, for debugging only. */
  at: number;
  patch: Patch;
}

export class PatchError extends Error {
  constructor(
    message: string,
    readonly patch: Patch,
    readonly index: number,
  ) {
    super(message);
    this.name = 'PatchError';
  }
}

export class PatchRegistry {
  private readonly defs = new Map<string, PatchDefinition<unknown>>();

  register<T>(def: PatchDefinition<T>): this {
    if (this.defs.has(def.type)) throw new Error(`Patch type already registered: ${def.type}`);
    this.defs.set(def.type, def as PatchDefinition<unknown>);
    return this;
  }

  get(type: string): PatchDefinition<unknown> | undefined {
    return this.defs.get(type);
  }

  types(): string[] {
    return [...this.defs.keys()];
  }
}

/**
 * The single entry point for state changes. Applies a batch atomically: every patch is parsed,
 * rule-checked against the state so far and applied to one private clone; if any patch fails,
 * the original world is returned untouched together with the error.
 */
export function applyPatches(
  world: World,
  patches: readonly Patch[],
  registry: PatchRegistry,
): { ok: true; world: World } | { ok: false; world: World; error: PatchError } {
  const draft = structuredClone(world);
  for (const [index, patch] of patches.entries()) {
    const def = registry.get(patch.type);
    if (!def) return { ok: false, world, error: new PatchError(`Unknown patch type: ${patch.type}`, patch, index) };
    const parsed = def.payload.safeParse(patch.payload);
    if (!parsed.success) {
      return { ok: false, world, error: new PatchError(`Invalid payload for ${patch.type}: ${parsed.error.message}`, patch, index) };
    }
    const refusal = def.validate?.(draft, parsed.data) ?? null;
    if (refusal) return { ok: false, world, error: new PatchError(refusal, patch, index) };
    def.apply(draft, parsed.data);
  }
  const checked = WorldSchema.safeParse(draft);
  if (!checked.success) {
    const last = patches[patches.length - 1] ?? { type: '?', payload: null };
    return { ok: false, world, error: new PatchError(`Patch left world invalid: ${checked.error.message}`, last, patches.length - 1) };
  }
  return { ok: true, world: checked.data };
}
