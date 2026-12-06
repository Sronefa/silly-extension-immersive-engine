import type { Bridge } from './bridge';
import { inTauri } from './bridge';

/**
 * Self-update from the project's GitHub Releases (no store). Desktop builds use Tauri's signed updater
 * (latest.json on the newest release). The Android app reads the newest release itself and opens its APK, which
 * Android installs over the old one (same signing key).
 */
export const REPO = 'Sronefa/silly-extension-immersive-engine';
/** App releases are tagged app-v<version>. */
const TAG = /^app-v(\d+\.\d+\.\d+)$/;

export interface UpdateInfo {
  version: string;
  notes: string;
  /** Desktop: install in place. Android/other: a download link (the APK). */
  kind: 'install' | 'download';
  url?: string;
  install?: (progress: (done: number, total: number) => void) => Promise<void>;
}

/** -1, 0 or 1 for two "x.y.z" versions. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0) ? 1 : -1;
  return 0;
}

/** The newest app release on GitHub that is newer than `current`, with its APK (or null). */
export async function latestRelease(bridge: Bridge, current: string): Promise<{ version: string; notes: string; apk: string | null; page: string } | null> {
  const res = await bridge.request({ url: `https://api.github.com/repos/${REPO}/releases?per_page=20`, method: 'GET', headers: { accept: 'application/vnd.github+json' }, auth: 'none' });
  if (res.status >= 400) throw new Error(`GitHub answered ${res.status}`);
  const list = JSON.parse(res.body) as { tag_name: string; body?: string; html_url: string; draft?: boolean; prerelease?: boolean; assets?: { name: string; browser_download_url: string }[] }[];
  const best = list
    .filter((r) => !r.draft && !r.prerelease && TAG.test(r.tag_name))
    .map((r) => ({ r, v: TAG.exec(r.tag_name)![1]! }))
    .sort((a, b) => compareVersions(b.v, a.v))[0];
  if (!best || compareVersions(best.v, current) <= 0) return null;
  const apk = best.r.assets?.find((a) => /\.apk$/i.test(a.name))?.browser_download_url ?? null;
  return { version: best.v, notes: best.r.body ?? '', apk, page: best.r.html_url };
}

/** Is there a newer app? Desktop asks the signed updater; other platforms read the releases. */
export async function checkForUpdate(bridge: Bridge, current: string, os: string): Promise<UpdateInfo | null> {
  const desktop = inTauri() && /linux|windows|macos|darwin/i.test(os);
  if (desktop) {
    const { check } = await import('@tauri-apps/plugin-updater');
    const u = await check();
    if (!u) return null;
    return {
      version: u.version,
      notes: u.body ?? '',
      kind: 'install',
      install: async (progress) => {
        let total = 0;
        let done = 0;
        await u.downloadAndInstall((e) => {
          if (e.event === 'Started') total = e.data.contentLength ?? 0;
          if (e.event === 'Progress') done += e.data.chunkLength;
          progress(done, total);
        });
        const { relaunch } = await import('@tauri-apps/plugin-process');
        await relaunch();
      },
    };
  }
  const r = await latestRelease(bridge, current);
  if (!r) return null;
  return { version: r.version, notes: r.notes, kind: 'download', url: r.apk ?? r.page };
}

/** Open a link outside the app (the system browser, which hands an APK to the installer). */
export async function openOutside(url: string): Promise<void> {
  if (inTauri()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } else window.open(url, '_blank', 'noopener');
}
