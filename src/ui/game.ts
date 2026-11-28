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
  close = mod.mountGame({ playerName: name, onClose: () => (close = null) });
}
