import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { memoryBridge } from '../../src/apphost/bridge';
import { AppHost } from '../../src/apphost/host';
import { exportSave, importSave } from '../../src/apphost/saves';
import { MemoryKV } from '../../src/apphost/store';
import { parseWorldPack } from '../../src/apphost/worlds';
import { embedCard } from '../../src/content/png';

const reply = (text: string) => ({ status: 200, body: JSON.stringify({ choices: [{ message: { content: text } }] }) });
const PNG_1PX = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==', 'base64'));

function packText(): string {
  execFileSync('node', ['scripts/pack-world.mjs', 'tests/app/fixtures/worlds/brasswork', '/tmp/iee-test-brasswork.ieworld.json']);
  return readFileSync('/tmp/iee-test-brasswork.ieworld.json', 'utf8');
}

async function makeHost() {
  const bridge = memoryBridge((call) => reply(`Echo ${(call.body ?? '').length}`));
  const host = await AppHost.create(bridge, { app: new MemoryKV(), bulk: new MemoryKV() });
  host.setAiConfig({ providers: [{ id: 'p', kind: 'openai', name: 'T', baseUrl: '', hasKey: false, models: ['m'] }], story: 'p::m', side: '', decider: '', context: 8000, reply: 300, stream: false });
  host.memoryConfig.value = { ...host.memoryConfig.value, enabled: false };
  return { host, bridge };
}

describe('world packs', () => {
  it('a packed folder installs, starts a story with its narrator and lore, and travels in save files', async () => {
    const text = packText();
    const pack = parseWorldPack(text);
    expect(pack.lore.map((e) => e.comment)).toEqual(['guilds', 'tone']);
    expect(pack.lore[1]!.constant).toBe(true);

    const { host, bridge } = await makeHost();
    expect(host.worlds.value.map((w) => w.id)).toEqual(['aerth']);
    await host.importWorld(text);
    host.selectWorld('brasswork');
    const id = (await host.newChat())!;
    expect(host.chat.value!.meta.world).toBe('brasswork');
    expect(host.getChat()[0]!.text).toContain('Cogsend');
    expect(host.card.name).toBe('The Ferryman');
    expect(host.card.scenario).toContain('The story begins at the harbour of Cogsend.');
    await host.sendAsPlayer('I ask about the clockwork guild.');
    const sent = JSON.parse(bridge.calls.at(-1)!.body!) as { messages: { content: string }[] };
    const system = sent.messages[0]!.content;
    expect(system).toContain('Clockwork Guild licenses every machine');
    expect(system).toContain('salt, brass and storms');
    // Aerth's lore stays out of a story in another world.
    expect(system).not.toContain('[World: grounded medieval fantasy');

    // Another device without the world gets it from the save file.
    const file = await exportSave(host, id);
    const { host: other } = await makeHost();
    await importSave(other, file.text);
    expect(other.worlds.value.map((w) => w.id).sort()).toEqual(['aerth', 'brasswork']);
    await other.openChat(id);
    expect(other.card.name).toBe('The Ferryman');

    // Built-in Aerth cannot be replaced; broken packs say why.
    await expect(host.importWorld(text.replace('"brasswork"', '"aerth"'))).rejects.toThrow(/built in/);
    expect(() => parseWorldPack('{"format":"immersive-engine-world","version":1,"id":"Bad Id","name":"x"}')).toThrow(/broken.*id/);
    await host.removeWorld('brasswork');
    expect(host.selectedWorld.value).toBe('aerth');
  });

  it('brings a character in from a card: play as them, or meet them in the world', async () => {
    const { host, bridge } = await makeHost();
    const card = { spec: 'chara_card_v2', data: { name: 'Seren Vale', description: 'A tall courier with a scarred hand.', personality: 'dry, loyal', scenario: '', character_book: { entries: [{ keys: ['scar'], content: 'Seren got the scar from a wyvern.', enabled: true }] } } };
    const ch = AppHost.readCard(embedCard(PNG_1PX, card));
    expect(ch.name).toBe('Seren Vale');
    expect(ch.lore).toHaveLength(1);
    expect(AppHost.readCard(new TextEncoder().encode(JSON.stringify(card))).name).toBe('Seren Vale');
    expect(() => AppHost.readCard(PNG_1PX)).toThrow(/not a character card/);

    await host.bringCharacter(ch, 'meet');
    await host.newChat();
    await host.sendAsPlayer('I wait for Seren at the inn.');
    const system = (JSON.parse(bridge.calls.at(-1)!.body!) as { messages: { content: string }[] }).messages[0]!.content;
    expect(system).toContain('Seren Vale lives in this world');
    expect(system).toContain('A tall courier with a scarred hand.');

    await host.bringCharacter(ch, 'play');
    expect(host.persona.value.name).toBe('Seren Vale');
    expect(host.persona.value.description).toContain('Personality: dry, loyal');
  });
});
