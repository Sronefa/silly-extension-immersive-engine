import './noautoboot';
import { effect, signal } from '@preact/signals';
import { render } from 'preact';
import type { EngineApp } from '../app';
import { boot } from '../index';
import { defaultBridge } from './bridge';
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
}

function Root({ host }: { host: AppHost }) {
  return <Shell host={host} engine={engine.value} />;
}

void start().catch((error: unknown) => {
  console.error('[Immersive Engine] the app failed to start', error);
  document.body.textContent = `The app failed to start: ${error instanceof Error ? error.message : String(error)}`;
});
