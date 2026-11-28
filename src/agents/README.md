# agents/

Lorebook agent (Phase 3) and map agent (G4). They run through the AI gateway in `ai/`.

## Map agent (`map/`)

Owns the geography of buildings (G4). `plan.ts` is the plan the model writes (rooms with purpose, size, light,
users and storage; links; the entrance; secrets), read leniently, plus quick sketches by building kind. `build.ts`
turns a plan into one iso place per storey: the footprint is split into rooms by area, doors join linked rooms and
then any room still cut off, stairs run along the back wall in a corner (the stair hole above them), a trapdoor
leads to the cellar, and furniture, lamps and pictures follow each room's purpose. `agent.ts` (`MapService`) builds
a sketch at once (never a loading screen), asks the model (job `map-plan`) in the background after story turns,
and lets the model's plan replace the sketch only while the player has not seen it; once seen, a building is
locked. It reads the lorebook's place record (Identity, Layout, Atmosphere, People, Secrets) and writes back
Built and the secrets it placed. Buildings are stored per world in host bulk storage (`iee:map:<world>:<building>`).
