# The standalone app

The Immersive Engine app runs the engine on PC (Windows, Linux) and Android phones and tablets. It began as a
SillyTavern extension; the app replaced it (phase F removed the SillyTavern host and the extension bundle). It is a [Tauri 2](https://v2.tauri.app/) app in `app/`, with its web side in
`src/apphost/`.

## Layout

- `src/apphost/host.ts`: `AppHost`, the engine's host (the part SillyTavern played): chats, settings, lorebooks,
  the generate cycle with the engine's interceptor, swipes, edits, deletes.
- `src/apphost/prompt.ts`: the prompt builder (narrator card, extension prompts by position and depth, token budget).
- `src/apphost/providers.ts` + `ai.ts`: OpenAI-compatible, Anthropic and Gemini requests, answers and streams;
  profiles are `providerId::model`, the side model feeds the engine's `gateway.side` setting.
- `src/apphost/bridge.ts`: the way out of the web view. In the app, Tauri commands; in a browser, the dev server.
- `src/apphost/ui/`: first-launch setup, the story chat (drawn as `#chat .mes .mes_text` so the engine's chat view
  dresses it), stories list, settings (AI models, the engine's own panel, about).
- `app/src-tauri/`: the native side. `provider_request` / `provider_stream` make the provider calls and add the
  API key there; `secret_set` / `secret_has` / `secret_delete` keep keys in the OS keychain (Windows Credential
  Manager, macOS Keychain, Linux Secret Service) or, where there is none (Android, a bare Linux session), in a file
  in the app's private data folder. Page code can store and delete a key, never read it.

## Develop

    npm run app:serve        # the app in a browser at http://127.0.0.1:5173 (rebuilds on change)
    npm run app:test         # browser tests in tests/app against the stub model
    npm run test:browser     # the engine's browser tests (tests/browser) on the app
    cd app && npx tauri dev  # the real app window (needs Rust and the Tauri system packages)
    cd app && npx tauri build

`scripts/app-serve.mjs` plays the native side for the browser (keys in memory, or in `IEE_SECRETS_FILE`).

## Builds

`.github/workflows/app.yml` builds the Linux (.deb, .AppImage) and Windows (.msi, setup .exe) installers and a
debug-signed Android APK on every push that touches the app, as workflow artifacts.

## Story, prompt and saves (phase B)

- `src/apphost/prompt.ts` builds every prompt as named sections (system, card, persona, engine blocks, chat, tail) inside the context budget. Settings → Prompt shows the last sent prompt section by section, and the expert editor changes or switches off each template.
- The Journal (chat) has swipes, regenerate, edit and "delete from here".
- `src/apphost/images.ts`: picture makers (OpenAI-compatible, ComfyUI, A1111/Forge) behind the engine's ImagePort.
- `src/apphost/saves.ts`: one file per story (`immersive-engine-save` v1: chat, world bulk data, lorebooks), exported and imported from the Stories page.

## Memory (phase C)

`src/memory/` is the story's own memory, host-free and tested on its own:

- `db.ts`: raw events (never rewritten), dated facts (superseded, not overwritten; held by the story or by one person), entities and a link graph. Everything a reply made is taken back when it is swiped, edited or deleted.
- `writer.ts`: one call per reply on the decider slot (AI setup → Decider, e.g. Jev; falls back to the side model, then the storyteller) writes a beat and only the facts people say; the engine adds moves, new faces and its outcome notes itself.
- `recall.ts`: hybrid recall (BM25 + vectors when on + spreading activation over links), scored with importance, recency and emotion, important facts about who is present pinned, packed into a token budget.
- `story.ts`: beats roll up into scenes (new place, long gap, 8 beats), chapters and arcs; "the story so far" covers what no longer fits the prompt. Consolidation runs after replies, on sleep, when the app is hidden and after 3 quiet minutes.
- `service.ts`: per-story queue and storage (`iee:mem:<chatId>`, vectors at `iee:memvec:<chatId>`; both travel in save files).
- Meaning search: off, on the device (`Xenova/multilingual-e5-small` through transformers.js on WebAssembly; runtime in `app/dist/ort/`, model downloaded once), or a provider's embeddings API (OpenAI-compatible or Gemini).
- Settings → Journal shows the story tree and facts: edit, write a summary again, forget a fact, close the scene, rebuild.
- Bench: `npm run memory:bench` (`IEE_BENCH_MODEL_DIR` adds a real embedding model).

## Worlds (phase D)

`src/apphost/worlds.ts`: the world pack format (zod schema), Aerth as the built-in pack, the narrator card a story's
world gives (`worldCard`), and character card import ("bring a character in"). Format and folder layout:
[WORLD_PACKS.md](WORLD_PACKS.md); `scripts/pack-world.mjs` bundles a folder. UI: `ui/Worlds.tsx`.

## Installers and self-update (phase E)

`.github/workflows/app-release.yml` builds signed PC installers and a signed APK on a tag `app-v<version>`;
`src/apphost/update.ts` checks for newer releases (Tauri updater on PC, the releases list + APK on Android).
See [RELEASES.md](RELEASES.md); keys come from `scripts/app-keys.mjs`.

## SillyTavern removed (phase F)

The SillyTavern host (`src/host/sillytavern.ts`, `stContent.ts`), the extension bundle (`dist/`, `manifest.json`,
`scripts/build.mjs`) and the SillyTavern CI job are gone. The engine's browser tests (`tests/browser/`) now run on
the app (`playwright.engine.config.ts`, CI job `engine`). The engine still talks to its host only through
`HostAdapter` (`src/host/types.ts`), so another host could come back later. Names in the engine's UI and settings
that still say SillyTavern (the HostKind values, some comments, the theme's variable overrides) are harmless leftovers.
