import { effect } from '@preact/signals';
import type { EngineApp } from '../app';
import type * as Game from '../game';

type GameModule = typeof Game;
let loading: Promise<GameModule> | null = null;
let close: (() => void) | null = null;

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
    onClose: () => (close = null),
  });
}
