# game/

Isometric game module (track G). Loaded on demand from the drawer's **Play** tile, so PixiJS and the
painted art never slow the app's startup (`app/dist/chunks/`).

G1: renderer, movement and one hand-made place. G2: layered chibis driven by the look builder and the tracker.
G3: interactions and body physics (verb ring, push, hide, climb, sit, doors, floor items, jumps and falls).
G4: interiors built by the map agent (`src/agents/map/`): rooms, walls and doors between them, storeys, secrets.

| File | What it does |
| --- | --- |
| `iso.ts` | 2:1 projection, 1 tile = 1 m, height levels of 0.4 m, screen-to-ground directions |
| `pack.ts` | Open pack and place format (zod): tiles and props with material data and art |
| `grid.ts` | A place compiled for play: floor, heights, stairs as ramps, blocking props |
| `nav.ts` | Free movement with sliding collision and step height, A* plus path straightening |
| `physics.ts` | Body physics scaled by size: step up and hop down, climb onto props, crawl under them, jump, fall harm |
| `session.ts` | Live place state: player, people (stand, routine, follow), pause, verbs and their effects, floor items, saved layout. Pure logic, tested in Node |
| `paint/` | Painters for the painted look (floors, walls, props, open doors), drawn once at 2x |
| `paint/items.ts` | Small paintings of items lying on the floor, shaped by the chibi item shapes or the item kind |
| `chibi/spec.ts` | What a chibi looks like as data (body, rig, clothes by layer, held items, restraints, condition, emotion), from the creator's words |
| `chibi/fromWorld.ts` | The player's chibi from tracked state: locked look, body, worn and held items, wounds, wet, mud, mood |
| `chibi/paint.ts` | Layered painter: 16 frames (front/back; still, 4 walk, sit, kneel, lie) for 7 body rigs |
| `chibi/sheet.ts` | One small texture per chibi, painted again only when its spec changes |
| `atlas.ts` | Packs paintings into 2048 px pages so the place draws in one or two batches |
| `renderer.ts` | PixiJS 8 scene: depth sorting, camera, light map, fading occluders, quality modes |
| `input.ts` | Remappable keys by physical position (WASD is ZQSD on AZERTY), device-local prefs |
| `GameScreen.tsx` | Full-screen view: joystick, tap-to-walk, pinch and wheel zoom, menu, fps meter |

Places and packs live in `packs/fantasy/iso/`. People in a place are written in the creator's words
(`look.wears: ["wool-cloak:crimson"]`, `holds`, `mood`, `lower: "lamia"`, a `pose`), and `chibi.json` maps
color words and item templates to painted shapes, so mods can add both. Size runs from 10 cm to 5 m: the
camera comes closer for a small body and the pace slows with leg length. Art is either a built-in painter with parameters or an
image file (`src`, `anchor`, `scale`), so mods can add tiles without code.

Interactions (G3): tap a prop, person or item for a ring of verbs that fit it, or long press for a free-text
description that goes to the story. Prop data drives the verbs: `verbs` from the pack, plus `seatM` (sit),
`clearM` (crawl or walk under it), `climb` and `block`; words the engine has no action for (`knock`, `tap`)
go to the story as the player's action. A push needs strength for the prop's weight, and tracked strength and
athletics scale pushing and jumping. Falls hurt by height for the body's size (a 10 cm person shrugs off 4 m) and
add a wound to the tracker. Pushed furniture, open doors and where dropped items lie are saved per world in
host bulk storage (`game-layout:<world>:<place>`), so things stay where they fell.

Interiors (G4): a place can have walls between rooms (`walls.inner`, on a tile's north or west edge) with doors
in them, `rooms` (unseen rooms are not drawn, rooms seen before stay dim, people and items in rooms out of view
are hidden), `exits` (stairs up, a stair hole or a trapdoor down: one storey is shown at a time) and `secrets`
(hidden doors, trapdoors, stashes, peepholes, found by **Search** on the self ring, a Perception check). Walking
into a closed door opens it; a locked one says so. Walls between rooms are painted lower than back walls and fade
when they hide the player.

Outdoors (G5): when the player is in a settlement or open country that is on the world map, the game shows the
land around them (`src/agents/map/outdoor.ts`): a window of 3 x 3 chunks of 24 m, built from the map's sites,
roads, rivers and crossings, and moved on (`edge` event) when the player comes within 12 m of its edge, which
also moves the player's map position. A house door's **Go in** enters the story's building (the tracker moves the
player inside); the street door's **Go outside** steps back out in front of it. Big places only draw the sprites
on screen. The hand-made tavern stays as a fallback where the map knows nothing yet, or on request (localStorage
`iee:game:tavern` = `1`, used by the G1-G3 browser test). Roofs are flat blocks for now.

Fights (G6): **Attack** on a person starts a fight that the combat rules (`src/systems/combat`) run and the map
plays out (`fight.ts`, `MapFight`): positions, height in meters and cover go to the rules (`combat.sync`), every
blow is shown (streaks for shots, a hit flash, blood that stays on the floor), people knocked over a gallery edge
fall (`combat.fall`), and the high ground helps. The player's turn opens tap menus (`FightUi.tsx`): your own
stances and actions, aim and strikes with odds on a foe, orders to an ally, a move on the floor. At the end the
story tells the fight in a few sentences.

Mounts, vehicles and ships (G7): the `vehicles` tracker module (`src/systems/vehicles`) keeps every horse, cart,
boat and ship; their types and real sizes are in `packs/fantasy/iso/vehicles.json`. On the map you mount, ride with
the stick (jump held gallops; mounts tire and can spook and throw you), push a handcart, row a boat. Ships and barges
are moving places: aboard, the deck and the hold are the storeys (`deckPlaces`), the crew works the stations, the
captain steers from the helm (`ShipUi.tsx`: course, sail, anchor, the wind in words) and the voyage moves the map
position; **Go ashore** by the gangplank once anchored.

Micro and macro (G8): a player under 40 cm is offered the small world of furniture (`micro.ts`, contents in
`packs/fantasy/iso/micro.json`): a table top, inside a drawer or chest, under the bed and on into a mouse hole.
Each is built from the place and the furniture (the same every time), drawn at the player's own scale (one tile is
`unitM` real meters, so the player looks ordinary and a cup is a tower), saved like a storey, and left by its way
out back beside the furniture. Falls there count in real meters. A player over 2.5 m is a giant on the ordinary
map: they step over things a third of their height and onto roofs, the camera pulls back, small things break
underfoot (saved; crouch for careful steps), and small people throw themselves clear or are stepped on, which the
story then tells. All art for G6 to G8 is placeholder painting; see the asset wishlist.

Landing (next steps, phase A): the game is the main screen. `src/ui/autoplay.ts` opens it by itself when a chat
with a character opens (setting `game.autoOpen`); a fresh chat with the engine's narrator opens the creator first,
and the game follows once the character exists. The first time a world is played the camera eases in on the first
line of the narrator's opening (`renderer.easeZoom`). The narrator's words show as captions over the game while they
stream (`Captions.tsx`, fed from the chat by `storyFor` in `src/ui/game.ts`; setting `game.captions`); 💬 says or
does something, ❝ shows the last words again. First-time hints live in the world (`hints.ts`): a soft glow and a
few words on the first door, person and item near you, once per device (localStorage `iee:hints`). Leaving the
game (‹) keeps it closed in that chat until another chat opens.

Seamless play (next steps, phase B): doors, sitting, picking up, putting down, eating and drinking (`use:` on the
self ring) and walking are the engine's alone, with no AI call. What you do goes on a beat log (`beats.ts`, kept
in `src/ui/game.ts`): small things pile up, and the narrator writes one short beat when something matters (a new
place, a discovery, a fall) or after a 20 s pause that follows three small things; saying something covers them
instead. The story's people present stand on the map (`bridge.people`) and talk from bark banks (`src/ai/barks.ts`:
greet when you walk up, chatter now and then, as bubbles), written by a cheap side call and refreshed when their
mood or the situation changes. Look ahead: walking toward a house door plans the building (`bridge.prefetch`), and
when someone speaks to you three reply chips (`src/ai/chips.ts`) wait above the composer. When the narrator fails,
one quiet retry, then an engine line and a Backstage note (`safeNarrate`). The stick goes on either thumb (menu ›
Stick). Side calls go to the side model chosen in the Extensions panel (`gateway.side`, `SIDE_JOBS`).

The slice's feel (next steps, phase C): the first polished slice is the Tallow Candle in Hollowmere with the east
road to Ashford (`src/content/slice.ts`, on a PLACEHOLDER atlas spot until the world atlas is baked; it is the
creator's default start). Time you can feel in a tavern (`tavern.ts`, any inn or tavern): the clock runs on the map
(3 game minutes per 30 s), patrons sit at the chairs by the hour (full at evening), candles burn down from dusk, the
fire dies over 3 hours unless you add wood, and at 23:00 the keeper calls closing time (take a room, or leave). Things
to do with your hands (`x:` verbs from `session.extraVerbs`): ask the keeper for work and carry three plates from the
counter to the tables for a meal and a bed, a friendly game of dice with anyone, add wood to the fire. People notice
you: heads turn when you come in, someone near reacts to how you look (soaked, bloody, armed, tiny...) from their bark
bank and remembers it, and now and then two of them talk; near you hear it all (a lead goes on the beat log), further
only the last words. Body cues come before words: breath fog in the cold, a shiver, a limp, a growling stomach; a
need shows in words only when it is serious. Game juice: a short freeze and shake on hits, a squash and dust on a
fall; menu › Motion (or the system's reduced motion) keeps it calm.

Real art (next steps, phase D): menu › Art paints the props standing in the room (not the ones on walls yet) with
the image source set in SillyTavern (`artbake.ts`: one isometric object per prompt on a plain background, cut out,
kept in bulk storage as `game-art:<pack>:<prop id>`). Each image stands in for the drawn painter at the same size and
ground point (`bakedPainting`, via `renderer.baked`), so the room rebuilds with it at once. The player judges each one:
Keep, Drawn (back to the drawn look) or Redo; new ones show until judged.

Sound and touch (next steps, phase E): `audio.ts` makes every sound in the browser with Web Audio, so there are no
files to license or download. One sound engine runs for the whole game view and starts on the first tap. The place's
ambience fades in and out: an inn's crowd swells with its patrons, the fire roars and crackles with its level, wind
and rain outdoors (from the weather), a hush elsewhere. What you do sounds too: footsteps, a creaking door, hits,
falls, dice, plates, a coin, a log on the fire, and quiet generated music (calm, tense in a fight, sad when hurt).
Phones vibrate on hits and hard falls, and with a heartbeat when you are badly hurt. With voices on, people's lines
are read aloud through SillyTavern's TTS (`/speak`, off by default). The Extensions panel has the switches; menu ›
Sound mutes this device.

This felt off (next steps, phase F): menu › This felt off takes an optional note and keeps a report
(`src/ui/report.ts`): the last turn of the chat, the Backstage notes, what the game view saw (place, player, people,
caption, bubbles, recent sounds, view), the engine's whole state and settings, and a JPEG of the map
(`renderer.snapshot`). It is kept on the device (bulk `reports:<name>`, the last 50) and downloads as a JSON file; the
Extensions panel can download them all or clear them.

Performance budget: 60 fps on a Samsung Galaxy S20 FE (frames capped at 60 on its 120 Hz screen), and a
lighter mode (30 fps cap, resolution 1, static light map, no glows or embers) for older phones. **Auto**
switches to it when the frame rate stays under 48 for 3 seconds.

Living towns: every settlement on the map has its people (`src/systems/townlife/`), made up from its street plan
and the same every time: households in the houses, the trades a town of that size needs in the right buildings
(inn, temple, smithy, bakery, shops), children and old folk, friends across the street. Each has a day built from
their work, the weekday, market and rest days, festivals, season, light and weather (sleep, work, the fields,
errands, the well, yard chores, a talk with a friend, the inn in the evening, the night watch), so where anyone is
can be worked out for any hour without simulating the hours between. `crowd.ts` puts the ones out near the player
on the land (40, 28 or 14 by quality tier), walks them along the streets, in at their doors and out again, keeps
friends talking (overheard nearer, murmurs further), has them greet or stare at the player (blood, drawn steel, bare
skin, rain) and clears the street when a fight starts. Talking to one makes them a story person (`tl-…`, name not yet
known) standing with the player. Story people who live in the town walk the same kind of day.
