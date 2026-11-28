/**
 * Storage ports the engine core needs. The host adapter implements them; the core never knows
 * whether it runs in SillyTavern, TauriTavern or a test.
 */

/** Small per-chat header that travels with the chat file (SillyTavern chatMetadata). */
export interface HeaderPort {
  read(): unknown;
  write(header: unknown): Promise<void>;
}

/** Bulk async key-value store (IndexedDB through localforage). Values must be structured-cloneable. */
export interface BulkPort {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}
