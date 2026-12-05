// Imported first by the app's entry: the extension's module (src/index.ts) boots on SillyTavern by itself unless
// this flag is set before it is evaluated; the app boots the engine on its own host instead.
(globalThis as { __IEE_NO_AUTOBOOT__?: boolean }).__IEE_NO_AUTOBOOT__ = true;
export {};
