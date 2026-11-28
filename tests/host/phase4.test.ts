// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { CAST_MARKER, NPC_LOOK_MARKER, OPENING_MARKER, SUGGEST_MARKER, applySuggestion, suggestJob } from '../../src/ai/creator';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { LORE_MARKER } from '../../src/agents/lorebook/agent';
import { beginStory } from '../../src/begin';
import { FakeHost } from '../../src/host/fake';
import { applyPreset, newDraft } from '../../src/systems/creator';
import { profile } from '../../src/systems/body/profile';

function setup() {
  const host = new FakeHost();
  host.names = { user: 'Player', character: 'Narrator' };
  const calls = { cast: 0, opening: 0, extraction: 0, look: 0 };
  host.responder = (req) => {
    if (req.prompt.startsWith(CAST_MARKER)) {
      calls.cast++;
      return JSON.stringify({ people: [{ index: 0, name: 'Dorran Vex', description: 'a lean slaver with rings on every finger', secret: 'owes a crime lord', traits: ['greedy'] }] });
    }
    if (req.prompt.startsWith(OPENING_MARKER)) {
      calls.opening++;
      return 'Cold iron bars press against your back. [Dorran Vex|smug] "Buyers soon, little bird."';
    }
    if (req.prompt.startsWith(EXTRACTION_MARKER)) {
      calls.extraction++;
      return JSON.stringify({ activity: 'wait', minutes: 2 });
    }
    if (req.prompt.startsWith(NPC_LOOK_MARKER)) {
      calls.look++;
      return JSON.stringify({ tags: ['1boy', 'lean', 'rings', 'black hair'], natural: 'A lean man with black hair and many rings.' });
    }
    if (req.prompt.startsWith(LORE_MARKER)) return JSON.stringify({ actions: [], done: true });
    if (req.prompt.startsWith(SUGGEST_MARKER)) return JSON.stringify({ preset: 'wood-elf', sex: 'female', name: 'Ithil' });
    return '{}';
  };
  return { host, calls };
}

function caged() {
  const d = applyPreset(newDraft(), 'wood-elf');
  d.name = 'Lysa';
  d.start = { id: 'caged-for-sale', knobs: { restraints: 'chained', guards: 'vigilant' }, shrink: false };
  d.esoteric = { secret: 'is the runaway heir of House Corvane' };
  return d;
}

describe('Phase 4 exit: a new chat starts from the creator', () => {
  it('with a locked portrait, a filled tracker, a lorebook entry and an opening scene', async () => {
    const { host, calls } = setup();
    host.openChat('old');
    host.receive('An old story.');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();

    const result = await beginStory(app, caged(), { newChat: true, portrait: { url: 'data:image/png;base64,AAAA', prompt: 'portrait', source: 'uploaded' } });
    await app.idle();
    expect(result.chatId).toBe('chat-new-1');
    expect(host.getChatId()).toBe('chat-new-1');
    expect(calls.cast).toBe(1);
    expect(calls.opening).toBe(1);

    const w = app.world.value!;
    // Filled tracker: body, place, people, restraints.
    expect(w.character.created).toBe(true);
    expect(w.player.name).toBe('Lysa');
    expect(w.body.race).toBe('elf');
    expect(w.places[w.player.placeId!]!.name).toBe('the slave pens');
    const dorran = w.npcs['n-dorran-vex']!;
    expect(dorran.secret).toMatch(/debt to a crime lord; owes a crime lord/);
    expect(w.scene.present).toContain('n-dorran-vex');
    expect(Object.values(w.items).some((i) => i.restraint?.kind === 'wrists-front')).toBe(true);
    // The opening scene is the first tracked reply; the greeting before it is history.
    expect(result.openingId).toBe(1);
    expect(w.tracker.trackingFrom).toBe(1);
    expect(calls.extraction).toBeGreaterThanOrEqual(1);
    expect(host.getChat()[1]!.text).toMatch(/Cold iron bars/);
    // The narrator knows who the character is, including the hidden secret.
    const state = host.prompts.get('state')!.text;
    expect(state).toMatch(/Looks: Lysa is wood elf woman/);
    expect(state).toMatch(/\[Hidden from Lysa .*runaway heir/);
    expect(state).toMatch(/the guards are vigilant/);
    // Lorebook: Lysa's own entry (pinned), Dorran and the fellow captive.
    await app.loreIdle();
    const book = host.books.get('IE · chat-new-1 · NPCs')!;
    expect(book.entries.map((e) => e.comment)).toEqual(['Lysa', 'Dorran Vex', 'Brenna']);
    expect(book.entries[0]!.content).toMatch(/## Appearance\nLysa is a wood elf woman/);
    expect(book.entries[0]!.content).toMatch(/Secrets \(narrator only; never reveal\)\nSecret: is the runaway heir/);
    expect(app.lorePromptText()).toMatch(/\[NPC\] Lysa/);
    // Locked portrait in the new world's album, and the A-pose made in the background.
    expect(app.media.faceOf('player')).toBe('data:image/png;base64,AAAA');
    await new Promise((r) => setTimeout(r, 20));
    expect(app.media.current('player').apose).toBeDefined();
    expect(host.imageRequests[0]!.prompt).toMatch(/a-pose/);

    // A swipe of the opening rewinds to the creator's world, not before it.
    host.swipe(1, 'Rain drums on the canvas roof. [Dorran Vex|bored] "Sit still."');
    await app.idle();
    expect(app.world.value!.character.created).toBe(true);
    expect(app.world.value!.npcs['n-dorran-vex']).toBeDefined();

    // Reload: the world, the album and the old chat are all intact.
    const host2 = new FakeHost({ storage: host.storage, chats: host.chats, books: host.books });
    host2.messages.set('chat-new-1', host.getChat());
    host2.responder = host.responder;
    host2.openChat('chat-new-1');
    const app2 = new EngineApp(host2, { saveDelay: 0 });
    await app2.start();
    await app2.idle();
    expect(app2.world.value!.character.draft!.name).toBe('Lysa');
    expect(app2.media.faceOf('player')).toBe('data:image/png;base64,AAAA');
  });

  it('a shrunk start makes a tiny body, and begin refuses an invalid draft', async () => {
    const { host } = setup();
    host.openChat('c');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();
    await expect(beginStory(app, { ...newDraft(), name: '' }, { newChat: false })).rejects.toThrow(/name/);
    const d = { ...newDraft(), name: 'Pip', start: { id: 'giantess-toy', knobs: {}, shrink: true } };
    await beginStory(app, d, { newChat: false, opening: false });
    expect(profile(app.world.value!.body).heightCm).toBe(12);
  });

  it('the studio paints an NPC from a saved visual profile', async () => {
    const { host, calls } = setup();
    host.openChat('c');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();
    await beginStory(app, caged(), { newChat: false, opening: false });
    const a = await app.studio.generate('n-dorran-vex', 'portrait');
    expect(calls.look).toBe(1);
    expect(a.prompt).toMatch(/1boy, lean, rings/);
    expect(app.media.faceOf('n-dorran-vex', 'smug')).toBe(app.media.urlOf(a.id));
    await app.studio.generate('n-dorran-vex', 'emotion', 'smug');
    expect(calls.look).toBe(1);
    expect(app.media.faceOf('n-dorran-vex', 'smug')).not.toBe(app.media.urlOf(a.id));
    expect(app.studio.missing()).not.toContain('n-dorran-vex');
  });

  it('AI suggests fills one step with checked ids only', async () => {
    const { host } = setup();
    const app = new EngineApp(host, { saveDelay: 0 });
    const s = await app.gateway.run(suggestJob('origin', 'a forest archer', newDraft()));
    const d = applySuggestion(newDraft(), 'origin', s);
    expect(d.preset).toBe('wood-elf');
    expect(d.race).toBe('elf');
    expect(d.name).toBe('');
    const bad = applySuggestion(newDraft(), 'origin', { ...s, preset: 'space-marine' });
    expect(bad.preset).toBe('human');
  });
});
