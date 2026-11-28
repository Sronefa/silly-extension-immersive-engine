import { z } from 'zod';

/**
 * The map agent's plan of a building: structured data the model writes (rooms, what they are for, who uses
 * them, what they store, secrets), which procedural code (build.ts) turns into tiles, walls, doors and props.
 * Everything is lenient: a model that writes "huge" or "Kitchen (busy)" still gives a usable plan.
 */

export const PURPOSES = [
  'common room',
  'kitchen',
  'storeroom',
  'bedroom',
  'guest room',
  'dormitory',
  'hall',
  'corridor',
  'dining room',
  'shop',
  'workshop',
  'forge',
  'office',
  'study',
  'chapel',
  'bath',
  'armory',
  'vault',
  'cellar',
  'other',
] as const;
export type Purpose = (typeof PURPOSES)[number];

/** Words that point at a purpose (checked in order, so "guest" wins over "room"). */
const PURPOSE_WORDS: [RegExp, Purpose][] = [
  [/guest|lodg|rent/, 'guest room'],
  [/dorm|bunk|barrack/, 'dormitory'],
  [/bed|sleep|chamber|quarters/, 'bedroom'],
  [/common|tap ?room|bar\b|tavern|saloon|parlou?r/, 'common room'],
  [/kitchen|cook|scullery|bakery|pantry/, 'kitchen'],
  [/stor|larder|supply|stock|wareh/, 'storeroom'],
  [/cellar|basement|crypt|undercroft/, 'cellar'],
  [/corridor|passage|gallery|landing/, 'corridor'],
  [/hall|entr|foyer|vestibule|lobby/, 'hall'],
  [/dining|mess|feast/, 'dining room'],
  [/shop|store front|counter|market|trade/, 'shop'],
  [/forge|smith|anvil/, 'forge'],
  [/workshop|work room|studio|loom|carpent|mill/, 'workshop'],
  [/office|count|ledger|clerk/, 'office'],
  [/study|library|archive|scriptor/, 'study'],
  [/chapel|shrine|altar|temple|prayer/, 'chapel'],
  [/bath|wash/, 'bath'],
  [/armou?ry|weapon|guard ?room/, 'armory'],
  [/vault|treasur|strong ?room|safe/, 'vault'],
];

export function purposeOf(text: string): Purpose {
  const t = text.toLowerCase();
  if ((PURPOSES as readonly string[]).includes(t)) return t as Purpose;
  for (const [re, p] of PURPOSE_WORDS) if (re.test(t)) return p;
  return 'other';
}

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));
const Size = z.enum(['small', 'medium', 'large']).catch('medium');
const Light = z.enum(['dark', 'dim', 'bright']).catch('dim');

export const RoomPlanSchema = z.object({
  name: Str(60).describe('What people call the room ("the taproom", "Mira\'s bedroom"). Use the exact name of a room the story already knows.'),
  purpose: Str(40).describe(`What it is for: ${PURPOSES.filter((p) => p !== 'other').join(', ')}`),
  size: Size.default('medium').describe('small, medium or large'),
  light: Light.default('dim').describe('dark, dim or bright'),
  users: Str(120).default('').describe('Who uses it'),
  storage: Str(160).default('').describe('What is kept there'),
});
export type RoomPlan = z.infer<typeof RoomPlanSchema>;

export const SECRET_KINDS = ['hidden door', 'trapdoor', 'stash', 'peephole'] as const;

export const PlanSchema = z.object({
  kind: Str(40).default('house').describe('What the building is: inn, house, shop, smithy, temple, manor, warehouse...'),
  wealth: z.enum(['poor', 'modest', 'comfortable', 'rich']).catch('modest').default('modest'),
  style: z.enum(['timber', 'stone']).catch('timber').default('timber').describe('timber (timber frame and plaster) or stone'),
  storeys: z
    .array(z.object({ name: Str(40).default(''), rooms: z.array(RoomPlanSchema).min(1).max(8) }))
    .min(1)
    .max(3)
    .describe('Ground floor first, then the floors above (at most 3 in all)'),
  cellar: z.array(RoomPlanSchema).max(4).default([]).describe('Rooms under the ground floor, if any'),
  links: z.array(z.object({ a: Str(60), b: Str(60) })).max(16).default([]).describe('Rooms with a door between them, by name'),
  entrance: Str(60).nullable().default(null).describe('The room the street door opens into'),
  secrets: z
    .array(
      z.object({
        kind: z.enum(SECRET_KINDS).catch('stash'),
        room: Str(60).describe('The room it is in'),
        note: Str(200).default('').describe('What it is and why it is there, for the narrator'),
        holds: Str(160).default('').describe('What a stash holds'),
        difficulty: z.enum(['easy', 'normal', 'hard', 'extreme']).catch('normal').default('normal'),
      }),
    )
    .max(4)
    .default([])
    .describe('Secrets that fit the owner: hidden doors, trapdoors, stashes, peepholes'),
});
export type Plan = z.infer<typeof PlanSchema>;

/** Words in a place's name or description that tell what kind of building it is, and a plan for each. */
const SKETCHES: [RegExp, () => Plan][] = [
  [
    /inn|tavern|alehouse|pub|hostel|lodge/,
    () =>
      plan('inn', [
        [room('common room', 'common room', 'large', 'bright'), room('kitchen', 'kitchen', 'medium'), room('storeroom', 'storeroom', 'small', 'dark')],
        [room('landing', 'corridor', 'small'), room('guest room', 'guest room', 'small'), room('guest room', 'guest room', 'small'), room("innkeeper's room", 'bedroom', 'medium')],
      ], [room('cellar', 'cellar', 'medium', 'dark')]),
  ],
  [/smith|forge/, () => plan('smithy', [[room('forge', 'forge', 'large', 'bright'), room('storeroom', 'storeroom', 'small', 'dark'), room('bedroom', 'bedroom', 'small')]])],
  [/shop|store|merchant|apothecar|bakery|tailor/, () => plan('shop', [[room('shop', 'shop', 'medium', 'bright'), room('workshop', 'workshop', 'medium'), room('storeroom', 'storeroom', 'small', 'dark')], [room('bedroom', 'bedroom', 'medium'), room('study', 'study', 'small')]])],
  [/temple|chapel|shrine|church|abbey/, () => plan('temple', [[room('nave', 'chapel', 'large', 'dim'), room('vestry', 'storeroom', 'small'), room("priest's room", 'bedroom', 'small')]], [], 'stone')],
  [/manor|hall|keep|castle|estate|villa/, () => plan('manor', [[room('entrance hall', 'hall', 'medium', 'bright'), room('dining room', 'dining room', 'large'), room('kitchen', 'kitchen', 'medium'), room('study', 'study', 'small')], [room('gallery', 'corridor', 'small'), room("master's bedroom", 'bedroom', 'large'), room('bedroom', 'bedroom', 'medium'), room('bath', 'bath', 'small')]], [room('wine cellar', 'cellar', 'medium', 'dark')], 'stone', 'rich')],
  [/barrack|guard|garrison|watch ?house/, () => plan('barracks', [[room('guard room', 'armory', 'medium'), room('dormitory', 'dormitory', 'large'), room('mess', 'dining room', 'medium')]], [], 'stone')],
  [/warehouse|granary|barn|depot/, () => plan('warehouse', [[room('warehouse floor', 'storeroom', 'large', 'dark'), room('office', 'office', 'small')]])],
];

function room(name: string, purpose: Purpose, size: RoomPlan['size'] = 'medium', light: RoomPlan['light'] = 'dim'): RoomPlan {
  return { name, purpose, size, light, users: '', storage: '' };
}

function plan(kind: string, storeys: RoomPlan[][], cellar: RoomPlan[] = [], style: Plan['style'] = 'timber', wealth: Plan['wealth'] = 'modest'): Plan {
  return { kind, wealth, style, storeys: storeys.map((rooms, i) => ({ name: i === 0 ? 'Ground floor' : 'Upper floor', rooms })), cellar, links: [], entrance: storeys[0]![0]!.name, secrets: [] };
}

/**
 * A quick plan from what is already known (name, description, known rooms), so the game never waits for
 * the model: it shows this at once, and the model's own plan replaces it while the place is still unseen.
 */
export function sketchPlan(text: string, knownRooms: string[] = []): Plan {
  const t = text.toLowerCase();
  const found = SKETCHES.find(([re]) => re.test(t));
  const out = found ? found[1]() : plan('house', [[room('main room', 'common room', 'medium', 'dim'), room('kitchen', 'kitchen', 'small'), room('bedroom', 'bedroom', 'small')]]);
  // Rooms the story already named replace sketch rooms of the same purpose, or join the ground floor.
  for (const name of knownRooms) {
    const purpose = purposeOf(name);
    const all = [...out.storeys.flatMap((s) => s.rooms), ...out.cellar];
    if (all.some((r) => r.name.toLowerCase() === name.toLowerCase())) continue;
    const same = all.find((r) => purposeOf(r.purpose) === purpose && !knownRooms.includes(r.name));
    if (same) same.name = name;
    else if (purpose === 'cellar') out.cellar.push(room(name, 'cellar', 'medium', 'dark'));
    else if (out.storeys[0]!.rooms.length < 8) out.storeys[0]!.rooms.push(room(name, purpose));
  }
  out.entrance = out.storeys[0]!.rooms[0]!.name;
  return out;
}
