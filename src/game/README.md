# game/

Isometric game module (track G). Loaded on demand from the drawer's **Play** tile, so PixiJS and the
painted art never slow SillyTavern's startup (`dist/chunks/`).

G1: renderer, movement and one hand-made place. G2: layered chibis driven by the look builder and the tracker.

| File | What it does |
| --- | --- |
| `iso.ts` | 2:1 projection, 1 tile = 1 m, height levels of 0.4 m, screen-to-ground directions |
| `pack.ts` | Open pack and place format (zod): tiles and props with material data and art |
| `grid.ts` | A place compiled for play: floor, heights, stairs as ramps, blocking props |
| `nav.ts` | Free movement with sliding collision and step height, A* plus path straightening |
| `session.ts` | Live place state: player, people (stand, routine, follow), pause. Pure logic, tested in Node |
| `paint/` | Painters for the painted look (floors, walls, props), drawn once at 2x |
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

Performance budget: 60 fps on a Samsung Galaxy S20 FE (frames capped at 60 on its 120 Hz screen), and a
lighter mode (30 fps cap, resolution 1, static light map, no glows or embers) for older phones. **Auto**
switches to it when the frame rate stays under 48 for 3 seconds.
