import type { ConnectionProfile } from '../ai/ports';
import type { Bridge } from './bridge';
import { buildGenerate, buildListModels, errorOf, parseGenerate, parseListModels, ProviderError, StreamParser } from './providers';
import type { ChatTurn, GenerateOptions, ProviderConfig } from './providers';

/** The app's AI setup: providers, and which model does which job. Saved in the app store as "config". */
export interface AiConfig {
  providers: ProviderConfig[];
  /** Profile id of the story model (the narrator). */
  story: string;
  /** Profile id of the side model (tracker, decider, director, barks...); '' = the story model. */
  side: string;
  /** The decider slot (a small fast model such as Jev): memory writes and the engine's decider; '' = the side model. */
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

  profiles(): ConnectionProfile[] {
    return this.config.providers.flatMap((p) => p.models.map((m) => ({ id: profileId(p.id, m), name: `${p.name} · ${m}`, api: p.kind, model: m })));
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
    const call = buildListModels(provider);
    const res = await this.bridge.request({ ...call, secretId: provider.hasKey ? secretIdOf(provider.id) : undefined });
    if (res.status >= 400) throw errorOf(res.status, res.body);
    return parseListModels(provider.kind, res.body);
  }

  /** A tiny round trip to check the key, URL and model; resolves with what the model said. */
  async test(provider: ProviderConfig, model: string): Promise<string> {
    const call = buildGenerate(provider, [{ role: 'user', content: 'Reply with the single word: ready' }], { model, maxTokens: 64 });
    const res = await this.bridge.request({ ...call, secretId: provider.hasKey ? secretIdOf(provider.id) : undefined });
    if (res.status >= 400) throw errorOf(res.status, res.body);
    return parseGenerate(provider.kind, res.body).trim();
  }
}
