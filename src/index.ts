import { EngineApp } from './app';
import { isSillyTavernAvailable, SillyTavernHost } from './host/sillytavern';
import type { HostAdapter } from './host/types';
import { mountExtensionPanel } from './ui/ExtensionPanel';
import { mountUi } from './ui/mount';

declare const __IEE_VERSION__: string;

export interface BootResult {
  app: EngineApp;
  unmount: () => void;
}

/**
 * Start the extension on a host. Exposed for the browser harness and for debugging from the console.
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
g.ImmersiveEngine = { version: __IEE_VERSION__, boot };

/** Wait (up to ~20 s) for the host's SillyTavern global: some hosts evaluate extensions before it is set. */
async function waitForHost(): Promise<boolean> {
  for (let i = 0; i < 80 && !isSillyTavernAvailable(); i++) await new Promise((r) => setTimeout(r, 250));
  return isSillyTavernAvailable();
}

// SillyTavern (and TauriTavern, after APP_READY) imports this module once. The harness sets the flag to boot a fake host itself.
if (!(globalThis as { __IEE_NO_AUTOBOOT__?: boolean }).__IEE_NO_AUTOBOOT__ && typeof document !== 'undefined') {
  void waitForHost().then((found) => {
    if (!found) {
      console.error('[Immersive Engine] SillyTavern was not found; the extension did not start.');
      return;
    }
    boot(new SillyTavernHost())
      .then(({ app }) => {
        g.ImmersiveEngine!.app = app;
        console.info(`[Immersive Engine] ${__IEE_VERSION__} ready on ${app.hostKind}`);
      })
      .catch((error) => console.error('[Immersive Engine] failed to start', error));
  });
}
