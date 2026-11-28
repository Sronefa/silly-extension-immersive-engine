import { effect } from '@preact/signals';
import type { EngineApp } from '../app';
import type * as Game from '../game';
import { dropAction, pickUpAction } from '../systems/inventory/actions';
import { mathRandom } from '../core/rng';
import { isSuccess } from '../systems/mechanics/grades';
import { rating, resolveCheck } from '../systems/mechanics/resolve';

type GameModule = typeof Game;
let loading: Promise<GameModule> | null = null;
let close: (() => void) | null = null;

/** A rating (about -2 for weak and untrained .. +3 for strong and expert) as a factor around 1. */
const factor = (v: number) => Math.max(0.5, Math.min(1.6, 1 + (v + 0.5) * 0.15));

/** The tracker side of the game: floor items, held items, falls that hurt, the story, saved layouts. */
function bridgeFor(app: EngineApp): Game.GameBridge {
  const world = () => app.world.value;
  const item = (id: string) => world()?.items[id] ?? null;
  const run = (result: { ok: true; patches: unknown[] } | { ok: false; reason: string }) => (result.ok ? app.act(result.patches as never) : result.reason);
  return {
    floorItems() {
      const w = world();
      if (!w) return [];
      return Object.values(w.items)
        .filter((i) => i.loc.at === 'place' && i.loc.placeId === w.player.placeId)
        .map((i) => ({ id: i.id, name: i.name, kind: i.kind, template: i.template }));
    },
    heldItems() {
      const w = world();
      if (!w) return [];
      return Object.values(w.items)
        .filter((i) => i.loc.at === 'hand')
        .map((i) => ({ id: i.id, name: i.name }));
    },
    pickUp(id) {
      const w = world();
      const it = item(id);
      if (!w || !it) return 'That is gone.';
      return run(pickUpAction(w, it));
    },
    putDown(id) {
      const w = world();
      const it = item(id);
      if (!w || !it) return 'You are not holding that.';
      return run(dropAction(w, it));
    },
    hurt(wound) {
      const why = app.act([{ type: 'body.wound.add', payload: wound } as never]);
      if (why) console.warn('[Immersive Engine] fall wound not added:', why);
    },
    say: (text) => app.host.sendAsPlayer(text),
    async loadLayout(placeId) {
      const w = world();
      if (!w) return null;
      return ((await app.host.bulk.get(`game-layout:${w.id}:${placeId}`)) as Partial<Game.PlaceLayout> | null) ?? null;
    },
    saveLayout(placeId, layout) {
      const w = world();
      if (w) void app.host.bulk.set(`game-layout:${w.id}:${placeId}`, layout);
    },
    async place() {
      const w = world();
      return w ? app.map.place(w) : null;
    },
    seen(buildingId) {
      const w = world();
      if (w) void app.map.lock(w, buildingId);
    },
    enterRoom(placeId) {
      const w = world();
      if (!w || w.player.placeId === placeId || !w.places[placeId]) return;
      const why = app.act([{ type: 'player.move', payload: { placeId } } as never]);
      if (why) console.warn('[Immersive Engine] room change not tracked:', why);
    },
    search(difficulty) {
      const w = world();
      if (!w) return false;
      const d = (['easy', 'normal', 'hard', 'extreme'].includes(difficulty) ? difficulty : 'normal') as 'easy' | 'normal' | 'hard' | 'extreme';
      const res = resolveCheck(w, { skill: null, attribute: 'perception', difficulty: d, sight: true }, mathRandom);
      return !res.impossible && isSuccess(res.grade);
    },
    strength() {
      const w = world();
      if (!w) return { athletic: 1, strength: 1 };
      return { athletic: factor(rating(w, 'athletics').value), strength: factor(rating(w, null, 'strength').value) };
    },
    watch: (onChange) =>
      effect(() => {
        void app.logVersion.value;
        void app.world.value;
        onChange();
      }),
  };
}

/** Open the isometric game view. The game code is a separate chunk, fetched the first time. */
export async function openGame(app: EngineApp): Promise<void> {
  if (close) return;
  loading ??= import('../game');
  let mod: GameModule;
  try {
    mod = await loading;
  } catch (error) {
    loading = null;
    throw error;
  }
  const name = app.world.value?.player.name || app.host.getNames().user || 'You';
  const world = app.world.value;
  close = mod.mountGame({
    playerName: name,
    player: world ? mod.playerSpec(world) : null,
    // The chibi follows the tracker: clothes, held items, wounds, wet and mud, mood and size.
    watchPlayer: (onChange) =>
      effect(() => {
        void app.logVersion.value;
        const w = app.world.value;
        if (w) onChange(mod.playerSpec(w));
      }),
    bridge: app.world.value ? bridgeFor(app) : undefined,
    onClose: () => (close = null),
  });
}
