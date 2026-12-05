import { hash, words } from './text';

/** Turns texts into vectors for meaning search. On the device (a small multilingual model), or a provider's API. */
export interface Embedder {
  /** Model id: vectors from different models are never compared. */
  readonly id: string;
  embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]>;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * A tiny embedder with no model: hashed words and character trigrams. It finds wording overlap (not meaning), so it
 * is the offline baseline of the test bench and a stand-in in tests.
 */
export class HashEmbedder implements Embedder {
  readonly id: string;
  constructor(private readonly dims = 256) {
    this.id = `hash-${dims}`;
  }
  embed(texts: string[]): Promise<Float32Array[]> {
    return Promise.resolve(
      texts.map((t) => {
        const v = new Float32Array(this.dims);
        for (const w of words(t)) {
          v[parseInt(hash(w), 16) % this.dims]! += 1;
          const p = ` ${w} `;
          for (let i = 0; i + 3 <= p.length; i++) v[parseInt(hash(p.slice(i, i + 3)), 16) % this.dims]! += 0.3;
        }
        return v;
      }),
    );
  }
}

/** Stored vectors of one story for one model, keyed by memory item id and the hash of its text. */
export interface VectorFile {
  model: string;
  items: Record<string, { h: string; v: string }>;
}

const toB64 = (v: Float32Array) => {
  const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return btoa(s);
};
const fromB64 = (s: string) => {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
};

/** Vectors for memory items, computed once per text and kept. */
export class VectorIndex {
  private readonly vecs = new Map<string, { h: string; v: Float32Array }>();
  dirty = false;

  constructor(
    readonly embedder: Embedder,
    file?: VectorFile | null,
  ) {
    if (file && file.model === embedder.id) for (const [id, x] of Object.entries(file.items)) this.vecs.set(id, { h: x.h, v: fromB64(x.v) });
  }

  get(id: string, text: string): Float32Array | undefined {
    const x = this.vecs.get(id);
    return x && x.h === hash(text) ? x.v : undefined;
  }

  /** Embed the items that have no vector for their current text (in batches). Drops vectors of items that are gone. */
  async update(items: { id: string; text: string }[], batch = 16): Promise<void> {
    const keep = new Set(items.map((i) => i.id));
    for (const id of [...this.vecs.keys()])
      if (!keep.has(id)) {
        this.vecs.delete(id);
        this.dirty = true;
      }
    const todo = items.filter((i) => !this.get(i.id, i.text));
    for (let i = 0; i < todo.length; i += batch) {
      const part = todo.slice(i, i + batch);
      const vs = await this.embedder.embed(
        part.map((p) => p.text),
        'passage',
      );
      part.forEach((p, j) => vs[j] && this.vecs.set(p.id, { h: hash(p.text), v: vs[j] }));
      this.dirty = true;
    }
  }

  toFile(): VectorFile {
    return { model: this.embedder.id, items: Object.fromEntries([...this.vecs].map(([id, x]) => [id, { h: x.h, v: toB64(x.v) }])) };
  }
}
