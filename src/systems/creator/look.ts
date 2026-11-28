import type { World } from '../../core/world';
import type { Race } from '../body/packs';
import { raceById } from '../body/packs';
import { activeConditions, article, formatLength, formatMass } from '../body/profile';
import type { Body } from '../body/schema';
import { LOOKS } from './packs';
import type { Draft, Look } from './schema';

/**
 * The look builder: sliders and picks that turn into WORDS (so the narrator knows the look too), and the words
 * build the image prompt. Only distinctive traits make it into words: an average human of average height has
 * no height word and round ears are never mentioned.
 */

// ---------------------------------------------------------------------------------------------------------
// Body numbers from the sliders

export function raceAverage(race: Race, sex: Body['sex']): { heightCm: number; massKg: number } {
  if (sex === 'other') return { heightCm: (race.heightCm.female + race.heightCm.male) / 2, massKg: (race.massKg.female + race.massKg.male) / 2 };
  return { heightCm: race.heightCm[sex], massKg: race.massKg[sex] };
}

/** Body fat factor on mass: 40 is average. */
function fatFactor(fat: number): number {
  return 1 + ((fat - 40) / 100) * 0.9;
}

function muscleFactor(muscle: number): number {
  return 1 + ((muscle - 50) / 100) * 0.3;
}

/** Mass from height (a little under the cube: real bodies are not scaled copies), fat and muscle. */
export function massFor(draft: Pick<Draft, 'race' | 'sex' | 'heightCm' | 'fat' | 'muscle'>): number {
  const avg = raceAverage(raceById(draft.race), draft.sex);
  const r = draft.heightCm / avg.heightCm;
  return Math.max(0.001, avg.massKg * r ** 2.7 * fatFactor(draft.fat) * muscleFactor(draft.muscle));
}

export function buildFor(muscle: number, fat: number): Body['build'] {
  if (fat >= 70) return 'heavy';
  if (fat < 20) return muscle >= 55 ? 'lean' : 'slight';
  if (muscle >= 68) return 'sturdy';
  if (fat < 32) return 'lean';
  return 'average';
}

/** Age in human years: how old the body is for its kind (an elf of 140 is a young adult). */
export function humanAge(race: Race, ageYears: number): number {
  if (race.lifespan <= 0) return 30;
  return (ageYears * 75) / race.lifespan;
}

/** The youngest age that counts as an adult for a race (18 in human terms). */
export function adultAge(race: Race): number {
  return race.lifespan <= 0 ? 18 : Math.ceil((18 * race.lifespan) / 75);
}

/** The oldest sensible age: the race's lifespan plus a bit (ageless races: a thousand years). */
export function maxAge(race: Race): number {
  return race.lifespan <= 0 ? 1000 : Math.round(race.lifespan * 1.3);
}

// ---------------------------------------------------------------------------------------------------------
// Slider bands to words

function band<T>(value: number, cuts: number[], words: T[]): T {
  for (let i = 0; i < cuts.length; i++) if (value < cuts[i]!) return words[i]!;
  return words[words.length - 1]!;
}

export function heightWord(ratio: number): string {
  return band(ratio, [0.3, 0.86, 0.94, 1.06, 1.14, 3], ['tiny', 'very short', 'short', '', 'tall', 'very tall', 'gigantic']);
}

export function muscleWord(m: number): string {
  return band(m, [15, 35, 62, 76, 90], ['soft', 'slender', '', 'athletic', 'muscular', 'brawny']);
}

export function fatWord(f: number, sex: Body['sex']): string {
  return band(f, [12, 28, 55, 72, 88], ['gaunt', 'lean', '', sex === 'female' ? 'curvy' : 'stocky', sex === 'female' ? 'plump' : 'heavyset', 'fat']);
}

export function bustWord(b: number): string {
  return band(b, [15, 35, 65, 85], ['flat-chested', 'small breasts', '', 'large breasts', 'huge breasts']);
}

export function hipsWord(h: number): string {
  return band(h, [25, 75], ['narrow hips', '', 'wide hips']);
}

export function shouldersWord(s: number): string {
  return band(s, [25, 75], ['narrow shoulders', '', 'broad shoulders']);
}

export function hairLengthWord(l: number): string {
  return band(l, [4, 12, 30, 50, 72, 90], ['bald', 'buzzed hair', 'short hair', 'medium hair', 'shoulder-length hair', 'long hair', 'very long hair']);
}

export function apparentAgeWord(a: number): string {
  return band(a, [25, 35, 50, 65], ['young adult', '', 'mature', 'older', 'elderly']);
}

export function toneWord(t: number): string {
  const tones = LOOKS.options.tones;
  return tones[Math.min(tones.length - 1, Math.floor((t / 100) * tones.length))]!;
}

export function courageWord(c: number, words: readonly string[]): string {
  return band(c, [15, 38, 62, 85], words as string[]);
}

// ---------------------------------------------------------------------------------------------------------
// Defaults and presets

const MID: Look['shape'] = { bust: 50, hips: 50, shoulders: 50 };

export function emptyLook(): Look {
  return {
    skin: { cover: 'skin', tone: 30, color: '' },
    hair: { color: 'brown', length: 45, style: 'loose', texture: 'straight' },
    eyes: { color: 'brown', shape: 'almond' },
    face: { shape: 'oval', features: [] },
    ears: 'round',
    horns: '',
    tail: '',
    wings: '',
    lower: 'humanoid',
    shape: { ...MID },
    apparentAge: 26,
    changes: [],
    marks: [],
    scent: '',
    voice: '',
    clothing: 'travelling clothes',
    details: [],
    format: 'tags',
    styles: ['anime'],
  };
}

/** Apply a race preset: the body race, its average size, and its look (ears, horns, tail, colors). */
export function applyPreset(draft: Draft, presetId: string): Draft {
  const p = LOOKS.presets[presetId];
  if (!p) return draft;
  const race = raceById(p.race);
  const d: Draft = structuredClone(draft);
  d.preset = presetId;
  d.race = p.race;
  d.heightCm = Math.round(raceAverage(race, d.sex).heightCm);
  d.ageYears = Math.max(adultAge(race), Math.min(maxAge(race), Math.round((26 * Math.max(1, race.lifespan || 75)) / 75)));
  d.muscle = p.muscle ?? 50;
  d.fat = p.fat ?? 40;
  const base = emptyLook();
  const look = d.look;
  look.ears = p.ears ?? base.ears;
  look.horns = p.horns ?? '';
  look.tail = p.tail ?? '';
  look.wings = p.wings ?? '';
  look.lower = p.lower ?? 'humanoid';
  look.skin = { cover: p.cover ?? 'skin', tone: p.tone ?? look.skin.tone, color: p.skinColor ?? '' };
  if (p.hair) look.hair = { ...look.hair, color: p.hair, length: p.hair === 'none' ? 0 : look.hair.length };
  if (p.texture) look.hair.texture = p.texture;
  if (p.eyes) look.eyes.color = p.eyes;
  if (p.eyeShape) look.eyes.shape = p.eyeShape;
  look.shape.shoulders = p.shoulders ?? 50;
  const feats = [...(p.features?.any ?? []), ...((d.sex === 'male' ? p.features?.male : d.sex === 'female' ? p.features?.female : []) ?? [])];
  look.face.features = [...new Set(feats)];
  return d;
}

// ---------------------------------------------------------------------------------------------------------
// Words

export interface LookWord {
  /** What the narrator reads ("long wavy auburn hair"). */
  word: string;
  /** Image prompt tags for it. */
  tags: string[];
  /** Which part of the look it is (for grouping and for the chibi layers). */
  part: 'kind' | 'body' | 'skin' | 'hair' | 'eyes' | 'face' | 'features' | 'parts' | 'changes' | 'marks' | 'other';
}

function sexWord(sex: Body['sex'], age: number): string {
  if (sex === 'female') return age >= 65 ? 'old woman' : 'woman';
  if (sex === 'male') return age >= 65 ? 'old man' : 'man';
  return 'person';
}

const SEX_TAGS: Record<Body['sex'], string> = { female: '1girl', male: '1boy', other: '1other' };

/** Turn gendered preset tags around for the body's sex ("dragon girl" -> "dragon boy"). */
function sexTag(tag: string, sex: Body['sex']): string {
  if (sex !== 'male') return tag;
  const swaps: Record<string, string> = { giantess: 'giant', succubus: 'incubus', mermaid: 'merman', minigirl: 'miniboy' };
  return swaps[tag] ?? tag.replace(/ girl$/, ' boy');
}

/** The look in words, distinctive traits only, in a stable order (kind, body, skin, hair, eyes, face, parts). */
export function lookWords(draft: Draft): LookWord[] {
  const out: LookWord[] = [];
  const add = (part: LookWord['part'], word: string, tags: string[] = [word]) => {
    if (word.trim()) out.push({ part, word: word.trim(), tags: tags.filter(Boolean) });
  };
  const race = raceById(draft.race);
  const preset = LOOKS.presets[draft.preset];
  const kind = preset?.name ?? race.name;
  const l = draft.look;
  add('kind', `${kind} ${sexWord(draft.sex, l.apparentAge)}`, [SEX_TAGS[draft.sex], ...(preset?.tags ?? [race.name]).map((t) => sexTag(t, draft.sex))]);
  const age = apparentAgeWord(l.apparentAge);
  if (age) add('body', age, [age === 'young adult' ? 'young adult' : age === 'mature' ? 'mature' : age === 'older' ? 'middle-aged' : 'old']);
  const avg = raceAverage(race, draft.sex);
  const h = heightWord(draft.heightCm / avg.heightCm);
  if (h) add('body', h === 'tiny' || h === 'gigantic' ? `${h} (${formatLength(draft.heightCm)})` : h, [h === 'very short' || h === 'short' ? 'short' : h === 'tiny' ? 'minigirl' : h]);
  const m = muscleWord(draft.muscle);
  if (m) add('body', m, [m === 'athletic' ? 'toned' : m]);
  const f = fatWord(draft.fat, draft.sex);
  if (f) add('body', f, [f === 'gaunt' ? 'skinny' : f]);
  if (draft.sex !== 'male') {
    const b = bustWord(l.shape.bust);
    if (b) add('body', b);
  }
  const hips = hipsWord(l.shape.hips);
  if (hips) add('body', hips);
  const sh = shouldersWord(l.shape.shoulders);
  if (sh) add('body', sh);

  // Skin or its cover.
  const cover = l.skin.cover || 'skin';
  const color = l.skin.color.trim() || (cover === 'skin' ? toneWord(l.skin.tone) : '');
  if (cover === 'skin') {
    const common = race.name === 'human' && !l.skin.color && ['light', 'fair', 'light olive'].includes(color);
    if (!common && color) add('skin', `${color} skin`, [`${color} skin`]);
  } else {
    const coverWord = cover === 'gel' ? 'gel body' : cover === 'bark' ? 'bark-like skin' : cover;
    add('skin', color ? `${color} ${coverWord}` : coverWord, [color ? `${color} ${cover}` : cover, cover === 'gel' ? 'slime body' : '']);
  }

  // Hair.
  const len = hairLengthWord(l.hair.length);
  if (l.hair.color === 'none' || len === 'bald') {
    if (cover === 'skin' || cover === 'fur') add('hair', 'bald', ['bald']);
  } else {
    const style = l.hair.style && l.hair.style !== 'loose' ? l.hair.style : '';
    const texture = l.hair.texture && l.hair.texture !== 'straight' ? l.hair.texture : '';
    const words = [len.replace(' hair', ''), texture, l.hair.color].filter(Boolean).join(' ');
    add('hair', `${words} hair${style ? ` in a ${style}` : ''}`, [len, texture ? `${texture} hair` : '', `${l.hair.color} hair`, style]);
  }

  // Eyes and face.
  if (l.eyes.color) {
    const shape = l.eyes.shape && l.eyes.shape !== 'almond' ? `${l.eyes.shape} ` : '';
    add('eyes', `${shape}${l.eyes.color} eyes`, [`${l.eyes.color} eyes`, l.eyes.shape === 'slit-pupiled' ? 'slit pupils' : '']);
  }
  if (l.face.shape && l.face.shape !== 'oval') add('face', `a ${l.face.shape} face`, [`${l.face.shape} face`]);
  for (const x of l.face.features) add('features', x);

  // Race parts.
  const EARS: Record<string, [string, string]> = { pointed: ['pointed ears', 'pointy ears'], 'long-pointed': ['long pointed ears', 'long pointy ears'], fins: ['fin-like ears', 'head fins'] };
  if (l.ears && !['round', 'none'].includes(l.ears)) {
    const [word, tag] = EARS[l.ears] ?? [l.ears, l.ears];
    add('parts', word, [tag]);
  }
  if (l.horns) add('parts', l.horns, [l.horns, 'horns']);
  if (l.tail) add('parts', l.tail);
  if (l.wings) add('parts', l.wings);
  const LOWER: Record<string, [string, string[]]> = {
    lamia: ['a long serpent tail instead of legs', ['lamia', 'snake tail', 'no legs']],
    centaur: ['the body of a horse below the waist', ['centaur', 'horse body', 'taur']],
    arachne: ['the body of a giant spider below the waist', ['arachne', 'spider body', 'drider']],
    merfolk: ['a fish tail instead of legs', ['mermaid', 'fish tail', 'head fins']],
    slime: ['a flowing gel body below the waist', ['slime', 'liquid lower body']],
    tentacles: ['tentacles instead of legs', ['scylla', 'tentacles', 'no legs']],
  };
  const lower = LOWER[l.lower];
  if (lower) add('parts', lower[0], lower[1].map((t) => sexTag(t, draft.sex)));

  // Changes and marks.
  for (const c of l.changes) {
    if (c.kind === 'missing') add('changes', `missing ${c.part}`, [c.part.includes('eye') ? 'one eye closed' : `missing ${c.part}`, c.part.includes('arm') || c.part.includes('hand') ? 'amputee' : '']);
    else add('changes', `a ${c.material || 'wooden'} ${c.part}`, [c.part.includes('eye') ? (c.material.includes('patch') ? 'eyepatch' : 'artificial eye') : `prosthetic ${c.part.replace(/^(left|right) /, '')}`]);
  }
  for (const m of l.marks) add('marks', m, [m.includes('tattoo') ? 'tattoo' : m.includes('scar') ? 'scar' : m.includes('brand') ? 'brand' : m.includes('pierc') ? 'piercing' : m]);
  for (const x of l.details) add('other', x);
  return out;
}

/** Marks and changes that came from engine events after the look was locked (scars, stumps, curses). */
export function eventWords(world: Readonly<World>): LookWord[] {
  const out: LookWord[] = [];
  const draft = world.character.draft;
  const known = new Set(draft ? [...draft.look.marks, ...draft.look.details] : []);
  for (const m of world.body.marks) if (!known.has(m)) out.push({ part: 'marks', word: m, tags: [m.includes('scar') ? 'scar' : m.includes('stump') ? 'amputee' : m] });
  for (const c of activeConditions(world.body, world.clock.seconds)) {
    if (!c.known) continue;
    if (c.effects.race && c.effects.race !== world.body.race) out.push({ part: 'kind', word: `now ${article(c.effects.race)} ${c.effects.race} (${c.name})`, tags: [c.effects.race] });
    if (c.effects.heightCm) out.push({ part: 'body', word: `${formatLength(c.effects.heightCm)} tall (${c.name})`, tags: [c.effects.heightCm < 40 ? 'minigirl' : c.effects.heightCm > 300 ? 'giant' : ''] });
    for (const part of c.effects.lostParts ?? []) out.push({ part: 'changes', word: `missing ${part}`, tags: [`missing ${part}`] });
  }
  return out;
}

/** The look the world uses now: the locked look plus everything engine events changed since. */
export function currentLookWords(world: Readonly<World>): LookWord[] {
  const draft = world.character.draft;
  return [...(draft ? lookWords(draft) : []), ...eventWords(world)];
}

function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** The look as one or two sentences for the narrator, the lorebook and the Self sheet. */
export function appearanceText(draft: Draft, extra: LookWord[] = []): string {
  const words = [...lookWords(draft), ...extra];
  const kind = words.find((w) => w.part === 'kind')!.word;
  const body = words.filter((w) => w.part === 'body').map((w) => w.word);
  const rest = words.filter((w) => !['kind', 'body', 'marks', 'other', 'changes'].includes(w.part)).map((w) => w.word);
  const marks = words.filter((w) => w.part === 'marks' || w.part === 'changes').map((w) => w.word);
  const other = words.filter((w) => w.part === 'other').map((w) => w.word);
  const name = draft.name.trim() || 'They';
  const lead = `${[...body].join(', ')}${body.length ? ' ' : ''}${kind}`;
  const parts = [`${name} is ${article(lead)} ${lead}${rest.length ? ` with ${joinWords(rest)}` : ''}.`];
  if (marks.length) parts.push(`Marks: ${joinWords(marks)}.`);
  if (other.length) parts.push(`${joinWords(other)[0]!.toUpperCase()}${joinWords(other).slice(1)}.`);
  const l = draft.look;
  if (l.voice) parts.push(`Voice: ${l.voice}.`);
  if (l.scent && l.scent !== 'nothing in particular') parts.push(`Smells of ${l.scent}.`);
  return parts.join(' ');
}

// ---------------------------------------------------------------------------------------------------------
// Image prompts

export type ImageKind = 'portrait' | 'emotion' | 'apose' | 'full';

export interface ImagePrompt {
  prompt: string;
  negative: string;
  /** The look part only (what stays the same in every image of this character). */
  look: string;
  width: number;
  height: number;
}

export const NEGATIVE = 'lowres, bad anatomy, bad hands, extra fingers, missing fingers, blurry, watermark, text, signature, child, loli, shota';

/** Framing for each kind of image. The A-pose suffix stays separate from the look. */
export const FRAMING: Record<ImageKind, { tags: string; natural: string; width: number; height: number }> = {
  portrait: { tags: 'portrait, upper body, looking at viewer, simple background', natural: 'A portrait from the chest up, looking at the viewer, simple background.', width: 768, height: 768 },
  emotion: { tags: 'portrait, face focus, looking at viewer, simple background', natural: 'A close portrait of the face, looking at the viewer, simple background.', width: 512, height: 512 },
  apose: { tags: 'full body, standing, a-pose, arms slightly away from body, front view, plain white background, no shadow', natural: 'Full body, standing straight in an A-pose with the arms slightly away from the body, seen from the front, on a plain white background.', width: 512, height: 1024 },
  full: { tags: 'full body, standing', natural: 'Full body, standing.', width: 640, height: 960 },
};

function dedupe(tags: string[]): string[] {
  const out: string[] = [];
  for (const t of tags.map((x) => x.trim()).filter(Boolean)) if (!out.includes(t)) out.push(t);
  return out;
}

/** The locked look as an image prompt (tags or a natural sentence), plus clothing, the framing and the styles. */
export function lookPrompt(draft: Draft, kind: ImageKind, options: { emotion?: string; outfit?: string; extra?: LookWord[] } = {}): ImagePrompt {
  const words = [...lookWords(draft), ...(options.extra ?? [])];
  const l = draft.look;
  const styles = l.styles.filter(Boolean);
  const outfit = kind === 'apose' ? 'simple plain underclothes' : (options.outfit ?? l.clothing);
  const frame = FRAMING[kind];
  const emotion = options.emotion ? options.emotion.trim() : '';
  let look: string;
  let prompt: string;
  if (l.format === 'tags') {
    look = dedupe(['adult', ...words.flatMap((w) => w.tags)]).join(', ');
    prompt = dedupe([...styles.map((s) => `${s} style`), look, outfit, emotion ? `${emotion} expression` : '', frame.tags]).join(', ');
  } else {
    const kindWord = words.find((w) => w.part === 'kind')!.word;
    const rest = words.filter((w) => w.part !== 'kind').map((w) => w.word);
    look = `An adult ${kindWord}${rest.length ? ` with ${joinWords(rest)}` : ''}.`;
    prompt = [styles.length ? `${joinWords(styles)} style.` : '', look, outfit ? `Wearing ${outfit}.` : '', emotion ? `Expression: ${emotion}.` : '', frame.natural].filter(Boolean).join(' ');
  }
  return { prompt, negative: NEGATIVE, look, width: frame.width, height: frame.height };
}

/** Real units of the body for the creator's body step ("172 cm, 61 kg"). */
export function bodyNumbers(draft: Draft): string {
  return `${formatLength(draft.heightCm)}, ${formatMass(massFor(draft))}`;
}

/** A stable hash of the look words, so the image studio can tell when a portrait no longer matches. */
export function lookHash(words: readonly LookWord[]): string {
  let h = 0x811c9dc5;
  const text = words.map((w) => w.word).join('|');
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}
