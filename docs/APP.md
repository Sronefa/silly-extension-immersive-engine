# The standalone app

The Immersive Engine app runs the same engine as the extension, without SillyTavern, on PC (Windows, Linux) and
Android phones and tablets. It is a [Tauri 2](https://v2.tauri.app/) app in `app/`, with its web side in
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
