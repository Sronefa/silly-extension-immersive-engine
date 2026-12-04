import { describe, expect, it } from 'vitest';
import { applyPatches } from '../../src/core/patch';
import { migrateWorld } from '../../src/core/migrations';
import { createWorld } from '../../src/core/world';
import { access, worn } from '../../src/systems/inventory/rules';
import { currentAttributes, profile } from '../../src/systems/body/profile';
import {
  applyPreset, appearanceText, budget, buildCharacter, castOf, characterPrompt, finalSkills, knobChoices, LOOKS, lookPrompt, lookWords,
  newDraft, OPTIONS, parseDraft, problems, STARTS, startRequirements, trainedAttributes,
} from '../../src/systems/creator';
import type { Draft } from '../../src/systems/creator';
import { createTracker, stateInWords } from '../../src/systems/tracker';
import { calendarFor } from '../../src/systems/time';

const tracker = createTracker();

function build(d: Draft) {
  const world = createWorld('w1');
  const r = buildCharacter(world, d, [], tracker.patches);
  const out = applyPatches(world, r.patches, tracker.patches);
  if (!out.ok) throw out.error;
  return { world: out.world, result: r };
}

function named(d: Draft, name = 'Lysa'): Draft {
  return { ...d, name };
}

describe('creator packs', () => {
  it('has 34 look presets in 3 groups and 41 starts (the slice inn first) in 4 categories', () => {
    expect(Object.keys(LOOKS.presets)).toHaveLength(34);
    expect(new Set(Object.values(LOOKS.presets).map((p) => p.group)).size).toBe(3);
    expect(STARTS.starts).toHaveLength(41);
    const by = (c: string) => STARTS.starts.filter((s) => s.cat === c).length;
    expect([by('normal'), by('captivity'), by('danger'), by('cursed')]).toEqual([19, 6, 3, 13]);
    expect(STARTS.knobSets.captivity).toHaveLength(12);
  });

  it('every start builds a valid world', () => {
    for (const s of STARTS.starts) {
      const d = named({ ...newDraft(), start: { id: s.id, knobs: {}, shrink: true } });
      const { world } = build(d);
      expect(world.character.created, s.id).toBe(true);
      expect(world.player.placeId, s.id).not.toBeNull();
    }
  });

  it('every preset gives words and a prompt', () => {
    for (const id of Object.keys(LOOKS.presets)) {
      const d = named(applyPreset(newDraft(), id));
      expect(lookWords(d)[0]!.part).toBe('kind');
      expect(lookPrompt(d, 'portrait').prompt.length).toBeGreaterThan(20);
      build(d);
    }
  });
});

describe('look builder', () => {
  it('turns sliders into distinctive words only', () => {
    const avg = named(newDraft());
    const words = lookWords(avg).map((w) => w.word);
    expect(words[0]).toBe('human woman');
    expect(words.join(' ')).not.toMatch(/round|average|tall|short/);
    const tall = { ...avg, heightCm: 185, muscle: 80, look: { ...avg.look, hair: { color: 'auburn', length: 80, style: 'braid', texture: 'wavy' }, face: { shape: 'oval', features: ['freckles'] } } };
    const w2 = lookWords(tall).map((w) => w.word);
    expect(w2).toContain('tall');
    expect(w2).toContain('muscular');
    expect(w2).toContain('long wavy auburn hair in a braid');
    expect(w2).toContain('freckles');
    expect(appearanceText(tall)).toMatch(/^Lysa is a tall, muscular human woman with/);
  });

  it('builds tag and natural prompts with the A-pose suffix kept apart from the look', () => {
    const d = named(applyPreset(newDraft(), 'wood-elf'));
    const tags = lookPrompt(d, 'apose');
    expect(tags.look).toContain('1girl');
    expect(tags.look).toContain('elf');
    expect(tags.look).not.toContain('a-pose');
    expect(tags.prompt).toContain('a-pose');
    expect(tags.prompt.startsWith('anime style')).toBe(true);
    const nat = lookPrompt({ ...d, look: { ...d.look, format: 'natural', styles: ['painterly'] } }, 'portrait');
    expect(nat.look).toMatch(/^An adult wood elf woman with/);
    expect(nat.prompt).toMatch(/painterly style/);
    const male = lookPrompt({ ...applyPreset({ ...newDraft(), sex: 'male' }, 'slime') }, 'portrait');
    expect(male.look).toContain('slime boy');
  });

  it('lower bodies and changes show in words', () => {
    const d = named(applyPreset(newDraft(), 'lamia'));
    d.look.changes = [{ part: 'left eye', kind: 'prosthetic', material: 'glass (eye)' }, { part: 'right hand', kind: 'missing', material: '' }];
    const words = lookWords(d).map((w) => w.word);
    expect(words).toContain('a long serpent tail instead of legs');
    expect(words).toContain('missing right hand');
    const { world } = build(d);
    expect(profile(world.body).lostParts).toContain('right hand');
    expect(currentAttributes(world.body).dexterity.reasons).toContain('missing a hand');
  });
});

describe('budget', () => {
  it('starts balanced and refunds hard starts', () => {
    const d = newDraft();
    const b = budget(d);
    expect(b.total).toBe(OPTIONS.budget.balanced);
    expect(b.ok).toBe(true);
    const caged = { ...d, start: { id: 'caged-for-sale', knobs: { restraints: 'bound', treatment: 'brutal' }, shrink: false } };
    expect(budget(caged).left).toBeGreaterThan(b.left + 12);
  });

  it('goes over budget in Balanced but not in Sandbox', () => {
    const d = { ...named(newDraft()), skills: { blades: 6, archery: 6, medicine: 6 } };
    expect(budget(d).ok).toBe(false);
    expect(problems(d)[0]).toMatch(/Over budget/);
    expect(budget({ ...d, mode: 'sandbox' as const }).ok).toBe(true);
  });

  it('charges attribute points and grants free skills', () => {
    const d = { ...named(newDraft()), attributes: { strength: 2, charisma: -2 }, background: { ...newDraft().background, upbringing: 'wilds' } };
    const lines = budget(d).lines.filter((l) => l.step === 'attributes');
    expect(lines.map((l) => l.cost)).toEqual([4, -2]);
    expect(finalSkills(d).survival).toBe(2);
    expect(trainedAttributes(d).strength).toBeGreaterThan(trainedAttributes(newDraft()).strength);
  });

  it('requires adults and a name', () => {
    const d = { ...newDraft(), ageYears: 12 };
    expect(problems(d).join(' ')).toMatch(/name/);
    expect(problems(d).join(' ')).toMatch(/adults/);
  });

  it('offers to shrink for a tiny-only start', () => {
    const d = { ...named(newDraft()), start: { id: 'giantess-toy', knobs: {}, shrink: false } };
    expect(startRequirements(d)[0]).toMatchObject({ ok: false, fix: 'shrink' });
    const shrunk = { ...d, start: { ...d.start, shrink: true } };
    expect(startRequirements(shrunk)[0]!.ok).toBe(true);
    const { world } = build(shrunk);
    expect(profile(world.body).heightCm).toBe(12);
    expect(world.npcs['n-hrodna']?.importance).toBe('important');
  });
});

describe('building the world', () => {
  it('writes body, place, people, bonds and gear', () => {
    const d = named(applyPreset(newDraft(), 'dwarf'));
    d.background.relations = [{ role: 'mother', name: 'Brenna', about: 'a stern miner' }];
    d.start = { id: 'smith-apprentice', knobs: { wealth: 'comfortable' }, shrink: false };
    const { world } = build(d);
    expect(world.body.race).toBe('dwarf');
    expect(world.player.name).toBe('Lysa');
    expect(world.player.appearance).toMatch(/dwarf woman/);
    expect(world.places[world.player.placeId!]!.name).toBe("Bellow's Forge");
    const bellow = Object.values(world.npcs).find((n) => n.name === 'Master Bellow')!;
    expect(world.scene.present).toContain(bellow.id);
    const mother = Object.values(world.npcs).find((n) => n.name === 'Brenna')!;
    expect(mother.placeId).toBeNull();
    expect(world.people.bonds[`player>${mother.id}`]?.axes.affection).toBe(40);
    expect(worn(world).some((i) => i.template === 'backpack')).toBe(true);
    const coins = Object.values(world.items).find((i) => i.template === 'coins')!;
    expect(coins.qty).toBe(80);
    expect(world.body.skills.smithing).toBeDefined();
  });

  it('a chained captive cannot use the inventory and is hungry', () => {
    const d = named(newDraft());
    d.start = { id: 'caged-for-sale', knobs: { restraints: 'bound', treatment: 'brutal', mark: 'brand' }, shrink: false };
    const { world } = build(d);
    expect(access(world).inventory).toMatch(/behind your back/);
    expect(world.body.needs.reserveKcal).toBeLessThan(-10_000);
    expect(world.body.marks).toContain("an owner's brand on the left shoulder");
    expect(world.body.wounds).toHaveLength(1);
    expect(world.player.activity).toBe('sitting in the cage');
    expect(world.items['i-ragged-shift']).toBeDefined();
    expect(Object.values(world.items).some((i) => i.template === 'coins')).toBe(false);
  });

  it('cursed starts set conditions that rewrite the body', () => {
    const d = named(newDraft());
    d.start = { id: 'shrinking', knobs: {}, shrink: false };
    const { world } = build(d);
    expect(profile(world.body).heightCm).toBe(10);
  });

  it('fills cast names from the AI', () => {
    const d = named(newDraft());
    d.start = { id: 'noble-child', knobs: {}, shrink: false };
    const seats = castOf(d);
    expect(seats.map((s) => s.role)).toEqual(['mother', 'rival']);
    const world = createWorld('w');
    const r = buildCharacter(world, d, [null, { name: 'Cousin Avel', description: 'a smiling cousin', secret: 'poisons rivals', traits: ['ambitious'] }], tracker.patches);
    const out = applyPatches(world, r.patches, tracker.patches);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const avel = Object.values(out.world.npcs).find((n) => n.name === 'Cousin Avel')!;
    expect(avel.secret).toBe('poisons rivals');
    expect(out.world.people.minds[avel.id]!.traits).toEqual(['ambitious']);
  });

  it('tells the narrator who the character is, with hidden picks marked', () => {
    const d = named(newDraft());
    d.esoteric = { secret: 'killed a man in Saltmere', senses: 'senses lies' };
    d.mind.temperament = ['proud'];
    d.start = { id: 'caged-for-sale', knobs: { guards: 'vigilant' }, shrink: false };
    const { world } = build(d);
    const lines = characterPrompt(world);
    expect(lines.join('\n')).toMatch(/Looks: Lysa is human woman/);
    expect(lines.join('\n')).toMatch(/proud temperament/);
    expect(lines.join('\n')).toMatch(/the guards are vigilant and many/);
    expect(lines.join('\n')).toMatch(/\[Hidden from Lysa .*killed a man/);
    const text = stateInWords(world, tracker, tracker.context(calendarFor(world), {}));
    expect(text).toMatch(/senses lies/);
    expect(knobChoices(d).find((k) => k.knob.id === 'guards')!.option.id).toBe('vigilant');
  });
});

describe('schema v5', () => {
  it('migrates a v4 world to one with no character', () => {
    const w = createWorld('old') as unknown as Record<string, unknown>;
    delete w.character;
    w.schemaVersion = 4;
    const { world, migrated } = migrateWorld(w);
    expect(migrated).toBe(true);
    expect(world.character).toEqual({ created: false, createdAt: null, draft: null });
  });

  it('reads old or partial templates', () => {
    const d = parseDraft({ draftVersion: 1, name: 'Old', look: { hair: { color: 'red', length: 60, style: 'loose', texture: 'straight' } } });
    expect(d?.name).toBe('Old');
    expect(d?.look.eyes.color).toBe('brown');
    expect(parseDraft(null)).toBeNull();
  });
});
