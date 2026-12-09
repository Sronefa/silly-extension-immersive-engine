import type { ConnectionProfile } from '../ai/ports';
import type { Bridge } from './bridge';
import { buildDecide, buildGenerate, buildListModels, errorOf, parseDecide, parseGenerate, parseListModels, ProviderError, StreamParser } from './providers';
import { DECISION_MODELS } from './providers';
import type { ChatTurn, GenerateOptions, ProviderConfig } from './providers';

/** The app's AI setup: providers, and which model does which job. Saved in the app store as "config". */
export interface AiConfig {
  providers: ProviderConfig[];
  /** Profile id of the story model (the narrator). */
  story: string;
  /** Profile id of the side model (tracker, decider, director, barks...); '' = the story model. */
  side: string;
  /**
   * The decider slot: a decision model (Jev) answers the typed questions (what a move needs, memory scores, recall
   * order, which optional trackers wake) and the side model keeps the writing; a language model here takes the
   * memory writing and the engine's decider itself. '' = the side model does it all.
   */
  decider: string;
  /** Context window to fill, in tokens (the reply's room comes on top). */
  context: number;
  /** Longest story reply, in tokens. */
  reply: number;
  /** Stream story replies as they are written. */
  stream: boolean;
}

export const DEFAULT_CONFIG: AiConfig = { providers: [], story: '', side: '', decider: '', context: 16000, reply: 900, stream: true };

/** A profile is one model of one provider: "providerId::model". */
export const profileId = (providerId: string, model: string) => `${providerId}::${model}`;
export function splitProfile(id: string): { providerId: string; model: string } | null {
  const at = id.indexOf('::');
  return at > 0 ? { providerId: id.slice(0, at), model: id.slice(at + 2) } : null;
}
export const secretIdOf = (providerId: string) => `provider:${providerId}`;

let seq = 0;

export class AiClient {
  constructor(
    private readonly bridge: Bridge,
    public config: AiConfig,
  ) {}

  /** Language-model profiles (they write text): the storyteller, side jobs, memory writing. */
  profiles(): ConnectionProfile[] {
    return this.config.providers.filter((p) => p.kind !== 'decisions').flatMap((p) => p.models.map((m) => ({ id: profileId(p.id, m), name: `${p.name} · ${m}`, api: p.kind, model: m })));
  }

  /** Profiles for the decider slot: decision models first, then the language models. */
  deciderProfiles(): ConnectionProfile[] {
    const decisions = this.config.providers.filter((p) => p.kind === 'decisions').flatMap((p) => p.models.map((m) => ({ id: profileId(p.id, m), name: `${p.name} · ${m} (decision model)`, api: p.kind, model: m })));
    return [...decisions, ...this.profiles()];
  }

  /** True when the profile is a decision model (typed answers, no text). */
  isDecisionProfile(id: string | undefined): boolean {
    const parts = id ? splitProfile(id) : null;
    return !!parts && this.config.providers.some((p) => p.id === parts.providerId && p.kind === 'decisions');
  }

  /** One request to a decision model; resolves with the raw answers (checked by the caller). */
  async decide(profile: string, state: unknown, questions: Record<string, unknown>, signal?: AbortSignal): Promise<{ answers: unknown; model: string | null; inputTokens: number | null }> {
    const parts = splitProfile(profile);
    const provider = parts && this.config.providers.find((p) => p.id === parts.providerId && p.kind === 'decisions');
    if (!provider || !parts) throw new ProviderError('No decision model is set up.');
    const id = `d${Date.now().toString(36)}-${++seq}`;
    const onAbort = () => void this.bridge.abort(id);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await this.bridge.request({ ...buildDecide(provider, parts.model, state, questions), id, secretId: provider.hasKey ? secretIdOf(provider.id) : undefined, timeoutSecs: 15 });
      if (res.status >= 400) throw errorOf(res.status, res.body);
      return parseDecide(res.body);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private resolve(id: string | undefined): { provider: ProviderConfig; model: string } {
    const want = id || this.config.story;
    const parts = splitProfile(want) ?? splitProfile(this.config.story);
    const provider = parts && this.config.providers.find((p) => p.id === parts.providerId);
    if (!provider || !parts) throw new ProviderError('No AI model is set up yet: open Settings → AI models.');
    return { provider, model: parts.model };
  }

  /**
   * One generation. With onToken, the answer streams (where the provider can) and each new piece of text is passed
   * on; the full text is returned either way. Abort with the signal.
   */
  async generate(profile: string | undefined, turns: ChatTurn[], options: Omit<GenerateOptions, 'model' | 'stream'>, onToken?: (delta: string) => void, signal?: AbortSignal): Promise<string> {
    const { provider, model } = this.resolve(profile);
    const stream = !!onToken && this.config.stream;
    const call = buildGenerate(provider, turns, { ...options, model, stream });
    const id = `g${Date.now().toString(36)}-${++seq}`;
    const secretId = provider.hasKey ? secretIdOf(provider.id) : undefined;
    const onAbort = () => void this.bridge.abort(id);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      if (!stream) {
        const res = await this.bridge.request({ ...call, id, secretId });
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        if (res.status >= 400) throw errorOf(res.status, res.body);
        const text = parseGenerate(provider.kind, res.body);
        onToken?.(text);
        return text;
      }
      const parser = new StreamParser(provider.kind);
      let text = '';
      let raw = '';
      let failed = false;
      const status = await this.bridge.stream({ ...call, id, secretId }, (chunk) => {
        if (failed) return;
        raw += chunk;
        const d = parser.push(chunk);
        if (d) {
          text += d;
          onToken?.(d);
        }
      });
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      if (status >= 400) {
        failed = true;
        throw errorOf(status, raw);
      }
      const rest = parser.end();
      if (rest) {
        text += rest;
        onToken?.(rest);
      }
      // A server that ignored "stream" answers with one JSON body.
      if (!text && raw.trim().startsWith('{')) {
        text = parseGenerate(provider.kind, raw);
        onToken?.(text);
      }
      return text;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /** The provider's model list. */
  async listModels(provider: ProviderConfig): Promise<string[]> {
    if (provider.kind === 'decisions') return [...DECISION_MODELS];
    const call = buildListModels(provider);
    const res = await this.bridge.request({ ...call, secretId: provider.hasKey ? secretIdOf(provider.id) : undefined });
    if (res.status >= 400) throw errorOf(res.status, res.body);
    return parseListModels(provider.kind, res.body);
  }

  /** A tiny round trip to check the key, URL and model; resolves with what the model said. */
  async test(provider: ProviderConfig, model: string): Promise<string> {
    if (provider.kind === 'decisions') {
      const t0 = Date.now();
      const res = await this.bridge.request({
        ...buildDecide(provider, model, 'The innkeeper slides a mug of ale across the counter.', { drink: { type: 'noul', instructions: 'Is someone being served a drink?', criteria: { true: 'A drink is served.', false: 'No drink is served.' } } }),
        secretId: provider.hasKey ? secretIdOf(provider.id) : undefined,
        timeoutSecs: 15,
      });
      if (res.status >= 400) throw errorOf(res.status, res.body);
      const a = (parseDecide(res.body).answers as { drink?: { noul?: unknown } }).drink?.noul;
      if (typeof a !== 'number') throw new ProviderError('The decision model answered, but not in the expected shape');
      return `${Math.round(a * 100)}% sure a drink was served, in ${Date.now() - t0} ms`;
    }
    const call = buildGenerate(provider, [{ role: 'user', content: 'Reply with the single word: ready' }], { model, maxTokens: 64 });
    const res = await this.bridge.request({ ...call, secretId: provider.hasKey ? secretIdOf(provider.id) : undefined });
    if (res.status >= 400) throw errorOf(res.status, res.body);
    return parseGenerate(provider.kind, res.body).trim();
  }
}
