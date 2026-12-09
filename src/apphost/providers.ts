/**
 * AI providers the app talks to by itself: OpenAI-compatible servers (OpenAI, OpenRouter, DeepSeek, local servers
 * like LM Studio, Ollama, KoboldCpp, llama.cpp), Anthropic and Google Gemini, plus decision models (Jev) that answer
 * typed questions instead of writing text. This file only builds requests and
 * reads answers (pure, unit-tested); the bridge sends them, adding the API key on the native side.
 */

export type ProviderKind = 'openai' | 'anthropic' | 'gemini' | 'decisions';

export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  /** Shown in menus ("OpenRouter", "My LM Studio"). */
  name: string;
  /** API base URL; empty means the provider's default. */
  baseUrl: string;
  /** True when a key is saved for it (the key itself never leaves the native side). */
  hasKey: boolean;
  /** Models picked from the provider's list or typed in. */
  models: string[];
}

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GenerateOptions {
  model: string;
  maxTokens: number;
  /** Ask for JSON matching this schema (providers that cannot are told in the prompt instead). */
  jsonSchema?: { name: string; value: Record<string, unknown> } | undefined;
  stream?: boolean;
  /** Sampling temperature; left out when undefined (newer Anthropic models refuse it). */
  temperature?: number | undefined;
}

/** How the native side adds the key: an Authorization bearer, or a provider header. */
export type AuthStyle = 'bearer' | 'x-api-key' | 'x-goog-api-key' | 'none';

export interface HttpCall {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  auth: AuthStyle;
}

export const DEFAULT_BASE: Record<ProviderKind, string> = {
  openai: 'https://openrouter.ai/api/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  decisions: 'https://nano-gpt.com/api/v1/decisions',
};

/** Suggested models when the list cannot be fetched (the setup screen lets you type any id). */
export const SUGGESTED_MODELS: Record<ProviderKind, { story: string; side: string }> = {
  openai: { story: 'anthropic/claude-opus-5-5', side: 'anthropic/claude-haiku-5-5' },
  anthropic: { story: 'claude-opus-5-5', side: 'claude-haiku-5-5' },
  gemini: { story: 'gemini-2.5-pro', side: 'gemini-2.5-flash' },
  decisions: { story: 'typesafe/jev-latest', side: 'typesafe/jev-1.13' },
};

/** Jev ids per service: NanoGPT and AI/ML API use typesafe/..., OpenRouter typesafe/jev-1.14, TypeSafe itself jev-latest. */
export const DECISION_MODELS = ['typesafe/jev-latest', 'typesafe/jev-1.14', 'typesafe/jev-1.13', 'jev-latest', 'typesafe/jev'];

export const KIND_LABEL: Record<ProviderKind, string> = {
  openai: 'OpenAI-compatible (OpenRouter, OpenAI, local servers)',
  anthropic: 'Anthropic (Claude)',
  gemini: 'Google Gemini',
  decisions: 'Decision model (Jev via NanoGPT, OpenRouter, TypeSafe, AI/ML API)',
};

const trimSlash = (s: string) => s.replace(/\/+$/, '');
/**
 * An address typed without its scheme ("192.168.1.20:1234/v1", "openrouter.ai/api/v1") gets one: http for a local
 * server (an IP, localhost or .local name, or one with a port), https for anything else.
 */
export function withScheme(url: string): string {
  const u = url.trim();
  if (!u || /^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return u;
  const host = u.replace(/^\/\//, '').split('/')[0]!;
  const local = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?$/i.test(host) || /\.(local|lan|home)(:\d+)?$/i.test(host) || /:\d+$/.test(host);
  return `${local ? 'http' : 'https'}://${u.replace(/^\/\//, '')}`;
}
export const baseOf = (p: Pick<ProviderConfig, 'kind' | 'baseUrl'>) => trimSlash(withScheme(p.baseUrl) || DEFAULT_BASE[p.kind]);

/**
 * Fold the conversation into strict alternation, first turn from the user: system turns after the first become
 * bracketed notes in the user turn they sit next to (works on every model, unlike mid-chat system roles).
 */
export function foldTurns(turns: ChatTurn[]): { system: string; turns: { role: 'user' | 'assistant'; content: string }[] } {
  const systemParts: string[] = [];
  let i = 0;
  for (; i < turns.length && turns[i]!.role === 'system'; i++) systemParts.push(turns[i]!.content);
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  for (; i < turns.length; i++) {
    const t = turns[i]!;
    const role = t.role === 'assistant' ? 'assistant' : 'user';
    const content = t.role === 'system' ? `[${t.content}]` : t.content;
    if (!content.trim()) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += `\n\n${content}`;
    else out.push({ role, content });
  }
  if (out[0]?.role !== 'user') out.unshift({ role: 'user', content: '[Begin.]' });
  // The model must answer a user turn; a story that ends on the narrator gets a nudge.
  if (out[out.length - 1]!.role === 'assistant') out.push({ role: 'user', content: '[Continue.]' });
  return { system: systemParts.join('\n\n'), turns: out };
}

/** The HTTP call for one generation. */
export function buildGenerate(p: Pick<ProviderConfig, 'kind' | 'baseUrl'>, turns: ChatTurn[], o: GenerateOptions): HttpCall {
  if (p.kind === 'decisions') throw new ProviderError('A decision model (Jev) answers questions but writes no text: pick a language model for this job.');
  const base = baseOf(p);
  const json = { 'content-type': 'application/json' };
  if (p.kind === 'openai') {
    // OpenAI-compatible servers take system turns anywhere; keep the order as written.
    const body: Record<string, unknown> = { model: o.model, messages: turns.filter((t) => t.content.trim()), max_tokens: o.maxTokens, stream: !!o.stream };
    if (o.temperature !== undefined) body.temperature = o.temperature;
    if (o.jsonSchema) body.response_format = { type: 'json_schema', json_schema: { name: o.jsonSchema.name, schema: o.jsonSchema.value, strict: false } };
    return { url: `${base}/chat/completions`, method: 'POST', headers: { ...json, 'HTTP-Referer': 'https://github.com/Sronefa/silly-extension-immersive-engine', 'X-Title': 'Immersive Engine' }, body: JSON.stringify(body), auth: 'bearer' };
  }
  const { system, turns: folded } = foldTurns(turns);
  if (p.kind === 'anthropic') {
    const body: Record<string, unknown> = { model: o.model, max_tokens: o.maxTokens, messages: folded, stream: !!o.stream };
    if (system) body.system = system;
    if (o.jsonSchema) body.output_config = { format: { type: 'json_schema', schema: o.jsonSchema.value } };
    return { url: `${base}/v1/messages`, method: 'POST', headers: { ...json, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(body), auth: 'x-api-key' };
  }
  const generationConfig: Record<string, unknown> = { maxOutputTokens: o.maxTokens };
  if (o.temperature !== undefined) generationConfig.temperature = o.temperature;
  if (o.jsonSchema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseJsonSchema = o.jsonSchema.value;
  }
  const body: Record<string, unknown> = {
    contents: folded.map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] })),
    generationConfig,
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const model = o.model.replace(/^models\//, '');
  const url = o.stream ? `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse` : `${base}/models/${encodeURIComponent(model)}:generateContent`;
  return { url, method: 'POST', headers: json, body: JSON.stringify(body), auth: 'x-goog-api-key' };
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** A readable error from a failed call's body. */
export function errorOf(status: number, body: string): ProviderError {
  let msg = body.slice(0, 300);
  try {
    const j = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    msg = (typeof j.error === 'string' ? j.error : j.error?.message) ?? j.message ?? msg;
  } catch {
    // not JSON
  }
  const hint = status === 401 || status === 403 ? ' (check the API key)' : status === 404 ? ' (check the URL and the model name)' : status === 429 ? ' (rate limit or no credit left)' : '';
  return new ProviderError(`${status}: ${msg}${hint}`, status);
}

/** The text of a whole (not streamed) answer. */
export function parseGenerate(kind: ProviderKind, body: string): string {
  const j = JSON.parse(body) as Record<string, unknown>;
  if (kind === 'openai') {
    const c = (j.choices as { message?: { content?: unknown }; text?: string }[] | undefined)?.[0];
    const content = c?.message?.content ?? c?.text;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.map((p: { text?: string }) => p.text ?? '').join('');
    throw new ProviderError('The answer had no text');
  }
  if (kind === 'anthropic') {
    if (j.stop_reason === 'refusal') throw new ProviderError('The model declined this request');
    const blocks = (j.content as { type: string; text?: string }[] | undefined) ?? [];
    return blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
  }
  const cand = (j.candidates as { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] | undefined)?.[0];
  if (!cand) throw new ProviderError(`No answer (${JSON.stringify(j.promptFeedback ?? {}).slice(0, 120)})`);
  return (cand.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
}

/**
 * Reads a server-sent event stream piece by piece and yields the text deltas. Feed it raw chunks as they come.
 */
export class StreamParser {
  private buf = '';
  constructor(private readonly kind: ProviderKind) {}

  push(chunk: string): string {
    this.buf += chunk;
    let out = '';
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).replace(/\r$/, '');
      this.buf = this.buf.slice(nl + 1);
      out += this.line(line);
    }
    return out;
  }

  /** Whatever is left once the stream ends. */
  end(): string {
    const rest = this.buf;
    this.buf = '';
    return rest ? this.line(rest) : '';
  }

  private line(line: string): string {
    if (!line.startsWith('data:')) return '';
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return '';
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return '';
    }
    if (j.error) throw new ProviderError(typeof j.error === 'string' ? j.error : ((j.error as { message?: string }).message ?? 'stream error'));
    if (this.kind === 'openai') {
      const d = (j.choices as { delta?: { content?: string } }[] | undefined)?.[0]?.delta?.content;
      return typeof d === 'string' ? d : '';
    }
    if (this.kind === 'anthropic') {
      if (j.type === 'content_block_delta') {
        const d = j.delta as { type?: string; text?: string };
        return d.type === 'text_delta' ? (d.text ?? '') : '';
      }
      if (j.type === 'message_delta' && (j.delta as { stop_reason?: string })?.stop_reason === 'refusal') throw new ProviderError('The model declined this request');
      return '';
    }
    const parts = (j.candidates as { content?: { parts?: { text?: string; thought?: boolean }[] } }[] | undefined)?.[0]?.content?.parts ?? [];
    return parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('');
  }
}

/** The HTTP call that lists a provider's models. */
export function buildListModels(p: Pick<ProviderConfig, 'kind' | 'baseUrl'>): HttpCall {
  if (p.kind === 'decisions') throw new ProviderError('Decision services have no model list here: pick a Jev id from the suggestions.');
  const base = baseOf(p);
  if (p.kind === 'openai') return { url: `${base}/models`, method: 'GET', headers: {}, auth: 'bearer' };
  if (p.kind === 'anthropic') return { url: `${base}/v1/models?limit=1000`, method: 'GET', headers: { 'anthropic-version': '2023-06-01' }, auth: 'x-api-key' };
  return { url: `${base}/models?pageSize=1000`, method: 'GET', headers: {}, auth: 'x-goog-api-key' };
}

export function parseListModels(kind: ProviderKind, body: string): string[] {
  const j = JSON.parse(body) as { data?: { id: string }[]; models?: { name: string; supportedGenerationMethods?: string[] }[] };
  if (kind === 'gemini') {
    return (j.models ?? []).filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
  }
  return (j.data ?? []).map((m) => m.id).sort();
}

/** An embeddings call (OpenAI-compatible /embeddings or Gemini batchEmbedContents; Anthropic has none). */
export function buildEmbed(p: Pick<ProviderConfig, 'kind' | 'baseUrl'>, model: string, texts: string[], kind: 'query' | 'passage'): HttpCall {
  const base = baseOf(p);
  if (p.kind === 'gemini') {
    const name = model.startsWith('models/') ? model : `models/${model}`;
    return {
      url: `${base}/${name}:batchEmbedContents`,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requests: texts.map((text) => ({ model: name, content: { parts: [{ text }] }, taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT' })) }),
      auth: 'x-goog-api-key',
    };
  }
  if (p.kind === 'anthropic') throw new ProviderError('Anthropic has no embeddings API: pick another provider for memory search.');
  if (p.kind === 'decisions') throw new ProviderError('A decision model has no embeddings: pick another provider for memory search.');
  return { url: `${base}/embeddings`, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input: texts }), auth: 'bearer' };
}

export function parseEmbed(kind: ProviderKind, body: string): number[][] {
  const j = JSON.parse(body) as { data?: { embedding: number[]; index?: number }[]; embeddings?: { values: number[] }[] };
  if (kind === 'gemini') return (j.embeddings ?? []).map((e) => e.values);
  return [...(j.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding);
}

/**
 * The decisions endpoint for a decision-model provider. A full endpoint is used as typed; a bare service address gets
 * its known path (OpenRouter /api/alpha/decisions, TypeSafe /v1/systemone, others /decisions).
 */
export function decisionsUrl(p: Pick<ProviderConfig, 'baseUrl'>): string {
  const base = trimSlash(withScheme(p.baseUrl) || DEFAULT_BASE.decisions);
  if (/\/(decisions|systemone)$/.test(base)) return base;
  let host: string;
  try {
    host = new URL(base).hostname;
  } catch {
    return `${base}/decisions`;
  }
  if (host.endsWith('openrouter.ai')) return 'https://openrouter.ai/api/alpha/decisions';
  if (host === 'api.typesafe.ai') return 'https://api.typesafe.ai/v1/systemone';
  if (host.endsWith('nano-gpt.com') && !/\/api\/v1$/.test(base)) return `${base}/api/v1/decisions`;
  return `${base}/decisions`;
}

/** One decision request: the state and the named questions, as every Jev service takes them. */
export function buildDecide(p: Pick<ProviderConfig, 'baseUrl'>, model: string, state: unknown, questions: Record<string, unknown>): HttpCall {
  return { url: decisionsUrl(p), method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, state, questions }), auth: 'bearer' };
}

/** The raw answers map of a decision reply (top-level "answers" on NanoGPT/OpenRouter/AI-ML; TypeSafe nests the same). */
export function parseDecide(body: string): { answers: unknown; model: string | null; inputTokens: number | null } {
  const j = JSON.parse(body) as { answers?: unknown; model?: unknown; usage?: { input_tokens?: unknown } };
  if (!j || typeof j !== 'object') throw new ProviderError('The decision model sent no answers');
  return { answers: j.answers ?? j, model: typeof j.model === 'string' ? j.model : null, inputTokens: typeof j.usage?.input_tokens === 'number' ? j.usage.input_tokens : null };
}
