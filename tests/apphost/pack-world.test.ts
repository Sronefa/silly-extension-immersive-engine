import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs build script, no types
import { packWorld } from '../../scripts/pack-world.mjs';

describe('pack-world', () => {
  it('reads files saved with a byte order mark and Windows line ends (Notepad)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'iee-pack-'));
    cpSync('tests/app/fixtures/worlds/brasswork', dir, { recursive: true });
    const bom = (file: string) => writeFileSync(file, `\uFEFF${readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n')}`);
    bom(join(dir, 'world.json'));
    bom(join(dir, 'lore', 'guilds.md'));
    const pack = packWorld(dir) as { format: string; lore: { comment?: string; keys: string[]; content: string }[] };
    expect(pack.format).toBe('immersive-engine-world');
    const guilds = pack.lore.find((e) => e.comment === 'guilds')!;
    expect(guilds.keys.length).toBeGreaterThan(0);
    expect(guilds.content).not.toMatch(/^keys:/i);
  });
});
