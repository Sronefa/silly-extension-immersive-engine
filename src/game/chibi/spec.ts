import { z } from 'zod';
import chibiJson from '../../../packs/fantasy/iso/chibi.json';

/**
 * What a map chibi looks like, as plain data: the painter draws exactly this, layer by layer. It is built
 * from the creator's locked look and the tracker (body, worn items, wounds, mood) for the player, and from
 * the same words for people in a place file, so every chibi speaks the creator's vocabulary.
 */

export const EMOTIONS = ['neutral', 'happy', 'sad', 'angry', 'afraid', 'hurt', 'tired', 'surprised', 'asleep', 'flustered'] as const;
export type Emotion = (typeof EMOTIONS)[number];

export const POSES = ['stand', 'sit', 'kneel', 'lie'] as const;
export type Pose = (typeof POSES)[number];

export const RIGS = ['humanoid', 'lamia', 'merfolk', 'slime', 'centaur', 'arachne', 'tentacles'] as const;
export type Rig = (typeof RIGS)[number];

export type Side = 'left' | 'right';
export type Region = 'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';

export interface GarmentLayer {
  /** Painted shape: shirt, trousers, cloak, boots, mail ... */
  shape: string;
  color: string;
  /** Inner (0) to outer (4): under, base, mid, outer, over. */
  layer: number;
  wet: boolean;
  bloody: boolean;
  torn: boolean;
}

export interface ChibiSpec {
  heightM: number;
  sex: 'female' | 'male' | 'other';
  rig: Rig;
  /** 0..1 body widths. */
  shoulders: number;
  hips: number;
  bust: number;
  /** 0 slight .. 1 heavy. */
  bulk: number;
  muscle: number;
  skin: string;
  /** skin, fur, scales, feathers, gel, bark, chitin */
  cover: string;
  hair: { color: string; color2: string | null; length: number; style: string };
  eyes: { color: string; color2: string | null; shape: string };
  ears: string;
  horns: string;
  tail: string;
  wings: string;
  beard: string;
  freckles: boolean;
  /** Missing parts and prosthetics: region -> 'missing' or a material color. */
  changes: Partial<Record<Region | 'leftEye' | 'rightEye', 'missing' | string>>;
  garments: GarmentLayer[];
  held: { left: string | null; right: string | null; both: string | null };
  restraints: string[];
  condition: { wet: number; dirt: number; blood: Region[]; bleeding: boolean; bandages: Region[]; bruises: Region[] };
  emotion: Emotion;
}

interface ChibiPack {
  colors: Record<string, string>;
  tones: string[];
  garments: Record<string, { shape: string; color: string }>;
  slotFallback: Record<string, string>;
  held: Record<string, string>;
}

export const CHIBI = chibiJson as unknown as ChibiPack;

const LAYER_INDEX: Record<string, number> = { under: 0, base: 1, mid: 2, outer: 3, over: 4, restraint: 5 };

export function layerIndex(layer: string): number {
  return LAYER_INDEX[layer] ?? 2;
}

/** Find a color in free words ("dark green", "translucent blue", "silver-white"); longest name wins. */
export function colorFromWords(text: string, fallback: string): string {
  const t = text.toLowerCase();
  const direct = /#[0-9a-f]{6}/.exec(t);
  if (direct) return direct[0];
  let best: string | null = null;
  for (const name of Object.keys(CHIBI.colors)) if (t.includes(name) && (!best || name.length > best.length)) best = name;
  if (!best) return fallback;
  let hex = CHIBI.colors[best]!;
  if (/\b(dark|deep)\b/.test(t) && !best.includes('dark')) hex = shadeHex(hex, -0.3);
  else if (/\b(light|pale|bright)\b/.test(t) && !best.includes('light')) hex = shadeHex(hex, 0.3);
  return hex;
}

/** All colors named in the words, in order (for two-toned hair or heterochromia). */
export function colorsFromWords(text: string): string[] {
  const t = text.toLowerCase();
  const found: { at: number; hex: string; len: number }[] = [];
  for (const [name, hex] of Object.entries(CHIBI.colors)) {
    const at = t.indexOf(name);
    if (at >= 0) found.push({ at, hex, len: name.length });
  }
  // Drop names inside longer names ("blue" inside "ice blue").
  const kept = found.filter((f) => !found.some((g) => g !== f && g.len > f.len && g.at <= f.at && g.at + g.len >= f.at + f.len));
  return kept.sort((a, b) => a.at - b.at).map((f) => f.hex);
}

export function shadeHex(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s: number) => {
    const v = (n >> s) & 255;
    const out = amt >= 0 ? v + (255 - v) * amt : v * (1 + amt);
    return Math.max(0, Math.min(255, Math.round(out)));
  };
  return `#${((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)}`;
}

/** Skin tone slider (0..100) to a color. */
export function toneColor(tone: number): string {
  const t = CHIBI.tones;
  return t[Math.min(t.length - 1, Math.max(0, Math.floor((tone / 100) * t.length)))]!;
}

/** The painted look of a garment from its item template, name and slots. */
export function garmentLook(template: string, name: string, slots: readonly string[]): { shape: string; color: string } {
  const known = CHIBI.garments[template];
  const byName = Object.entries(CHIBI.garments).find(([id]) => name.toLowerCase().includes(id.replace(/-/g, ' ')))?.[1];
  const base = known ?? byName ?? { shape: CHIBI.slotFallback[slots.find((s) => CHIBI.slotFallback[s]) ?? 'torso'] ?? 'tunic', color: '#6a5a4a' };
  // A color word in the item's name wins ("red wool cloak").
  return { shape: base.shape, color: colorFromWords(name, base.color) };
}

/** Which body region a wound's part names ("left forearm" -> leftArm). */
export function regionOf(part: string): Region {
  const p = part.toLowerCase();
  const side: Side = p.includes('left') ? 'left' : 'right';
  if (/head|face|scalp|neck|\bears?\b|\beyes?\b|cheek|jaw|nose|mouth|\blips?\b|brow|throat/.test(p)) return 'head';
  if (/arm|hand|shoulder|wrist|elbow|finger|palm|knuckle/.test(p)) return side === 'left' ? 'leftArm' : 'rightArm';
  if (/leg|thigh|knee|foot|feet|ankle|shin|calf|toe|hip/.test(p)) return side === 'left' ? 'leftLeg' : 'rightLeg';
  return 'torso';
}

/** A mood word from the story ("nervous", "grinning") to one of the painted faces. */
export function emotionFromWord(word: string): Emotion {
  const w = word.toLowerCase();
  const table: [RegExp, Emotion][] = [
    [/sleep|asleep|unconscious|dozing/, 'asleep'],
    [/happy|glad|joy|cheer|grin|smil|amused|content|pleased|merry|jolly|laugh|excit/, 'happy'],
    [/sad|grief|sorrow|gloom|tear|cry|melanchol|lonely|hurt feelings/, 'sad'],
    [/angr|furious|rage|annoy|irrit|hostile|cold|bitter/, 'angry'],
    [/afraid|fear|scared|terrif|nervous|anxious|panic|wary|worried/, 'afraid'],
    [/pain|hurt|wound|agony|injur/, 'hurt'],
    [/tired|weary|exhaust|sleepy|drowsy|drunk/, 'tired'],
    [/surpris|shock|startl|astonish|stunned/, 'surprised'],
    [/blush|fluster|embarrass|shy|aroused|flirt|bashful/, 'flustered'],
  ];
  for (const [re, e] of table) if (re.test(w)) return e;
  return 'neutral';
}

export function rigOf(lower: string): Rig {
  const l = lower.toLowerCase().trim();
  if ((RIGS as readonly string[]).includes(l)) return l as Rig;
  // Free words from the story or a mod ("a serpent's tail", "horse body") map to the nearest rig.
  if (/serpent|snake|naga/.test(l)) return 'lamia';
  if (/fish|mer|siren/.test(l)) return 'merfolk';
  if (/horse|equine|taur/.test(l)) return 'centaur';
  if (/spider|arach|drider/.test(l)) return 'arachne';
  if (/tentacle|scylla|octo/.test(l)) return 'tentacles';
  if (/slime|gel|ooze/.test(l)) return 'slime';
  return 'humanoid';
}

/* ---------- a person in a place file, written in the creator's words ---------- */

export const actorLookSchema = z.object({
  sex: z.enum(['female', 'male', 'other']).default('other'),
  /** Skin tone 0..100 (pale .. ebony), or a color in `skinColor`. */
  tone: z.number().min(0).max(100).default(30),
  skinColor: z.string().default(''),
  cover: z.string().default('skin'),
  hair: z.string().default('brown'),
  hairLength: z.number().min(0).max(100).default(35),
  hairStyle: z.string().default('loose'),
  eyes: z.string().default('brown'),
  ears: z.string().default('round'),
  horns: z.string().default(''),
  tail: z.string().default(''),
  wings: z.string().default(''),
  lower: z.string().default('humanoid'),
  features: z.array(z.string()).default([]),
  /** 0..100 like the creator's sliders. */
  muscle: z.number().min(0).max(100).default(50),
  fat: z.number().min(0).max(100).default(40),
  shoulders: z.number().min(0).max(100).default(50),
  hips: z.number().min(0).max(100).default(50),
  bust: z.number().min(0).max(100).default(50),
  /** Item templates (or names) they wear and hold. */
  wears: z.array(z.string()).default([]),
  holds: z.array(z.string()).default([]),
  mood: z.string().default(''),
});
export type ActorLook = z.infer<typeof actorLookSchema>;

export interface LookWords {
  sex: 'female' | 'male' | 'other';
  heightM: number;
  tone: number;
  skinColor: string;
  cover: string;
  hair: { color: string; length: number; style: string };
  eyes: { color: string; shape: string };
  ears: string;
  horns: string;
  tail: string;
  wings: string;
  lower: string;
  features: string[];
  muscle: number;
  fat: number;
  shape: { bust: number; hips: number; shoulders: number };
  changes: { part: string; kind: 'missing' | 'prosthetic'; material: string }[];
}

/** The body part of a spec from the creator's words (shared by the player and place people). */
export function bodyFromWords(w: LookWords): Omit<ChibiSpec, 'garments' | 'held' | 'restraints' | 'condition' | 'emotion'> {
  const hairColors = colorsFromWords(w.hair.color);
  const eyeColors = colorsFromWords(w.eyes.color);
  const beard = w.features.find((f) => /beard|stubble|moustache/.test(f)) ?? '';
  const changes: ChibiSpec['changes'] = {};
  for (const c of w.changes) {
    const p = c.part.toLowerCase();
    const key = /eye/.test(p) ? (p.includes('left') ? 'leftEye' : 'rightEye') : regionOf(p);
    if (key === 'torso' || key === 'head') continue;
    changes[key] = c.kind === 'missing' ? 'missing' : colorFromWords(c.material, '#8a7a6a');
  }
  const female = w.sex === 'female';
  return {
    heightM: w.heightM,
    sex: w.sex,
    rig: rigOf(w.lower),
    shoulders: (w.shape.shoulders / 100) * 0.6 + (female ? 0.15 : 0.3) + (w.muscle - 50) / 400,
    hips: (w.shape.hips / 100) * 0.6 + (female ? 0.3 : 0.15),
    bust: female ? w.shape.bust / 100 : 0,
    bulk: Math.max(0, Math.min(1, w.fat / 100)),
    muscle: w.muscle / 100,
    skin: w.skinColor ? colorFromWords(w.skinColor, toneColor(w.tone)) : toneColor(w.tone),
    cover: w.cover || 'skin',
    hair: { color: hairColors[0] ?? colorFromWords(w.hair.color, '#5a3a22'), color2: hairColors[1] ?? null, length: w.hair.length, style: w.hair.style },
    eyes: { color: eyeColors[0] ?? '#5a3a22', color2: eyeColors[1] ?? null, shape: w.eyes.shape },
    ears: w.ears,
    horns: w.horns,
    tail: w.tail,
    wings: w.wings,
    beard,
    freckles: w.features.some((f) => /freckle/.test(f)),
    changes,
  };
}

/** A person from a place file. Their items come from the item pack by template id or name. */
export function specFromActorLook(look: ActorLook, heightM: number, items: Record<string, { name: string; kind: string; garment?: { slots: string[]; layer: string }; restraint?: { kind: string } }>): ChibiSpec {
  const body = bodyFromWords({
    sex: look.sex,
    heightM,
    tone: look.tone,
    skinColor: look.skinColor,
    cover: look.cover,
    hair: { color: look.hair, length: look.hairLength, style: look.hairStyle },
    eyes: { color: look.eyes, shape: 'almond' },
    ears: look.ears,
    horns: look.horns,
    tail: look.tail,
    wings: look.wings,
    lower: look.lower,
    features: look.features,
    muscle: look.muscle,
    fat: look.fat,
    shape: { bust: look.bust, hips: look.hips, shoulders: look.shoulders },
    changes: [],
  });
  const garments: GarmentLayer[] = [];
  const restraints: string[] = [];
  for (const w of look.wears) {
    const [id, ...colorWords] = w.split(':');
    const tpl = items[id!];
    if (tpl?.restraint) {
      restraints.push(tpl.restraint.kind);
      continue;
    }
    const g = garmentLook(id!, colorWords.join(' ') ? `${colorWords.join(' ')} ${tpl?.name ?? id}` : (tpl?.name ?? id!), tpl?.garment?.slots ?? []);
    garments.push({ ...g, layer: layerIndex(tpl?.garment?.layer ?? (g.shape === 'apron' ? 'over' : 'mid')), wet: false, bloody: false, torn: false });
  }
  const held: ChibiSpec['held'] = { left: null, right: null, both: null };
  for (const h of look.holds) {
    const shape = CHIBI.held[h] ?? h;
    if (!held.right) held.right = shape;
    else held.left = shape;
  }
  return { ...body, garments, held, restraints, condition: { wet: 0, dirt: 0, blood: [], bleeding: false, bandages: [], bruises: [] }, emotion: emotionFromWord(look.mood) };
}

/** Stable key of a spec, to know when it must be painted again. */
export function specKey(s: ChibiSpec): string {
  return JSON.stringify(s);
}
