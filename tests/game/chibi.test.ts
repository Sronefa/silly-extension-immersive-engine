import { describe, expect, it } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import tavernJson from '../../packs/fantasy/iso/places/tavern.json';
import { createWorld } from '../../src/core/world';
import { playerSpec } from '../../src/game/chibi/fromWorld';
import { frameIndex } from '../../src/game/chibi/paint';
import { CHIBI, actorLookSchema, colorFromWords, emotionFromWord, regionOf, rigOf, specFromActorLook, specKey } from '../../src/game/chibi/spec';
import { parsePack, parsePlace } from '../../src/game/pack';
import { PlaceSession, paceFor, sizeZoom } from '../../src/game/session';
import { makeItem } from '../../src/systems/inventory/make';
import { ITEM_TEMPLATES } from '../../src/systems/inventory/packs';

const pack = parsePack(packJson);
const tavern = parsePlace(tavernJson, pack);

describe('chibi words', () => {
  it('reads colors from words, with dark and light shades', () => {
    expect(colorFromWords('sea green', '#000000')).toBe(CHIBI.colors['sea green']);
    expect(colorFromWords('dark red hair', '#000000')).not.toBe(CHIBI.colors.red);
    expect(colorFromWords('#12ab34 dye', '#000000')).toBe('#12ab34');
    expect(colorFromWords('nothing known', '#abcdef')).toBe('#abcdef');
  });

  it('maps wound parts to body regions and moods to faces', () => {
    expect(regionOf('left forearm')).toBe('leftArm');
    expect(regionOf('right thigh')).toBe('rightLeg');
    expect(regionOf('scalp')).toBe('head');
    expect(regionOf('ribs')).toBe('torso');
    expect(emotionFromWord('grinning')).toBe('happy');
    expect(emotionFromWord('wary')).toBe('afraid');
    expect(emotionFromWord('blushing')).toBe('flustered');
    expect(emotionFromWord('')).toBe('neutral');
  });

  it('picks a body rig from the creator word or a free one', () => {
    expect(rigOf('lamia')).toBe('lamia');
    expect(rigOf('a serpent tail')).toBe('lamia');
    expect(rigOf('horse body')).toBe('centaur');
    expect(rigOf('spider')).toBe('arachne');
    expect(rigOf('humanoid')).toBe('humanoid');
    expect(rigOf('')).toBe('humanoid');
  });
});

describe('place people', () => {
  it('dress from item templates, with color words and restraints', () => {
    const look = actorLookSchema.parse({ wears: ['wool-cloak:crimson', 'leather-boots', 'rope-bindings'], holds: ['spear'], mood: 'cheerful' });
    const spec = specFromActorLook(look, 1.7, ITEM_TEMPLATES);
    expect(spec.garments.map((g) => g.shape)).toEqual(['cloak', 'boots']);
    expect(spec.garments[0]!.color).toBe(CHIBI.colors.crimson);
    expect(spec.restraints).toEqual(['wrists-behind']);
    expect(spec.held.right).toBe('spear');
    expect(spec.emotion).toBe('happy');
  });

  it('come from the tavern file with their poses and sizes', () => {
    const s = new PlaceSession(tavern, pack);
    const tam = s.actors.find((a) => a.id === 'tam')!;
    const pip = s.actors.find((a) => a.id === 'pip')!;
    expect(tam.pose).toBe('sit');
    expect(pip.heightM).toBeCloseTo(0.16);
    expect(pip.spec.wings).toBe('insect');
    expect(s.actors.find((a) => a.id === 'grald')!.spec.beard).toBeTruthy();
  });
});

describe('the player chibi from the tracker', () => {
  it('wears what the tracker says, holds items, and shows wounds and wet', () => {
    const w = createWorld('w');
    w.body.heightCm = 160;
    w.body.needs.wet = 80;
    w.items = {
      a: makeItem(w, 'a', 'linen-shirt', { at: 'worn' }),
      b: makeItem(w, 'b', 'mail-shirt', { at: 'worn' }),
      c: makeItem(w, 'c', 'iron-collar', { at: 'worn' }),
      d: makeItem(w, 'd', 'torch', { at: 'hand', hand: 'left' }),
    };
    w.items.b!.state.bloody = true;
    w.body.wounds = [
      { id: 'w1', type: 'cut', part: 'left forearm', severity: 2, at: 0, healed: 0.1, bleeding: 20, contamination: 0, infection: 0, treatments: [], quality: 0 },
      { id: 'w2', type: 'bruise', part: 'right thigh', severity: 1, at: 0, healed: 0.2, bleeding: 0, contamination: 0, infection: 0, treatments: [], quality: 0 },
      { id: 'w3', type: 'cut', part: 'scalp', severity: 1, at: 0, healed: 0.3, bleeding: 0, contamination: 0, infection: 0, treatments: ['bandaged'], quality: 0.5 },
    ] as typeof w.body.wounds;
    const spec = playerSpec(w);
    expect(spec.heightM).toBeCloseTo(1.6);
    expect(spec.garments.map((g) => g.shape).sort()).toEqual(['mail', 'shirt']);
    expect(spec.garments.find((g) => g.shape === 'mail')!.bloody).toBe(true);
    expect(spec.restraints).toEqual(['collar']);
    expect(spec.held.left).toBe('torch');
    expect(spec.condition).toMatchObject({ wet: 0.8, blood: ['leftArm'], bruises: ['rightLeg'], bandages: ['head'], bleeding: true });
  });

  it('changes key only when what shows changes', () => {
    const w = createWorld('w');
    const a = specKey(playerSpec(w));
    w.clock.seconds += 60;
    expect(specKey(playerSpec(w))).toBe(a);
    w.body.needs.dirt = 50;
    expect(specKey(playerSpec(w))).not.toBe(a);
  });
});

describe('sizes and poses', () => {
  it('slows small bodies, speeds up big ones, and zooms the camera', () => {
    expect(paceFor(1.7)).toBe(1);
    expect(paceFor(0.1)).toBeCloseTo(0.243, 2);
    expect(paceFor(5)).toBeGreaterThan(1.5);
    expect(sizeZoom(1.7)).toBe(1);
    expect(sizeZoom(0.1)).toBe(6);
    expect(sizeZoom(5)).toBeCloseTo(0.445, 2);
  });

  it('walking stands the player up, and frames map per pose and facing', () => {
    const s = new PlaceSession(tavern, pack);
    s.setPose('sit');
    expect(s.player.pose).toBe('sit');
    for (let i = 0; i < 10; i++) s.update(0.05, { dx: 0, dy: 1 });
    expect(s.player.pose).toBe('stand');
    expect(frameIndex('stand', 0, false)).toBe(0);
    expect(frameIndex('stand', 3, false)).toBe(3);
    expect(frameIndex('sit', 0, false)).toBe(5);
    expect(frameIndex('lie', 0, true)).toBe(15);
  });

  it('a tiny player walks slower than a full sized one', () => {
    const big = new PlaceSession(tavern, pack);
    const small = new PlaceSession(tavern, pack);
    small.setPlayer({ ...small.player.spec, heightM: 0.15 });
    const from = { x: big.player.x, y: big.player.y };
    for (let i = 0; i < 10; i++) {
      big.update(0.05, { dx: 0, dy: -1 });
      small.update(0.05, { dx: 0, dy: -1 });
    }
    const d = (p: { x: number; y: number }) => Math.hypot(p.x - from.x, p.y - from.y);
    expect(d(small.player)).toBeLessThan(d(big.player) * 0.4);
  });
});
