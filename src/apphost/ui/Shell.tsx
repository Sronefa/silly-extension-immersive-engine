import { signal } from "@preact/signals";
import { memo } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { EngineApp } from "../../app";
import { openGame } from "../../ui/game";
import type { AppHost, StoredMessage } from "../host";
import { PromptPage } from "./Backstage";
import { MemoryPage } from "./MemoryPage";
import { Pictures } from "./Pictures";
import { Worlds } from "./Worlds";
import { AiSetup } from "./Setup";
import { exportSave, importSave, openFileText, saveFileAs } from "../saves";
import { storyHtml } from "./format";
import { checkForUpdate, openOutside } from "../update";
import type { UpdateInfo } from "../update";

/** Which app page is over the game: none, the settings, or the list of saved stories. */
export const page = signal<null | "settings" | "stories" | "worlds">(null);
export const settingsTab = signal<
  "ai" | "memory" | "engine" | "prompt" | "about"
>("ai");

/** One message, drawn the way SillyTavern draws it (.mes / .mes_text) so the engine's chat view dresses it. */
const Message = memo(function Message({
  m,
  last,
  host,
}: {
  m: StoredMessage;
  last: boolean;
  host: AppHost;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const swipes = m.swipes?.length ?? 1;
  return (
    <div
      class={last ? "mes last_mes" : "mes"}
      {...{ mesid: String(m.id), is_user: String(m.isUser) }}
      data-testid="app-mes"
    >
      <div class="mes_block">
        <div class="ch_name">
          <span class="name_text">{m.name}</span>
        </div>
        {editing ? (
          <div class="iee-app-edit">
            <textarea
              value={draft}
              onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)}
              rows={Math.min(14, Math.max(3, draft.split("\n").length + 1))}
              data-testid="app-edit-text"
            />
            <div class="iee-app-row iee-app-row--end">
              <button
                type="button"
                class="iee-app-quiet"
                onClick={() => setEditing(false)}
              >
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
          <div
            class="mes_text"
            dangerouslySetInnerHTML={{ __html: storyHtml(m.text) }}
          />
        )}
        <div class="iee-app-mes-tools">
          {!m.isUser && (swipes > 1 || last) && (
            <span class="iee-app-swipes">
              {/* As in SillyTavern: › on the newest version of the last reply writes another one. */}
              <button
                type="button"
                class="swipe_left"
                aria-label="Previous version"
                disabled={(m.swipe ?? 0) === 0 || host.generating.value}
                onClick={() => void host.swipe(m.id, -1)}
              >
                ‹
              </button>
              {(m.swipe ?? 0) + 1}/{swipes}
              <button
                type="button"
                class="swipe_right"
                aria-label={
                  last && (m.swipe ?? 0) >= swipes - 1
                    ? "Write another version"
                    : "Next version"
                }
                disabled={
                  (!last && (m.swipe ?? 0) >= swipes - 1) ||
                  host.generating.value
                }
                onClick={() =>
                  void (last && (m.swipe ?? 0) >= swipes - 1
                    ? host.regenerate()
                    : host.swipe(m.id, 1))
                }
              >
                ›
              </button>
            </span>
          )}
          {last && !m.isUser && (
            <button
              type="button"
              title="Write this reply again"
              disabled={host.generating.value}
              onClick={() => void host.regenerate()}
              data-testid="app-regenerate"
            >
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
          {confirmDelete ? (
            <button
              type="button"
              class="iee-app-danger"
              onClick={() => void host.deleteFrom(m.id)}
              data-testid="app-delete-confirm"
            >
              Delete this and all after?
            </button>
          ) : (
            <button
              type="button"
              title={last ? "Delete this message" : "Delete from here on"}
              disabled={host.generating.value}
              onClick={() =>
                last ? void host.deleteFrom(m.id) : setConfirmDelete(true)
              }
              data-testid="app-delete"
            >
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
  const generatingNew =
    host.generating.value && stream && stream.replaces === null;
  return (
    <div id="chat" ref={ref} data-testid="app-chat">
      {chat.messages.map((m, i) => (
        <Message
          key={`${chat.id}:${m.id}`}
          m={m}
          host={host}
          last={i === chat.messages.length - 1}
        />
      ))}
      {host.generating.value && (
        <div class="mes iee-app-writing" data-testid="app-writing">
          <div class="mes_block">
            <div class="ch_name">
              <span class="name_text">{host.card.name}</span>
            </div>
            {stream?.text ? (
              <div
                class="iee-app-stream"
                dangerouslySetInnerHTML={{ __html: storyHtml(stream.text) }}
              />
            ) : (
              <div class="iee-app-dots">
                {generatingNew ? "writing" : "writing another version"}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SendForm({ host }: { host: AppHost }) {
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const send = async () => {
    const t = text;
    if (host.generating.value) return;
    if (t.trim().startsWith("/")) {
      setText("");
      const answer = await host
        .command(t)
        .catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
      if (answer) host.notify(answer, "info");
      return;
    }
    setText("");
    await host.sendAsPlayer(t);
  };
  // The engine's own buttons (talk strip, travel) set the box's value and click Send, as in SillyTavern.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const onInput = () => setText(el.value);
    el.addEventListener("input", onInput);
    return () => el.removeEventListener("input", onInput);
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
          if (
            e.key === "Enter" &&
            !e.shiftKey &&
            // Not while an input method is composing a word (Chinese, Japanese, Korean keyboards on PC).
            !e.isComposing &&
            !matchMedia("(pointer: coarse)").matches
          ) {
            e.preventDefault();
            void send();
          }
        }}
        data-testid="app-input"
      />
      {host.generating.value ? (
        <button
          type="button"
          id="mes_stop"
          onClick={() => host.stop()}
          aria-label="Stop"
          data-testid="app-stop"
        >
          ■
        </button>
      ) : (
        <button
          type="submit"
          id="send_but"
          aria-label="Send"
          data-testid="app-send"
        >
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
          <button
            type="button"
            class="iee-app-quiet"
            onClick={() => (page.value = null)}
          >
            Back
          </button>
        )}
      </div>
      <button
        type="button"
        class="iee-app-main iee-app-wide"
        onClick={() => (page.value = "worlds")}
        data-testid="app-new-story"
      >
        New game…
      </button>
      <button
        type="button"
        class="iee-app-add"
        onClick={() =>
          void openFileText()
            .then((text) => (text ? importSave(host, text) : null))
            .then((id) => {
              if (!id) return;
              host.notify("Story imported.", "success");
            })
            .catch((e: unknown) =>
              host.notify(
                `Import failed: ${e instanceof Error ? e.message : String(e)}`,
                "warning",
              ),
            )
        }
        data-testid="app-story-import"
      >
        Import a save file
      </button>
      {list.length === 0 && <p class="iee-app-muted">No saved stories yet.</p>}
      <ul class="iee-app-list">
        {list.map((c) => (
          <li key={c.id} class={host.chat.value?.id === c.id ? "is-open" : ""}>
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
            <button
              type="button"
              class="iee-app-quiet"
              aria-label="Export"
              title="Save to a file"
              onClick={() =>
                void exportSave(host, c.id)
                  .then(({ name, text }) => saveFileAs(name, text))
                  .then(
                    (done) =>
                      done && host.notify("Saved to a file.", "success"),
                  )
                  .catch((e: unknown) =>
                    host.notify(
                      `Export failed: ${e instanceof Error ? e.message : String(e)}`,
                      "warning",
                    ),
                  )
              }
              data-testid="app-story-export"
            >
              ⇩
            </button>
            {confirm === c.id ? (
              <button
                type="button"
                class="iee-app-danger"
                onClick={() =>
                  void host.deleteChat(c.id).then(() => setConfirm(null))
                }
              >
                Delete?
              </button>
            ) : (
              <button
                type="button"
                class="iee-app-quiet"
                aria-label="Delete"
                onClick={() => setConfirm(c.id)}
              >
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
  const [info, setInfo] = useState<{
    version: string;
    os: string;
    arch: string;
  } | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null | "none" | "checking">(
    null,
  );
  const [progress, setProgress] = useState("");
  useEffect(() => {
    void host.bridge
      .info()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);
  const check = () => {
    if (!info) return;
    setUpdate("checking");
    checkForUpdate(host.bridge, info.version, info.os)
      .then((u) => setUpdate(u ?? "none"))
      .catch((e: unknown) => {
        setUpdate(null);
        host.notify(
          `Could not check for updates: ${e instanceof Error ? e.message : String(e)}`,
          "warning",
        );
      });
  };
  return (
    <div class="iee-app-card" data-testid="app-about">
      <h3>Immersive Engine</h3>
      <p>
        {info
          ? `App ${info.version} on ${info.os} (${info.arch})`
          : "Running in a browser"}
      </p>
      <p class="iee-app-muted">
        Stories are saved on this device. API keys stay in the system keychain
        and are only used by the app’s native side to call your AI provider.
      </p>
      <div class="iee-app-row">
        <button
          type="button"
          onClick={check}
          disabled={!info || update === "checking"}
          data-testid="app-update-check"
        >
          {update === "checking" ? "Checking…" : "Check for updates"}
        </button>
      </div>
      {update === "none" && (
        <p data-testid="app-update-note">This is the newest version.</p>
      )}
      {update && typeof update === "object" && (
        <div data-testid="app-update">
          <p>
            Version <strong>{update.version}</strong> is out.
          </p>
          {update.notes && (
            <p class="iee-app-muted iee-app-notes">
              {update.notes.slice(0, 800)}
            </p>
          )}
          <button
            type="button"
            class="iee-app-main"
            onClick={() => {
              if (update.install)
                void update
                  .install((d, t) =>
                    setProgress(
                      t
                        ? `${Math.round((d / t) * 100)}%`
                        : `${Math.round(d / 1e6)} MB`,
                    ),
                  )
                  .catch((e: unknown) =>
                    host.notify(
                      `The update failed: ${e instanceof Error ? e.message : String(e)}`,
                      "warning",
                    ),
                  );
              else if (update.url) void openOutside(update.url);
            }}
            data-testid="app-update-get"
          >
            {update.kind === "install"
              ? `Install and restart ${progress}`
              : "Download the new version"}
          </button>
        </div>
      )}
    </div>
  );
}

function Settings({
  host,
  engine,
}: {
  host: AppHost;
  engine: EngineApp | null;
}) {
  const tab = settingsTab.value;
  const setSide = (profile: string) =>
    engine?.updateSettings((s) => ({
      ...s,
      gateway: { ...s.gateway, side: profile },
    }));
  return (
    <div class="iee-app-page" data-testid="app-settings">
      <div class="iee-app-page__head">
        <h2>Settings</h2>
        <button
          type="button"
          class="iee-app-quiet"
          onClick={() => (page.value = null)}
          data-testid="app-settings-close"
          disabled={!host.isSetUp()}
        >
          Close
        </button>
      </div>
      <div class="iee-app-tabs" role="tablist">
        {(
          [
            ["ai", "AI models"],
            ["memory", "Journal"],
            ["engine", "Game"],
            ["prompt", "Prompt"],
            ["about", "About"],
          ] as const
        ).map(([id, label]) => (
          <button
            type="button"
            role="tab"
            key={id}
            aria-selected={tab === id}
            class={tab === id ? "is-on" : ""}
            onClick={() => (settingsTab.value = id)}
            data-testid={`app-tab-${id}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "ai" && (
        <>
          <AiSetup host={host} onSideChange={setSide} />
          <Pictures host={host} />
        </>
      )}
      {tab === "memory" && <MemoryPage host={host} />}
      {tab === "engine" && <EngineSettings host={host} />}
      {tab === "prompt" && <PromptPage host={host} />}
      {tab === "about" && <About host={host} />}
    </div>
  );
}

function Toasts({ host }: { host: AppHost }) {
  return (
    <div class="iee-app-toasts" aria-live="polite">
      {host.toasts.value.map((t) => (
        <div
          key={t.id}
          class={`iee-app-toast iee-app-toast--${t.kind}`}
          data-testid="app-toast"
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

/** The whole app around the engine: top bar, the story, the send box, and the app's own pages. */
export function Shell({
  host,
  engine,
}: {
  host: AppHost;
  engine: EngineApp | null;
}) {
  const setUp = host.isSetUp();
  void host.aiConfig.value;
  // The engine's own layer waits until a storyteller is connected.
  useLayoutEffect(() => {
    document.body.classList.toggle("iee-app-setup", !setUp);
  }, [setUp]);
  // The stories list, once asked for, stays over the engine's title screen.
  const storiesOpen = page.value === "stories" || page.value === "worlds";
  useLayoutEffect(() => {
    document.body.classList.toggle("iee-app-stories", storiesOpen);
  }, [storiesOpen]);
  if (!setUp) {
    return (
      <div class="iee-app iee-app--setup">
        <div id="bg1" />
        <div class="iee-app-page iee-app-first" data-testid="app-first-run">
          <h1 class="iee-app-logo">⚜ Immersive Engine</h1>
          <AiSetup
            host={host}
            firstRun
            onSideChange={(side) =>
              engine?.updateSettings((s) => ({
                ...s,
                gateway: { ...s.gateway, side },
              }))
            }
          />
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
        <button
          type="button"
          class="iee-app-icon"
          aria-label="Settings"
          onClick={() =>
            (page.value = page.value === "settings" ? null : "settings")
          }
          data-testid="app-open-settings"
        >
          ⚙
        </button>
        {chat ? (
          <div class="iee-app-title">Journal</div>
        ) : (
          <button
            type="button"
            class="iee-app-title iee-app-title--button"
            onClick={() =>
              (page.value = page.value === "worlds" ? null : "worlds")
            }
            data-testid="app-open-worlds"
          >
            World:{" "}
            {host.worlds.value.find((w) => w.id === host.selectedWorld.value)
              ?.name ?? "Aerth"}{" "}
            ▾
          </button>
        )}
        <span class="iee-app-topbar__right">
          {chat && engine && (
            <button
              type="button"
              class="iee-app-icon"
              aria-label="Play"
              title="Back to the world"
              onClick={() =>
                void openGame(engine).catch((e: unknown) =>
                  host.notify(
                    `The game view failed to open: ${e instanceof Error ? e.message : String(e)}`,
                    "warning",
                  ),
                )
              }
              data-testid="app-play"
            >
              ▶
            </button>
          )}
          <button
            type="button"
            class="iee-app-icon"
            aria-label="Stories"
            onClick={() =>
              (page.value = page.value === "stories" ? null : "stories")
            }
            data-testid="app-open-stories"
          >
            ☰
          </button>
        </span>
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
      {page.value === "settings" && <Settings host={host} engine={engine} />}
      {page.value === "stories" && chat && <Stories host={host} />}
      {page.value === "worlds" && (
        <Worlds
          host={host}
          onClose={() => (page.value = chat ? null : "stories")}
          onStart={() => {
            page.value = null;
            void host.newChat();
          }}
        />
      )}
      <Toasts host={host} />
    </div>
  );
}
