# Aerth lore

The world lorebook of Aerth, the engine's own world (canon: the Aerth World Bible,
https://claude.ai/artifact/FsjNoXHB1s9EuwSY2ESy3p). Loaded by `src/content/lore.ts` into the narrator card's
lorebook and the built-in Aerth world pack.

Each file holds `{ "_about", "entries": [...] }`. An entry:

| field | meaning |
| --- | --- |
| `id`, `kind` | stable id; world, event, place, realm, race, god, order, tension, culture, custom, language, mystery |
| `name` | the subject, named in the narrator's text |
| `keys` | words that bring it into the prompt (4+ letters, or a phrase, so they do not fire inside other words) |
| `belief` | what common folk say |
| `scholars` | what educated people and books know |
| `truth` | the hidden truth: never sent to the narrator by this loader |
| `echo` | the real place a region echoes: for the atlas build only, never sent |
| `links`, `constant`, `order` | related ids; always-on (keep to one); prompt order |

Writing rules: one subject per entry, its name first; plain present-tense facts with numbers and names; say what
is, not what is not; no instructions to the AI; no real-world names in `belief`, `scholars` or `truth`; every name
spelled the same everywhere. `tests/content/lore.test.ts` checks the mechanical ones.
