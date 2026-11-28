import { describe, expect, it } from 'vitest';
import type { Patch, World } from '../../src/core';
import { applyPatches, createWorld, DEFAULT_START_SECONDS as S } from '../../src/core';
import {
  bondWords,
  fadeCheck,
  memoryQualityFor,
  mergeBelief,
  personView,
  planTick,
  PLAYER,
  recall,
  recallBlock,
  routineSlot,
  tickPatches,
} from '../../src/systems/people';
import { FANTASY_CALENDAR } from '../../src/systems/time';
import { createTracker } from '../../src/systems/tracker';

const tracker = createTracker();
const H = 3600;
const D = 86400;

function apply(w: World, patches: Patch[]): World {
  const r = applyPatches(w, patches, tracker.patches);
  if (!r.ok) throw r.error;
  return r.world;
}

function base(): World {
  let w = createWorld('w', S);
  w = apply(w, [
    { type: 'player.set', payload: { name: 'Ari' } },
    { type: 'place.upsert', payload: { id: 'p-town', name: 'Saltmere', knownAs: '', nameKnown: true, kind: 'settlement', parentId: null, description: '', firstVisited: null } },
    { type: 'place.upsert', payload: { id: 'p-inn', name: 'The Rusty Anchor', knownAs: '', nameKnown: true, kind: 'building', parentId: 'p-town', description: '', firstVisited: null } },
    { type: 'place.upsert', payload: { id: 'p-forge', name: 'The Forge', knownAs: '', nameKnown: true, kind: 'building', parentId: 'p-town', description: '', firstVisited: null } },
    { type: 'place.upsert', payload: { id: 'p-port', name: 'Brinehold', knownAs: '', nameKnown: true, kind: 'settlement', parentId: null, description: '', firstVisited: null } },
    { type: 'player.move', payload: { placeId: 'p-inn' } },
    {
      type: 'npc.upsert',
      payload: { id: 'n-mira', name: 'Mira', knownAs: '', nameKnown: true, description: 'a barmaid', placeId: 'p-inn', status: 'alive', importance: 'background', firstSeen: S, lastSeen: S, secret: '' },
    },
    { type: 'scene.present', payload: { ids: ['n-mira'] } },
  ]);
  return w;
}

const mem = (text: string, extra: Partial<Record<string, unknown>> = {}): Patch => ({
  type: 'people.remember',
  payload: { npcId: 'n-mira', placeId: 'p-inn', who: [PLAYER], about: PLAYER, text, emotion: 'curious', importance: 5, source: 'saw', confidence: 0.9, core: false, ...extra },
});

describe('memory stream', () => {
  it('adds new memories, merges near-duplicates into the older one and never grows on repeats', () => {
    let w = base();
    w = apply(w, [mem('Ari paid for the room with a silver ring.')]);
    w = apply(w, [mem('Ari paid for the room with a silver ring.')]);
    w = apply(w, [mem('Ari paid with a silver ring for the room upstairs.', { importance: 7 })]);
    const m = w.people.minds['n-mira']!;
    expect(m.episodes).toHaveLength(1);
    expect(m.episodes[0]!.importance).toBe(7);
    expect(m.episodes[0]!.recalls).toBe(2);
    w = apply(w, [mem('Ari asked about the road north.')]);
    expect(w.people.minds['n-mira']!.episodes).toHaveLength(2);
  });

  it('supersedes a changed belief and keeps the old one dated ("I used to trust you")', () => {
    let w = base();
    const believe = (text: string, replaces: string | null = null): Patch => ({
      type: 'people.believe',
      payload: { npcId: 'n-mira', about: PLAYER, text, source: 'inferred', confidence: 0.7, opinion: false, replaces, cause: null },
    });
    w = apply(w, [believe('Ari is an honest traveller.')]);
    w = apply(w, [{ type: 'clock.advance', payload: { seconds: D } }, believe('Ari is a thief.', 'Ari is an honest traveller.')]);
    const b = w.people.minds['n-mira']!.beliefs;
    expect(b).toHaveLength(2);
    expect(b[0]!.until).toBe(S + D);
    expect(b[0]!.supersededBy).toBe(b[1]!.id);
    expect(b[1]!.until).toBeNull();
    // A flipped negation also supersedes, a repeat reinforces.
    expect(mergeBelief(w.people.minds['n-mira'], PLAYER, 'Ari is not a thief.', null).kind).toBe('supersede');
    expect(mergeBelief(w.people.minds['n-mira'], PLAYER, 'Ari is a thief!', null).kind).toBe('reinforce');
  });

  it('recalls by relevance, importance, recency and emotion; core memories stay in view', () => {
    let w = base();
    w = apply(w, [
      mem('First met Ari at The Rusty Anchor.', { core: true, importance: 4, emotion: '' }),
      mem('Ari spilled ale on the floor.', { importance: 2, emotion: 'annoyed' }),
      mem('Ari paid with a silver ring engraved with a crest.', { importance: 6 }),
    ]);
    w = apply(w, [{ type: 'clock.advance', payload: { seconds: 9 * D } }]);
    const top = recall(w.people.minds['n-mira']!, { query: 'Do you remember the ring I gave you?', now: w.clock.seconds, limit: 2 });
    expect(top.map((r) => r.episode.text)).toEqual(['Ari paid with a silver ring engraved with a crest.', 'First met Ari at The Rusty Anchor.']);
    const block = recallBlock(w, 'n-mira', 'the ring', FANTASY_CALENDAR, 1200)!;
    expect(block.lines.join('\n')).toMatch(/silver ring/);
  });

  it('fades memories to a gist sooner for forgetful people, forgets minor ones, never fades core memories', () => {
    let w = base();
    w = apply(w, [{ type: 'people.mind', payload: { npcId: 'n-mira', traits: ['airhead'] } }]);
    expect(w.people.minds['n-mira']!.memoryQuality).toBeLessThan(0.4);
    expect(memoryQualityFor(['sharp', 'observant'])).toBe(1);
    w = apply(w, [mem('Ari wore a green cloak.', { importance: 2 }), mem('Ari swore an oath to return.', { core: true, importance: 9 })]);
    w = apply(w, [{ type: 'clock.advance', payload: { seconds: 6 * D } }]);
    const f = fadeCheck(w.people.minds['n-mira']!, w.clock.seconds);
    expect(f.fade).toHaveLength(1);
    // The nightly code tick runs as time passes through midnights.
    const long = tracker.expandTime(w, [{ type: 'clock.advance', payload: { seconds: 20 * D } }]);
    w = apply(w, long);
    const m = w.people.minds['n-mira']!;
    expect(m.episodes.map((e) => e.text)).toEqual(['Ari swore an oath to return.']);
    expect(m.forgotten).toBe(1);
  });
});

describe('bonds, gossip, pledges and routines', () => {
  it('keeps bond changes with their cause and words for them', () => {
    let w = base();
    w = apply(w, [mem('Ari saved Mira from a drunk.', { importance: 7 }), { type: 'people.bond', payload: { from: 'n-mira', to: PLAYER, changes: { trust: 30, affection: 24 }, why: 'saved her', cause: '@last' } }]);
    const bond = w.people.bonds['n-mira>player']!;
    expect(bond.history[0]!.cause).toBe(w.people.minds['n-mira']!.episodes[0]!.id);
    expect(bondWords(bond)).toBe('trusts, is fond of, barely knows');
    // Without Insight the player only reads strong feelings; with Expert Insight, meters.
    expect(personView(w, 'n-mira', 0)!.attitude).toBe('');
    expect(personView(w, 'n-mira', 2)!.attitude).toBe('trusts, fond of');
    expect(personView(w, 'n-mira', 5)!.meters).not.toBeNull();
  });

  it('spreads a rumor with delay and distortion; important people elsewhere hear it, a disguise breaks the link', () => {
    let w = base();
    w = apply(w, [
      { type: 'npc.upsert', payload: { id: 'n-bram', name: 'Bram', knownAs: '', nameKnown: true, description: '', placeId: 'p-port', status: 'alive', importance: 'important', firstSeen: S, lastSeen: S, secret: '' } },
      { type: 'people.rumor', payload: { text: 'A hooded stranger broke a guard\'s nose.', about: 'disguise:a hooded stranger', sentiment: -0.6, juice: 8, origin: 'p-town' } },
    ]);
    w = apply(w, tracker.expandTime(w, [{ type: 'clock.advance', payload: { seconds: 12 * H } }]));
    expect(w.people.reputation['p-town|disguise:a hooded stranger']!.standing).toBeLessThan(0);
    expect(w.people.reputation['p-port|disguise:a hooded stranger']).toBeUndefined();
    w = apply(w, tracker.expandTime(w, [{ type: 'clock.advance', payload: { seconds: 6 * D } }]));
    const far = w.people.reputation['p-port|disguise:a hooded stranger']!;
    expect(far.known[0]!.text).toMatch(/^They say a hooded stranger/);
    expect(w.people.reputation['p-port|player']).toBeUndefined();
    const heard = w.people.minds['n-bram']!.episodes[0]!;
    expect(heard.source).toBe('rumor');
    expect(heard.confidence).toBeLessThan(0.6);
  });

  it('lapses an overdue promise: the other side remembers and trusts less', () => {
    let w = base();
    w = apply(w, [{ type: 'people.pledge', payload: { kind: 'promise', from: PLAYER, to: 'n-mira', text: 'bring back her brother', due: S + 2 * D } }]);
    w = apply(w, tracker.expandTime(w, [{ type: 'clock.advance', payload: { seconds: 3 * D } }]));
    expect(w.people.pledges[0]!.status).toBe('broken');
    expect(w.people.bonds['n-mira>player']!.axes.trust).toBe(-15);
    expect(w.people.minds['n-mira']!.episodes.some((e) => /not kept/.test(e.text))).toBe(true);
  });

  it('moves background people along their routine by code', () => {
    let w = base();
    w = apply(w, [
      { type: 'npc.upsert', payload: { id: 'n-smith', name: 'Dorn', knownAs: '', nameKnown: true, description: '', placeId: 'p-inn', status: 'alive', importance: 'background', firstSeen: S, lastSeen: S, secret: '' } },
      { type: 'people.mind', payload: { npcId: 'n-smith', routine: [{ from: 7, to: 18, placeId: 'p-forge', activity: 'working' }, { from: 18, to: 23, placeId: 'p-inn', activity: 'drinking' }] } },
    ]);
    expect(routineSlot(w, 'n-smith', S)!.placeId).toBe('p-forge');
    w = apply(w, tracker.expandTime(w, [{ type: 'clock.advance', payload: { seconds: 2 * H } }]));
    expect(w.npcs['n-smith']!.placeId).toBe('p-forge');
    w = apply(w, tracker.expandTime(w, [{ type: 'clock.advance', payload: { seconds: 9 * H } }]));
    expect(w.npcs['n-smith']!.placeId).toBe('p-inn');
  });
});

describe('world tick plan', () => {
  it('ticks important people who are away every few hours and reflects once a night', () => {
    let w = base();
    w = apply(w, [{ type: 'npc.promote', payload: { id: 'n-mira', importance: 'important' } }, mem('Ari paid with a silver ring.'), { type: 'scene.present', payload: { ids: [] } }]);
    expect(planTick(w)).toBeNull();
    w = apply(w, [{ type: 'clock.advance', payload: { seconds: 7 * H } }]);
    const plan = planTick(w)!;
    expect(plan.npcs).toEqual([{ id: 'n-mira', reflect: false, live: true }]);
    const patches = tickPatches(w, plan, { people: [{ name: 'Mira', did: [{ text: 'Served the evening crowd', visible: true }], nowAt: 'The Forge', mood: 'tired', opinions: [], gists: [] }] });
    w = apply(w, patches);
    expect(w.people.minds['n-mira']!.offscreen[0]!.text).toBe('Served the evening crowd');
    expect(w.npcs['n-mira']!.placeId).toBe('p-forge');
    expect(planTick(w)).toBeNull();
    // Past 03:00 of the next day: the night's reflection is due.
    w = apply(w, [{ type: 'clock.advance', payload: { seconds: 14 * H } }]);
    const night = planTick(w)!;
    expect(night.night).not.toBeNull();
    expect(night.npcs[0]!.reflect).toBe(true);
    const id = w.people.minds['n-mira']!.episodes[0]!.id;
    w = apply(w, tickPatches(w, night, { people: [{ name: 'Mira', did: [], nowAt: null, mood: '', opinions: [{ about: 'player', text: 'Ari has money to spare.', replaces: null }], gists: [{ id, gist: 'Ari paid in silver.' }] }] }));
    const m = w.people.minds['n-mira']!;
    expect(m.beliefs[0]!.opinion).toBe(true);
    expect(m.episodes[0]!.text).toBe('Ari paid in silver.');
    expect(m.episodes[0]!.faded).toBe(true);
    expect(planTick(w)).toBeNull();
  });
});
