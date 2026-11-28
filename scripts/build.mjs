// Builds the single-file extension bundle that SillyTavern and TauriTavern load from Git.
// Output goes to dist/, which is committed so that installs need no build step.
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
  // TauriTavern on iOS needs 16.4+, Android WebViews are evergreen.
  target: ['es2022', 'safari16.4', 'chrome111'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: !watch && !process.env.IEE_NO_MINIFY,
  sourcemap: watch ? 'inline' : false,
  legalComments: 'eof',
  logLevel: 'info',
  plugins: [zodEnglishOnly],
  define: { __IEE_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0') },
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
