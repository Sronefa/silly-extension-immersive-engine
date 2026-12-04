# Iso assets

Everything on the iso map is drawn by placeholder painters in code today (`src/game/paint`, the `block` painter
for vehicles, ship fittings and micro things, ellipses for blood, lines for shots). Art can replace any of it one
piece at a time: a pack entry's `art` takes `{ "src": "file.png", "anchor": [0.5, 1], "scale": 2 }` instead of a
painter.

The full wishlist (tiles, props, chibi layers, animations, vehicles, effects, UI icons, sound, micro and macro
extras), with sizes, formats and priorities, is the "Iso asset wishlist" doc:
https://claude.ai/artifact/NZBXJ3vsLgi7ZfKcTeEG4S

The short version:

- 2:1 isometric grid, 1 tile = 1 m = 64 x 32 px at zoom 1; paint at 2x (128 x 64 per floor tile).
- PNG with transparency, sRGB, packed into atlas pages of up to 2048 x 2048 (PixiJS JSON hash).
- Anchor at the bottom centre of the footprint; sun from the top left; shadows as separate sprites.
- People are stacked layers on one canvas per frame (body, face, hair, clothes, armour, held item), greyscale
  where the game tints them.
- Sounds as OGG Vorbis with an MP3 copy.
