import { render } from 'preact';
import type { EngineApp } from '../app';
import type { Settings } from '../settings';
import { openNarrator } from '../content/install';
import { NARRATOR_NAME } from '../content/card';
import { useEffect, useState } from 'preact/hooks';
import { clearReports, downloadReports, reportCount } from './report';

declare const __IEE_VERSION__: string;

const HOST_NAME: Record<string, string> = { sillytavern: 'SillyTavern', tauritavern: 'TauriTavern', app: 'the Immersive Engine app', fake: 'a test host' };

/** One line telling the player what the engine is doing and what to do next. */
function statusLine(app: EngineApp): string {
  if (app.startError.value) return `Could not start: ${app.startError.value}`;
  if (!app.settings.value.enabled) return 'Switched off. Nothing is tracked and the narrator gets nothing from the engine.';
  switch (app.status.value) {
    case 'starting':
      return 'Starting…';
    case 'no-chat':
      return 'Running. Open a chat: the engine strip appears at the top of it (tap ☰ there for every menu).';
    case 'loading':
      return 'Loading this chat’s world…';
    case 'ready':
      return 'Running in this chat. The engine strip is at the top of the chat; tap ☰ there for every menu.';
    default:
      return app.warning.value ?? 'Something went wrong; see the browser console.';
  }
}

interface Toggle {
  label: string;
  testId: string;
  get: (s: Settings) => boolean;
  set: (s: Settings, on: boolean) => Settings;
}

/** The main switches, so they can be changed without opening a chat. The rest stays in the in-chat sheets. */
const TOGGLES: Toggle[] = [
  {
    label: 'Game look for the whole app (your own theme comes back when this or the engine is off)',
    testId: 'iee-ext-look',
    get: (s) => s.look.game,
    set: (s, on) => ({ ...s, look: { ...s.look, game: on } }),
  },
  {
    label: 'Fold SillyTavern’s top icons behind the ⚙ Backstage button',
    testId: 'iee-ext-backstage',
    get: (s) => s.look.backstage,
    set: (s, on) => ({ ...s, look: { ...s.look, backstage: on } }),
  },
  {
    label: 'Land straight in the game when a chat opens',
    testId: 'iee-ext-autoplay',
    get: (s) => s.game.autoOpen,
    set: (s, on) => ({ ...s, game: { ...s.game, autoOpen: on } }),
  },
  {
    label: 'Show the narrator’s words as captions in the game',
    testId: 'iee-ext-captions',
    get: (s) => s.game.captions,
    set: (s, on) => ({ ...s, game: { ...s.game, captions: on } }),
  },
  {
    label: 'Beats: small things you do on the map pile up into one short narrated beat',
    testId: 'iee-ext-beats',
    get: (s) => s.game.beats,
    set: (s, on) => ({ ...s, game: { ...s.game, beats: on } }),
  },
  {
    label: 'People talk on the map (short lines written ahead by the side model)',
    testId: 'iee-ext-barks',
    get: (s) => s.game.barks,
    set: (s, on) => ({ ...s, game: { ...s.game, barks: on } }),
  },
  {
    label: 'Reply chips: three short replies ready when someone speaks to you',
    testId: 'iee-ext-chips',
    get: (s) => s.game.chips,
    set: (s, on) => ({ ...s, game: { ...s.game, chips: on } }),
  },
  {
    label: 'Sound in the game: the room, the fire, the weather and what you do',
    testId: 'iee-ext-sound',
    get: (s) => s.game.sound,
    set: (s, on) => ({ ...s, game: { ...s.game, sound: on } }),
  },
  {
    label: 'Quiet music under the sound',
    testId: 'iee-ext-music',
    get: (s) => s.game.music,
    set: (s, on) => ({ ...s, game: { ...s.game, music: on } }),
  },
  {
    label: 'Vibrate the phone on hits and falls, and a heartbeat when badly hurt',
    testId: 'iee-ext-haptics',
    get: (s) => s.game.haptics,
    set: (s, on) => ({ ...s, game: { ...s.game, haptics: on } }),
  },
  {
    label: "People's lines read aloud with SillyTavern's text to speech (set up TTS first)",
    testId: 'iee-ext-voices',
    get: (s) => s.game.voices,
    set: (s, on) => ({ ...s, game: { ...s.game, voices: on } }),
  },
  {
    label: 'Keep the narrator card, world lorebook and player persona installed',
    testId: 'iee-ext-content',
    get: (s) => s.content.install,
    set: (s, on) => ({ ...s, content: { ...s.content, install: on } }),
  },
  {
    label: 'Read every reply with a hidden AI call (the tracker)',
    testId: 'iee-ext-extraction',
    get: (s) => s.tracker.extraction,
    set: (s, on) => ({ ...s, tracker: { ...s.tracker, extraction: on } }),
  },
  {
    label: 'Tell the narrator the state',
    testId: 'iee-ext-inject',
    get: (s) => s.tracker.inject,
    set: (s, on) => ({ ...s, tracker: { ...s.tracker, inject: on } }),
  },
  {
    label: 'Let the rules decide attempts, talks and fights',
    testId: 'iee-ext-decider',
    get: (s) => s.mechanics.decider,
    set: (s, on) => ({ ...s, mechanics: { ...s.mechanics, decider: on } }),
  },
  {
    label: 'Lorebook agent (keeps lasting facts in this chat’s lorebook)',
    testId: 'iee-ext-lore',
    get: (s) => s.lore.enabled,
    set: (s, on) => ({ ...s, lore: { ...s.lore, enabled: on } }),
  },
  {
    label: 'Map agent (plans buildings for the game view)',
    testId: 'iee-ext-map',
    get: (s) => s.map.enabled,
    set: (s, on) => ({ ...s, map: { ...s.map, enabled: on } }),
  },
  {
    label: 'Director (lets plausible events happen)',
    testId: 'iee-ext-director',
    get: (s) => s.director.enabled,
    set: (s, on) => ({ ...s, director: { ...s.director, enabled: on } }),
  },
  {
    label: 'Chat view (speaker bubbles and portraits)',
    testId: 'iee-ext-chatview',
    get: (s) => s.chatView.enabled,
    set: (s, on) => ({ ...s, chatView: { ...s.chatView, enabled: on } }),
  },
  {
    label: 'Darken the screen with the light where your character is',
    testId: 'iee-ext-light',
    get: (s) => s.light.screen,
    set: (s, on) => ({ ...s, light: { ...s.light, screen: on } }),
  },
];

/** The fast, cheap model for the side calls (a SillyTavern connection profile). */
function SideModel({ app }: { app: EngineApp }) {
  const s = app.settings.value;
  let profiles: { id: string; name: string; model?: string }[];
  try {
    profiles = app.host.model.listProfiles();
  } catch {
    profiles = [];
  }
  const missing = s.gateway.side && !profiles.some((p) => p.id === s.gateway.side);
  return (
    <label class="iee-ext__side">
      <span>Side model for the hidden calls (tracker, rules, barks, reply chips). Pick a fast, cheap connection profile:</span>
      <select
        class="text_pole"
        value={s.gateway.side}
        onChange={(e) => {
          const side = e.currentTarget.value;
          app.updateSettings((x) => ({ ...x, gateway: { ...x.gateway, side } }));
        }}
        data-testid="iee-ext-side"
      >
        <option value="">Same as the chat</option>
        {profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.model ? ` (${p.model})` : ''}
          </option>
        ))}
        {missing && <option value={s.gateway.side}>A profile that is gone</option>}
      </select>
      {profiles.length === 0 && <small>Make connection profiles in SillyTavern’s Connection Manager to pick one here.</small>}
    </label>
  );
}

/** "This felt off" reports kept on this device: download them to share, or clear them. */
function Reports({ app }: { app: EngineApp }) {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    void reportCount(app)
      .then(setN)
      .catch(() => setN(0));
  }, [app]);
  if (!n) return null;
  return (
    <div class="iee-ext__reports" data-testid="iee-ext-reports">
      <span>
        {n} “felt off” report{n === 1 ? '' : 's'} kept on this device.
      </span>
      <button type="button" class="menu_button" onClick={() => void downloadReports(app)} data-testid="iee-ext-reports-download">
        Download
      </button>
      <button
        type="button"
        class="menu_button"
        onClick={() =>
          void clearReports(app)
            .then(() => setN(0))
            .catch(() => undefined)
        }
        data-testid="iee-ext-reports-clear"
      >
        Clear
      </button>
    </div>
  );
}

export function ExtensionPanel({ app }: { app: EngineApp }) {
  const s = app.settings.value;
  const status = app.startError.value ? 'error' : !s.enabled ? 'off' : app.status.value;
  return (
    <div class="inline-drawer iee-ext" data-testid="iee-ext-panel">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>Immersive Engine</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down" />
      </div>
      <div class="inline-drawer-content">
        <div class="iee-ext__body">
          <label class="checkbox_label iee-ext__main" for="iee-ext-enabled">
            <input
              id="iee-ext-enabled"
              type="checkbox"
              checked={s.enabled}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                app.updateSettings((x) => ({ ...x, enabled: on }));
              }}
              data-testid="iee-ext-enabled"
            />
            <span>Enable Immersive Engine</span>
          </label>
          <p class={`iee-ext__status iee-ext__status--${status}`} data-testid="iee-ext-status">
            {statusLine(app)}
          </p>
          {s.enabled && app.host.content && (
            <div class="iee-ext__play">
              <button
                type="button"
                class="menu_button"
                onClick={() => void openNarrator(app).catch((e) => console.error('[Immersive Engine] could not open the narrator', e))}
                data-testid="iee-ext-play"
              >
                Play: open {NARRATOR_NAME}
              </button>
            </div>
          )}
          {s.enabled && (
            <div class="iee-ext__toggles">
              {TOGGLES.map((t) => (
                <label key={t.testId} class="checkbox_label">
                  <input
                    type="checkbox"
                    checked={t.get(s)}
                    onChange={(e) => {
                      const on = e.currentTarget.checked;
                      app.updateSettings((x) => t.set(x, on));
                    }}
                    data-testid={t.testId}
                  />
                  <span>{t.label}</span>
                </label>
              ))}
              <SideModel app={app} />
              <Reports app={app} />
            </div>
          )}
          <small class="iee-ext__about">
            v{__IEE_VERSION__} on {HOST_NAME[app.hostKind] ?? app.hostKind}. More settings (fields, modules, director) are in the chat menu ☰ → Fields.
          </small>
        </div>
      </div>
    </div>
  );
}

/** Render the settings drawer into the host's Extensions tab. Returns an unmount function (no-op without a slot). */
export function mountExtensionPanel(app: EngineApp, root: HTMLElement | null): () => void {
  if (!root) return () => undefined;
  render(<ExtensionPanel app={app} />, root);
  return () => render(null, root);
}
