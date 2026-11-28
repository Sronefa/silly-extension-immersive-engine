import type { World } from '../../core/world';
import { emptyLook } from '../../systems/creator/look';
import type { Item } from '../../systems/inventory/schema';
import type { ChibiSpec, Emotion, GarmentLayer, Region } from './spec';
import { CHIBI, bodyFromWords, emotionFromWord, garmentLook, layerIndex, regionOf } from './spec';

/**
 * The player's chibi from the world: the creator's locked look, the body (height, build, wet, dirt), worn
 * and held items, wounds (blood, bandages, bruises) and how the character feels. Nothing here is guessed by
 * the AI: it is all tracked state, so the sprite changes only when the story changes the state.
 */

const BUILD_SLIDERS: Record<string, { muscle: number; fat: number }> = {
  slight: { muscle: 30, fat: 22 },
  lean: { muscle: 55, fat: 18 },
  average: { muscle: 50, fat: 40 },
  sturdy: { muscle: 75, fat: 45 },
  heavy: { muscle: 50, fat: 78 },
};

function playerEmotion(world: Readonly<World>): Emotion {
  const b = world.body;
  if (b.status === 'asleep' || b.status === 'unconscious') return 'asleep';
  const pain = b.wounds.reduce((s, w) => s + (1 - w.healed) * w.severity, 0);
  if (pain >= 4) return 'hurt';
  if (b.needs.stress >= 70) return 'afraid';
  if (b.needs.fatigue >= 70) return 'tired';
  // The scene's mood only brightens the face; darker moods come from the body (pain, stress, fatigue).
  return emotionFromWord(world.scene.mood ?? '') === 'happy' ? 'happy' : 'neutral';
}

function garmentOf(item: Item): GarmentLayer | null {
  if (!item.garment) return null;
  const look = garmentLook(item.template, item.name, item.garment.slots);
  return {
    ...look,
    layer: layerIndex(item.garment.layer),
    wet: item.state.wet > 40,
    bloody: item.state.bloody,
    torn: item.state.torn,
  };
}

export function playerSpec(world: Readonly<World>): ChibiSpec {
  const draft = world.character?.draft ?? null;
  const body = world.body;
  const look = draft?.look ?? emptyLook();
  const sliders = draft ? { muscle: draft.muscle, fat: draft.fat } : (BUILD_SLIDERS[body.build] ?? BUILD_SLIDERS.average!);
  const spec = bodyFromWords({
    sex: body.sex,
    heightM: body.heightCm / 100,
    tone: look.skin.tone,
    skinColor: look.skin.color,
    cover: look.skin.cover,
    hair: { color: look.hair.color, length: look.hair.length, style: look.hair.style },
    eyes: { color: look.eyes.color, shape: look.eyes.shape },
    ears: look.ears,
    horns: look.horns,
    tail: look.tail,
    wings: look.wings,
    lower: look.lower,
    features: look.face.features,
    muscle: sliders.muscle,
    fat: sliders.fat,
    shape: look.shape,
    changes: look.changes,
  });

  const garments: GarmentLayer[] = [];
  const restraints: string[] = [];
  const held: ChibiSpec['held'] = { left: null, right: null, both: null };
  for (const item of Object.values(world.items ?? {})) {
    if (item.loc.at === 'worn') {
      if (item.restraint) restraints.push(item.restraint.kind);
      else if (item.container && item.garment) {
        const g = garmentOf(item);
        if (g) garments.push({ ...g, layer: 4 });
      } else {
        const g = garmentOf(item);
        if (g) garments.push(g);
      }
    } else if (item.loc.at === 'hand') {
      const shape = CHIBI.held[item.template] ?? (item.kind === 'weapon' ? 'sword' : item.kind === 'drink' ? 'mug' : 'bundle');
      held[item.loc.hand] = shape;
    }
  }

  const blood = new Set<Region>();
  const bandages = new Set<Region>();
  const bruises = new Set<Region>();
  let bleeding = false;
  for (const w of body.wounds) {
    if (w.healed >= 1) continue;
    const r = regionOf(w.part);
    if (w.treatments.includes('bandaged') || w.treatments.includes('splinted')) bandages.add(r);
    else if (w.type === 'bruise' || w.type === 'crush') bruises.add(r);
    else if (w.healed < 0.4) blood.add(r);
    if (w.bleeding > 5) bleeding = true;
  }
  return {
    ...spec,
    garments,
    held,
    restraints,
    condition: {
      wet: body.needs.wet / 100,
      dirt: body.needs.dirt / 100,
      blood: [...blood],
      bleeding,
      bandages: [...bandages],
      bruises: [...bruises],
    },
    emotion: playerEmotion(world),
  };
}
