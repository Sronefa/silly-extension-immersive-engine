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
  for (const [k, v] of Object.entries(save.bulk ?? {})) await bulk.set(k, v);
  for (const [k, v] of Object.entries(save.books ?? {})) if (k.startsWith('lore:')) await host.store.set(k, v);
  await host.saveChat(save.chat);
  return save.chat.id;
}

/** Hand a file to the player: the system's save dialog in the app, a download in a browser. */
export async function saveFileAs(name: string, text: string): Promise<boolean> {
  if (inTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    const path = await save({ defaultPath: name, filters: [{ name: 'Immersive Engine save', extensions: ['json'] }] });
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

/** Let the player pick a save file; resolves with its text, or null when cancelled. */
export async function openFileText(): Promise<string | null> {
  if (inTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readTextFile } = await import('@tauri-apps/plugin-fs');
    const path = await open({ multiple: false, directory: false, filters: [{ name: 'Immersive Engine save', extensions: ['json'] }] });
    return typeof path === 'string' ? readTextFile(path) : null;
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      void f.text().then(resolve);
    };
    input.click();
  });
}
