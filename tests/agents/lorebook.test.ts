import { describe, expect, it } from 'vitest';
import type { Patch, World } from '../../src/core';
import { applyPatches, createWorld, DEFAULT_START_SECONDS as S } from '../../src/core';
import { LoreService } from '../../src/agents/lorebook/agent';
import { applySections, formatEntry, parseEntry } from '../../src/agents/lorebook/records';
import { FakeHost } from '../../src/host/fake';
import { FANTASY_CALENDAR } from '../../src/systems/time';
import { createTracker } from '../../src/systems/tracker';

const tracker = createTracker();

function world(): World {
  const npc = (id: string, name: string, importance: 'background' | 'important'): Patch => ({
    type: 'npc.upsert',
    payload: { id, name, knownAs: '', nameKnown: true, description: `${name} looks busy`, placeId: null, status: 'alive', importance, firstSeen: S, lastSeen: S, secret: '' },
  });
  const patches: Patch[] = [
    { type: 'place.upsert', payload: { id: 'p-town', name: 'Saltmere', knownAs: '', nameKnown: true, kind: 'settlement', parentId: null, description: 'A salt town.', firstVisited: null } },
    { type: 'player.move', payload: { placeId: 'p-town' } },
    ...['Ada', 'Bram', 'Cora', 'Dov', 'Esk'].map((n, i) => npc(`n-${n.toLowerCase()}`, n, i < 4 ? 'important' : 'background')),
    { type: 'scene.present', payload: { ids: ['n-ada'] } },
  ];
  const r = applyPatches(createWorld('w', S), patches, tracker.patches);
  if (!r.ok) throw r.error;
  return r.world;
}

const noModel = async () => ({}) as never;

describe('lorebook agent', () => {
  it('drafts entries for important people and visited places, pins what the tracker sees, and caps the rest FIFO', async () => {
    const host = new FakeHost();
    const lore = new LoreService(host.lore, host.bulk, noModel, { every: 6, maxActive: 3, maxSteps: 1 });
    await lore.open('c1');
    const w = world();
    expect(await lore.ensureEntries(w, FANTASY_CALENDAR)).toBe(5); // 4 people + the town
    expect(host.books.get('IE · c1 · NPCs')!.entries.map((e) => e.comment)).toEqual(['Ada', 'Bram', 'Cora', 'Dov']);
    // Ada is present and the town is the current place: both pinned. Keywords bring up others, the oldest drop.
    let act = lore.active(w, 'We talk about Bram.');
    expect(act.map((a) => a.title)).toEqual(['Ada', 'Saltmere', 'Bram']);
    act = lore.active(w, 'And Cora, and Dov.');
    expect(act.map((a) => a.title).sort()).toEqual(['Ada', 'Dov', 'Saltmere']);
    expect(lore.promptText(w, '')).toMatch(/^\[Lorebook:/);
    // The shared place record for the map agent, and its write-back.
    expect(lore.placeRecord('p-town')!.identity).toMatch(/^Saltmere, a settlement/);
    await lore.writeBuilt('p-town', 'A square, a well, three streets.', 'today');
    expect(lore.placeRecord('p-town')!.built).toBe('A square, a well, three streets.');
    // A reload keeps the links: nothing is drafted twice.
    const again = new LoreService(host.lore, host.bulk, noModel, { every: 6, maxActive: 3, maxSteps: 1 });
    await again.open('c1');
    expect(await again.ensureEntries(w, FANTASY_CALENDAR)).toBe(0);
  });

  it('gates identity sections on automatic passes, appends secrets, and round-trips the entry text', () => {
    const r = parseEntry(formatEntry({ type: 'npc', title: 'Mira', aliases: ['the barmaid'], updated: 'today', sections: { Identity: 'A barmaid.', Secrets: 'Spies for the watch.' } }));
    expect(r).toMatchObject({ type: 'npc', title: 'Mira', aliases: ['the barmaid'], sections: { Identity: 'A barmaid.', Secrets: 'Spies for the watch.' } });
    const auto = applySections(r, [{ name: 'identity', text: 'A princess.' }, { name: 'Secrets', text: 'Loves Bram.' }, { name: 'Current', text: 'Worried.' }], false);
    expect(auto.refused).toHaveLength(1);
    expect(auto.record.sections).toMatchObject({ Identity: 'A barmaid.', Secrets: 'Spies for the watch.\nLoves Bram.', Current: 'Worried.' });
    const manual = applySections(r, [{ name: 'Identity', text: 'A princess in hiding.' }], true);
    expect(manual.record.sections.Identity).toBe('A princess in hiding.');
  });

  it('runs the tool loop: read results go back to the model, then it merges a duplicate', async () => {
    const host = new FakeHost();
    const prompts: string[] = [];
    const steps = [
      { actions: [{ op: 'read', ref: 'npc#1' }], done: false },
      { actions: [{ op: 'merge', ref: 'npc#0', from: 'npc#1' }], done: true },
    ];
    const lore = new LoreService(
      host.lore,
      host.bulk,
      async (spec) => {
        prompts.push(spec.prompt);
        return spec.schema.parse(steps.shift() ?? { actions: [], done: true });
      },
      { every: 1, maxActive: 8, maxSteps: 3 },
    );
    await lore.open('c1');
    const w = world();
    await lore.ensureEntries(w, FANTASY_CALENDAR);
    const out = await lore.run(w, FANTASY_CALENDAR, [{ id: 1, name: 'Narrator', isUser: false, text: 'Ada and Bram argue.' }]);
    expect(prompts[1]).toMatch(/Results of your last actions:\n### npc#1\n\[NPC\] Bram/);
    expect(out).toMatch(/merged Bram into Ada/);
    expect(host.books.get('IE · c1 · NPCs')!.entries.map((e) => e.comment)).toEqual(['Ada', 'Cora', 'Dov']);
    expect(lore.linkOf('npc', 'n-bram')).toBe('npc#0');
  });
});
