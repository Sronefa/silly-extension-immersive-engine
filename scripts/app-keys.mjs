// Make the app's two signing keys ONCE, on your own computer (never in CI, never committed):
//   node scripts/app-keys.mjs [folder]          (default folder: ~/immersive-engine-keys)
// 1. the updater key pair (Tauri): the public key is written into app/src-tauri/tauri.conf.json;
// 2. the Android release keystore (needs Java's keytool, which comes with any JDK or Android Studio).
// Safe to run again: it keeps keys that are already made and finishes what is missing. At the end it lists the
// four GitHub secrets and which of them are ready. Keep the folder backed up: losing it ends updates for installed apps.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2] ?? join(homedir(), 'immersive-engine-keys');
mkdirSync(dir, { recursive: true });
const windows = process.platform === 'win32';
const file = (name) => join(dir, name);
const passwordsFile = file('passwords.txt');
const passwords = () => (existsSync(passwordsFile) ? readFileSync(passwordsFile, 'utf8') : '');
const savePassword = (name, value) => appendFileSync(passwordsFile, `${name}=${value}\n`);

// 1. The updater key. Its password is saved before anything else can fail.
if (!existsSync(file('updater.key'))) {
  const pass = randomBytes(16).toString('hex');
  savePassword('TAURI_SIGNING_PRIVATE_KEY_PASSWORD', pass);
  // The Tauri CLI straight through node: no shell, so folder names with spaces stay whole.
  const tauri = fileURLToPath(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url));
  execFileSync(process.execPath, [tauri, 'signer', 'generate', '-w', file('updater.key'), '-p', pass, '--ci'], { stdio: 'inherit' });
} else if (!passwords().includes('TAURI_SIGNING_PRIVATE_KEY_PASSWORD=')) {
  console.error(`
${file('updater.key')} is there but its password is not (an earlier run stopped half way).
That key was never used, so it is safe to throw away: delete updater.key and updater.key.pub in
${dir} and run this script again.`);
  process.exit(1);
}
const conf = new URL('../app/src-tauri/tauri.conf.json', import.meta.url);
const j = JSON.parse(readFileSync(conf, 'utf8'));
const pub = readFileSync(file('updater.key.pub'), 'utf8').trim();
if (j.plugins.updater.pubkey !== pub) {
  j.plugins.updater.pubkey = pub;
  writeFileSync(conf, `${JSON.stringify(j, null, 2)}\n`);
  console.log('The updater public key is now in app/src-tauri/tauri.conf.json: commit that change.');
}

// 2. The Android keystore, if Java's keytool can be found.
const keytool = () => {
  const candidates = ['keytool'];
  if (process.env.JAVA_HOME) candidates.unshift(join(process.env.JAVA_HOME, 'bin', windows ? 'keytool.exe' : 'keytool'));
  for (const c of candidates) {
    try {
      execFileSync(c, ['-help'], { stdio: 'ignore' });
      return c;
    } catch {
      // try the next one
    }
  }
  return null;
};
let androidReady = existsSync(file('android-release.jks')) && passwords().includes('ANDROID_KEYSTORE_PASSWORD=');
if (!androidReady) {
  const kt = keytool();
  if (!kt) {
    console.log(`
The Android key needs Java's "keytool", which was not found. Install a Java JDK (for example Microsoft's
OpenJDK: https://learn.microsoft.com/java/openjdk/download, or Android Studio), open a NEW terminal and run
this script again. It keeps the updater key it already made.`);
  } else {
    const pass = randomBytes(16).toString('hex');
    savePassword('ANDROID_KEYSTORE_PASSWORD', pass);
    // No shell here: keytool is a real program, and a shell would split the arguments at their spaces.
    execFileSync(kt, ['-genkeypair', '-keystore', file('android-release.jks'), '-alias', 'immersive', '-keyalg', 'RSA', '-keysize', '4096', '-validity', '20000', '-storepass', pass, '-keypass', pass, '-dname', 'CN=ImmersiveEngine,O=ImmersiveEngine'], { stdio: 'inherit' });
    androidReady = true;
  }
}
if (androidReady) writeFileSync(file('android-release.jks.base64'), readFileSync(file('android-release.jks')).toString('base64'));

const mark = (ok) => (ok ? 'ready  ' : 'not yet');
console.log(`
Keys are in ${dir}. Add these repository secrets (GitHub → Settings → Secrets and variables → Actions →
New repository secret). Copy each value from the file named, never into a chat:
  [ready  ] TAURI_SIGNING_PRIVATE_KEY           = the whole content of updater.key
  [ready  ] TAURI_SIGNING_PRIVATE_KEY_PASSWORD  = the text after "=" on that line of passwords.txt
  [${mark(androidReady)}] ANDROID_KEYSTORE_BASE64             = the whole content of android-release.jks.base64
  [${mark(androidReady)}] ANDROID_KEYSTORE_PASSWORD           = the text after "=" on that line of passwords.txt
Back the folder up somewhere safe.`);
