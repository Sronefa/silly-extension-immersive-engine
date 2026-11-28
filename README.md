# Immersive Engine

A simulation-driven state tracker and game layer for [SillyTavern](https://github.com/SillyTavern/SillyTavern)
and [TauriTavern](https://tauritavern.github.io/en/), built mobile first. The engine decides, the LLM narrates.

> Status: **Phase 0 (foundations).** The extension installs, shows an empty HUD strip at the top of the
> chat, and keeps one world per chat across chat switches and reloads. The tracker arrives in Phase 1.

## Install

In SillyTavern or TauriTavern: **Extensions → Install extension**, paste

```
https://github.com/Sronefa/silly-extension-immersive-engine
```

No build step is needed: the built bundle in `dist/` is committed. There is no server plugin, so it works
in TauriTavern on Android and iOS too.

## Develop

Requires Node 20+.

```sh
npm ci
npm run dev        # rebuild dist/ on every change
npm run check      # lint + typecheck + unit tests + build
npm run test:browser  # smoke test against a running SillyTavern, see docs/TESTING.md
```

Commit `dist/` together with source changes (CI fails if it is stale, and rebuilds it on `main`).

## Code layout

Four layers; each only calls the one below it. Lint enforces that `core/` and `systems/` import nothing
from SillyTavern, the DOM or the other layers.

| Folder | Layer | What lives there |
| --- | --- | --- |
| `src/ui/` | UI | HUD strip (Preact + signals), later drawer, sheets, chat view, creator |
| `src/ai/` | AI services | `AiGateway`: one job queue, connection profile routing, per-turn token budget, JSON schema calls, tag-mode fallback |
| `src/core/` | Engine core | `World` schema (zod), typed patches through one `applyPatches()`, `Timeline` (checkpoints + patch log, exact rewinds), `WorldStore` (header in chat metadata, bulk in IndexedDB), schema migrations, seeded random |
| `src/systems/` | Engine core | one folder per system, from Phase 1 |
| `src/host/` | Host adapter | `SillyTavernHost` (the only code touching SillyTavern) and `FakeHost` for tests |
| `src/app.ts` | wiring | loads/saves the open chat's world, never writes one chat's world into another |
| `packs/` | data | `core/` and `fantasy/` content packs |
| `tests/` | | Vitest unit tests; `tests/browser/` Playwright smoke tests in a real SillyTavern |

### Storage

- `chatMetadata.immersive_engine`: small header (schema version, world id, chat id, last patch seq, clock).
- IndexedDB (`SillyTavern.libs.localforage`, store `ImmersiveEngine/worlds`), key `iee:world:<chatId>`:
  checkpoints and the patch log.
- A branched or renamed chat copies the world from the chat it came from, then lives on its own.
- Missing or broken data never blocks the chat: a fresh world starts and the HUD shows a warning.
- Schema changes add a function to `src/core/migrations.ts` and bump `WORLD_SCHEMA_VERSION`.

### Changing state

Nothing writes to the world directly. Register a `PatchDefinition` (payload schema, optional rule check,
`apply`) and dispatch patches through `EngineApp.dispatch()`; batches are atomic and logged.
