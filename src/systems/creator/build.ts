import type { Patch, PatchRegistry } from '../../core/patch';
import { applyPatches } from '../../core/patch';
import type { Place, PlaceKind, World } from '../../core/world';
import { PLACE_KINDS } from '../../core/world';
import { raceById, SKILLS } from '../body/packs';
import { lethalReserve, profile } from '../body/profile';
import type { AttributeId, Condition } from '../body/schema';
import { ATTRIBUTES } from '../body/schema';
import { itemId, makeItem } from '../inventory/make';
import { ITEM_TEMPLATES } from '../inventory/packs';
import { freeSpot, placementCheck } from '../inventory/rules';
import type { Item, ItemLocation, RestraintKind } from '../inventory/schema';
import { slug } from '../tracker/delta';
import { finalSkills, knobChoices, potentialAttributes, startHeight, startOf, trainedAttributes } from './draft';
import { appearanceText, buildFor, massFor } from './look';
import type { ConditionSeed, PersonSeed, PlaceSeed } from './packs';
import { LOOKS, OPTIONS, roleOf } from './packs';
import { magicInitPatches } from '../magic/engine';
import type { Draft } from './schema';

/**
 * Turn a finished draft into the patches that write the new world: the body (profile, attributes, skills, born
 * traits), the starting place, the people (relationships, owners, fellow captives) with bonds both ways, the
 * belongings (gear, restraints, coins), the start's conditions and needs, and the locked character itself.
 */

/** Names and descriptions the AI filled for the people a start creates (keyed by their index in `cast`). */
export interface CastFill {
  name: string;
  description: string;
  secret?: string;
  traits?: string[];
}

export interface CastSeat extends PersonSeed {
  /** Where they are at the start: with the player, or elsewhere. */
  present: boolean;
}

/** Everyone the start, the background and the trade-offs bring in, in order. */
export function castOf(draft: Draft): CastSeat[] {
  const start = startOf(draft);
  const seats: CastSeat[] = [];
  const presentRoles = new Set(['owner', 'captor', 'fellow', 'employer', 'superior', 'mentor', 'voice', 'stranger']);
  const push = (p: PersonSeed, present: boolean) => seats.push({ role: p.role, name: p.name ?? '', about: p.about ?? '', secret: p.secret ?? '', present });
  for (const p of start.people) push(p, presentRoles.has(p.role) && !['body-swap', 'werewolf-bite'].includes(start.id));
  for (const { option } of knobChoices(draft, start)) for (const p of option.people ?? []) push(p, p.role === 'fellow');
  for (const r of draft.background.relations) push({ role: r.role, name: r.name, about: r.about, secret: '' }, false);
  for (const id of draft.background.tradeoffs) for (const p of OPTIONS.tradeoffs.find((t) => t.id === id)?.people ?? []) push(p, false);
  const cls = OPTIONS.classes.find((c) => c.id === draft.background.class);
  for (const p of cls?.people ?? []) push(p, false);
  const fam = draft.esoteric.familiar?.trim();
  if (fam) push({ role: 'familiar', name: '', about: `${fam} familiar bound to the player`, secret: '' }, true);
  return seats.slice(0, 12);
}

const FALLBACK_NAMES = ['Aldis', 'Brenna', 'Corwin', 'Desma', 'Edric', 'Fenna', 'Garreth', 'Hild', 'Ilsa', 'Jorund', 'Kesra', 'Lothar'];

function kindOf(raw: string): PlaceKind {
  return (PLACE_KINDS as readonly string[]).includes(raw) ? (raw as PlaceKind) : 'other';
}

function conditionPatch(c: ConditionSeed, id?: string): Patch {
  return { type: 'body.condition.add', payload: { id, name: c.name, kind: c.kind, about: c.about, known: c.known, permanent: c.permanent || c.kind === 'trait', effects: c.effects } };
}

/** Items named "template:option" ("iron-cuffs:behind", "sword:the whispering blade"). */
function parseItemRef(ref: string): { tpl: string; option: string } {
  const [tpl, ...rest] = ref.split(':');
  return { tpl: tpl!, option: rest.join(':') };
}

export interface BuildResult {
  patches: Patch[];
  /** Plain-word notes on what the engine set (for the review step). */
  notes: string[];
  /** Ids of the people created, in cast order. */
  npcIds: string[];
  placeId: string | null;
}

/**
 * The patches for a new world from a draft. `world` is the fresh world they apply to (its clock and ids);
 * `cast` fills names for the people the start creates.
 */
export function buildCharacter(world: Readonly<World>, draft: Draft, cast: (CastFill | null)[] = [], registry?: PatchRegistry): BuildResult {
  const patches: Patch[] = [];
  const notes: string[] = [];
  const start = startOf(draft);
  const choices = knobChoices(draft, start);
  const race = raceById(draft.race);
  const name = draft.name.trim() || 'Nameless';

  // The locked character first, so the look words below can read it.
  patches.push({ type: 'character.set', payload: { draft: structuredClone(draft) } });

  // Body.
  const massKg = Math.round(massFor(draft) * 1000) / 1000;
  patches.push({ type: 'body.profile', payload: { race: draft.race, sex: draft.sex, ageYears: draft.ageYears, heightCm: draft.heightCm, massKg, build: buildFor(draft.muscle, draft.fat) } });
  const trained = trainedAttributes(draft);
  const potential = potentialAttributes(draft);
  for (const a of ATTRIBUTES) patches.push({ type: 'body.attribute', payload: { attribute: a, trained: trained[a], potential: potential[a] } });
  // Magic and faith (W6): the path, affinities, the pool, the first spells and the god.
  patches.push(...magicInitPatches(world, draft, trained.willpower));
  for (const [skill, tier] of Object.entries(finalSkills(draft))) {
    const xp = SKILLS.tiers[tier]?.xp ?? 0;
    patches.push({ type: 'body.skill.set', payload: { skill, xp: xp + 1 } });
  }

  // Born traits from the body step (eyesight, hearing, constitution) as permanent trait conditions.
  const x = OPTIONS.extras;
  const traitMult: Partial<Record<AttributeId, number>> = {};
  const traitNames: string[] = [];
  for (const [k, list] of [['eyesight', x.eyesight], ['hearing', x.hearing], ['constitution', x.constitution]] as const) {
    const pick = list.find((o) => o.id === draft.extras[k]);
    if (!pick?.attributes) continue;
    traitNames.push(pick.name.toLowerCase());
    for (const [a, m] of Object.entries(pick.attributes) as [AttributeId, number][]) traitMult[a] = (traitMult[a] ?? 1) * m;
  }
  const meta = draft.esoteric.metabolism;
  const needs = meta === 'fast' ? { food: 1.25 } : meta === 'slow' ? { food: 0.8 } : undefined;
  if (needs) traitNames.push(`${meta} metabolism`);
  if (traitNames.length > 0) {
    patches.push(conditionPatch({ name: 'Born this way', kind: 'trait', about: traitNames.join(', '), known: true, permanent: true, effects: { attributes: traitMult, ...(needs ? { needs } : {}) } }, 'c-born'));
  }
  for (const id of draft.background.tradeoffs) {
    const t = OPTIONS.tradeoffs.find((o) => o.id === id);
    if (t?.condition) patches.push(conditionPatch(t.condition));
  }

  // Marks: from the look, trade-offs, the start and its knobs.
  const marks = [...draft.look.marks];
  for (const id of draft.background.tradeoffs) {
    const m = OPTIONS.tradeoffs.find((o) => o.id === id)?.mark;
    if (m) marks.push(m);
  }
  if (start.mark) marks.push(start.mark);
  for (const { option } of choices) if (option.mark) marks.push(option.mark);
  for (const c of draft.look.changes) marks.push(c.kind === 'missing' ? `missing ${c.part}` : `a ${c.material || 'wooden'} ${c.part}`);
  if (marks.length > 0) patches.push({ type: 'body.marks.set', payload: { marks: [...new Set(marks)].slice(0, 30) } });
  const lost = draft.look.changes.filter((c) => c.kind === 'missing').map((c) => c.part);
  if (lost.length > 0) patches.push(conditionPatch({ name: 'Old loss', kind: 'injury', about: `lost long ago: ${lost.join(', ')}`, known: true, permanent: true, effects: { lostParts: lost } }, 'c-old-loss'));

  // The start's curse or condition, and the knobs' conditions.
  if (start.condition) {
    const progress = choices.find((c) => c.knob.id === 'progress')?.option.id;
    const about = [start.condition.about, progress === 'half' ? 'it is halfway along' : progress === 'late' ? 'it is far advanced' : ''].filter(Boolean).join('; ');
    patches.push(conditionPatch({ ...start.condition, about }, `c-start-${start.id}`));
  }
  for (const { option } of choices) if (option.condition) patches.push(conditionPatch(option.condition));
  const shrinkTo = startHeight(draft);
  if (shrinkTo < draft.heightCm) {
    patches.push(conditionPatch({ name: 'Shrunk', kind: 'curse', about: `shrunk to ${Math.round(shrinkTo)} cm before the story began`, known: true, permanent: false, effects: { heightCm: shrinkTo } }, 'c-shrunk'));
    notes.push(`Shrunk to ${Math.round(shrinkTo)} cm for this start.`);
  }

  // Places: region, settlement, and the exact spot.
  const places: Record<string, Place> = {};
  const placeId = (base: string) => {
    const root = `p-${slug(base)}`;
    let id = root;
    for (let i = 2; places[id] || world.places[id]; i++) id = `${root}-${i}`;
    return id;
  };
  const addPlace = (seed: PlaceSeed | (Omit<PlaceSeed, 'within'> & { within?: string | null }), parentId: string | null): string => {
    const id = placeId(seed.name);
    const p: Place = { id, name: seed.name, knownAs: '', nameKnown: true, kind: kindOf(seed.kind), parentId, description: seed.description ?? '', firstVisited: null };
    places[id] = p;
    patches.push({ type: 'place.upsert', payload: p });
    return id;
  };
  const knowsWhere = choices.find((c) => c.knob.id === 'knowledge')?.option.id;
  let parent: string | null = null;
  if (start.place.within) parent = addPlace({ name: start.place.within, kind: 'region', within: null, description: '' }, null);
  let here = addPlace(start.place, parent);
  if (start.spot) here = addPlace(start.spot, here);
  if (knowsWhere === 'nothing') {
    for (const p of Object.values(places)) patches.push({ type: 'place.update', payload: { id: p.id, changes: { nameKnown: false, knownAs: p.kind === 'region' ? 'an unknown land' : `an unknown ${p.kind === 'settlement' ? 'town' : 'place'}` } } });
  }
  patches.push({ type: 'player.move', payload: { placeId: here } });

  // Player identity and what they are doing.
  const appearance = appearanceText(draft);
  patches.push({ type: 'player.set', payload: { name, race: (LOOKS.presets[draft.preset]?.name ?? race.name).slice(0, 200), appearance: appearance.slice(0, 2000), activity: start.activity.slice(0, 200), knowsTime: draft.gear.items.includes('pocket-watch'), knowsDate: knowsWhere !== 'nothing' } });

  // People.
  const npcIds: string[] = [];
  const taken: Record<string, true> = {};
  const seats = castOf(draft);
  const now = world.clock.seconds;
  seats.forEach((seat, i) => {
    const fill = cast[i] ?? null;
    const nm = (fill?.name || seat.name || FALLBACK_NAMES[i % FALLBACK_NAMES.length]!).trim().slice(0, 80);
    let id = `n-${slug(nm)}`;
    for (let k = 2; taken[id] || world.npcs[id]; k++) id = `n-${slug(nm)}-${k}`;
    taken[id] = true;
    npcIds.push(id);
    const role = roleOf(seat.role);
    const description = (fill?.description || seat.about || role.name).slice(0, 2000);
    const secret = [seat.secret, fill?.secret].filter(Boolean).join('; ').slice(0, 2000);
    patches.push({
      type: 'npc.upsert',
      payload: { id, name: nm, knownAs: '', nameKnown: true, description: `${description}${description.toLowerCase().includes(role.name.toLowerCase()) ? '' : ` (${name}'s ${role.name.toLowerCase()})`}`.slice(0, 2000), placeId: seat.present ? here : null, status: 'alive', importance: 'background', firstSeen: now, lastSeen: now, secret },
    });
    patches.push({ type: 'npc.promote', payload: { id, importance: 'important' } });
    if (fill?.traits?.length) patches.push({ type: 'people.mind', payload: { npcId: id, traits: fill.traits.slice(0, 8).map((t) => t.slice(0, 40)) } });
    const bond = role.bond;
    // How the player feels about them, and (mostly mirrored) how they feel about the player.
    patches.push({ type: 'people.bond', payload: { from: 'player', to: id, changes: bond, why: `${role.name.toLowerCase()} from before the story`, cause: null, addLabels: [role.name.toLowerCase()] } });
    const back: Record<string, number> = { ...bond };
    if (seat.role === 'owner' || seat.role === 'captor') Object.assign(back, { fear: 0, respect: -10, trust: -10 });
    if (seat.role === 'enemy' || seat.role === 'rival') Object.assign(back, { fear: 0 });
    patches.push({ type: 'people.bond', payload: { from: id, to: 'player', changes: back, why: `knows ${name} as their ${seat.role}`, cause: null, addLabels: [seat.role] } });
    patches.push({ type: 'people.remember', payload: { npcId: id, placeId: seat.present ? here : null, who: ['player'], about: 'player', text: `${name} is my ${seat.role === 'owner' ? 'property' : seat.role === 'captor' ? 'captive' : `${OPPOSITE[seat.role] ?? 'acquaintance'}`}.`.slice(0, 400), emotion: '', importance: 7, source: 'saw', confidence: 1, core: true } });
  });
  const present = seats.flatMap((s, i) => (s.present ? [npcIds[i]!] : []));
  patches.push({ type: 'scene.present', payload: { ids: present } });
  patches.push({ type: 'scene.set', payload: { tension: [5, 25, 55, 75][start.danger] ?? 10, mood: start.cat === 'captivity' ? 'oppressive' : start.cat === 'danger' ? 'desperate' : start.cat === 'cursed' ? 'uneasy' : 'ordinary' } });

  // Belongings, placed on the body as built so far (sizes and restraints are checked against it).
  let built: Readonly<World> = world;
  if (registry) {
    const r = applyPatches(world as World, patches, registry);
    if (r.ok) built = r.world;
  }
  patches.push(...gearPatches(built, draft));

  // Needs and exposure.
  const hungry = Math.max(0, ...choices.map((c) => c.option.hungry ?? 0));
  const p = profile({ ...world.body, race: draft.race, heightCm: draft.heightCm, massKg, build: buildFor(draft.muscle, draft.fat) });
  const needPatch: Record<string, number> = { ...(start.needs ?? {}) };
  if (hungry > 0) Object.assign(needPatch, { reserveKcal: -Math.round(lethalReserve({ ...world.body, build: buildFor(draft.muscle, draft.fat) }, p) * hungry * 0.5), stomachKcal: 0 });
  if (Object.keys(needPatch).length > 0) patches.push({ type: 'body.needs', payload: needPatch });
  if (start.exposure) patches.push({ type: 'body.exposure', payload: start.exposure });
  for (const { option } of choices) if (option.wound) patches.push({ type: 'body.wound.add', payload: { ...option.wound, cause: option.wound.cause } });
  if (start.activity) patches.push({ type: 'body.activity', payload: { activity: /run|flee|strugg|walk|rid/.test(start.activity) ? 'travel' : /work|dig|break|haul|sweep|mend|serv|dry|copy/.test(start.activity) ? 'work' : /wait|sit|tied|cage|lying/.test(start.activity) ? 'wait' : 'other' } });

  for (const { knob, option } of choices) if (option.text) notes.push(`${knob.label}: ${option.text}.`);
  return { patches, notes, npcIds, placeId: here };
}

const OPPOSITE: Record<string, string> = {
  mother: 'child', father: 'child', sibling: 'sibling', spouse: 'spouse', lover: 'lover', friend: 'friend', mentor: 'student', rival: 'rival',
  enemy: 'enemy', patron: 'protégé', employer: 'worker', superior: 'subordinate', fellow: 'fellow captive', family: 'family (they think)',
  sire: 'fledgling', stranger: 'stranger', voice: 'bearer', familiar: 'bonded one',
};

/** Clothes, the gear kit, single items, the start's items and restraints, and coins, each in a real place. */
export function gearPatches(world: Readonly<World>, draft: Draft): Patch[] {
  const start = startOf(draft);
  const choices = knobChoices(draft, start);
  const out: Patch[] = [];
  const taken: Record<string, Item> = {};
  // `world` already has the body the creator made; garments are cut for its height as it is now (a curse included).
  const fitWorld = { ...world, body: { ...world.body, heightCm: profile(world.body, world.clock.seconds).heightCm } } as World;
  const view = () => ({ ...world, items: { ...world.items, ...taken } }) as World;
  const containers: Item[] = [];
  const W: ItemLocation = { at: 'worn' };
  const make = (tpl: string | null, o: Parameters<typeof makeItem>[4] = {}): Item => makeItem(fitWorld, itemId(world, o.name ?? tpl ?? 'thing', taken), tpl, W, o);
  void startHeight;
  const put = (item: Item, loc: ItemLocation): Item => {
    let placed = { ...item, loc };
    // Whatever cannot go there (a collar far too big for a tiny body) lies beside them instead.
    if (placementCheck(view(), placed, loc)) placed = { ...item, loc: { at: 'place', placeId: null } };
    taken[placed.id] = placed;
    out.push({ type: 'item.add', payload: placed });
    return placed;
  };
  /** Wear it if the slot is free, else into a bag, else in a free hand, else on the ground. */
  const stow = (item: Item, wear = true): Item => {
    const g = item.garment;
    if (wear && g && !Object.values(taken).some((t) => t.loc.at === 'worn' && t.garment && t.garment.layer === g.layer && t.garment.slots.some((s) => g.slots.includes(s)))) return put(item, W);
    for (const c of containers) {
      const spot = freeSpot(view(), c, item);
      if (spot) return put(item, { at: 'in', containerId: c.id, ...spot });
    }
    const hands = Object.values(taken).filter((t) => t.loc.at === 'hand');
    const holding = (h: string) => hands.some((t) => t.loc.at === 'hand' && (t.loc.hand === h || t.loc.hand === 'both'));
    if (item.kind === 'weapon' || item.kind === 'tool') {
      if (item.twoHanded && hands.length === 0) return put(item, { at: 'hand', hand: 'both' });
      if (!item.twoHanded && !holding('right')) return put(item, { at: 'hand', hand: 'right' });
      if (!item.twoHanded && !holding('left')) return put(item, { at: 'hand', hand: 'left' });
    }
    return put(item, { at: 'place', placeId: null });
  };
  const known = (tpl: string) => Boolean(ITEM_TEMPLATES[tpl]);

  // Clothes first (rags: one ragged shift; none: nothing at all).
  if (start.gear === 'rags') put(make('chemise', { name: 'ragged shift' }), W);
  else if (start.gear !== 'none') {
    const fine = ['minor-noble', 'high-noble', 'merchant'].includes(draft.background.class);
    for (const t of ['smallclothes', 'linen-shirt', draft.sex === 'female' && fine ? 'skirt' : 'breeches', 'wool-socks', fine ? 'shoes' : 'leather-boots', 'leather-belt']) put(make(t), W);
    containers.push(put(make('belt-pouch'), W));
  }
  if (start.gear === 'kit') {
    const kit = OPTIONS.gear.kits.find((k) => k.id === draft.gear.kit);
    const items = [...(kit?.items ?? []), ...draft.gear.items].filter(known);
    // Bags first, so everything else has somewhere to go (the biggest bag is filled first).
    for (const b of items.filter((t) => ITEM_TEMPLATES[t]!.container)) containers.unshift(put(make(b), W));
    for (const t of items.filter((x) => !ITEM_TEMPLATES[x]!.container)) stow(make(t));
  }
  for (const ref of start.items) {
    const { tpl, option } = parseItemRef(ref);
    if (known(tpl)) stow(make(tpl, option ? { name: option } : {}));
  }
  const heir = draft.esoteric.heirloom?.trim();
  if (heir && start.gear !== 'none') {
    const tpl = heir.includes('blade') ? 'dagger' : heir.includes('book') ? 'book' : heir.includes('map') ? 'map' : null;
    const name = heir.replace(/^an? /, '');
    stow(make(tpl, { name, kind: 'valuable', description: 'an heirloom' }), false);
  }

  // Restraints from the knobs ("iron-cuffs:behind" = wrists behind the back).
  for (const { option } of choices) {
    for (const ref of option.items ?? []) {
      const { tpl, option: how } = parseItemRef(ref);
      const kind: RestraintKind | undefined = how === 'behind' ? 'wrists-behind' : how === 'front' ? 'wrists-front' : undefined;
      if (known(tpl) && !Object.values(taken).some((t) => t.template === tpl)) put(make(tpl, { restraintKind: kind, locked: true }), W);
    }
  }

  // Coins: the wealth knob, else what the family gave (capped); captives have none.
  if (start.gear === 'kit' || start.gear === 'clothes') {
    const cls = OPTIONS.classes.find((c) => c.id === draft.background.class)?.coins ?? 0;
    const wealth = choices.find((c) => c.knob.id === 'wealth')?.option.coins;
    const coins = wealth ?? Math.min(cls, 40);
    const purse = containers.find((c) => c.template === 'belt-pouch') ?? containers[0];
    if (coins > 0 && purse) {
      const item = make('coins', { qty: coins, name: 'silver coins' });
      const spot = freeSpot(view(), purse, item);
      if (spot) put(item, { at: 'in', containerId: purse.id, ...spot });
    }
  }
  return out;
}

/** The start's conditions as engine objects (used by the review step to show what will be set). */
export function startConditions(draft: Draft): Pick<Condition, 'name' | 'about'>[] {
  const start = startOf(draft);
  const out: Pick<Condition, 'name' | 'about'>[] = [];
  if (start.condition) out.push({ name: start.condition.name, about: start.condition.about });
  for (const { option } of knobChoices(draft, start)) if (option.condition) out.push({ name: option.condition.name, about: option.condition.about });
  return out;
}
