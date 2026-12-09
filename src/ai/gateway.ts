import { z } from 'zod';
import type { ModelPort } from './ports';
import { parseLoose, tagInstructions } from './tagMode';

/**
 * The AI gateway: every hidden model call goes through one queue with a job type, a connection
 * profile, a token budget, a JSON schema, retries and a tag-mode fallback. This keeps cost visible
 * (the Backstage view reads `history`) and lets cheap jobs go to a cheap profile.
 */

export type JobMode = 'json' | 'tags' | 'auto';

export interface JobSpec<T> {
  /** Job type, e.g. "extraction", "decider", "npc-tick". Used for profile routing and stats. */
  type: string;
  schema: z.ZodType<T>;
  prompt: string;
  system?: string;
  /** Max tokens for the reply. */
  maxTokens?: number;
  /** Higher runs first. Default 0. */
  priority?: number;
  /** Override the routed profile for this one job. */
  profileId?: string;
  /** auto = JSON schema first, tag mode on failure. Default auto. */
  mode?: JobMode;
  /** Total attempts including the first. Default 2. */
  attempts?: number;
  signal?: AbortSignal;
}

export interface JobRecord {
  id: number;
  type: string;
  profileId: string | undefined;
  status: 'queued' | 'running' | 'ok' | 'failed' | 'skipped';
  attempts: number;
  modeUsed?: Exclude<JobMode, 'auto'>;
  estTokensIn: number;
  estTokensOut: number;
  startedAt?: number;
  ms?: number;
  error?: string;
}

export interface GatewayOptions {
  /** job type -> connection profile id. Unrouted jobs use the current connection. */
  routes?: Record<string, string>;
  /** Estimated tokens (in + out) allowed per turn; jobs beyond it are skipped. 0 = unlimited. */
  turnBudget?: number;
  /** How many jobs may run at once. Default 1 (most local backends are single-stream). */
  concurrency?: number;
  historyLimit?: number;
  now?: () => number;
}

export class BudgetExceededError extends Error {
  override name = 'BudgetExceededError';
}

export class JobFailedError extends Error {
  override name = 'JobFailedError';
}

/** Rough token estimate (about 4 characters per token); good enough for budgeting. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

interface QueuedJob {
  spec: JobSpec<unknown>;
  record: JobRecord;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

export class AiGateway {
  readonly history: JobRecord[] = [];
  private readonly queue: QueuedJob[] = [];
  private running = 0;
  private nextId = 1;
  private turnSpent = 0;
  private routes: Record<string, string>;
  private turnBudget: number;
  private readonly concurrency: number;
  private readonly historyLimit: number;
  private readonly now: () => number;
  private readonly listeners = new Set<(record: JobRecord) => void>();

  constructor(
    private readonly model: ModelPort,
    options: GatewayOptions = {},
  ) {
    this.routes = { ...options.routes };
    this.turnBudget = options.turnBudget ?? 0;
    this.concurrency = Math.max(1, options.concurrency ?? 1);
    this.historyLimit = options.historyLimit ?? 200;
    this.now = options.now ?? Date.now;
  }

  configure(options: Pick<GatewayOptions, 'routes' | 'turnBudget'>): void {
    if (options.routes) this.routes = { ...options.routes };
    if (options.turnBudget !== undefined) this.turnBudget = options.turnBudget;
  }

  /** Call at the start of each chat turn. */
  startTurn(): void {
    this.turnSpent = 0;
  }

  get spentThisTurn(): number {
    return this.turnSpent;
  }

  get pending(): number {
    return this.queue.length + this.running;
  }

  onRecord(listener: (record: JobRecord) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  run<T>(spec: JobSpec<T>): Promise<T> {
    const record: JobRecord = {
      id: this.nextId++,
      type: spec.type,
      profileId: spec.profileId ?? this.routes[spec.type],
      status: 'queued',
      attempts: 0,
      estTokensIn: estimateTokens((spec.system ?? '') + spec.prompt),
      estTokensOut: 0,
    };
    this.remember(record);
    return new Promise<T>((resolve, reject) => {
      const job: QueuedJob = { spec: spec as JobSpec<unknown>, record, resolve: resolve as (v: unknown) => void, reject };
      // Stable priority insert: after every job with priority >= this one.
      const p = spec.priority ?? 0;
      const idx = this.queue.findIndex((q) => (q.spec.priority ?? 0) < p);
      if (idx < 0) this.queue.push(job);
      else this.queue.splice(idx, 0, job);
      this.pump();
    });
  }

  private pump(): void {
    while (this.running < this.concurrency && this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job) return;
      this.running++;
      void this.execute(job).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  /**
   * Record a call that ran outside the queue (a decision model's typed answers), so the Backstage job list and the
   * stats show it next to the language model's jobs.
   */
  log(type: string, profileId: string | undefined, ms: number, status: 'ok' | 'failed', error?: string, estTokensIn = 0): void {
    const record: JobRecord = { id: this.nextId++, type, profileId, status, attempts: 1, estTokensIn, estTokensOut: 0, ms };
    if (error) record.error = error;
    this.remember(record);
  }

  private async execute(job: QueuedJob): Promise<void> {
    const { spec, record } = job;
    const maxTokens = spec.maxTokens ?? 400;
    if (this.turnBudget > 0 && this.turnSpent + record.estTokensIn + maxTokens > this.turnBudget) {
      this.finish(record, 'skipped', 'Turn token budget exceeded');
      job.reject(new BudgetExceededError(`Job ${spec.type} skipped: turn budget of ${this.turnBudget} tokens exceeded`));
      return;
    }
    record.status = 'running';
    record.startedAt = this.now();
    this.emit(record);

    const mode = spec.mode ?? 'auto';
    const attempts = Math.max(1, spec.attempts ?? 2);
    let lastError = 'no attempt made';
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (spec.signal?.aborted) {
        lastError = 'aborted';
        break;
      }
      // auto: first attempt uses the JSON schema, retries use the shorter tag-mode prompt.
      const useTags = mode === 'tags' || (mode === 'auto' && attempt > 0);
      record.attempts = attempt + 1;
      record.modeUsed = useTags ? 'tags' : 'json';
      try {
        const reply = await this.model.complete({
          profileId: record.profileId,
          system: spec.system,
          prompt: useTags ? `${spec.prompt}\n\n${tagInstructions(spec.schema)}` : spec.prompt,
          maxTokens,
          jsonSchema: useTags ? undefined : { name: safeName(spec.type), strict: true, value: toJsonSchema(spec.schema) },
          signal: spec.signal,
        });
        const outTokens = estimateTokens(reply);
        record.estTokensOut += outTokens;
        this.turnSpent += record.estTokensIn + outTokens;
        const parsed = spec.schema.safeParse(parseLoose(reply));
        if (parsed.success) {
          this.finish(record, 'ok');
          job.resolve(parsed.data);
          return;
        }
        lastError = `Reply did not match schema: ${z.prettifyError(parsed.error)}`;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    this.finish(record, 'failed', lastError);
    job.reject(new JobFailedError(`Job ${spec.type} failed after ${record.attempts} attempt(s): ${lastError}`));
  }

  private finish(record: JobRecord, status: JobRecord['status'], error?: string): void {
    record.status = status;
    if (error) record.error = error;
    if (record.startedAt !== undefined) record.ms = this.now() - record.startedAt;
    this.emit(record);
  }

  private remember(record: JobRecord): void {
    this.history.push(record);
    if (this.history.length > this.historyLimit) this.history.splice(0, this.history.length - this.historyLimit);
    this.emit(record);
  }

  private emit(record: JobRecord): void {
    for (const l of this.listeners) l(record);
  }
}

/**
 * JSON schema for structured output. Uses the input side of the schema (so lenient defaults and transforms
 * still describe what the model should send), then makes every object strict (all keys required, no extra
 * keys), which OpenAI-style strict mode demands.
 */
export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as Record<string, unknown>;
  delete json.$schema;
  return strictify(json) as Record<string, unknown>;
}

function strictify(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictify);
  if (typeof node !== 'object' || node === null) return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) if (k !== 'default') out[k] = strictify(v);
  if (out.type === 'object' && typeof out.properties === 'object' && out.properties !== null) {
    out.required = Object.keys(out.properties);
    out.additionalProperties = false;
  }
  return out;
}

function safeName(type: string): string {
  return type.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'job';
}
