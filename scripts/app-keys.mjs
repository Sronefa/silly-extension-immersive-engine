// Make the app's two signing keys ONCE, on your own computer (never in CI, never committed):
//   node scripts/app-keys.mjs [folder]          (default folder: ~/immersive-engine-keys)
// 1. the updater key pair (Tauri): the public key is written into app/src-tauri/tauri.conf.json;
// 2. the Android release keystore (needs Java's keytool, which comes with any JDK or Android Studio).
// It prints the four GitHub secrets to add. Keep the folder backed up: losing it ends updates for installed apps.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const dir = process.argv[2] ?? join(homedir(), 'immersive-engine-keys');
if (existsSync(join(dir, 'updater.key'))) {
  console.error(`${dir} already holds keys; refusing to overwrite them.`);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
const updaterPass = randomBytes(16).toString('hex');
const storePass = randomBytes(16).toString('hex');
const shell = process.platform === 'win32';
execFileSync('npx', ['tauri', 'signer', 'generate', '-w', join(dir, 'updater.key'), '-p', updaterPass, '--ci'], { stdio: 'inherit', shell });
execFileSync('keytool', ['-genkeypair', '-keystore', join(dir, 'android-release.jks'), '-alias', 'immersive', '-keyalg', 'RSA', '-keysize', '4096', '-validity', '20000', '-storepass', storePass, '-keypass', storePass, '-dname', 'CN=Immersive Engine, O=Immersive Engine'], { stdio: 'inherit', shell });
writeFileSync(join(dir, 'passwords.txt'), `TAURI_SIGNING_PRIVATE_KEY_PASSWORD=${updaterPass}\nANDROID_KEYSTORE_PASSWORD=${storePass}\n`);
writeFileSync(join(dir, 'android-release.jks.base64'), readFileSync(join(dir, 'android-release.jks')).toString('base64'));

const conf = new URL('../app/src-tauri/tauri.conf.json', import.meta.url);
const j = JSON.parse(readFileSync(conf, 'utf8'));
j.plugins.updater.pubkey = readFileSync(join(dir, 'updater.key.pub'), 'utf8').trim();
writeFileSync(conf, `${JSON.stringify(j, null, 2)}\n`);

console.log(`
Keys are in ${dir}. The updater's public key is now in app/src-tauri/tauri.conf.json: commit that change.
Add these repository secrets (GitHub → Settings → Secrets and variables → Actions):
  TAURI_SIGNING_PRIVATE_KEY           = the content of ${join(dir, 'updater.key')}
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD  = see ${join(dir, 'passwords.txt')}
  ANDROID_KEYSTORE_BASE64             = the content of ${join(dir, 'android-release.jks.base64')}
  ANDROID_KEYSTORE_PASSWORD           = see ${join(dir, 'passwords.txt')}
Back the folder up somewhere safe.`);
