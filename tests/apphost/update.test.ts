import { describe, expect, it } from 'vitest';
import { memoryBridge } from '../../src/apphost/bridge';
import { compareVersions, latestRelease } from '../../src/apphost/update';

describe('self-update from GitHub Releases', () => {
  it('compares versions and finds the newest app release with its APK', async () => {
    expect(compareVersions('0.2.0', '0.1.9')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.10.0', '0.9.0')).toBe(1);
    const releases = [
      { tag_name: 'app-v0.3.0', draft: true, html_url: 'd', assets: [] },
      { tag_name: 'v9.9.9', html_url: 'ext', assets: [] },
      { tag_name: 'app-v0.2.0', body: 'Worlds!', html_url: 'https://github.com/r/0.2.0', assets: [{ name: 'ImmersiveEngine-0.2.0.apk', browser_download_url: 'https://x/ie.apk' }, { name: 'latest.json', browser_download_url: 'https://x/latest.json' }] },
      { tag_name: 'app-v0.1.0', html_url: 'old', assets: [] },
    ];
    const bridge = memoryBridge(() => ({ status: 200, body: JSON.stringify(releases) }));
    expect(await latestRelease(bridge, '0.1.0')).toEqual({ version: '0.2.0', notes: 'Worlds!', apk: 'https://x/ie.apk', page: 'https://github.com/r/0.2.0' });
    expect(await latestRelease(bridge, '0.2.0')).toBeNull();
    expect(bridge.calls[0]!.url).toContain('api.github.com/repos/Sronefa/silly-extension-immersive-engine/releases');
    expect(bridge.calls[0]!.auth).toBe('none');
  });
});
