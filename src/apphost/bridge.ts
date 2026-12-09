import type { HttpCall } from './providers';

/**
 * The app's way out of the web view: network calls to AI providers and the key store. In the Tauri app this is the
 * native side (src-tauri), which adds the key itself; in a plain browser (development and the browser tests) it is
 * the dev server (scripts/app-serve.mjs), which plays the same part.
 */
export interface Bridge {
  readonly kind: 'tauri' | 'dev' | 'memory';
  /** Store a key; resolves with where it went ("keychain", "app-data", ...). */
  secretSet(id: string, value: string): Promise<string>;
  secretHas(id: string): Promise<boolean>;
  secretDelete(id: string): Promise<void>;
  /** One whole request. */
  /** One whole request; with `binary`, the body comes back as base64. */
  request(call: HttpCall & { secretId?: string | undefined; id?: string | undefined; binary?: boolean; timeoutSecs?: number }): Promise<{ status: number; body: string }>;
  /** A streamed request: raw body chunks go to onChunk; resolves with the status once the body ends. */
  stream(call: HttpCall & { secretId?: string | undefined; id?: string | undefined }, onChunk: (text: string) => void): Promise<number>;
  abort(id: string): Promise<void>;
  info(): Promise<{ version: string; os: string; arch: string }>;
}

interface TauriInternals {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
  transformCallback(cb: (msg: unknown) => void, once?: boolean): number;
}

const tauri = (): TauriInternals | undefined => (globalThis as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;

export const inTauri = (): boolean => !!tauri();

const req = (call: HttpCall & { secretId?: string | undefined; id?: string | undefined; binary?: boolean; timeoutSecs?: number }) => ({
  binary: !!call.binary,
  timeoutSecs: call.timeoutSecs ?? null,
  id: call.id ?? null,
  url: call.url,
  method: call.method,
  headers: call.headers,
  body: call.body ?? null,
  secretId: call.secretId ?? null,
  auth: call.auth,
});

/** The Tauri bridge: commands defined in app/src-tauri/src/lib.rs. */
export async function tauriBridge(): Promise<Bridge> {
  const { invoke, Channel } = await import('@tauri-apps/api/core');
  return {
    kind: 'tauri',
    secretSet: (id, value) => invoke<string>('secret_set', { id, value }),
    secretHas: (id) => invoke<boolean>('secret_has', { id }),
    secretDelete: (id) => invoke<void>('secret_delete', { id }),
    request: (call) => invoke<{ status: number; body: string }>('provider_request', { request: req(call) }),
    stream: (call, onChunk) => {
      const channel = new Channel<string>();
      channel.onmessage = onChunk;
      return invoke<number>('provider_stream', { request: req(call), onChunk: channel });
    },
    abort: (id) => invoke<void>('provider_abort', { id }),
    info: () => invoke<{ version: string; os: string; arch: string }>('app_info'),
  };
}

/** The dev server bridge (same contract, over HTTP to the page's own origin). */
export function devBridge(origin = ''): Bridge {
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${origin}/__iee/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) throw new Error(text || `${res.status}`);
    return text ? (JSON.parse(text) as unknown) : undefined;
  };
  return {
    kind: 'dev',
    secretSet: async (id, value) => (await post('secret/set', { id, value })) as string,
    secretHas: async (id) => (await post('secret/has', { id })) as boolean,
    secretDelete: async (id) => void (await post('secret/delete', { id })),
    request: async (call) => (await post('request', req(call))) as { status: number; body: string },
    stream: async (call, onChunk) => {
      const res = await fetch(`${origin}/__iee/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req(call)) });
      const status = Number(res.headers.get('x-iee-status') ?? res.status);
      const reader = res.body?.getReader();
      const dec = new TextDecoder();
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const text = dec.decode(value, { stream: true });
          if (text) onChunk(text);
        }
      }
      return status;
    },
    abort: async (id) => void (await post('abort', { id })),
    info: async () => (await post('info', {})) as { version: string; os: string; arch: string },
  };
}

/** For unit tests: keys in a map, requests answered by a function. */
export function memoryBridge(answer: (call: HttpCall & { secretId?: string | undefined }) => { status: number; body: string } | Promise<{ status: number; body: string }>): Bridge & { secrets: Map<string, string>; calls: (HttpCall & { secretId?: string | undefined })[] } {
  const secrets = new Map<string, string>();
  const calls: (HttpCall & { secretId?: string | undefined })[] = [];
  return {
    kind: 'memory',
    secrets,
    calls,
    secretSet: async (id, value) => {
      secrets.set(id, value);
      return 'memory';
    },
    secretHas: async (id) => !!secrets.get(id),
    secretDelete: async (id) => void secrets.delete(id),
    request: async (call) => {
      calls.push(call);
      return answer(call);
    },
    stream: async (call, onChunk) => {
      calls.push(call);
      const r = await answer(call);
      onChunk(r.body);
      return r.status;
    },
    abort: async () => undefined,
    info: async () => ({ version: 'test', os: 'test', arch: 'test' }),
  };
}

export async function defaultBridge(): Promise<Bridge> {
  return inTauri() ? tauriBridge() : devBridge();
}
