# App releases and self-update

No store: the app is published on this repository's GitHub Releases and updates itself from there.

## Make a release

1. Set the new version in `app/src-tauri/tauri.conf.json` (`version`) and `app/src-tauri/Cargo.toml`.
2. Commit, then push a tag `app-v<version>` (for example `git tag app-v0.2.0 && git push origin app-v0.2.0`).
3. The **App release** workflow builds and signs everything, attaches it to one release and publishes it:
   - Windows: `.exe` (NSIS) and `.msi`; Linux: `.AppImage` and `.deb`; with `latest.json` for the updater.
   - Android: `ImmersiveEngine-<version>.apk`, signed with the app's release key.

## How apps update

- **PC**: once a day (and from Settings → About → Check for updates) the app asks Tauri's updater, which reads
  `releases/latest/download/latest.json`, checks the signature against the public key in `tauri.conf.json`,
  installs the update and restarts.
- **Android**: the app reads the newest `app-v*` release and offers its APK; Android installs it over the old app
  because it is signed with the same key. (The first install needs "install unknown apps" for the browser.)

## Signing keys (repository secrets)

Make them once on your own computer with `node scripts/app-keys.mjs`: it writes the updater's public key into
`tauri.conf.json` (commit that) and lists the four secrets to add. The Android key needs Java's `keytool` (any JDK, or
Android Studio); without it the script makes the updater key only and says so. Run it again after installing Java:
it keeps what it already made. Until all four secrets are set, the release workflow cannot sign.

| secret | what |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | the updater's private key (the public half is in `tauri.conf.json`, `plugins.updater.pubkey`) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | its password |
| `ANDROID_KEYSTORE_BASE64` | the APK signing keystore, base64, key alias `immersive` |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore and key password |

Losing either key means installed apps cannot take updates any more (PC: reinstall; Android: a new key cannot
install over the old app). Keep a backup.

Pull request builds (the **App builds** workflow) are unsigned test builds and do not need the secrets.
