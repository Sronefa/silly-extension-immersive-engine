// Point a SillyTavern install at the stub model (tests/browser/stub-llm.mjs) as a Custom chat completion source.
// Usage: node scripts/st-use-stub.mjs <path to SillyTavern> [stub url]
// SillyTavern must have started once so data/default-user/settings.json exists; restart it afterwards.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [stDir, url = 'http://127.0.0.1:5005/v1'] = process.argv.slice(2);
if (!stDir) {
  console.error('usage: node scripts/st-use-stub.mjs <SillyTavern dir> [stub url]');
  process.exit(1);
}
const file = join(stDir, 'data', 'default-user', 'settings.json');
const settings = JSON.parse(readFileSync(file, 'utf8'));
settings.main_api = 'openai';
if (settings.power_user) settings.power_user.auto_connect = true;
else settings.auto_connect = true;
settings.oai_settings = {
  ...settings.oai_settings,
  chat_completion_source: 'custom',
  custom_url: url,
  custom_model: 'stub',
  stream_openai: false,
  bypass_status_check: true,
};
// Image generation through the stub too (it answers like the AUTOMATIC1111 web UI), for the Phase 4 studio test.
settings.extension_settings = settings.extension_settings ?? {};
settings.extension_settings.sd = { ...(settings.extension_settings.sd ?? {}), source: 'auto', auto_url: url.replace(/\/v1\/?$/, ''), auto_auth: '' };
// The engine's game look folds SillyTavern's top icons away and opens its narrator once after the first install;
// the older browser tests drive SillyTavern's own icons and characters, so they start with both off
// (tests/browser/st-game-look.spec.ts turns them on itself). They also stay in the chat instead of landing in the
// game by itself (tests/browser/st-landing.spec.ts turns that on).
const engine = settings.extension_settings.immersive_engine ?? {};
settings.extension_settings.immersive_engine = {
  ...engine,
  look: { ...(engine.look ?? {}), backstage: false },
  content: { ...(engine.content ?? {}), opened: true },
  game: { ...(engine.game ?? {}), autoOpen: false },
};
writeFileSync(file, JSON.stringify(settings, null, 4));
console.log(`SillyTavern at ${stDir} now uses the stub model at ${url}`);
