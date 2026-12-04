import { effect } from '@preact/signals';
import type { EngineApp } from '../app';
import { openGame } from './game';
import { openSheet, show } from './state';
import { NARRATOR_NAME } from '../content/card';

const LOG = '[Immersive Engine]';

/**
 * Land straight in the game (the agreed main screen): when a chat with a character opens, the isometric game opens
 * by itself. A fresh chat with no character yet opens the creator first; once the character is made the game opens
 * with the opening shot. Closing the game keeps it closed in that chat until another chat opens (the drawer's Play
 * tile brings it back).
 */
export function startAutoPlay(app: EngineApp): () => void {
  /** Chats where the game was opened (or the player left it): it is not opened again on its own. */
  const done = new Set<string>();
  /** Chats where the creator was offered. */
  const offered = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = effect(() => {
    const s = app.settings.value;
    const chatId = app.chatId.value;
    const world = app.world.value;
    const ready = app.status.value === 'ready';
    const sheet = openSheet.value;
    void app.logVersion.value;
    void app.activity.value;
    if (!s.enabled || !s.game.autoOpen || !ready || !chatId || !world || done.has(chatId)) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (app.chatId.value !== chatId || done.has(chatId)) return;
      const w = app.world.value;
      if (!w) return;
      const fresh = app.host.getChat().filter((m) => !m.isSystem).length <= 1;
      // A new story with the engine's own narrator: the creator first (title screen, creator, opening shot).
      if (!w.character.created && fresh && s.creator.offer && app.host.getNames().character === NARRATOR_NAME && !offered.has(chatId)) {
        offered.add(chatId);
        show('creator');
        return;
      }
      // Wait for the creator to finish and close.
      if (sheet === 'creator' || openSheet.value === 'creator' || app.activity.value) return;
      done.add(chatId);
      void (async () => {
        const key = `game-opened:${w.id}`;
        let opening: boolean;
        try {
          opening = !(await app.host.bulk.get(key));
          if (opening) await app.host.bulk.set(key, true);
        } catch {
          opening = false;
        }
        await openGame(app, { opening });
      })().catch((error: unknown) => console.error(LOG, 'the game view failed to open by itself', error));
    }, 250);
  });
  return () => {
    stop();
    if (timer) clearTimeout(timer);
  };
}
