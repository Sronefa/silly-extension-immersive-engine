# Immersive Engine

A simulation-driven living-world roleplay game, built mobile first: a standalone app for PC (Windows, Linux),
Android phones and tablets (Tauri 2). The engine decides, the LLM narrates. It started as a SillyTavern extension;
since the app (see [docs/APP.md](docs/APP.md)) the SillyTavern host is gone, and the parts below that name
SillyTavern describe what the app's own host now does in its place.

> Status: **Phase 10 (fantasy depth).** Two new screens, Magic and Crafts. Magic is component spells (essence,
> form, effect, power, extras) with costs the engine works out from your inner mana pool and your feel for each
> essence; no overcasting. Spells are learned in the story, from a teacher or a scroll, or researched from the Magic
> screen (new, modified or two merged). Casting from chat goes through the rules like any other attempt: bound hands,
> a gag or charged anti-magic cuffs stop it, jamming zones smother it, wild magic twists it, a backfire hurts by
> essence. Sense Magic reads spells and zones by skill; Unweave cancels a spell you know at a steep cost. Enchantments
> fade by the day; scrolls cast without mana. Dark magic costs sanity and is a crime where it is seen; divine magic
> spends Favor with one god for life, whose tenets you keep or break (eight original gods, or your own). Sanity
> follows a ladder from sound to madness, with whispers, nightmares, hallucinations the narrator presents as real,
> compulsions the engine plays for you, and lasting trauma; a Mind tab tests "is it real?". Stealth (sneaking,
> graded pickpocketing with a later "someone noticed", eavesdropping, sleight of hand) runs on light, cover, size,
> clothes and armour. Crafting and cooking use real materials, a station and tools, give quality, flaws and virtues,
> and let a master skip the work; foraging can pick a lookalike. Endurance holds (arm wrestling, drinking, resisting
> interrogation or a compulsion, staying awake, holding on) and mind games (prayer, meditation, dream walking) join
> the mini games. Tiny and giant characters get realistic dangers and ownership rules. The optional spicy module
> (off by default) enforces adults only, willing only and your hard limits, with its own prose length. Still to
> come: hands-on touch screens for the new mini games, stealth on the iso map, and rune tracing for scrolls.
>
> Phase 9 (everyday life and the living world). A new Life screen (Today, Home and work, People,
> Letters, Town). Make a place your home (owned, rented, a lodging) with a pantry, a bed, a lock and tidiness that
> slips; take work from the story or the town notice board and it runs on a schedule, with shifts, standing, wages
> to collect, promotion or the sack. Set a daily routine and let an hour, a day or a week pass: meals, sleep, work
> and chores happen on their own and the wait stops for hunger, thirst, cold or pain. Moodlets ("slept in my own
> bed", "soaked to the skin") stack into a mood that colors talk, willpower and learning. You and the people around
> have life goals (yours become quiet threads); NPCs court, marry, have children, quarrel and die off screen, with
> weddings and funerals you can attend, and you can name an heir. Letters travel at real speed by carrier, rider or
> ship, can be lost or opened by someone with an interest, and people write back. The world lives too: game animals
> and predators rise and fall, towns have market days and a daily rhythm, local customs and taboos, sicknesses that
> go round, and places remember what happened in them. Still to come: furniture on the iso map, shifts as mini
> games and playing on as your heir.
>
> Phase 8 (story: Threads and the director). Quests are Threads: real situations that come out of the
> story (a request, an event, a rumour, a find, your own goal), never authored. The engine keeps what you know, your
> leads, who has a stake, the agreed pay and a deadline in words; the world does not wait, so a passed deadline fails
> the thread. Closing is light: a one-line epilogue and a short "what changed" list in the Chronicle, and each thread
> gets a Quests entry in the chat's lorebook and a marker on known places of the map. The director reads pressure
> points out of the world (debts, the watch, wars, shortages, grudges, promises, stalled threads, tensions the story
> set up) and lets at most one grounded event through per look, with its cause chain; quiet days are allowed, signs
> come first only sometimes, lucky breaks come from a strict coincidence budget, and a rare plausible last chance
> before a death is paid from it. A small hidden call may suggest events, but each must cite a pressure point or it is
> refused. Presets (Chronicler, Saga, Cruel, Wild), frequency, darkness, themes, a never-touch list and your own wish
> for the story are in the new Threads screen's Director tab; the log with its causes sits in Backstage behind a
> spoiler button.
>
> Phase 7 (society: money, law and factions): every realm mints its own coins by real metal weight:
> home money counts at face, foreign or clipped coin is weighed less a cut, stalls refuse gold and send you to the
> money changer, and a false coin may be bitten. Prices live per town (what the land makes is cheap, what it lacks is
> dear, seasons, war and famine shocks), and you remember what you paid elsewhere. When a trader is in the scene, a
> market strip under the HUD shows your purse, their wares (tap one for an appraisal in words, Buy or Haggle) and what
> they would pay for your things (lowballs outside their trade, stolen goods only to a fence, cash limits). Loans
> accrue interest and go late, to collectors and then to court, where a default can end in debt bondage. Property
> earns, pays its staff and decays. Each realm has its own law code; crimes have witnesses (who may describe you
> wrong), heat rises, wanted notices spread at the speed of news, trials and sentences follow (fines, flogging,
> labor, slavery more often than death). Factions run at level of detail (near ones daily, far ones weekly; wars and
> successions always), press gangs levy you in wartime, and their news reaches you only when it could have. The new
> Money screen (drawer tile) has Money, Law, Factions and News tabs.
>
> Phase 6 (weather, light and travel): the sky is live: weather fronts of every climate move across
> the map with the prevailing wind, rain soaks whoever has no cloak, roads turn to mud and passes fill with snow. You
> read what is coming from the signs (better with skill, an almanac or a weather-wise local); the narrator is told the
> truth. Light follows the sun, the real moon phase, clouds, windows, hearths and what you carry: torches burn down,
> lamps need oil, rain puts flames out, night vision depends on your race, eyes take minutes to adjust, and the
> screen really goes dark. Places you hear of land on a fogged world map where you were told they are, wrong or not.
> *Set off* for one and every turn on the road is one beat the engine walks first (5 minutes in a talking group, up
> to 2 hours): pace, weather, dark, crossings, gates and fatigue decide how far you get, you can lose the way without
> knowing it, and the travel strip under the HUD shows where to, how far in words, stops and options.
>
> Phase 5 (rules): checks, haggling and talk, and combat are resolved by the engine before the narrator writes.
>
> Phase 4 (character creator and image studio). A new story starts from the creator: thirteen
> body-first steps (mode, origin, body, look, background, start, attributes, skills, magic, mind, esoteric, gear,
> review) with a Balanced point budget or Sandbox, 34 looks over 24 races, 40 starts in four kinds (normal,
> captivity, danger, cursed) each tuned with knobs that give points back, and an "AI suggests" button on every step.
> The look builder turns sliders into words and words into one locked image prompt. Begin writes the whole world
> (body, place, the people the start brings in, named by the AI, belongings and restraints), your own pinned
> lorebook entry, keeps the locked portrait and asks the narrator for the opening scene, in a new chat if this one
> already has a story. *Pictures* (the studio) paints portraits, emotions, the A-pose (background cut out) and item
> icons through SillyTavern's Image Generation, or hands you the prompt to use anywhere and takes the image back;
> faces then show in the chat view.
>
> Phase 3 (people and memory): People you meet remember what they saw (and only that), form dated
> beliefs, reflect at night, keep promises and grudges, and feel about you on several axes (trust, affection,
> respect, fear, familiarity, obligation). Important people live on while you are away, in batched world ticks, so
> "since you last saw her" has real news. A lorebook agent keeps a per-chat SillyTavern lorebook (NPCs, Places,
> Events, ...) up to date by itself and pins entries for whoever is in the scene. The chat view draws replies as
> narrator prose plus a speaker bubble per spoken line (`[Name|emotion] "..."`), with an emotion silhouette until
> portraits exist; tap a face for the People card, tap **raw** to see what the LLM wrote. `/iee-lore` runs a
> lorebook pass by hand.
>
> Phase 2 (body, mind and belongings): Your character now has a body that lives on the clock: hunger,
> thirst, sleep, warmth and hygiene drain on realistic timelines for their race and size, wounds heal (or fester) over
> days, a few common diseases spread, and attributes and skills grow by use. Belongings sit in real places (hands, worn
> slots, container grids, the ground) and restraints really block what you can reach.
>
> Phase 1 (tracker core): After every reply a hidden AI call reads where you are, who is with you
> and how much time passed; the engine validates it, moves the calendar clock and tells the narrator the state in
> words before the next reply. Swipes, edits and deletes restore the exact earlier state. The HUD strip shows only
> what your character could know; the ☰ menu opens State, Calendar, Fix state, Fields and Backstage.

## Using it

- **Game mode**: while the engine is on, the whole app wears the engine's look (painted night background, dark
  leather panels with gold edges, serif type, "What do you do?" input). SillyTavern's top icons fold behind the ⚙
  **Backstage** button at the top left; tap it to reach every SillyTavern panel, tap the story to fold them again.
  With no chat open, a title screen offers *Continue*, *New game* and *Other stories*. Your own theme is never
  edited: switch the engine (or *Game look* in the Extensions tab) off and it is back exactly as it was.
- **The engine's own card and persona**: on first start the engine installs and opens **The Chronicler**, a
  narrator / game master card for its shared world (with the *Immersive Engine · World* lorebook), and the
  **Traveler** persona, connected to that card so SillyTavern picks it in the narrator's chats. When you finish the
  creator, the persona takes your character's name. Switching the engine on again opens the narrator; the
  Extensions tab has *Play: open The Chronicler*. The engine updates these when it ships new versions of them, so
  duplicate the card before customizing it. Source: `src/content/card.ts`; art: `assets/` (painted from
  `assets/src/*.svg` by `node scripts/render-art.mjs`).
- **HUD strip** (top of the chat): time of day in words (the clock only with a timepiece), where you are, and the
  most urgent words. Tap it for the date, moon, season and who is with you.
- **☰ menu**: a drawer of tiles.
  - *Self*: needs in words (or meters/numbers in Settings), wounds with a tap-to-open treatment menu, conditions,
    attributes and skills. *Inventory*: a paper doll with clothing slots, both hands and a grid for each container;
    long-press an item to move it. Cuffs behind the back lock the Inventory.
  - *Optional modules* (in Fields): extra trackers such as bladder and bowels, off by default; when on, they only
    reach the narrator when the scene makes them relevant.
  - *State*: what your character knows. *Edit* there shows the exact truth and lets you change anything.
  - *Fix state*: say what is wrong in your own words; the AI proposes a correction you review before it applies.
  - *New character*: the creator (also offered on the HUD of a fresh chat). Drafts are kept while you work;
    *Save character* keeps a template to start other stories with.
  - *Pictures*: the image studio and album. Set when it paints: by itself, when you ask (red dots on faces), never.
  - *Map*: what you know of the world, fogged where you have not been, with doubt circles around hearsay; tap a
    place to set off. The sky card gives the weather, the light, the signs and your own forecast; light or put out
    lamps and torches there.
  - *Calendar*: today, the moon phase (real lunar cycle), the season, the month and coming festivals.
  - *Fields*: show, hide or switch off each tracked field. Hidden fields still reach the narrator.
  - *Backstage*: the patch log, every hidden AI call with its token estimate, and the exact state text the narrator gets.
- Corrections (manual or AI) are kept with the latest reply: they survive swipes of it and go away only if it is deleted.
- Hidden calls use the current connection by default. Route them to a cheaper Connection Manager profile with
  `extensionSettings.immersive_engine.gateway.routes = { extraction: "<profile id>", fix: "<profile id>" }`.

## Install

Download the PC installer or the Android APK from the
[releases](https://github.com/Sronefa/silly-extension-immersive-engine/releases); the app updates itself after
that. How releases are made: [docs/RELEASES.md](docs/RELEASES.md).

## Develop

Requires Node 20+ (and Rust plus the Tauri prerequisites for native builds).

```sh
npm ci
npm run dev           # serve the app in a browser with live rebuilds (plays the native side itself)
npm run check         # lint + typecheck + unit tests + build
npm run app:test      # the app's own browser tests (tests/app)
npm run test:browser  # the engine's browser tests on the app (tests/browser), see docs/TESTING.md
npm run tauri dev     # the real desktop window
```

## Code layout

Four layers; each only calls the one below it. Lint enforces that `core/` and `systems/` import nothing
from SillyTavern, the DOM or the other layers.

| Folder | Layer | What lives there |
| --- | --- | --- |
| `src/ui/` | UI | HUD strip (Preact + signals), later drawer, sheets, chat view, creator |
| `src/ai/` | AI services | `AiGateway`: one job queue, connection profile routing, per-turn token budget, JSON schema calls, tag-mode fallback |
| `src/core/` | Engine core | `World` schema (zod), typed patches through one `applyPatches()`, `Timeline` (checkpoints + patch log, exact rewinds), `Scheduler` (master clock ticks at scene/local/region/world level of detail), `WorldStore` (header in chat metadata, bulk in IndexedDB), schema migrations, seeded random |
| `src/systems/` | Engine core | `time/` (calendar, sun, moon, seasons, duration clamps), `tracker/` (module contract, fields, visibility, word scales, diegetic views, extraction deltas), `world/` (player, places, scene, NPC roster) |
| `src/systems/weather/`, `light/`, `travel/` | Engine core | fronts and climates, ground, forecasts and costly weather magic; light levels, fuel and eyes; sites, routes, knowledge, journeys walked in beats, getting lost |
| `src/systems/people/` | Engine core | minds (episodes, beliefs, routines, off-screen life), bonds, rumors and reputation, pledges, perception gating, nightly reflection, recall scoring, world tick planning |
| `src/agents/lorebook/` | Agents | lorebook agent: entry format and section gating, per-chat books, keyring activation, tool loop (read, search, create, update, merge, event); never touches the DOM |
| `src/systems/creator/` | Engine core | creator packs, the draft schema, look words and image prompts, the point budget, and building a world from a draft |
| `src/media/` | Media | the per-world album (`MediaStore`), image prompts, the `ImageStudio`, shrink and background cut-out |
| `src/begin.ts` | wiring | begin a story from the creator: new chat, cast, world, lorebook entry, portrait, opening scene |
| `src/host/` | Host adapter | the `HostAdapter` contract and `FakeHost` for tests |
| `src/apphost/` | App host | `AppHost` (chats, prompt builder, providers, memory, worlds, saves, updates) and the app's shell UI |
| `src/memory/` | Memory | the app's memory system: events, facts, links, hybrid recall, story tree, bench |
| `src/app.ts`, `src/sync.ts` | wiring | loads/saves the open chat's world, keeps it in step with the chat (replies, swipes, edits, deletes), never writes one chat's world into another |
| `packs/` | data | `core/` and `fantasy/` content packs |
| `tests/` | | Vitest unit tests; `tests/browser/` the engine's Playwright tests on the app; `tests/app/` the app shell's |

### Storage

- `chatMetadata.immersive_engine`: small header (schema version, world id, chat id, last patch seq, clock).
- IndexedDB (`SillyTavern.libs.localforage`, store `ImmersiveEngine/worlds`), key `iee:world:<chatId>`:
  checkpoints and the patch log. Same store: `iee:media:<worldId>` (album index, current faces, NPC visual
  profiles), `iee:img:<worldId>:<assetId>` (uploaded image data; generated images stay in SillyTavern's own
  images folder), `iee:creator:draft` and `iee:creator:templates`.
- A branched or renamed chat copies the world from the chat it came from, then lives on its own.
- Missing or broken data never blocks the chat: a fresh world starts and the HUD shows a warning.
- Schema changes add a function to `src/core/migrations.ts` and bump `WORLD_SCHEMA_VERSION`.

### Chat sync

The world is always "state before message *m*" plus, for every later reply, the delta read from its current text.
Each delta is cached by message id and text hash, and the text hash applied per message is recorded, so the engine
finds the first message that no longer matches (a swipe, edit, delete, or a reply not read yet), rewinds to just
before it and replays from the cache. Swiping back to an earlier reply never calls the model again. The same check
runs in the generate interceptor, so a reply is always written from the right state.

### Adding a tracker module

Register a `TrackerModule` (see `src/systems/tracker/framework.ts`): its fields with default visibility, word scales,
patch types, clock tickers, prompt lines and HUD words. Optional modules are off until switched on per chat.

### Changing state

Nothing writes to the world directly. Register a `PatchDefinition` (payload schema, optional rule check,
`apply`) and dispatch patches through `EngineApp.dispatch()`; batches are atomic and logged.
