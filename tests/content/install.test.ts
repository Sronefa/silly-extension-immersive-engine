import { describe, expect, it } from 'vitest';
import { CONTENT_TAG, CONTENT_VERSION, LOREBOOK_NAME, NARRATOR_AVATAR, NARRATOR_NAME, PERSONA_AVATAR, PERSONA_NAME, narratorCard, worldInfoEntries } from '../../src/content/card';
import { ensureContent, type ContentArt } from '../../src/content/install';
import { embedCard } from '../../src/content/png';
import type { ContentPort, InstalledCard } from '../../src/host/types';

/** A 1x1 PNG. */
const PNG = Uint8Array.from(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
);
const ART: ContentArt = { narrator: PNG, player: PNG };

/** Read every tEXt chunk of a PNG back (keyword -> text). */
function textChunks(png: Uint8Array): Record<string, string> {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const out: Record<string, string> = {};
  for (let at = 8; at + 12 <= png.length; ) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === 'tEXt') {
      const body = new TextDecoder().decode(png.subarray(at + 8, at + 8 + len));
      const nul = body.indexOf('\0');
      out[body.slice(0, nul)] = body.slice(nul + 1);
    }
    at += 12 + len;
  }
  return out;
}

class FakeContent implements ContentPort {
  cards = new Map<string, { version: number; json: Record<string, unknown> }>();
  books = new Map<string, Record<string, Record<string, unknown>>>();
  personas = new Map<string, { name: string; description: string; version: number; connectTo: string }>();
  imports = 0;
  opened: string | null = null;

  findCard(avatar: string, tag: string): InstalledCard | null {
    const c = this.cards.get(avatar);
    if (!c) return null;
    const meta = ((c.json.data as { extensions: Record<string, { version: number }> }).extensions[tag] ?? { version: 0 }) as { version: number };
    return { avatar, version: meta.version };
  }
  async importCard(png: Uint8Array, fileName: string, replace?: string): Promise<string> {
    this.imports++;
    const json = JSON.parse(Buffer.from(textChunks(png).chara!, 'base64').toString('utf8')) as Record<string, unknown>;
    const avatar = replace ?? fileName;
    this.cards.set(avatar, { version: 0, json });
    return avatar;
  }
  async hasLorebook(name: string) {
    return this.books.has(name);
  }
  async saveLorebook(name: string, entries: Record<string, Record<string, unknown>>) {
    this.books.set(name, entries);
  }
  personaName(avatar: string) {
    return this.personas.get(avatar)?.name ?? null;
  }
  personaVersion(avatar: string) {
    return this.personas.get(avatar)?.version ?? 0;
  }
  async savePersona(p: { avatar: string; name: string; description: string; version: number; connectTo: string }) {
    const old = this.personas.get(p.avatar);
    this.personas.set(p.avatar, { name: old?.name ?? p.name, description: p.description, version: p.version, connectTo: p.connectTo });
  }
  async renamePersona(avatar: string, name: string) {
    const p = this.personas.get(avatar);
    if (p) p.name = name;
  }
  personaActive() {
    return true;
  }
  openCardAvatar() {
    return this.opened;
  }
  async openCard(avatar: string) {
    this.opened = avatar;
    return true;
  }
  notify() {}
}

describe('engine content', () => {
  it('writes the card into the PNG as SillyTavern reads it (base64 JSON in a chara tEXt chunk)', () => {
    const card = narratorCard().json;
    const png = embedCard(PNG, card);
    expect(Array.from(png.subarray(0, 8))).toEqual(Array.from(PNG.subarray(0, 8)));
    const chara = textChunks(png).chara!;
    expect(JSON.parse(Buffer.from(chara, 'base64').toString('utf8'))).toEqual(card);
    // A second embed replaces the chunk instead of adding one.
    const again = embedCard(png, { spec: 'x' });
    expect(JSON.parse(Buffer.from(textChunks(again).chara!, 'base64').toString('utf8'))).toEqual({ spec: 'x' });
    expect(String.fromCharCode(...again.subarray(again.length - 8, again.length - 4))).toBe('IEND');
  });

  it('is a compact V2 narrator card linked to its lorebook', () => {
    const { json } = narratorCard();
    const data = json.data as Record<string, unknown> & { extensions: Record<string, unknown>; character_book: { entries: unknown[] } };
    expect(json.spec).toBe('chara_card_v2');
    expect(data.name).toBe(NARRATOR_NAME);
    expect(data.extensions.world).toBe(LOREBOOK_NAME);
    expect(data.extensions[CONTENT_TAG]).toEqual({ card: 'narrator', version: CONTENT_VERSION });
    expect(data.character_book.entries.length).toBe(Object.keys(worldInfoEntries()).length);
    // Permanent text (description + personality + scenario) stays small: about 4 characters per token.
    const permanent = `${data.description}${data.personality}${data.scenario}`.length / 4;
    expect(permanent).toBeLessThan(800);
    expect(String(data.mes_example)).toContain('[Innkeeper|wary]');
    expect((data.alternate_greetings as string[]).length).toBeGreaterThanOrEqual(3);
    // Only one tiny entry is always on; the rest wait for their keywords.
    const always = Object.values(worldInfoEntries()).filter((e) => e.constant);
    expect(always.length).toBe(1);
  });

  it('installs the lorebook, card and persona once, connected, and leaves current ones alone', async () => {
    const port = new FakeContent();
    const first = await ensureContent(port, async () => ART);
    expect(first.fresh).toBe(true);
    expect(first.narrator).toBe(NARRATOR_AVATAR);
    expect(first.changed).toEqual(['world lorebook', `narrator card “${NARRATOR_NAME}”`, 'player persona']);
    expect(port.books.has(LOREBOOK_NAME)).toBe(true);
    expect(port.personas.get(PERSONA_AVATAR)).toMatchObject({ name: PERSONA_NAME, connectTo: NARRATOR_AVATAR, version: CONTENT_VERSION });

    let artLoads = 0;
    const second = await ensureContent(port, async () => {
      artLoads++;
      return ART;
    });
    expect(second).toEqual({ changed: [], fresh: false, narrator: NARRATOR_AVATAR });
    expect(port.imports).toBe(1);
    expect(artLoads).toBe(0);
  });

  it('updates an older install in place and keeps the persona name the creator gave it', async () => {
    const port = new FakeContent();
    await ensureContent(port, async () => ART);
    await port.renamePersona(PERSONA_AVATAR, 'Aren');
    // Pretend both were installed by an older version.
    const card = port.cards.get(NARRATOR_AVATAR)!;
    ((card.json.data as { extensions: Record<string, { version: number }> }).extensions[CONTENT_TAG]!).version = 0;
    port.personas.get(PERSONA_AVATAR)!.version = 0;
    const result = await ensureContent(port, async () => ART);
    expect(result.fresh).toBe(false);
    expect(result.changed).toContain('player persona');
    expect(port.imports).toBe(2);
    expect([...port.cards.keys()]).toEqual([NARRATOR_AVATAR]);
    expect(port.personas.get(PERSONA_AVATAR)!.name).toBe('Aren');
  });

  it('puts back a lorebook the player deleted', async () => {
    const port = new FakeContent();
    await ensureContent(port, async () => ART);
    port.books.clear();
    const result = await ensureContent(port, async () => ART);
    expect(result.changed).toEqual(['world lorebook']);
  });
});

describe('browser test fixtures', () => {
  it('keeps the plain creator draft of st-game-look.spec.ts valid', async () => {
    const { DraftSchema } = await import('../../src/systems/creator/schema');
    const { readFileSync } = await import('node:fs');
    const raw = JSON.parse(readFileSync(new URL('../browser/fixtures/draft.json', import.meta.url), 'utf8')) as unknown;
    expect(DraftSchema.safeParse(raw).success).toBe(true);
  });
});
