import { EngineApp } from './app';
import { isSillyTavernAvailable, SillyTavernHost } from './host/sillytavern';
import type { HostAdapter } from './host/types';
import { mountUi } from './ui/mount';

declare const __IEE_VERSION__: string;

export interface BootResult {
  app: EngineApp;
  unmount: () => void;
}

/** Start the extension on a host. Exposed for the browser harness and for debugging from the console. */
export async function boot(host: HostAdapter): Promise<BootResult> {
  const app = new EngineApp(host);
  const unmount = mountUi(app, host.uiRoot());
  await app.start();
  return { app, unmount };
}

const g = globalThis as { ImmersiveEngine?: { version: string; boot: typeof boot; app?: EngineApp } };
g.ImmersiveEngine = { version: __IEE_VERSION__, boot };

// SillyTavern imports this module once at startup. The harness sets the flag to boot a fake host itself.
if (isSillyTavernAvailable() && !(globalThis as { __IEE_NO_AUTOBOOT__?: boolean }).__IEE_NO_AUTOBOOT__) {
  boot(new SillyTavernHost())
    .then(({ app }) => {
      g.ImmersiveEngine!.app = app;
      console.info(`[Immersive Engine] ${__IEE_VERSION__} ready on ${app.hostKind}`);
    })
    .catch((error) => console.error('[Immersive Engine] failed to start', error));
}
