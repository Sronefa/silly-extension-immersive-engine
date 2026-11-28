import { z } from 'zod';
import type { Patch } from '../../core/patch';
import type { Npc, Place, PlaceKind, World } from '../../core/world';
import { PLACE_KINDS } from '../../core/world';
import { ACTIVITIES, clampDuration } from '../time/durations';
import { TENSION_SCALE } from '../world';
import type { Visibility } from './framework';
import { valueOf } from './framework';

/**
 * What the extraction call reports after each reply: a small, flat description of the state after it.
 * The schema is lenient on purpose (weak models drop fields); the engine turns it into validated patches.
 * Everything is optional so the same shape also serves the "ask the AI to fix it" call: a missing or
 * null field means "unchanged".
 */

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

export const DeltaPlaceSchema = z.object({
  name: Str(120).describe('True name of the place where the player is now, e.g. "The Rusty Anchor"'),
  kind: z.string().default('other').describe(`One of: ${PLACE_KINDS.join(', ')}`),
  within: Str(120).nullable().default(null).describe('Name of the bigger place it is inside (town, building), or null'),
  nameKnown: z.boolean().default(true).describe('Does the player character know this name?'),
  knownAs: Str(120).default('').describe('How the player would describe it if the name is unknown, e.g. "a harbor tavern"'),
  description: Str(300).default('').describe('One short sentence about the place, only if new'),
});

export const DeltaPersonSchema = z.object({
  name: Str(80).describe('True name, or a short description if the story never named them'),
  knownAs: Str(80).default('').describe('How the player thinks of them while the name is unknown, e.g. "the hooded woman"'),
  nameKnown: z.boolean().default(true).describe('Has the player character learned this name?'),
  description: Str(300).default('').describe('Short visible description (looks, clothes), only if new or changed'),
  secret: Str(300).default('').describe('Hidden intentions or secrets the player cannot know, if the text reveals them'),
});

export const DeltaSchema = z.object({
  activity: z.string().default('other').describe(`What took up the time, one of: ${ACTIVITIES.join(', ')}`),
  minutes: z.coerce.number().default(0).describe('In-world minutes that passed during the latest exchange (player action and reply together)'),
  playerActivity: Str(120).nullable().default(null).describe('What the player character is doing now, a few words, or null if unchanged'),
  location: DeltaPlaceSchema.nullable().default(null).describe('Where the player is now, or null if they did not move'),
  present: z.array(DeltaPersonSchema).max(30).nullable().default(null).describe('EVERY character present with the player right now (not the player), or null if unchanged'),
  mood: Str(60).nullable().default(null).describe('Mood of the scene in 1 to 3 words, or null'),
  tension: z.string().nullable().default(null).describe(`One of: ${TENSION_SCALE.bands.map((b) => b.word).join(', ')}, or null`),
})
  // Modules add their own fields (body, belongings, optional modules); keep them through caching.
  .loose();
export type Delta = z.infer<typeof DeltaSchema>;

/** Extra corrections only the fix call may make. */
export const FixSchema = DeltaSchema.extend({
  minutes: z.coerce.number().default(0).describe('Correction to the clock in minutes: positive moves time forward, negative moves it back, 0 keeps it'),
  activity: z.string().default('other').describe('Ignored for fixes; use "other"'),
  playerName: Str(80).nullable().default(null).describe("The player character's correct name, or null"),
  explanation: Str(400).default('').describe('One sentence: what was wrong and what you changed'),
});
export type Fix = z.infer<typeof FixSchema>;

export function slug(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/^(the|a|an)\s+/, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'x'
  );
}

function norm(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/^(the|a|an)\s+/, '')
    .replace(/\s+/g, ' ');
}

function freeId(prefix: string, base: string, taken: Record<string, unknown>): string {
  const root = `${prefix}${slug(base)}`;
  if (!taken[root]) return root;
  for (let i = 2; ; i++) if (!taken[`${root}-${i}`]) return `${root}-${i}`;
}

function placeKind(raw: string): PlaceKind {
  const k = raw.trim().toLowerCase();
  if ((PLACE_KINDS as readonly string[]).includes(k)) return k as PlaceKind;
  const alias: Record<string, PlaceKind> = {
    town: 'settlement', city: 'settlement', village: 'settlement', hamlet: 'settlement', camp: 'settlement',
    country: 'region', kingdom: 'region', forest: 'outdoors', road: 'outdoors', field: 'outdoors', wilderness: 'outdoors',
    tavern: 'building', inn: 'building', house: 'building', shop: 'building', temple: 'building', castle: 'building',
    chamber: 'room', hall: 'room', cell: 'room', quarter: 'district', street: 'district', ship: 'vehicle', cart: 'vehicle', wagon: 'vehicle',
  };
  return alias[k] ?? 'other';
}

export function findPlace(world: Readonly<World>, name: string, parentId?: string | null): Place | undefined {
  const n = norm(name);
  if (!n) return undefined;
  const all = Object.values(world.places).filter((p) => norm(p.name) === n || (p.knownAs && norm(p.knownAs) === n));
  if (parentId !== undefined) {
    const exact = all.find((p) => p.parentId === parentId);
    if (exact) return exact;
  }
  return all[0];
}

export function findNpc(world: Readonly<World>, name: string, knownAs = ''): Npc | undefined {
  const n = norm(name);
  const k = norm(knownAs);
  const all = Object.values(world.npcs);
  return (
    all.find((p) => n && norm(p.name) === n) ??
    all.find((p) => n && p.knownAs && norm(p.knownAs) === n) ??
    all.find((p) => k && (norm(p.knownAs) === k || norm(p.name) === k))
  );
}

export interface DeltaOptions {
  /** Names that mean the player; never added as NPCs. */
  playerNames: string[];
  visibility: (fieldId: string) => Visibility;
  /** Fix mode: minutes is a signed correction instead of a duration estimate. */
  fix?: boolean;
  /** The engine already owns this exchange's time (a travel beat): move the clock exactly this many minutes. */
  minutes?: number;
}

export interface DeltaResult {
  patches: Patch[];
  /** What the engine changed or refused, for the Backstage log. */
  notes: string[];
}

/**
 * Turn a reported delta into patches against the current world. Deterministic: the same world and delta
 * always give the same patches and ids, which is what makes swipes restore exactly.
 */
export function deltaToPatches(world: Readonly<World>, delta: Delta | Fix, options: DeltaOptions): DeltaResult {
  const patches: Patch[] = [];
  const notes: string[] = [];
  const vis = options.visibility;
  // Track ids created in this batch so references resolve before the patches are applied.
  const places: Record<string, Place> = { ...world.places };
  const npcs: Record<string, Npc> = { ...world.npcs };
  const view = { ...world, places, npcs } as World;

  // Time.
  if (options.fix) {
    const secs = Math.round((Number(delta.minutes) || 0) * 60);
    if (secs !== 0) patches.push({ type: 'clock.set', payload: { seconds: Math.max(0, world.clock.seconds + secs) } });
  } else if (options.minutes !== undefined) {
    const secs = Math.max(0, Math.round(options.minutes * 60));
    if (secs > 0) patches.push({ type: 'clock.advance', payload: { seconds: secs } });
  } else {
    const c = clampDuration(delta.activity, delta.minutes);
    if (c.clamped) notes.push(`Time estimate of ${delta.minutes} min for "${c.activity}" clamped to ${Math.round(c.seconds / 6) / 10} min`);
    if (c.seconds > 0) patches.push({ type: 'clock.advance', payload: { seconds: c.seconds } });
  }
  const now = world.clock.seconds;

  if ('playerName' in delta && delta.playerName) patches.push({ type: 'player.set', payload: { name: delta.playerName } });
  if (delta.playerActivity !== null && vis('player.activity') !== 'off' && delta.playerActivity !== world.player.activity) {
    patches.push({ type: 'player.set', payload: { activity: delta.playerActivity } });
  }

  // Location: resolve or create the place (and the place around it), then move.
  let placeId = world.player.placeId;
  if (delta.location && delta.location.name) {
    const loc = delta.location;
    let parentId: string | null = null;
    if (loc.within && norm(loc.within) !== norm(loc.name)) {
      const parent = findPlace(view, loc.within);
      if (parent) parentId = parent.id;
      else {
        const id = freeId('p-', loc.within, places);
        const p: Place = { id, name: loc.within, knownAs: '', nameKnown: loc.nameKnown, kind: 'settlement', parentId: null, description: '', firstVisited: null };
        places[id] = p;
        patches.push({ type: 'place.upsert', payload: p });
        parentId = id;
      }
    }
    const existing = findPlace(view, loc.name, parentId);
    if (existing) {
      const changes: Partial<Place> = {};
      if (loc.nameKnown && !existing.nameKnown) {
        changes.nameKnown = true;
        if (norm(existing.name) !== norm(loc.name) && norm(existing.knownAs) === norm(loc.name)) changes.name = loc.name;
      }
      if (!existing.description && loc.description) changes.description = loc.description;
      if (Object.keys(changes).length > 0) patches.push({ type: 'place.update', payload: { id: existing.id, changes } });
      placeId = existing.id;
    } else {
      const id = freeId('p-', loc.name, places);
      const p: Place = {
        id,
        name: loc.name,
        knownAs: loc.nameKnown ? '' : loc.knownAs,
        nameKnown: loc.nameKnown,
        kind: placeKind(loc.kind),
        parentId,
        description: loc.description,
        firstVisited: null,
      };
      places[id] = p;
      patches.push({ type: 'place.upsert', payload: p });
      placeId = id;
    }
    if (placeId !== world.player.placeId) patches.push({ type: 'player.move', payload: { placeId } });
  }

  // Who is present: match everyone to the roster, add newcomers, then set the scene.
  if (delta.present !== null && vis('scene.present') !== 'off') {
    const playerNames = options.playerNames.map(norm).filter(Boolean);
    const ids: string[] = [];
    for (const person of delta.present) {
      if (!person.name || playerNames.includes(norm(person.name))) continue;
      const found = findNpc(view, person.name, person.knownAs);
      if (found) {
        const changes: Partial<Npc> = {};
        if (person.nameKnown && !found.nameKnown) {
          changes.nameKnown = true;
          if (norm(found.name) !== norm(person.name)) changes.name = person.name;
        }
        if (!person.nameKnown && !found.nameKnown && person.knownAs && !found.knownAs) changes.knownAs = person.knownAs;
        if (person.description && person.description !== found.description && vis('npc.description') !== 'off') changes.description = person.description;
        if (person.secret && !found.secret && vis('npc.secret') !== 'off') changes.secret = person.secret;
        if (found.status === 'dead') {
          notes.push(`${found.name} is dead; left out of the scene`);
          continue;
        }
        if (Object.keys(changes).length > 0) {
          patches.push({ type: 'npc.update', payload: { id: found.id, changes } });
          npcs[found.id] = { ...found, ...changes };
        }
        if (!ids.includes(found.id)) ids.push(found.id);
      } else {
        const id = freeId('n-', person.nameKnown ? person.name : person.knownAs || person.name, npcs);
        const n: Npc = {
          id,
          name: person.name,
          knownAs: person.nameKnown ? '' : person.knownAs || 'a stranger',
          nameKnown: person.nameKnown,
          description: vis('npc.description') === 'off' ? '' : person.description,
          placeId: null,
          status: 'alive',
          importance: 'background',
          firstSeen: now,
          lastSeen: now,
          secret: vis('npc.secret') === 'off' ? '' : person.secret,
        };
        npcs[id] = n;
        patches.push({ type: 'npc.upsert', payload: n });
        ids.push(id);
      }
    }
    // Also re-sent when nothing changed but people are here, so their "last seen" follows the clock.
    const same = ids.length === world.scene.present.length && ids.every((id) => world.scene.present.includes(id));
    if (!same || ids.length > 0 || placeId !== world.player.placeId) patches.push({ type: 'scene.present', payload: { ids } });
  }

  const scene: { mood?: string; tension?: number } = {};
  if (delta.mood && vis('scene.mood') !== 'off' && delta.mood !== world.scene.mood) scene.mood = delta.mood;
  if (delta.tension && vis('scene.tension') !== 'off') {
    const v = valueOf(TENSION_SCALE, delta.tension);
    if (v === null) notes.push(`Unknown tension word "${delta.tension}" ignored`);
    else if (v !== world.scene.tension) scene.tension = v;
  }
  if (Object.keys(scene).length > 0) patches.push({ type: 'scene.set', payload: scene });

  return { patches, notes };
}
