/**
 * The app's storage: a key-value store in IndexedDB (kept by the system web view in the app's own data folder).
 * Two stores: "app" for the app's own records (settings, providers, chats) and "bulk" for the engine's bulk port.
 */
export interface KV {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  keys(prefix?: string): Promise<string[]>;
}

export class MemoryKV implements KV {
  constructor(readonly map = new Map<string, unknown>()) {}
  async get(key: string) {
    return structuredClone(this.map.get(key));
  }
  async set(key: string, value: unknown) {
    this.map.set(key, structuredClone(value));
  }
  async remove(key: string) {
    this.map.delete(key);
  }
  async keys(prefix = '') {
    return [...this.map.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
}

const DB_NAME = 'immersive-engine';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const s of ['app', 'bulk']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB did not open'));
  });
}

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });

class IdbKV implements KV {
  constructor(
    private readonly db: IDBDatabase,
    private readonly store: string,
  ) {}
  private tx(mode: IDBTransactionMode) {
    return this.db.transaction(this.store, mode).objectStore(this.store);
  }
  get(key: string) {
    return done(this.tx('readonly').get(key)) as Promise<unknown>;
  }
  async set(key: string, value: unknown) {
    await done(this.tx('readwrite').put(value, key));
  }
  async remove(key: string) {
    await done(this.tx('readwrite').delete(key));
  }
  async keys(prefix = '') {
    const range = prefix ? IDBKeyRange.bound(prefix, `${prefix}￿`) : undefined;
    return ((await done(this.tx('readonly').getAllKeys(range))) as IDBValidKey[]).map(String);
  }
}

/** The app's two stores, or memory ones where IndexedDB is missing. */
export async function openStores(): Promise<{ app: KV; bulk: KV; persistent: boolean }> {
  if (typeof indexedDB === 'undefined') return { app: new MemoryKV(), bulk: new MemoryKV(), persistent: false };
  const db = await openDb();
  // Ask the browser engine not to evict the saves under storage pressure (granted silently in app web views).
  void navigator.storage?.persist?.().catch(() => false);
  return { app: new IdbKV(db, 'app'), bulk: new IdbKV(db, 'bulk'), persistent: true };
}
