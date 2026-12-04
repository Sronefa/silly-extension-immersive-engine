// Builds the single-file extension bundle that SillyTavern and TauriTavern load from Git.
// Output goes to dist/, which is committed so that installs need no build step.
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');

/** Keep only zod's English locale; the full locale set would triple the bundle size on phones. */
const zodEnglishOnly = {
  name: 'zod-english-only',
  setup(build) {
    build.onResolve({ filter: /locales\/index\.js$/ }, (args) =>
      /[\\/]zod[\\/]/.test(args.importer) ? { path: fileURLToPath(new URL('./zod-locales-en.js', import.meta.url)) } : undefined,
    );
  },
};

/** @type {esbuild.BuildOptions} */
const options = {
  entryPoints: { index: 'src/index.ts', style: 'src/ui/style.css' },
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  // The game view (PixiJS and its art) is a separate chunk that loads when the player opens it.
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  // TauriTavern on iOS needs 16.4+, Android WebViews are evergreen.
  target: ['es2022', 'safari16.4', 'chrome111'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: !watch && !process.env.IEE_NO_MINIFY,
  sourcemap: watch ? 'inline' : false,
  legalComments: 'eof',
  logLevel: 'info',
  plugins: [zodEnglishOnly],
  // The game look's painted background is inlined into the CSS; card and persona art load in a lazy chunk.
  loader: { '.svg': 'dataurl', '.png': 'binary' },
  define: { __IEE_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0') },
};

// Old chunks have hashed names; clear them so dist/ holds only the current build.
rmSync(new URL('../dist/chunks', import.meta.url), { recursive: true, force: true });

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
