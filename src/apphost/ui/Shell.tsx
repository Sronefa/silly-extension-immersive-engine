import { signal } from '@preact/signals';
import { memo } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { AppHost, StoredMessage } from '../host';
import { AiSetup } from './Setup';
import { storyHtml } from './format';

/** Which app page is over the game: none, the settings, or the list of saved stories. */
export const page = signal<null | 'settings' | 'stories'>(null);
const settingsTab = signal<'ai' | 'engine' | 'about'>('ai');

/** One message, drawn the way SillyTavern draws it (.mes / .mes_text) so the engine's chat view dresses it. */
const Message = memo(function Message({ m, last, host }: { m: StoredMessage; last: boolean; host: AppHost }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text);
  const swipes = m.swipes?.length ?? 1;
  return (
    <div class="mes" {...{ mesid: String(m.id), is_user: String(m.isUser) }} data-testid="app-mes">
      <div class="mes_block">
        <div class="ch_name">
          <span class="name_text">{m.name}</span>
        </div>
        {editing ? (
          <div class="iee-app-edit">
            <textarea value={draft} onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)} rows={Math.min(14, Math.max(3, draft.split('\n').length + 1))} data-testid="app-edit-text" />
            <div class="iee-app-row iee-app-row--end">
              <button type="button" class="iee-app-quiet" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button
                type="button"
                class="iee-app-main"
                onClick={() => {
                  setEditing(false);
                  void host.edit(m.id, draft);
                }}
                data-testid="app-edit-save"
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <div class="mes_text" dangerouslySetInnerHTML={{ __html: storyHtml(m.text) }} />
        )}
        <div class="iee-app-mes-tools">
          {!m.isUser && swipes > 1 && (
            <span class="iee-app-swipes">
              <button type="button" aria-label="Previous version" disabled={(m.swipe ?? 0) === 0 || host.generating.value} onClick={() => void host.swipe(m.id, -1)}>
                ‹
              </button>
              {(m.swipe ?? 0) + 1}/{swipes}
              <button type="button" aria-label="Next version" disabled={(m.swipe ?? 0) >= swipes - 1 || host.generating.value} onClick={() => void host.swipe(m.id, 1)}>
                ›
              </button>
            </span>
          )}
          {last && !m.isUser && (
            <button type="button" title="Write this reply again" disabled={host.generating.value} onClick={() => void host.regenerate()} data-testid="app-regenerate">
              ↻
            </button>
          )}
          <button
            type="button"
            title="Edit"
            onClick={() => {
              setDraft(m.text);
              setEditing(true);
            }}
            data-testid="app-edit"
          >
            ✎
          </button>
          {last && (
            <button type="button" title="Delete this message" disabled={host.generating.value} onClick={() => void host.deleteFrom(m.id)} data-testid="app-delete">
              🗑
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

function Chat({ host }: { host: AppHost }) {
  const chat = host.chat.value;
  const stream = host.streaming.value;
  const ref = useRef<HTMLDivElement>(null);
  const count = chat?.messages.length ?? 0;
  // Follow the story: keep the newest text in view while it is written.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count, stream?.text.length]);
  if (!chat) return null;
  const generatingNew = host.generating.value && stream && stream.replaces === null;
  return (
    <div id="chat" ref={ref} data-testid="app-chat">
      {chat.messages.map((m, i) => (
        <Message key={`${chat.id}:${m.id}`} m={m} host={host} last={i === chat.messages.length - 1} />
      ))}
      {host.generating.value && (
        <div class="mes iee-app-writing" data-testid="app-writing">
          <div class="mes_block">
            <div class="ch_name">
              <span class="name_text">{host.card.name}</span>
            </div>
            {stream?.text ? <div class="iee-app-stream" dangerouslySetInnerHTML={{ __html: storyHtml(stream.text) }} /> : <div class="iee-app-dots">{generatingNew ? 'writing' : 'writing another version'}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function SendForm({ host }: { host: AppHost }) {
  const [text, setText] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const send = async () => {
    const t = text;
    if (host.generating.value) return;
    if (t.trim().startsWith('/')) {
      setText('');
      const answer = await host.command(t).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
      if (answer) host.notify(answer, 'info');
      return;
    }
    setText('');
    await host.sendAsPlayer(t);
  };
  // The engine's own buttons (talk strip, travel) set the box's value and click Send, as in SillyTavern.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const onInput = () => setText(el.value);
    el.addEventListener('input', onInput);
    return () => el.removeEventListener('input', onInput);
  }, []);
  return (
    <form
      id="send_form"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <textarea
        id="send_textarea"
        ref={area}
        rows={1}
        value={text}
        placeholder="What do you do?"
        onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        onKeyDown={(e) => {
          // Enter sends on a keyboard; Shift+Enter is a new line. Phones keep Enter for new lines.
          if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) {
            e.preventDefault();
            void send();
          }
        }}
        data-testid="app-input"
      />
      {host.generating.value ? (
        <button type="button" id="mes_stop" onClick={() => host.stop()} aria-label="Stop" data-testid="app-stop">
          ■
        </button>
      ) : (
        <button type="submit" id="send_but" aria-label="Send" data-testid="app-send">
          ➤
        </button>
      )}
    </form>
  );
}

function Stories({ host }: { host: AppHost }) {
  const list = host.chats.value;
  const [confirm, setConfirm] = useState<string | null>(null);
  return (
    <div class="iee-app-page" data-testid="app-stories">
      <div class="iee-app-page__head">
        <h2>Your stories</h2>
        {host.chat.value && (
          <button type="button" class="iee-app-quiet" onClick={() => (page.value = null)}>
            Back
          </button>
        )}
      </div>
      <button
        type="button"
        class="iee-app-main iee-app-wide"
        onClick={() => {
          page.value = null;
          void host.newChat();
        }}
        data-testid="app-new-story"
      >
        New game
      </button>
      {list.length === 0 && <p class="iee-app-muted">No saved stories yet.</p>}
      <ul class="iee-app-list">
        {list.map((c) => (
          <li key={c.id} class={host.chat.value?.id === c.id ? 'is-open' : ''}>
            <button
              type="button"
              class="iee-app-list__main"
              onClick={() => {
                page.value = null;
                void host.openChat(c.id);
              }}
              data-testid="app-story"
            >
              <strong>{c.title}</strong>
              <small>
                {c.messages} messages · {new Date(c.updated).toLocaleString()}
              </small>
            </button>
            {confirm === c.id ? (
              <button type="button" class="iee-app-danger" onClick={() => void host.deleteChat(c.id).then(() => setConfirm(null))}>
                Delete?
              </button>
            ) : (
              <button type="button" class="iee-app-quiet" aria-label="Delete" onClick={() => setConfirm(c.id)}>
                🗑
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The engine's settings panel: an element the engine renders into once; this page just shows it. */
function EngineSettings({ host }: { host: AppHost }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.settingsRoot();
    ref.current?.appendChild(el);
    return () => el.remove();
  }, []);
  return <div ref={ref} class="iee-app-engine-settings" />;
}

function About({ host }: { host: AppHost }) {
  const [info, setInfo] = useState<string>('');
  useEffect(() => {
    void host.bridge
      .info()
      .then((i) => setInfo(`App ${i.version} on ${i.os} (${i.arch})`))
      .catch(() => setInfo('Running in a browser'));
  }, []);
  return (
    <div class="iee-app-card">
      <h3>Immersive Engine</h3>
      <p>{info}</p>
      <p class="iee-app-muted">
        Stories are saved on this device. API keys stay in the system keychain and are only used by the app’s native side to call your AI provider.
      </p>
    </div>
  );
}

function Settings({ host, engine }: { host: AppHost; engine: EngineApp | null }) {
  const tab = settingsTab.value;
  const setSide = (profile: string) => engine?.updateSettings((s) => ({ ...s, gateway: { ...s.gateway, side: profile } }));
  return (
    <div class="iee-app-page" data-testid="app-settings">
      <div class="iee-app-page__head">
        <h2>Settings</h2>
        <button type="button" class="iee-app-quiet" onClick={() => (page.value = null)} data-testid="app-settings-close" disabled={!host.isSetUp()}>
          Close
        </button>
      </div>
      <div class="iee-app-tabs" role="tablist">
        {(
          [
            ['ai', 'AI models'],
            ['engine', 'Game'],
            ['about', 'About'],
          ] as const
        ).map(([id, label]) => (
          <button type="button" role="tab" key={id} aria-selected={tab === id} class={tab === id ? 'is-on' : ''} onClick={() => (settingsTab.value = id)} data-testid={`app-tab-${id}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'ai' && <AiSetup host={host} onSideChange={setSide} />}
      {tab === 'engine' && <EngineSettings host={host} />}
      {tab === 'about' && <About host={host} />}
    </div>
  );
}

function Toasts({ host }: { host: AppHost }) {
  return (
    <div class="iee-app-toasts" aria-live="polite">
      {host.toasts.value.map((t) => (
        <div key={t.id} class={`iee-app-toast iee-app-toast--${t.kind}`} data-testid="app-toast">
          {t.text}
        </div>
      ))}
    </div>
  );
}

/** The whole app around the engine: top bar, the story, the send box, and the app's own pages. */
export function Shell({ host, engine }: { host: AppHost; engine: EngineApp | null }) {
  const setUp = host.isSetUp();
  void host.aiConfig.value;
  // The engine's own layer waits until a storyteller is connected.
  useLayoutEffect(() => {
    document.body.classList.toggle('iee-app-setup', !setUp);
  }, [setUp]);
  if (!setUp) {
    return (
      <div class="iee-app iee-app--setup">
        <div id="bg1" />
        <div class="iee-app-page iee-app-first" data-testid="app-first-run">
          <h1 class="iee-app-logo">⚜ Immersive Engine</h1>
          <AiSetup host={host} firstRun onSideChange={(side) => engine?.updateSettings((s) => ({ ...s, gateway: { ...s.gateway, side } }))} />
        </div>
        <Toasts host={host} />
      </div>
    );
  }
  const chat = host.chat.value;
  return (
    <div class="iee-app">
      <div id="bg1" />
      <div id="top-bar" class="iee-app-topbar">
        <button type="button" class="iee-app-icon" aria-label="Settings" onClick={() => (page.value = page.value === 'settings' ? null : 'settings')} data-testid="app-open-settings">
          ⚙
        </button>
        <div class="iee-app-title">{chat ? (engine?.world.value?.player.name || chat.title) : 'Immersive Engine'}</div>
        <button type="button" class="iee-app-icon" aria-label="Stories" onClick={() => (page.value = page.value === 'stories' ? null : 'stories')} data-testid="app-open-stories">
          ☰
        </button>
      </div>
      <main class="iee-app-main-area">
        {chat ? (
          <>
            <Chat host={host} />
            <SendForm host={host} />
          </>
        ) : (
          <Stories host={host} />
        )}
      </main>
      {page.value === 'settings' && <Settings host={host} engine={engine} />}
      {page.value === 'stories' && chat && <Stories host={host} />}
      <Toasts host={host} />
    </div>
  );
}
