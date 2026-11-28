// Build-time stand-in for zod's locales index: zod re-exports every locale (about 260 KB minified)
// and we only use English error messages. The build aliases zod's locales index to this file.
export { default as en } from 'zod/v4/locales/en.js';
