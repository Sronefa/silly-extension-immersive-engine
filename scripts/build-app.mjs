// Builds the standalone app's web side into app/dist (what Tauri packs into the app; not committed).
// The engine is the same source as the extension; only the entry point and the host differ.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const root = new URL('..', import.meta.url);
const out = fileURLToPath(new URL('app/dist/', root));

/** Keep only zod's English locale (as the extension build does). */
const zodEnglishOnly = {
  name: 'zod-english-only',
  setup(build) {
    build.onResolve({ filter: /locales\/index\.js$/ }, (args) =>
      /[\\/]zod[\\/]/.test(args.importer) ? { path: fileURLToPath(new URL('./zod-locales-en.js', import.meta.url)) } : undefined,
    );
  },
};

/** @type {esbuild.BuildOptions} */
export const appOptions = {
  absWorkingDir: fileURLToPath(root),
  entryPoints: { main: 'src/apphost/main.tsx', style: 'src/ui/style.css', app: 'src/apphost/ui/app.css' },
  outdir: out,
  bundle: true,
  format: 'esm',
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  // Android System WebView is evergreen; WebView2 (Windows) and WebKitGTK are recent.
  target: ['es2022', 'chrome111', 'safari16.4'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: !watch && !process.env.IEE_NO_MINIFY,
  sourcemap: watch ? 'inline' : 'linked',
  legalComments: 'eof',
  logLevel: 'info',
  plugins: [zodEnglishOnly],
  loader: { '.svg': 'dataurl', '.png': 'binary' },
  define: { __IEE_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0') },
};

export function copyStatic() {
  mkdirSync(out, { recursive: true });
  copyFileSync(new URL('app/web/index.html', root), new URL('app/dist/index.html', root));
  copyFileSync(new URL('app/src-tauri/icons/128x128.png', root), new URL('app/dist/icon.png', root));
  // The on-device memory model's runtime (ONNX Runtime's WebAssembly; its JS glue is bundled).
  mkdirSync(new URL('app/dist/ort/', root), { recursive: true });
  copyFileSync(new URL('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm', root), new URL('app/dist/ort/ort-wasm-simd-threaded.asyncify.wasm', root));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  rmSync(out, { recursive: true, force: true });
  copyStatic();
  if (watch) {
    const ctx = await esbuild.context(appOptions);
    await ctx.watch();
  } else {
    await esbuild.build(appOptions);
  }
}
