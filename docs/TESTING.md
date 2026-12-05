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

Phase 3 adds `tests/systems/people.test.ts` (memory merging, belief supersession, recall scoring, fading, bonds,
gossip reach, pledges going overdue, perception gating), `tests/agents/lorebook.test.ts` (drafting, pinning and
FIFO activation, identity gating, the tool loop with a merge) and `tests/host/phase3.test.ts` (the day 1 to day 10
exit test through the full app with exact swipe replay of world ticks, and chat view parsing).

Phase 4 adds `tests/systems/creator.test.ts` (every start and look preset builds a world, look words and image
prompts, lower bodies, the Balanced budget, shrunk starts, captives' restraints, hunger and marks, the cast, the
character prompt, the v4 to v5 migration), `tests/host/phase4.test.ts` (the exit test: a new chat from the creator
with a locked portrait, a filled tracker, a lorebook entry and an opening scene, swipe and reload; the studio's NPC
visual profile; AI suggests) and `tests/ui/creator.test.tsx` (every creator step renders, paint, lock and begin).

Phase 5 adds `tests/systems/combat.test.ts` (duel rates, armor, hammer against plate, wounds landing in the body,
replay, morale breaking into flight or surrender, bows by draw weight, crossbow loading, toned-down technique cards),
`tests/systems/mechanics.test.ts` (graded checks, bound hands, the decider's tags, lockpicking with picks against a
hairpin and remembered locks, haggling, fit and wording, the lie ledger, weapon rust, oil and the whetstone, the v5 to
v6 migration) and `tests/host/phase5.test.ts` (the engine resolves a haggle and a climb before the narrator writes,
the outcome lands with the reply, a swipe reuses the same outcome without a new call, the decider switch).

Phase 7 adds `tests/systems/society.test.ts` (a realm's own money and weighed coin, foreign coin and the changer,
paying with change, town prices and price memory, selling with lowballs and a fence, a loan going late to collectors,
court and debt bondage, a tavern's till and staff, witnesses and heat, a wanted notice and the hidden prompt line, a
death sentence carried out, legal status from the creator's words, a war shock and news that arrives late, faction
level of detail, the v7 to v8 migration) and `tests/host/phase7.test.ts` (wages in local coin, buying and haggling
from the market menu, a loan taken in the story and repaid from the menu, a theft with a witness).

Phase 8 adds `tests/systems/story.test.ts` (a thread opened from a request with giver, deadline and snapshot, facts,
leads and hidden truths, closing with an epilogue and "what changed", deadlines failing threads on the daily tick;
the director's pressure points and cause chains, deterministic picks, foreshadowing signs before the event, quiet
days, refusing AI events with no cause, on the never-touch list or needing a spent coincidence, the slow budget
refill and presets, stalled-thread nudges, the last chance with a friend present and none alone in the wild, story
tensions cooling, the darkness knob, the v8 to v9 migration) and `tests/host/phase8.test.ts` (the exit test through
the full app: a thread from Mira, the director's side call with one grounded and one refused proposal, replay on a
swipe back, the beat told once, notes, the light closing).

Phase 9 adds `tests/systems/life.test.ts` (moodlets stacking into a mood and the spirits condition, a home's pantry
and tidiness, a job's shifts, standing, pay and firing, a routine week, leisure and reading, NPC lives with courtship,
weddings, births and deaths, a pregnancy noticed late, letters at real speed that can be lost or opened, ecology and
town rhythms, customs, outbreaks, the notice board, the v9 to v10 migration) and `tests/host/phase9.test.ts` (the exit
test through the full app: a lodging, a job, a feeling and a life goal from the story, a routine kept, a letter to
someone away, a week waited until hunger stops it, the wait kept on a swipe, quitting and leaving).

Phase 10 adds `tests/systems/fantasy.test.ts` (spell costs from components, casting with mana and echoes, no
overcasting, anti-magic cuffs, dark magic costing sanity, divine magic needing a god and Favor, a god for life,
broken tenets and fading Favor, research finishing a spell, enchantments fading, the sanity ladder, stealth exposure,
pickpocketing, crafting a stew and what is missing, a mistaken herb capping quality, endurance and mind games, size
bands, the spicy module blocking a minor and keeping hard limits, the v10 to v11 migration) and
`tests/host/phase10.test.ts` (the exit test through the full app: a spell learned in the story, a cast routed by the
decider, an unknown spell refused, a god for life, a prayer, horror costing sanity, a craft refused for want of
materials).

Phase 6 adds `tests/systems/worldclock.test.ts` (the same weather for the same world and time, every climate's wet
days, fronts moving with the prevailing wind, mud after rain, forecasts by skill and signs, rain soaking with and
without a cloak, daylight and moonlight levels, night vision by race, a sealed cellar, a torch burning out and the eyes
adjusting, a told place on the map, a 60 km road walked in beats with a stop at dusk, a gone bridge, an old map,
getting lost, beat lengths, the v6 to v7 migration) and `tests/host/phase6.test.ts` (a told place becomes a journey,
each turn on the road is one engine beat the narrator is told before it writes, the narrator's own minutes are
dropped, a swipe retells the same beat).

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

`tests/browser/st-people.spec.ts` is the Phase 3 exit check: Mira is met on day 1 at an inn (a silver ring, a
dagger hidden while she is in the kitchen, a promise), then nine days on the road, then back on day 10. It checks
she remembers the ring and the promise but not the dagger, that her off-screen life shows up as "Since ... last saw
Mira", that the lorebook agent created her entry in the chat's own `IE · <chat> · NPCs` book (listed in World Info,
identity frozen, secrets for the narrator only), the chat view bubbles and raw toggle, her People card, and that
everything survives a reload.

`tests/browser/st-creator.spec.ts` is the Phase 4 exit check. `scripts/st-use-stub.mjs` also points SillyTavern's
Image Generation at the stub (source "auto", the AUTOMATIC1111 web UI), which answers `/sdapi/v1/txt2img` with a
tiny PNG and logs every prompt. In a chat that already has a story, it opens the creator from the drawer, lets the AI
suggest the origin and add look details, picks "Caged awaiting sale" with chained wrists and vigilant guards, adds a
secret, names the character, paints and locks the portrait and begins. It checks the new chat, the world (race, place,
the cast named by the AI, restraints), the opening scene drawn by the chat view, the hidden secret in the narrator's
state, the player's entry in the new chat's lorebook, the portrait and the A-pose in the album, the studio painting
an NPC from a saved visual profile (his face replaces the silhouette in the chat) and a reload.

`ST_URL` overrides the address (default `http://127.0.0.1:8000`). CI runs the same test in the `smoke` job.

`tests/browser/st-iso.spec.ts` is the G1 check (iso game view) on a Galaxy S20 FE sized screen: it opens the view
from the drawer's Play tile, samples the frame stats, walks by tap (to the exact spot), by keyboard and by joystick,
climbs to the gallery, pauses, switches to the lighter mode, remaps a key, leaves and reopens. For G2 it checks the
place people's poses and sizes, puts a crimson cloak and a torch on the player through the tracker and waits for
the chibi to repaint, and sits the player down from the menu. For G3 it taps a chair for its verb ring and sits, picks up a mug lying
on the floor, opens the door (still open after reopening the view), jumps, takes a 4 m fall that adds a wound, and
long presses for the describe box. `tests/game/interact.test.ts` covers verbs, climbing, hiding, pushing,
jumping and fall harm in Node. A second test (G4) puts the player in an inn's taproom, lets the map agent plan the
inn through the stub model, opens the game on the built inn (only the taproom in view, the building locked once
seen), opens the door to the kitchen, searches until the keeper's stash turns up, and goes up the stairs and back
down. `tests/agents/map-build.test.ts`, `tests/agents/map-agent.test.ts` and `tests/game/interiors.test.ts` cover
the floor plans, the agent and the interiors in Node. A third test (G5) puts a village with an inn and a road
with a ford on the world map, opens the game on the village (well, houses, the inn's door), goes into the inn and
back out onto the street in front of it, and walks east until the land moves on and the map position follows.
`tests/agents/outdoor.test.ts` covers the chunks (saved and unchanged), the village layout and doors, every kind
of river crossing, walking the road across the ford, woods thinning near a village, and the door and edge events.
The G6 test starts a fight from a person's ring, plays it from the tap menus to its end and checks the story is
told; `tests/game/fight.test.ts` covers the rules sync, relief odds, the gallery fall and saved stains. The G7 test
rides a horse through a village (keyboard), dismounts from the self ring, then boards a ship, steers from the
helm until the map position moves, drops anchor and goes ashore; `tests/game/vehicles.test.ts` covers gaits and
fatigue, water rules, spooking, the deck places, sailing and the tracker module. The G8 test shrinks the player to
10 cm, climbs onto a table top (5 cm tiles), walks back down, then makes them 8 m tall in a village and walks;
`tests/game/scale.test.ts` covers the micro places (scale, same every time, ways out, real-meter falls) and the
giant (steps, roofs, breaking things saved, people dodging or stepped on).
The cloud browser
renders WebGL in software, so its frame rate says nothing about a phone; the test checks the CPU work per frame
(under 4 ms) instead, and the real 60 fps check happens on the phone. Unit tests for the projection, place format,
collision, pathfinding and the place session are in `tests/game/`; `tests/game/chibi.test.ts` covers the chibi
words, the player chibi from a world (clothes, held items, wounds, wet), sizes and poses.

`tests/browser/st-land.spec.ts` checks the land's height and the houses as buildings in eight kinds of country, one of them deep in a forest and one with a river through the village (a
farming village, a hill village over a river, a mountain hamlet among crags, a forest hamlet, a desert town and a
walled harbor town): slopes and ledges in the ground, buildings in view, pictures at noon and zoomed out, and dusk
and night in the first (lit windows, chimney smoke). `IEE_LAND=<name>` runs one of them.

`tests/browser/st-walk-on.spec.ts` times the land moving on as the player walks east from a harbor town three
times (the land around is made ready ahead and the paintings carry over between views); the quickest move must
take under 1.5 s.

## Phone check (each phase exit)

On TauriTavern on the Samsung Galaxy S20 FE, see the checklist in the phase's pull request.

`tests/browser/st-mechanics.spec.ts` is the Phase 5 check: at a market the player haggles with Tam and climbs a wall.
The stub answers the decider call (`[Immersive Engine · decider]`) per `market N` line and records the `ENGINE ...`
outcome the narrator was told. It checks the haggle opens with Tam's profile and the asking price, the talk strip
(words only, price, approach chips, walk away), that a swipe reuses the outcome without a new decider call, and that
the climb shows in Backstage under Rolls and outcomes with its factors.

`tests/browser/st-society.spec.ts` is the Phase 7 check (`society N` lines): wages are paid, Hesk the provisioner
appears on the market strip, a ware's card is opened and bought (the narrator is told next turn), the Sell drawer
lists offers, a loan from the story is repaid from the Money screen, the Law tab lists the realm, and a theft in
plain sight goes on record with Hesk as witness.

`tests/browser/st-travel.spec.ts` is the Phase 6 check: at an inn the innkeeper tells the way to Velmar (`road N`
lines), the player sets off and walks on. It checks the told site, the travel strip (where to, how far in words,
pace and beat chips in the options drawer), that a one-hour beat moves the clock by exactly one hour whatever the
narrator claims, that a swipe retells the same `[Travel, ...]` stretch and lands the same, the world map (Velmar with
its doubt circle, your position, the sky card with weather, light and the forecast) and stopping from the strip.

`tests/browser/st-story.spec.ts` is the Phase 8 check (`story N` lines; the stub answers the director call
`[Immersive Engine · director]` with one event citing the thread and one with no cause). Mira asks the player to find
her brother; it checks the Threads screen (under way, deadline in words), switches the director to Wild in the
Director tab, lets a night pass so the director lets the grounded event through and refuses the other, checks the
narrator is told it on the next reply, the new lead, the closing into the Chronicle, the Backstage director log behind
its spoiler button, and a reload.

`tests/browser/st-life.spec.ts` is the Phase 9 check (`life N` lines): the story gives a lodging and work at the
Crooked Mug; the Life screen shows the home, the job and the mood; a suggested routine is kept; a letter goes to Tobin
by carrier; a day of routine works a shift, builds wages and delivers the letter; the Town tab shows the town's ways
and the notice board; a goal is added; a reload keeps it all.

`tests/browser/st-fantasy.spec.ts` is the Phase 10 check (`fantasy N` lines; the stub answers the decider with a spell
cast on `fantasy 2`): Wenna teaches Glow, a cast from chat leaves an echo, the Magic screen lists and casts it, a
research project is started, the player swears to Aurel and prays, a crypt costs sanity and the Mind tab shows it, the
Crafts screen lists the stew everyone knows, and a reload keeps it all.

`tests/browser/st-townlife.spec.ts` checks the living town: a village opened at mid-morning has townsfolk out and walking, talking to one makes them a story person, in the small hours the street is nearly empty, and on market day stalls stand around the square. `tests/systems/townlife.test.ts` and `tests/game/crowd.test.ts` cover the population, the schedules and the walkers in Node.

`tests/browser/st-game-look.spec.ts` checks the game mode on a phone-sized screen: the narrator card, its lorebook
and the persona are installed and connected; switching the engine off and on removes and restores the game look
(the player's inline theme is never written) and opens the narrator with the Traveler persona; SillyTavern's icons
fold behind Backstage; the title screen starts a new game; the persona takes the created character's name; the
game look alone can be switched off. `scripts/st-use-stub.mjs` starts the other tests with Backstage folding off
and the narrator's first automatic opening already done, since they drive SillyTavern's own icons and characters.

`tests/browser/st-landing.spec.ts` checks landing straight in the game (next steps, phase A): New game on the title
screen opens the creator by itself, the game opens once the character exists with the opening shot (the camera eases
in, the narrator's first line as a caption, the walk hint), something said from the game comes back as a caption,
leaving keeps the game closed, and Continue after a reload lands in the game without the opening shot.
`tests/game/landing.test.ts` covers the hints, caption lines and reading time in Node.

`tests/browser/st-seamless.spec.ts` checks seamless play (next steps, phase B): a barmaid present in the story stands
on the map and greets the player from her bark bank (one side call), drinking from a mug in hand takes no narrator
call, a run of small things (the drink, a search, putting the mug down) becomes one narrated beat after a pause,
the beat shows as a caption with three reply chips, and the stick moves to the right thumb. The stub answers
`[Immersive Engine · barks]`, `[Immersive Engine · reply chips]` and beats (`[A beat of play on the map.`).
`tests/game/seamless.test.ts` covers the beat rules, bark banks, chips, side-model routes and the narrator retry.

`tests/browser/st-slice.spec.ts` checks the slice's feel (next steps, phase C) in the Tallow Candle at seven in the
evening: five patrons sit down, the candles are lit and the fire is low, Odo Brack greets a soaked player, reacts to
it and remembers it, adding wood brings the fire up, the plates job (three plates) earns a meal, a game of dice with a
patron, and at 23:00 the closing call (Take a room goes to the story), plus the Motion toggle.
`tests/game/slice.test.ts` covers the tavern's hours, candles, fire, closing night, plates, dice, look words,
overheard talk and putting the slice on the world map.

`tests/browser/st-art.spec.ts` checks real art (next steps, phase D): menu › Art paints every prop standing in the
room with SillyTavern's image source (the stub answers `isometric game asset` prompts with a purple box on white),
the room rebuilds with the art in it, and keeping the chair and sending the counter back to the drawn look stick.
`tests/game/artbake.test.ts` covers the prompt, trimming and fitting the image onto the drawn prop.

`tests/browser/st-sound.spec.ts` checks sound and touch (next steps, phase E): the first tap starts the sound with an
inn's crowd and fire in the ambience, the keeper's greeting is read aloud with voices on (TTS replaced by a recorder),
a door creaks, a hard fall thuds and vibrates the phone (`navigator.vibrate` recorded), a grave wound brings the
heartbeat, and menu › Sound mutes it. `tests/game/audio.test.ts` covers the ambience per place, the music notes and
the defaults.

`tests/browser/st-felt-off.spec.ts` checks "this felt off" (next steps, phase F): from the game menu, a note and Save
download a report with the note, the last turn, the world, the game view's state and a JPEG of the map, and keep it on
the device. `tests/game/report.test.ts` covers the last turn and the file name.

`tests/browser/st-look.spec.ts` checks the Play core look: a village at noon, at sunset (long sun shadows, warm light)
and at night with a lit torch carried (the light follows the player), forced rain with lightning, snow and fog
(localStorage `iee:game:weather` overrides the weather shown, for tests and screenshots), and the tavern at night by
lamplight. It holds the Full tier (`iee.game.prefs` quality `full`), since the cloud machine draws in software and
the automatic switch would step down; the real frame-rate check is on the phone. Screenshots go to `test-results/look-*.png`.

`tests/browser/st-menus.spec.ts` checks the menus inside Play: tapping yourself offers Your things (the player kneels
to rummage, 20 game seconds pass, then the Inventory opens over the game) and Take stock (the world dims behind Self,
with tabs for what is on your mind, the people you know and your life), no map on the ring without one carried, the
time of day in words, and the Backstage screens from the game menu. The chat's HUD stays hidden while the game is open.
