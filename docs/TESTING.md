# Testing

## Unit tests (every push)

`npm test` runs Vitest in Node. The engine core, AI gateway and app wiring run against `FakeHost`
(in-memory chats, storage and a scripted model), so no SillyTavern or model is needed.

Phase 1 adds `tests/host/sync.test.ts`, including the headless exit test: a 100-message chat where time, place and
who is present stay consistent and every swipe, edit and delete restores the exact earlier state.

Phase 2 adds `tests/systems/body.test.ts` (thirst kills in about 4 days, starvation in weeks, sleep collapse near
72 hours, wet cold hypothermia in hours, a 3-day journey, a cut healing over 6 to 14 days, a dirty bite festering,
treatment menus, cuffs blocking the Inventory, the 10 cm curse, skills by use, the bladder relevance gate, replay
determinism) and `tests/host/phase2.test.ts` (wounds, items and restraints from replies through the full app,
exact swipes, menu actions surviving swipes, the UI lock).

## Tests in a real SillyTavern

`tests/browser/st-smoke.spec.ts` drives a real SillyTavern on a phone-sized Chromium:

1. (optional) installs the extension through SillyTavern's own Git installer,
2. opens the default character, checks the HUD strip is ready and moves the engine clock,
3. starts a second chat and checks it gets its own fresh world,
4. switches back and checks the first world and clock are intact,
5. reloads the page and checks the world loads from storage.

`tests/browser/st-tracker.spec.ts` is the Phase 1 exit check: it plays a 100-message chat (50 turns) against a stub
model, checks time, place and who is present after every reply, swipes and deletes, uses the drawer, the State sheet,
the edit panel and the AI fix, and reloads. The stub (`tests/browser/stub-llm.mjs`) is an OpenAI-compatible server that
SillyTavern uses as its Custom chat completion source; `scripts/st-use-stub.mjs` points a SillyTavern install at it.
`IEE_TURNS` sets the number of turns (default 50).

Run it locally:

```sh
git clone --depth 1 -b release https://github.com/SillyTavern/SillyTavern.git st
cd st && npm ci && node server.js --port 8000   # once, to create its settings; stop it again
node ../scripts/st-use-stub.mjs .                # use the stub model
node server.js --port 8000 &
node ../tests/browser/stub-llm.mjs &
# either install through SillyTavern's Git installer:
IEE_GIT_URL=https://github.com/Sronefa/silly-extension-immersive-engine IEE_GIT_BRANCH=<branch> npm run test:browser
# or copy this folder to st/data/default-user/extensions/ and run:
npm run test:browser
```

`tests/browser/st-body.spec.ts` is the Phase 2 exit check: the stub plays a 3-day journey (travel, meals, rest,
sleep, a fight that leaves a cut, cuffs at the end). It checks the needs words each day, treats the cut from the Self
sheet, moves an item in the Inventory grid, checks the cut heals, and that cuffs behind the back lock the Inventory.

`ST_URL` overrides the address (default `http://127.0.0.1:8000`). CI runs the same test in the `smoke` job.

`tests/browser/st-iso.spec.ts` is the G1 check (iso game view) on a Galaxy S20 FE sized screen: it opens the view
from the drawer's Play tile, samples the frame stats, walks by tap (to the exact spot), by keyboard and by joystick,
climbs to the gallery, pauses, switches to the lighter mode, remaps a key, leaves and reopens. The cloud browser
renders WebGL in software, so its frame rate says nothing about a phone; the test checks the CPU work per frame
(under 4 ms) instead, and the real 60 fps check happens on the phone. Unit tests for the projection, place format,
collision, pathfinding and the place session are in `tests/game/`.

## Phone check (each phase exit)

On TauriTavern on the Samsung Galaxy S20 FE, see the checklist in the phase's pull request.
