# World packs

A world is data the app loads: one built-in world (Aerth) and any number of added ones. A new story starts in the
world picked in **Choose a world** (the title bar on the title screen, or Stories → New game). Each story remembers its
world; a save file of a story in an added world carries the pack, so it opens on a device without it.

## Folder

```
my-world/
  world.json        manifest
  lore/*.json       arrays of lore entries
  lore/*.md         one entry per file; first line "keys: a, b, c" (keyword entry) or "constant" (always sent)
  art/cover.png     picture in the world picker (png, jpg, webp); art/title.png for the title screen
  sound/*.ogg       music and ambience, by file name
```

Bundle it into one file and add it in the app (Choose a world → Add a world pack):

```
node scripts/pack-world.mjs my-world            # writes <id>.ieworld.json
```

## world.json

| field | meaning |
| --- | --- |
| `format`, `version` | `"immersive-engine-world"`, `1` |
| `id` | lowercase letters, digits and `-`; the pack's identity (a newer pack with the same id replaces the old one) |
| `name`, `tagline`, `description`, `author`, `packVersion`, `genre` | shown in the picker |
| `rules` | the engine rule set the world builds on (items, races, money, magic...). Only `"fantasy"` exists yet |
| `modules` | engine systems switched on/off for this world (reserved: read by later versions) |
| `narrator` | the narrator's voice: `name`, `description`, `personality`, `scenario`, `firstMessage`, `example`, `systemPrompt`, `postHistory`; anything left out keeps the engine's Chronicler |
| `lore` | entries `{ keys, content, constant?, order?, comment? }`; a world with lore replaces Aerth's |
| `start` | `{ place, date, note }`: where and when stories begin (told to the narrator) |
| `art`, `sound`, `voice` | pictures and sounds (data URLs once packed), narrator TTS voice `{ id, style }` |
| `atlas` | reserved for the world map format |

Lore writing: one subject per entry, keys that the player or narrator would actually write, short bracketed facts
(`[Guilds: ...]`). Constant entries cost tokens in every prompt: keep them to tone and the few rules that always hold.

## Bring a character in

Choose a world → Bring a character in takes a Character Card (V1/V2/V3, PNG or JSON):

- **Play as them**: the card becomes the player (name and description).
- **Meet them in the story**: the card's character lives in the picked world. The narrator gets a one-line note to bring
  them in when it fits, their sheet when their name comes up, and the card's own lore book.
