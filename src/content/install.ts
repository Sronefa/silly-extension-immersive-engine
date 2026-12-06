import { effect } from '@preact/signals';
import type { EngineApp } from '../app';
import type { ContentPort } from '../host/types';
import { embedCard } from './png';
import {
  CONTENT_TAG,
  CONTENT_VERSION,
  LOREBOOK_NAME,
  NARRATOR_AVATAR,
  NARRATOR_NAME,
  PERSONA_AVATAR,
  PERSONA_DESCRIPTION,
  PERSONA_NAME,
  PERSONA_TITLE,
  narratorCard,
  worldInfoEntries,
} from './card';

export interface ContentArt {
  narrator: Uint8Array;
  player: Uint8Array;
}

export interface InstallResult {
  /** What was added or updated, in words. */
  changed: string[];
  /** The card was not there before (a first install, not an update). */
  fresh: boolean;
  /** Avatar id of the narrator card, or null when it could not be installed. */
  narrator: string | null;
}

/** Art is a lazy chunk: it is only fetched when something has to be installed. */
const defaultArt = async (): Promise<ContentArt> => (await import('./art')).ART;

/**
 * Make sure the narrator card, its world lorebook and the player persona are installed and current. Each piece is
 * only written when it is missing or older than CONTENT_VERSION. The persona is connected to the card, so the host
 * picks it by itself in the narrator's chats.
 */
export async function ensureContent(port: ContentPort, loadArt: () => Promise<ContentArt> = defaultArt): Promise<InstallResult> {
  const changed: string[] = [];
  let art: ContentArt | null = null;
  const getArt = async () => (art ??= await loadArt());

  const card = port.findCard(NARRATOR_AVATAR, CONTENT_TAG);
  const fresh = !card;
  const outdated = !card || card.version < CONTENT_VERSION;

  if (outdated || !(await port.hasLorebook(LOREBOOK_NAME))) {
    await port.saveLorebook(LOREBOOK_NAME, worldInfoEntries());
    changed.push('world lorebook');
  }

  let narrator = card?.avatar ?? null;
  if (outdated) {
    const png = embedCard((await getArt()).narrator, narratorCard().json);
    narrator = await port.importCard(png, NARRATOR_AVATAR, card?.avatar);
    changed.push(`narrator card “${NARRATOR_NAME}”`);
  }

  const personaName = port.personaName(PERSONA_AVATAR);
  if (narrator && (personaName === null || personaName === '[Unnamed Persona]' || port.personaVersion(PERSONA_AVATAR) < CONTENT_VERSION)) {
    await port.savePersona({
      avatar: PERSONA_AVATAR,
      png: (await getArt()).player,
      name: PERSONA_NAME,
      description: PERSONA_DESCRIPTION,
      title: PERSONA_TITLE,
      version: CONTENT_VERSION,
      connectTo: narrator,
    });
    changed.push('player persona');
  }
  return { changed, fresh, narrator };
}

/** Open the narrator card (installing it first if needed). Resolves false when the host cannot. */
export async function openNarrator(app: EngineApp): Promise<boolean> {
  const port = app.host.content;
  if (!port) return false;
  let avatar = port.findCard(NARRATOR_AVATAR, CONTENT_TAG)?.avatar ?? null;
  if (!avatar) avatar = (await ensureContent(port)).narrator;
  if (!avatar) return false;
  if (port.openCardAvatar() === avatar) return true;
  return port.openCard(avatar);
}

/**
 * Keep the engine's content in place while the engine is on: install on start and whenever the engine is switched
 * on, open the narrator after the first install and when switched on, and keep the persona's name in step with the
 * character made in the creator.
 */
export function startContent(app: EngineApp): () => void {
  const port = app.host.content;
  if (!port) return () => undefined;
  let wasOn: boolean | null = null;
  let busy = false;

  const run = async (switchedOn: boolean) => {
    if (busy) return;
    busy = true;
    try {
      const result = await ensureContent(port);
      if (result.changed.length) {
        port.notify(result.fresh ? `Installed the ${result.changed.join(', ')}.` : `Updated the ${result.changed.join(', ')}.`, 'success');
        console.info('[Immersive Engine] content:', result.changed.join(', '));
      }
      const firstOpen = !app.settings.value.content.opened;
      if (result.narrator && (switchedOn || firstOpen) && port.openCardAvatar() !== result.narrator) {
        await port.openCard(result.narrator);
      }
      if (firstOpen) app.updateSettings((s) => ({ ...s, content: { ...s.content, opened: true } }));
    } catch (error) {
      console.error('[Immersive Engine] could not install its narrator card and persona', error);
      port.notify('Could not install the narrator card and persona; see the console.', 'warning');
    } finally {
      busy = false;
    }
  };

  const stopInstall = effect(() => {
    const s = app.settings.value;
    const on = s.enabled && s.content.install;
    const status = app.status.value;
    if (status === 'starting') return;
    const prev = wasOn;
    wasOn = on;
    if (on && prev !== true) void run(prev === false);
  });

  // In the narrator's chats the engine persona and the world's player share one name: a world with no player name
  // takes the persona's; after that, the persona takes the world's (so {{user}} matches).
  const syncName = () => {
    const world = app.world.value;
    if (!world || app.status.value !== 'ready' || !app.settings.value.enabled) return;
    if (port.openCardAvatar() !== NARRATOR_AVATAR || !port.personaActive(PERSONA_AVATAR)) return;
    const persona = port.personaName(PERSONA_AVATAR) ?? '';
    if (persona === '[Unnamed Persona]') return;
    const name = world.player.name.trim();
    if (!name) {
      // A world without a player name yet takes the persona's.
      if (persona && app.host.getNames().user !== persona) void port.renamePersona(PERSONA_AVATAR, persona);
      if (persona) app.dispatch([{ type: 'player.set', payload: { name: persona } }], { source: 'engine' });
    } else if (persona !== name || app.host.getNames().user !== name) {
      // Once the world has a name (the creator's character, or one set in the edit panel), the persona follows it.
      void port.renamePersona(PERSONA_AVATAR, name.slice(0, 100)).catch((e) => console.warn('[Immersive Engine] persona rename failed', e));
    }
  };
  const stopName = effect(() => {
    void app.world.value;
    void app.status.value;
    syncName();
  });
  // The host picks the connected persona a moment after the chat opens: look again then.
  const timers: ReturnType<typeof setTimeout>[] = [];
  const offChat = app.host.on('chat-changed', () => {
    for (const ms of [600, 2000]) timers.push(setTimeout(syncName, ms));
  });

  return () => {
    stopInstall();
    stopName();
    offChat();
    timers.forEach(clearTimeout);
  };
}
