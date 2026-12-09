import { effect, signal } from '@preact/signals';
import { render } from 'preact';
import type { EngineApp } from '../app';
import { boot } from '../index';
import { defaultBridge, inTauri } from './bridge';
import { createBackHandler, exitApp, onBackButton } from './back';
import { checkForUpdate } from './update';
import { AppHost } from './host';
import { openStores } from './store';
import { Shell } from './ui/Shell';

declare const __IEE_VERSION__: string;

const engine = signal<EngineApp | null>(null);

/**
 * First launch: the app has its own top bar, so the engine's Backstage bar stays off; and the engine does not open a
 * story by itself (the title screen offers it once a storyteller is connected).
 */
const FIRST_SETTINGS = { look: { game: true, backstage: false }, content: { install: true, opened: true } };

async function start(): Promise<void> {
  const shellEl = document.getElementById('app')!;
  const [bridge, stores] = await Promise.all([defaultBridge(), openStores()]);
  const host = await AppHost.create(bridge, stores);
  if (host.readSettings() === undefined) host.writeSettings(FIRST_SETTINGS);
  const g = globalThis as { ImmersiveEngine?: { version: string; host?: AppHost; app?: EngineApp } };
  g.ImmersiveEngine = { ...g.ImmersiveEngine, version: __IEE_VERSION__, host };

  render(<Root host={host} />, shellEl);

  // The engine boots on the app host exactly as it does in SillyTavern.
  try {
    const { app } = await boot(host);
    engine.value = app;
    g.ImmersiveEngine.app = app;
    console.info(`[Immersive Engine] ${__IEE_VERSION__} ready on the app (${bridge.kind})`);
  } catch (error) {
    console.error('[Immersive Engine] the engine failed to start', error);
    host.notify(`The engine failed to start: ${error instanceof Error ? error.message : String(error)}`, 'warning');
  }
  // The side model lives in the engine's own settings: keep it in step with the app's AI page.
  effect(() => {
    const app = engine.value;
    const side = host.aiConfig.value.side;
    if (app && app.settings.peek().gateway.side !== side) app.updateSettings((s) => ({ ...s, gateway: { ...s.gateway, side } }));
  });
  // The decider slot also takes the engine's own decider call when it holds a language model. A decision model (Jev)
  // is asked by the engine itself (host.decisions()); the decider call's writing then stays with the side model.
  effect(() => {
    const app = engine.value;
    const raw = host.aiConfig.value.decider;
    const decider = host.ai.isDecisionProfile(raw) ? '' : raw;
    if (!app) return;
    host.decisionLog = (type, ms, error) => app.gateway.log(type, raw, ms, error ? 'failed' : 'ok', error);
    const routes = app.settings.peek().gateway.routes;
    if ((routes.decider ?? '') === decider) return;
    const next = { ...routes };
    if (decider) next.decider = decider;
    else delete next.decider;
    app.updateSettings((s) => ({ ...s, gateway: { ...s.gateway, routes: next } }));
  });
  // The memory reads the scene from the engine, once it has taken the newest reply in.
  if (engine.value) {
    const app = engine.value;
    host.sceneView = async () => {
      await app.idle();
      const w = app.world.peek();
      if (!w) return null;
      const where = w.player.placeId ? (w.places[w.player.placeId]?.name ?? null) : null;
      const present = w.scene.present.map((id) => w.npcs[id]?.name).filter((n): n is string => !!n);
      return { at: w.clock.seconds, where, present, player: w.player.name || host.persona.value.name, asleep: w.body.status === 'asleep' };
    };
    void host.memorySync();
  }
  // Once a day the installed app looks for a newer release (no store: GitHub Releases).
  if (inTauri()) {
    const last = Number((await stores.app.get('update-checked')) ?? 0);
    if (Date.now() - last > 86_400_000) {
      void stores.app.set('update-checked', Date.now());
      void bridge
        .info()
        .then((i) => checkForUpdate(bridge, i.version, i.os))
        .then((u) => u && host.notify(`Version ${u.version} is out: Settings → About to update.`, 'success'))
        .catch((e: unknown) => console.warn('[Immersive Engine] update check failed', e));
    }
  }
  // Android's Back button closes what is open instead of the whole app (ImmersiveEngine.back presses it in tests).
  const back = createBackHandler({
    hasChat: () => !!host.chat.value,
    notify: (text) => host.notify(text),
    exit: () => void host.memory.rest().catch(() => undefined).finally(() => void exitApp()),
  });
  (g.ImmersiveEngine as { back?: typeof back }).back = back;
  if (inTauri()) void onBackButton(back).catch((e: unknown) => console.warn('[Immersive Engine] back button', e));
  // Leaving the app (or a phone screen going off) closes the open scene in the memory.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void host.memory.rest();
  });
}

function Root({ host }: { host: AppHost }) {
  return <Shell host={host} engine={engine.value} />;
}

void start().catch((error: unknown) => {
  console.error('[Immersive Engine] the app failed to start', error);
  document.body.textContent = `The app failed to start: ${error instanceof Error ? error.message : String(error)}`;
});
