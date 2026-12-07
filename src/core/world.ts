import { z } from 'zod';
import { BodySchema, defaultBody } from '../systems/body/schema';
import { CharacterSchema, defaultCharacter } from '../systems/creator/schema';
import { ItemSchema } from '../systems/inventory/schema';
import { defaultMechanics, MechanicsSchema } from '../systems/mechanics/schema';
import { defaultPeople, PeopleStateSchema } from '../systems/people/schema';
import { defaultLight, LightStateSchema } from '../systems/light/schema';
import { defaultGeo, defaultTravel, GeoSchema, TravelSchema } from '../systems/travel/schema';
import { defaultWeather, WeatherStateSchema } from '../systems/weather/schema';
import { defaultEconomy, EconomySchema } from '../systems/economy/schema';
import { defaultFactions, defaultNews, FactionsSchema, NewsSchema } from '../systems/factions/schema';
import { defaultLaw, LawSchema } from '../systems/law/schema';
import { defaultDirector, DirectorSchema } from '../systems/director/schema';
import { defaultThreads, ThreadsSchema } from '../systems/threads/schema';
import { defaultLife, LifeSchema } from '../systems/life/schema';
import { defaultLiving, LivingSchema } from '../systems/living/schema';
import { defaultFaith, defaultMagic, defaultPsyche, FaithSchema, MagicSchema, PsycheSchema } from '../systems/magic/schema';
import { CraftingSchema, defaultCrafting } from '../systems/crafting/schema';
import { defaultStealth, StealthSchema } from '../systems/stealth/schema';
import { defaultVehicles, VehiclesSchema } from '../systems/vehicles/schema';
import { JsonSchema } from './json';

/**
 * Current world schema version. Bump it together with a migration in `migrations.ts`
 * whenever the persisted shape of `World` changes.
 */
export const WORLD_SCHEMA_VERSION = 12;

/** Default start: 14 Bloomtide 1452 AV, 08:00 (seconds since 1 January of year 1). Set by the time system's pack. */
export const DEFAULT_START_SECONDS = 45_800_640_000 + 8 * 3600;

export const ClockSchema = z.object({
  /** Master clock in game seconds since 1 January of year 1, 00:00. Only the engine moves it. */
  seconds: z.number().int().nonnegative(),
});

const Id = z.string().min(1).max(80);
const ShortText = z.string().max(200);
const LongText = z.string().max(2000);

export const PLACE_KINDS = ['region', 'settlement', 'district', 'building', 'room', 'outdoors', 'vehicle', 'other'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export const PlaceSchema = z.object({
  id: Id,
  /** True name of the place. */
  name: ShortText.min(1),
  /** How the player character would describe it while they do not know its name ("a roadside inn"). */
  knownAs: ShortText,
  nameKnown: z.boolean(),
  kind: z.enum(PLACE_KINDS),
  /** The place this one is inside (room in building in district in town in region). */
  parentId: Id.nullable(),
  description: LongText,
  firstVisited: z.number().int().nonnegative().nullable(),
});
export type Place = z.infer<typeof PlaceSchema>;

export const NPC_STATUSES = ['alive', 'dead', 'missing', 'unknown'] as const;
export const NPC_IMPORTANCE = ['background', 'important', 'core'] as const;

export const NpcSchema = z.object({
  id: Id,
  /** True name. */
  name: ShortText.min(1),
  /** What the player calls them until they learn the name ("the hooded woman"). */
  knownAs: ShortText,
  nameKnown: z.boolean(),
  description: LongText,
  /** Where they were last known to be. */
  placeId: Id.nullable(),
  status: z.enum(NPC_STATUSES),
  /** background: routines in code; important: batched world ticks, reflection, a lorebook entry; core: the central cast. */
  importance: z.enum(NPC_IMPORTANCE),
  firstSeen: z.number().int().nonnegative(),
  lastSeen: z.number().int().nonnegative(),
  /** Hidden layer: secrets and intentions the player does not know. Never shown in the HUD. */
  secret: LongText,
});
export type Npc = z.infer<typeof NpcSchema>;

export const PlayerSchema = z.object({
  name: ShortText,
  race: ShortText,
  appearance: LongText,
  /** What they are doing right now, a few words. Story-owned. */
  activity: ShortText,
  placeId: Id.nullable(),
  /** Carries or sees a timepiece, so they know the clock time and not only the time of day. */
  knowsTime: z.boolean(),
  /** Knows today's date. */
  knowsDate: z.boolean(),
});
export type Player = z.infer<typeof PlayerSchema>;

export const SceneSchema = z.object({
  /** NPC ids present with the player right now. */
  present: z.array(Id).max(40),
  mood: ShortText,
  /** 0 calm .. 100 deadly; shown as words. */
  tension: z.number().min(0).max(100),
});
export type Scene = z.infer<typeof SceneSchema>;

export const WorldSettingsSchema = z.object({
  calendarId: z.string().min(1),
  /** Latitude in degrees for day length and seasons (negative = southern hemisphere). */
  latitude: z.number().min(-90).max(90),
});

export const TrackerStateSchema = z.object({
  /** First chat message the tracker follows; earlier messages are history it never re-reads. */
  trackingFrom: z.number().int().nonnegative().nullable(),
  /** Optional tracker modules switched on for this chat, with their own state. */
  modules: z.record(z.string(), z.object({ enabled: z.boolean(), state: JsonSchema })),
});

/** Something the player did through a menu (treated a wound, changed clothes), told to the narrator once. */
export const ActionSchema = z.object({
  at: z.number().int().nonnegative(),
  text: ShortText.min(1),
});
export type PlayerAction = z.infer<typeof ActionSchema>;

/** One World per chat. */
export const WorldSchema = z.object({
  schemaVersion: z.literal(WORLD_SCHEMA_VERSION),
  /** Stable id of this world; survives chat renames and is copied on branches (then forked). */
  id: z.string().min(1),
  clock: ClockSchema,
  flags: z.record(z.string(), JsonSchema),
  settings: WorldSettingsSchema,
  player: PlayerSchema,
  places: z.record(z.string(), PlaceSchema),
  scene: SceneSchema,
  npcs: z.record(z.string(), NpcSchema),
  tracker: TrackerStateSchema,
  /** The player character's body (Phase 2). */
  body: BodySchema,
  /** Every item in the world the engine knows about, wherever it is. */
  items: z.record(z.string(), ItemSchema),
  /** Recent menu actions, newest last; the narrator hears the ones since the last reply. */
  actions: z.array(ActionSchema).max(20),
  /** Minds, bonds, gossip and pledges of the people in the world (Phase 3). */
  people: PeopleStateSchema,
  /** The character made in the creator (Phase 4): the locked look, background and mind. */
  character: CharacterSchema,
  /** Action checks, mini games, the social engine and combat rules (W1). */
  mechanics: MechanicsSchema,
  /** Weather (W2): the climate, weather magic and who reads the sky; the sky itself is computed. */
  weather: WeatherStateSchema,
  /** Lights that burn, how places are lit, the eyes' adaptation (W2). */
  light: LightStateSchema,
  /** The map: sites, roads, maps, where the player is and believes they are (W2). */
  geo: GeoSchema,
  /** Journeys walked beat by beat (W2). */
  travel: TravelSchema,
  /** Coins, prices, merchants, debts and property (W3). */
  economy: EconomySchema,
  /** Jurisdictions, crimes, notices, custody and the player's legal status (W3). */
  law: LawSchema,
  /** Factions, the player's standing with them (W3). */
  factions: FactionsSchema,
  /** What happens in the world, travelling at the speed of news (W3). */
  news: NewsSchema,
  /** Threads: the emergent quests (W4). */
  threads: ThreadsSchema,
  /** The director: pressure points, beats, the coincidence budget and its log (W4). */
  director: DirectorSchema,
  /** Everyday life: home, jobs, routine, moodlets, life goals, the lives of others, family, letters (W5). */
  life: LifeSchema,
  /** The living world: animals, place memory, customs, sickness going round (W5). */
  living: LivingSchema,
  /** Magic (W6): the mana pool, affinities, the grimoire, research, enchantments, zones. */
  magic: MagicSchema,
  /** Faith (W6): one god for life, Favor, tenets. */
  faith: FaithSchema,
  /** The mind (W6): sanity, trauma and conditioning, what was not real. */
  psyche: PsycheSchema,
  /** Stealth (W6): who is suspicious of the player, thefts noticed later. */
  stealth: StealthSchema,
  /** Mounts, carts, boats and ships: owned, ridden, aboard (G7). */
  vehicles: VehiclesSchema,
  /** Crafting (W6): recipes known and discovered, what the player has made. */
  crafting: CraftingSchema,
});

export type World = z.infer<typeof WorldSchema>;

export function createWorld(id: string, start: number = DEFAULT_START_SECONDS): World {
  return {
    schemaVersion: WORLD_SCHEMA_VERSION,
    id,
    clock: { seconds: start },
    flags: {},
    settings: { calendarId: 'fantasy', latitude: 48 },
    player: { name: '', race: '', appearance: '', activity: '', placeId: null, knowsTime: false, knowsDate: true },
    places: {},
    scene: { present: [], mood: '', tension: 0 },
    npcs: {},
    tracker: { trackingFrom: null, modules: {} },
    body: defaultBody(start),
    items: {},
    actions: [],
    people: defaultPeople(start),
    character: defaultCharacter(),
    mechanics: defaultMechanics(),
    weather: defaultWeather(),
    light: defaultLight(start),
    geo: defaultGeo(),
    travel: defaultTravel(),
    economy: defaultEconomy(),
    law: defaultLaw(start),
    factions: defaultFactions(),
    news: defaultNews(),
    threads: defaultThreads(),
    director: defaultDirector(start),
    life: defaultLife(start),
    living: defaultLiving(start),
    magic: defaultMagic(start),
    faith: defaultFaith(start),
    psyche: defaultPsyche(start),
    stealth: defaultStealth(),
    vehicles: defaultVehicles(),
    crafting: defaultCrafting(),
  };
}
