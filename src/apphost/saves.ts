import type { AppHost, StoredChat } from './host';
import { inTauri } from './bridge';

/** One save = one file: the story, its world (checkpoints, log, caches), its pictures, maps and lorebooks. */
export interface SaveFile {
  format: 'immersive-engine-save';
  version: 1;
  savedAt: string;
  chat: StoredChat;
  /** Engine storage entries that belong to this story (keys hold its chat id or world id). */
  bulk: Record<string, unknown>;
  /** The app's lorebooks written for this story. */
  books: Record<string, unknown>;
  /** The story's world pack, when it is not built in (so the story opens on a device without it). */
  world?: unknown;
}

const belongs = (key: string, ids: string[]) => ids.some((id) => id && key.includes(id));

export async function exportSave(host: AppHost, chatId: string): Promise<{ name: string; text: string }> {
  const bulk = host.bulkStore;
  const chat = (await host.store.get(`chat:${chatId}`)) as StoredChat | undefined;
  if (!chat) throw new Error('That story was not found');
  const world = (await bulk.get(`iee:world:${chatId}`)) as { worldId?: string } | undefined;
  const ids = [chatId, world?.worldId ?? ''];
  const out: SaveFile = { format: 'immersive-engine-save', version: 1, savedAt: new Date().toISOString(), chat, bulk: {}, books: {} };
  for (const k of await bulk.keys()) if (belongs(k, ids)) out.bulk[k] = await bulk.get(k);
  for (const k of await host.store.keys('lore:')) if (belongs(k, ids)) out.books[k] = await host.store.get(k);
  const pack = chat.meta.world as string | undefined;
  if (pack && pack !== 'aerth') out.world = await host.store.get(`world:${pack}`);
  const safe = chat.title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'story';
  return { name: `${safe}.iesave.json`, text: JSON.stringify(out) };
}

/** Read a save file into this device; a story with the same id is replaced (the file is the newer copy). */
export async function importSave(host: AppHost, text: string): Promise<string> {
  const bulk = host.bulkStore;
  let save: SaveFile;
  try {
    save = JSON.parse(text) as SaveFile;
  } catch {
    throw new Error('This is not an Immersive Engine save file');
  }
  if (save?.format !== 'immersive-engine-save' || !save.chat?.id || !Array.isArray(save.chat.messages)) throw new Error('This is not an Immersive Engine save file');
  if (save.version > 1) throw new Error('This save comes from a newer version of the app; update the app first');
  if (host.chat.value?.id === save.chat.id) await host.openChat(null);
  const pack = save.chat.meta?.world as string | undefined;
  if (save.world && pack && !host.worlds.value.some((w) => w.id === pack)) await host.importWorld(JSON.stringify(save.world));
  for (const [k, v] of Object.entries(save.bulk ?? {})) await bulk.set(k, v);
  for (const [k, v] of Object.entries(save.books ?? {})) if (k.startsWith('lore:')) await host.store.set(k, v);
  await host.saveChat(save.chat);
  return save.chat.id;
}

const onAndroid = () => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

/**
 * Run a system file dialog. On Android a cancelled dialog rejects ("File picker cancelled") where the desktop ones
 * resolve with null: a cancel is not an error to show.
 */
export async function dialog<T>(run: () => Promise<T | null>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    if (/cancel/i.test(error instanceof Error ? error.message : String(error))) return null;
    throw error;
  }
}

/** Hand a file to the player: the system's save dialog in the app, a download in a browser. */
export async function saveFileAs(name: string, text: string): Promise<boolean> {
  if (inTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    const path = await dialog(() => save({ defaultPath: name, filters: [{ name: 'Immersive Engine save', extensions: ['json'] }] }));
    if (!path) return false;
    await writeTextFile(path, text);
    return true;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}

/** Let the player pick a file; resolves with its bytes, or null when cancelled. */
export async function openFileBytes(filter: { name: string; extensions: string[] } = { name: 'Immersive Engine save', extensions: ['json'] }): Promise<Uint8Array | null> {
  if (inTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readFile } = await import('@tauri-apps/plugin-fs');
    // Android filters by file type, and many apps hand over a downloaded .json as a plain binary file, which the
    // picker then greys out: there, any file can be picked, and the reader says when it is the wrong one.
    const path = await dialog(() => open({ multiple: false, directory: false, ...(onAndroid() ? {} : { filters: [filter] }) }));
    return typeof path === 'string' ? readFile(path) : null;
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = filter.extensions.map((e) => `.${e}`).join(',');
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      void f.arrayBuffer().then((b) => resolve(new Uint8Array(b)));
    };
    input.click();
  });
}

/** Let the player pick a save file (or another JSON file); resolves with its text, or null when cancelled. */
export async function openFileText(filter?: { name: string; extensions: string[] }): Promise<string | null> {
  const bytes = await openFileBytes(filter);
  return bytes ? new TextDecoder().decode(bytes) : null;
}
