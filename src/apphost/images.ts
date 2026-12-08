import type { ImagePort, ImageRequest } from '../host/types';
import type { Bridge } from './bridge';
import { errorOf, ProviderError, withScheme } from './providers';
import type { HttpCall } from './providers';

/**
 * Picture makers the app talks to: OpenAI-compatible image APIs, A1111/Forge and ComfyUI. Copying the prompt into
 * any other tool stays the fallback that always works (the engine offers it when none is set up).
 */
export type ImageKind = 'off' | 'openai' | 'a1111' | 'comfyui';

export interface ImageConfig {
  kind: ImageKind;
  baseUrl: string;
  hasKey: boolean;
  /** OpenAI-compatible: the model (gpt-image-1, dall-e-3...). ComfyUI: the checkpoint file. */
  model: string;
  steps: number;
}

export const DEFAULT_IMAGES: ImageConfig = { kind: 'off', baseUrl: '', hasKey: false, model: '', steps: 24 };
export const IMAGE_SECRET = 'images';

export const IMAGE_BASE: Record<Exclude<ImageKind, 'off'>, string> = {
  openai: 'https://api.openai.com/v1',
  a1111: 'http://127.0.0.1:7860',
  comfyui: 'http://127.0.0.1:8188',
};

const base = (c: ImageConfig) => (withScheme(c.baseUrl) || (c.kind === 'off' ? '' : IMAGE_BASE[c.kind])).replace(/\/+$/, '');
const snap = (n: number | undefined, d: number) => Math.max(256, Math.min(2048, Math.round((n ?? d) / 64) * 64));

/** The size an OpenAI-style API accepts closest to the wanted shape. */
export function openAiSize(w = 1024, h = 1024): string {
  const r = w / h;
  return r > 1.2 ? '1536x1024' : r < 0.83 ? '1024x1536' : '1024x1024';
}

/** A plain text-to-image graph for ComfyUI (checkpoint, prompt, negative, size, steps). */
export function comfyWorkflow(c: ImageConfig, req: ImageRequest, seed: number): Record<string, unknown> {
  return {
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: c.model || 'model.safetensors' } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width: snap(req.width, 832), height: snap(req.height, 1216), batch_size: 1 } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: req.prompt, clip: ['4', 1] } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: req.negative ?? '', clip: ['4', 1] } },
    '3': { class_type: 'KSampler', inputs: { seed, steps: c.steps, cfg: 6, sampler_name: 'euler_ancestral', scheduler: 'normal', denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'immersive-engine', images: ['8', 0] } },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class AppImages implements ImagePort {
  constructor(
    private readonly bridge: Bridge,
    private readonly config: () => ImageConfig,
  ) {}

  available(): boolean {
    const c = this.config();
    return c.kind !== 'off' && (c.kind !== 'openai' || c.hasKey || !!c.baseUrl.trim());
  }

  private async call(c: ImageConfig, call: HttpCall, binary = false) {
    const res = await this.bridge.request({ ...call, secretId: c.hasKey ? IMAGE_SECRET : undefined, binary });
    if (res.status >= 400) throw errorOf(res.status, binary ? atob(res.body).slice(0, 300) : res.body);
    return res.body;
  }

  async generate(req: ImageRequest): Promise<string> {
    const c = this.config();
    const json = { 'content-type': 'application/json' };
    if (c.kind === 'openai') {
      const body: Record<string, unknown> = { model: c.model || 'gpt-image-1', prompt: req.negative ? `${req.prompt}\nAvoid: ${req.negative}` : req.prompt, n: 1, size: openAiSize(req.width, req.height) };
      if (/^dall-e/.test(c.model)) body.response_format = 'b64_json';
      const out = JSON.parse(await this.call(c, { url: `${base(c)}/images/generations`, method: 'POST', headers: json, body: JSON.stringify(body), auth: 'bearer' })) as { data?: { b64_json?: string; url?: string }[] };
      const img = out.data?.[0];
      if (img?.b64_json) return `data:image/png;base64,${img.b64_json}`;
      if (img?.url) return img.url;
      throw new ProviderError('The image API sent back no picture');
    }
    if (c.kind === 'a1111') {
      const body = { prompt: req.prompt, negative_prompt: req.negative ?? '', width: snap(req.width, 832), height: snap(req.height, 1216), steps: c.steps, cfg_scale: 6, sampler_name: 'Euler a' };
      const out = JSON.parse(await this.call(c, { url: `${base(c)}/sdapi/v1/txt2img`, method: 'POST', headers: json, body: JSON.stringify(body), auth: 'bearer' })) as { images?: string[] };
      const img = out.images?.[0];
      if (!img) throw new ProviderError('A1111/Forge sent back no picture');
      return img.startsWith('data:') ? img : `data:image/png;base64,${img}`;
    }
    if (c.kind === 'comfyui') {
      const seed = Math.floor(Math.random() * 2 ** 31);
      const queued = JSON.parse(await this.call(c, { url: `${base(c)}/prompt`, method: 'POST', headers: json, body: JSON.stringify({ prompt: comfyWorkflow(c, req, seed), client_id: 'immersive-engine' }), auth: 'bearer' })) as { prompt_id?: string };
      if (!queued.prompt_id) throw new ProviderError('ComfyUI did not queue the picture');
      for (let i = 0; i < 300; i++) {
        await sleep(i < 10 ? 500 : 1500);
        const hist = JSON.parse(await this.call(c, { url: `${base(c)}/history/${queued.prompt_id}`, method: 'GET', headers: {}, auth: 'bearer' })) as Record<string, { outputs?: Record<string, { images?: { filename: string; subfolder: string; type: string }[] }> }>;
        const outputs = hist[queued.prompt_id]?.outputs;
        const img = outputs && Object.values(outputs).flatMap((o) => o.images ?? [])[0];
        if (!img) continue;
        const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder, type: img.type });
        return `data:image/png;base64,${await this.call(c, { url: `${base(c)}/view?${q}`, method: 'GET', headers: {}, auth: 'bearer' }, true)}`;
      }
      throw new ProviderError('ComfyUI took too long');
    }
    throw new ProviderError('No image generator is set up; copy the prompt instead.');
  }
}
