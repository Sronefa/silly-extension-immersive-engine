import type { Embedder } from '../memory/embed';
import type { AiClient } from './ai';
import { secretIdOf, splitProfile } from './ai';
import type { Bridge } from './bridge';
import { buildEmbed, errorOf, parseEmbed } from './providers';

/** The memory's meaning search: off, a small model on the device, or a provider's embeddings API. */
export interface MemoryConfig {
  /** Write each reply into the memory and recall from it. */
  enabled: boolean;
  embeddings: 'off' | 'device' | 'provider';
  /** For "device": the model (a Hugging Face ONNX repo). */
  deviceModel: string;
  /** For "device": a Hugging Face mirror to download from ('' = huggingface.co). */
  deviceHost: string;
  /** For "provider": "providerId::model". */
  providerModel: string;
  /** Share of the context for recalled memories and for the story so far (0..0.4 each). */
  recallShare: number;
  storyShare: number;
}

export const DEFAULT_MEMORY: MemoryConfig = { enabled: true, embeddings: 'off', deviceModel: 'Xenova/multilingual-e5-small', deviceHost: '', providerModel: '', recallShare: 0.1, storyShare: 0.12 };

/** Where the on-device runtime's WebAssembly is served from (copied into the app by the build). */
export const ORT_WASM = '/ort/ort-wasm-simd-threaded.asyncify.wasm';

/** Progress of the on-device model download, for the settings page. */
export type DeviceProgress = (p: { file: string; loaded: number; total: number; status: string }) => void;

type Extractor = (texts: string[], o: { pooling: 'mean'; normalize: boolean }) => Promise<{ tolist(): number[][] }>;

/**
 * A small multilingual embedding model run on the device (transformers.js on WebAssembly): downloaded once from
 * Hugging Face, then cached by the webview. e5 models want "query: " and "passage: " in front.
 */
export class DeviceEmbedder implements Embedder {
  readonly id: string;
  private pipe: Promise<Extractor> | null = null;

  constructor(
    readonly model: string,
    private readonly opts: { remoteHost?: string; wasm?: string; onProgress?: DeviceProgress } = {},
  ) {
    this.id = `device:${model}`;
  }

  load(): Promise<Extractor> {
    this.pipe ??= (async () => {
      const t = await import('@huggingface/transformers');
      const onnx = t.env.backends.onnx as { wasm?: { wasmPaths?: string | { wasm?: string; mjs?: string }; numThreads?: number } };
      if (onnx.wasm) {
        onnx.wasm.wasmPaths = { wasm: new URL(this.opts.wasm ?? ORT_WASM, location.href).href };
        // Threads need cross-origin isolation, which the webview does not give.
        onnx.wasm.numThreads = 1;
      }
      if (this.opts.remoteHost) t.env.remoteHost = this.opts.remoteHost;
      t.env.allowLocalModels = false;
      const p = await t.pipeline('feature-extraction', this.model, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (x: unknown) => {
          const e = x as { file?: string; loaded?: number; total?: number; status?: string };
          this.opts.onProgress?.({ file: e.file ?? '', loaded: e.loaded ?? 0, total: e.total ?? 0, status: e.status ?? '' });
        },
      });
      return p as unknown as Extractor;
    })();
    this.pipe.catch(() => (this.pipe = null));
    return this.pipe;
  }

  async embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]> {
    const pipe = await this.load();
    const prefix = /e5/i.test(this.model) ? (kind === 'query' ? 'query: ' : 'passage: ') : '';
    const out = await pipe(
      texts.map((x) => prefix + x),
      { pooling: 'mean', normalize: true },
    );
    return out.tolist().map((v) => Float32Array.from(v));
  }
}

/** A provider's embeddings API (OpenAI-compatible or Gemini), through the native side like every AI call. */
export class ProviderEmbedder implements Embedder {
  readonly id: string;
  constructor(
    private readonly bridge: Bridge,
    private readonly ai: AiClient,
    readonly profile: string,
  ) {
    this.id = `api:${profile}`;
  }

  async embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]> {
    const parts = splitProfile(this.profile);
    const provider = parts && this.ai.config.providers.find((p) => p.id === parts.providerId);
    if (!provider || !parts) throw new Error('The embeddings model is not set up.');
    const res = await this.bridge.request({ ...buildEmbed(provider, parts.model, texts, kind), secretId: provider.hasKey ? secretIdOf(provider.id) : undefined });
    if (res.status >= 400) throw errorOf(res.status, res.body);
    return parseEmbed(provider.kind, res.body).map((v) => Float32Array.from(v));
  }
}
