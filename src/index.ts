import { EngineApp } from './app';
import type { HostAdapter } from './host/types';
import { mountExtensionPanel } from './ui/ExtensionPanel';
import { mountUi } from './ui/mount';

declare const __IEE_VERSION__: string;

export interface BootResult {
  app: EngineApp;
  unmount: () => void;
}

/**
 * Start the extension on a host. The standalone app (src/apphost/main.tsx) boots it on its own host; tests boot it on the fake host.
 * The settings drawer in the Extensions tab is mounted first, so that a failed start still shows why.
 */
export async function boot(host: HostAdapter): Promise<BootResult> {
  const app = new EngineApp(host);
  const unmountPanel = mountExtensionPanel(app, host.settingsRoot?.() ?? null);
  const unmountUi = mountUi(app, host.uiRoot());
  const unmount = () => {
    unmountUi();
    unmountPanel();
  };
  try {
    await app.start();
  } catch (error) {
    app.startError.value = error instanceof Error ? error.message : String(error);
    app.status.value = 'error';
    throw error;
  }
  return { app, unmount };
}

const g = globalThis as { ImmersiveEngine?: { version: string; boot: typeof boot; app?: EngineApp } };
g.ImmersiveEngine = { ...g.ImmersiveEngine, version: __IEE_VERSION__, boot };
