import { describe, expect, it } from 'vitest';
import { applyPatches, createWorld } from '../../src/core';
import type { World } from '../../src/core';
import { FANTASY_CALENDAR } from '../../src/systems/time';
import { createTracker, describe as words, hudView, stateInWords, valueOf } from '../../src/systems/tracker';
import type { z } from 'zod';
import { deltaToPatches, DeltaSchema } from '../../src/systems/tracker/delta';
import { TENSION_SCALE } from '../../src/systems/world';

const tracker = createTracker();
const ctx = tracker.context(FANTASY_CALENDAR, {});
const opts = { playerNames: ['Ari'], visibility: ctx.visibility };

function step(world: World, delta: z.input<typeof DeltaSchema>): World {
  const d = DeltaSchema.parse(delta);
  const { patches } = deltaToPatches(world, d, opts);
  const r = applyPatches(world, patches, tracker.patches);
  if (!r.ok) throw r.error;
  return r.world;
}

describe('word scales', () => {
  it('turns numbers into words and back', () => {
    expect(words(TENSION_SCALE, 0)).toBe('calm');
    expect(words(TENSION_SCALE, 50)).toBe('tense');
    expect(words(TENSION_SCALE, 100)).toBe('deadly');
    expect(words(TENSION_SCALE, valueOf(TENSION_SCALE, 'dangerous')!)).toBe('dangerous');
    expect(valueOf(TENSION_SCALE, 'sleepy')).toBeNull();
  });
});

describe('extraction delta to patches', () => {
  it('creates places inside places, people, and the scene, with stable ids', () => {
    const w0 = createWorld('w');
    const delta = {
      activity: 'talk',
      minutes: 3,
      location: { name: 'The Rusty Anchor', kind: 'tavern', within: 'Saltmere', nameKnown: true },
      present: [
        { name: 'Mara', knownAs: 'the hooded woman', nameKnown: false, description: 'grey cloak', secret: 'a spy for the guild' },
        { name: 'Ari' }, // the player is never an NPC
        { name: 'Bram the innkeeper', nameKnown: true },
      ],
      mood: 'wary',
      tension: 'uneasy',
    };
    const w1 = step(w0, delta);
    expect(w1.clock.seconds).toBe(w0.clock.seconds + 180);
    expect(Object.keys(w1.places).sort()).toEqual(['p-rusty-anchor', 'p-saltmere']);
    expect(w1.places['p-rusty-anchor']).toMatchObject({ kind: 'building', parentId: 'p-saltmere' });
    expect(w1.player.placeId).toBe('p-rusty-anchor');
    expect(w1.scene.present).toEqual(['n-hooded-woman', 'n-bram-the-innkeeper']);
    expect(w1.npcs['n-hooded-woman']).toMatchObject({ name: 'Mara', nameKnown: false, knownAs: 'the hooded woman', placeId: 'p-rusty-anchor' });
    expect(w1.scene).toMatchObject({ mood: 'wary', tension: valueOf(TENSION_SCALE, 'uneasy') });

    // Same world + same delta = same patches (this is what makes swipe restores exact).
    const a = deltaToPatches(w0, DeltaSchema.parse(delta), opts);
    const b = deltaToPatches(w0, DeltaSchema.parse(delta), opts);
    expect(a).toEqual(b);
  });

  it('learns a name, keeps people who left as last seen, and never brings back the dead', () => {
    let w = step(createWorld('w'), { location: { name: 'Market', kind: 'district', within: null, nameKnown: true, knownAs: '', description: '' }, present: [{ name: 'Mara', knownAs: 'the hooded woman', nameKnown: false, description: '', secret: '' }] });
    const seen = w.clock.seconds;
    w = step(w, { minutes: 10, activity: 'walk', present: [{ name: 'Mara', knownAs: 'the hooded woman', nameKnown: true, description: '', secret: '' }] });
    expect(w.npcs['n-hooded-woman']).toMatchObject({ name: 'Mara', nameKnown: true });
    w = step(w, { minutes: 5, location: { name: 'Docks', kind: 'district', within: null, nameKnown: true, knownAs: '', description: '' }, present: [] });
    expect(w.scene.present).toEqual([]);
    expect(w.npcs['n-hooded-woman']!.placeId).toBe('p-market');
    expect(w.npcs['n-hooded-woman']!.lastSeen).toBeGreaterThan(seen);

    const dead = applyPatches(w, [{ type: 'npc.update', payload: { id: 'n-hooded-woman', changes: { status: 'dead' } } }], tracker.patches);
    if (!dead.ok) throw dead.error;
    const r = deltaToPatches(dead.world, DeltaSchema.parse({ present: [{ name: 'Mara' }] }), opts);
    expect(r.notes.join()).toMatch(/dead/);
    expect(applyPatches(dead.world, [{ type: 'scene.present', payload: { ids: ['n-hooded-woman'] } }], tracker.patches).ok).toBe(false);
  });

  it('clamps time and notes it, and skips fields switched off', () => {
    const off = tracker.context(FANTASY_CALENDAR, { 'scene.tension': 'off', 'player.activity': 'off' });
    const r = deltaToPatches(createWorld('w'), DeltaSchema.parse({ activity: 'meal', minutes: 300, tension: 'deadly', playerActivity: 'eating' }), {
      playerNames: [],
      visibility: off.visibility,
    });
    expect(r.patches).toEqual([{ type: 'clock.advance', payload: { seconds: 45 * 60 } }]);
    expect(r.notes[0]).toMatch(/clamped/);
  });

  it('parses sloppy model output leniently', () => {
    const d = DeltaSchema.parse({ minutes: '12', present: [{ name: '  Bram  ' }] });
    expect(d).toMatchObject({ activity: 'other', minutes: 12, location: null, tension: null, present: [{ name: 'Bram', nameKnown: true }] });
  });
});

describe('diegetic views', () => {
  function secretWorld(): World {
    return step(createWorld('w'), {
      location: { name: 'Hollow of Vesk', kind: 'outdoors', within: 'Blackwood', nameKnown: false, knownAs: 'a dark hollow', description: '' },
      present: [{ name: 'Seraphine', knownAs: 'the masked rider', nameKnown: false, description: 'black mask', secret: 'is the duke in disguise' }],
      tension: 'tense',
    });
  }

  it('never shows unknown names, secrets or the clock without a timepiece in the HUD', () => {
    const w = secretWorld();
    const view = hudView(w, tracker, ctx);
    const text = JSON.stringify(view);
    expect(text).not.toMatch(/Seraphine|Vesk|duke|Blackwood/);
    expect(view.place).toBe('A dark hollow');
    expect(view.present).toEqual([{ id: 'n-masked-rider', label: 'The masked rider' }]);
    expect(view.time).not.toMatch(/\d\d:\d\d/);
    expect(view.words).toEqual(['Tense']);
  });

  it('shows the clock with a timepiece, and hides what the player switched to hidden', () => {
    const w = { ...secretWorld(), player: { ...createWorld('w').player, knowsTime: true } };
    expect(hudView(w, tracker, ctx).time).toMatch(/· \d\d:\d\d$/);
    const hidden = tracker.context(FANTASY_CALENDAR, { 'scene.present': 'hidden', 'scene.tension': 'hidden' });
    const v = hudView(w, tracker, hidden);
    expect(v.present).toEqual([]);
    expect(v.words).toEqual([]);
  });

  it('tells the narrator the truth in words, marking what the player does not know', () => {
    const text = stateInWords(secretWorld(), tracker, ctx);
    expect(text).toMatch(/Time: early morning \(08:0\d\), \w+, 14th of Bloomtide, 1452 AV; mid spring/);
    expect(text).toMatch(/Seraphine \(\{\{user\}\} does not know this name and thinks of them as "the masked rider"\)/);
    expect(text).toMatch(/\[Hidden from \{\{user\}\}: is the duke in disguise\]/);
    expect(text).toMatch(/Hollow of Vesk \(\{\{user\}\} only knows it as "a dark hollow"\), in Blackwood/);
    expect(text).toMatch(/never state clock times/);
    expect(text).toMatch(/tension tense/);
    const off = tracker.context(FANTASY_CALENDAR, { 'npc.secret': 'off' });
    expect(stateInWords(secretWorld(), tracker, off)).not.toMatch(/duke/);
  });
});
