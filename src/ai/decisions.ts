/**
 * Typed decisions from a decision model such as TypeSafe's Jev: the engine asks named questions about one state and
 * gets back a yes/no probability (noul), one option of a set (choice) or a place on an ordered scale (score). Such a
 * model writes no text: anything that needs words still goes to a language model.
 *
 * Rules this layer follows (from the providers' guidance):
 * - Every question about the same state goes in one request; questions cannot see each other's answers.
 * - Criteria spell out what each answer means, both sides of a yes/no, scale levels from lowest to highest.
 * - Answers are checked before use: a missing, refused or malformed answer is dropped, never taken as a yes.
 * - Thresholds live with the code that asks, tuned on labelled cases (tests/jev).
 */

export interface NoulQuestion {
  type: 'noul';
  instructions: string;
  /** What a true and a false answer mean. */
  criteria?: { readonly true: string; readonly false: string };
}

export interface ChoiceQuestion {
  type: 'choice';
  instructions: string;
  /** Option key -> what it means (2 to 255 options). */
  criteria: Readonly<Record<string, string>>;
}

export interface ScoreQuestion {
  type: 'score';
  instructions: string;
  /** Levels, lowest first (2 to 10). */
  criteria: readonly string[];
}

export type Question = NoulQuestion | ChoiceQuestion | ScoreQuestion;

export interface NoulAnswer {
  type: 'noul';
  /** Probability (0..1) that the true side holds. */
  p: number;
}
export interface ChoiceAnswer {
  type: 'choice';
  choice: string;
  confidence: number;
  probabilities: Record<string, number>;
}
export interface ScoreAnswer {
  type: 'score';
  /** Expected level index, 0 = the first level; may fall between levels. */
  score: number;
  confidence: number;
}
export type Answer = NoulAnswer | ChoiceAnswer | ScoreAnswer;

export type Answers<Q extends Record<string, Question> = Record<string, Question>> = Partial<{
  [K in keyof Q]: Q[K] extends NoulQuestion ? NoulAnswer : Q[K] extends ChoiceQuestion ? ChoiceAnswer : ScoreAnswer;
}>;

export interface DecisionRequest<Q extends Record<string, Question> = Record<string, Question>> {
  /** What the questions are about: a text or a small object with named fields. */
  state: string | Record<string, unknown>;
  questions: Q;
  /** Short label for logs and the Backstage job list ("move", "memory", "recall"...). */
  purpose: string;
  signal?: AbortSignal;
}

/** A decision model the engine can ask. Implemented by the host (the app sends it through its native side). */
export interface DecisionPort {
  /** The model's name, for the Backstage view. */
  readonly label: string;
  decide<Q extends Record<string, Question>>(request: DecisionRequest<Q>): Promise<Answers<Q>>;
}

const finite01 = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= -1e-6 && n <= 1 + 1e-6;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/**
 * Check the raw answers against the questions asked. Keeps only answers of the right type with sane numbers and known
 * labels; everything else (refusals, unknown keys, out-of-range values) is left out, so callers fall back.
 */
export function validateAnswers<Q extends Record<string, Question>>(questions: Q, raw: unknown): Answers<Q> {
  const out: Record<string, Answer> = {};
  if (typeof raw !== 'object' || raw === null) return out as Answers<Q>;
  const src = raw as Record<string, unknown>;
  for (const [key, q] of Object.entries(questions)) {
    const a = src[key] as Record<string, unknown> | undefined;
    if (!a || typeof a !== 'object' || a.type !== q.type) continue;
    if (q.type === 'noul') {
      if (finite01(a.noul)) out[key] = { type: 'noul', p: clamp01(a.noul) };
    } else if (q.type === 'choice') {
      const choice = typeof a.choice === 'string' ? a.choice : '';
      if (!(choice in q.criteria)) continue;
      const probabilities: Record<string, number> = {};
      if (a.probabilities && typeof a.probabilities === 'object') {
        for (const [k, v] of Object.entries(a.probabilities as Record<string, unknown>)) if (k in q.criteria && finite01(v)) probabilities[k] = clamp01(v);
      }
      const confidence = finite01(a.confidence) ? clamp01(a.confidence) : (probabilities[choice] ?? 0.5);
      out[key] = { type: 'choice', choice, confidence, probabilities };
    } else {
      const score = a.score;
      if (typeof score !== 'number' || !Number.isFinite(score) || score < -0.01 || score > q.criteria.length - 1 + 0.01) continue;
      out[key] = { type: 'score', score: Math.max(0, Math.min(q.criteria.length - 1, score)), confidence: finite01(a.confidence) ? clamp01(a.confidence) : 0.5 };
    }
  }
  return out as Answers<Q>;
}

/**
 * Ask, but never throw: no model, a timeout or any failure comes back as no answers, so the caller falls back.
 * `log` hears how long it took and what went wrong (for the Backstage job list).
 */
export async function askSafely<Q extends Record<string, Question>>(
  port: DecisionPort | null | undefined,
  request: DecisionRequest<Q>,
  options: { timeoutMs?: number; log?: (ms: number, error?: string) => void } = {},
): Promise<Answers<Q>> {
  if (!port) return {};
  const t0 = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${options.timeoutMs ?? 4000} ms`)), options.timeoutMs ?? 4000);
    });
    const answers = await Promise.race([port.decide(request), timeout]);
    options.log?.(Date.now() - t0);
    return answers;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    options.log?.(Date.now() - t0, msg);
    console.warn('[Immersive Engine] decision model:', request.purpose, msg);
    return {};
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A score answer as 0..1 of its scale. */
export const scoreShare = (a: ScoreAnswer | undefined, levels: number): number | null => (a ? a.score / Math.max(1, levels - 1) : null);
