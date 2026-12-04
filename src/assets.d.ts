/** esbuild loaders (scripts/build.mjs): PNGs come in as bytes. */
declare module '*.png' {
  const bytes: Uint8Array;
  export default bytes;
}
