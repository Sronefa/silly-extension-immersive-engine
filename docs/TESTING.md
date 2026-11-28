# Testing

## Unit tests (every push)

`npm test` runs Vitest in Node. The engine core, AI gateway and app wiring run against `FakeHost`
(in-memory chats, storage and a scripted model), so no SillyTavern or model is needed.

## Smoke test in a real SillyTavern

`tests/browser/st-smoke.spec.ts` drives a real SillyTavern on a phone-sized Chromium:

1. (optional) installs the extension through SillyTavern's own Git installer,
2. opens the default character, checks the HUD strip is ready and moves the engine clock,
3. starts a second chat and checks it gets its own fresh world,
4. switches back and checks the first world and clock are intact,
5. reloads the page and checks the world loads from storage.

Run it locally:

```sh
git clone --depth 1 -b release https://github.com/SillyTavern/SillyTavern.git st
cd st && npm ci && node server.js --port 8000 &
# either install through SillyTavern's Git installer:
IEE_GIT_URL=https://github.com/Sronefa/silly-extension-immersive-engine IEE_GIT_BRANCH=<branch> npm run test:browser
# or copy this folder to st/data/default-user/extensions/ and run:
npm run test:browser
```

`ST_URL` overrides the address (default `http://127.0.0.1:8000`). CI runs the same test in the `smoke` job.

## Phone check (each phase exit)

On TauriTavern on the Samsung Galaxy S20 FE, see the checklist in the phase's pull request.
