/**
 * The living town: who lives in a settlement, where they work, and what they do hour by hour.
 *
 * Everything here is derived, not stored: the same world, settlement and hour always give the same people in the
 * same places, so a town costs nothing to keep and can be walked away from and come back to. Only what the story
 * changes (someone met, named, dead) lives in the tracker, as an ordinary NPC.
 */

/** Global tile coordinates: [row, col], 1 tile = 1 m (see the map's outdoor generator). */
export type Tile = [number, number];

export type HouseUse = 'home' | 'tavern' | 'smithy' | 'bakery' | 'shop' | 'temple' | 'stable' | 'farm' | 'workshop' | 'warehouse';

/** A settlement's street plan, as the map generator lays it out. */
export interface TownPlan {
  id: string;
  name: string;
  row: number;
  col: number;
  /** Radius in tiles. */
  R: number;
  big: boolean;
  houses: {
    n: number;
    door: Tile;
    side: '-y' | '-x';
    r0: number;
    c0: number;
    r1: number;
    c1: number;
    use?: HouseUse | string;
    storeys?: number;
  }[];
  square?: { row: number; col: number; r: number };
  well?: Tile;
}

export type Stage = 'child' | 'adult' | 'elder';

export type JobId =
  | 'farmer'
  | 'farmhand'
  | 'baker'
  | 'smith'
  | 'innkeeper'
  | 'server'
  | 'shopkeeper'
  | 'carpenter'
  | 'weaver'
  | 'cooper'
  | 'guard'
  | 'watchman'
  | 'priest'
  | 'porter'
  | 'fisher'
  | 'woodcutter'
  | 'herder'
  | 'laundress'
  | 'lamplighter'
  | 'crier'
  | 'beggar'
  | 'stablehand'
  | 'homemaker'
  | 'apprentice'
  /** Visitors passing through (see happenings). */
  | 'peddler'
  | 'minstrel'
  | 'none';

/** A look in the creator's words, as the chibi painter reads it (see game/chibi/spec actorLookSchema). */
export interface LookWords {
  sex: 'female' | 'male';
  tone: number;
  hair: string;
  hairLength: number;
  hairStyle: string;
  eyes: string;
  muscle: number;
  fat: number;
  wears: string[];
  holds: string[];
  mood: string;
}

export interface Resident {
  /** `<townId>#<k>`, stable for the world. */
  id: string;
  town: string;
  household: number;
  name: string;
  surname: string;
  sex: 'female' | 'male';
  age: number;
  stage: Stage;
  job: JobId;
  /** The house they live in (its number in the plan). */
  home: number;
  /** The house they work in, when the work is indoors. */
  workHouse: number | null;
  /** Little things that shape their day (an early riser, a drinker, devout, sociable). */
  traits: string[];
  /** Another resident they meet for a talk. */
  friend: string | null;
  look: LookWords;
  heightM: number;
  /** A story NPC living this life (they walk the same schedule); null for townsfolk the story has not met. */
  npcId: string | null;
}

/** What someone is doing: where they are and whether that is out on the map. */
export type ActivityKind =
  | 'sleep'
  | 'home'
  | 'work'
  | 'stall'
  | 'field'
  | 'patrol'
  | 'guard'
  | 'market'
  | 'errand'
  | 'water'
  | 'tavern'
  | 'worship'
  | 'chat'
  | 'play'
  | 'sit'
  | 'stroll'
  | 'lamps'
  | 'cry'
  | 'beg'
  | 'festival'
  /** Chores just outside their own door. */
  | 'yard'
  | 'shelter'
  /** A minstrel playing; a wedding party at the temple door. */
  | 'perform'
  | 'wedding'
  /** Mourners at the temple door. */
  | 'funeral'
  /** Two neighbours shouting at each other in the street (a little scene to witness). */
  | 'quarrel'
  /** Thrown out of the inn at closing, too drunk to walk straight. */
  | 'drunk'
  /** Away from the town (a visitor before they arrive). */
  | 'away';

export interface Activity {
  kind: ActivityKind;
  /** Indoors: the house they are in (its door is where they go in and come out). */
  house: number | null;
  /** Outdoors: the spot they stand at or walk around, global tiles. */
  spot: Tile | null;
  /** A loop of spots to walk (a patrol, the lamplighter's round, a stroll). */
  loop?: Tile[];
  /** Words for what they do, for the person card and the story ("kneading dough", "selling bread"). */
  doing: string;
  /** When this activity began (hour of the day, fractional). */
  from: number;
  to: number;
  /** Carried while doing it (a lantern at night, a basket at the market). */
  holds?: string[];
}

/** What the schedule needs to know about the day. */
export interface DayContext {
  /** Game seconds since the calendar's start. */
  seconds: number;
  /** Day number (seconds / 86400). */
  day: number;
  hour: number;
  weekday: number;
  marketDay: boolean;
  restDay: boolean;
  festival: string | null;
  /** A sickness going round the town: how many are down with it (0..1) and what it is called; absent when none. */
  sick?: { share: number; name: string };
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  /** 0..1 */
  rain: number;
  snow: number;
  /** Hours of sunrise and sunset. */
  dawn: number;
  dusk: number;
  /** Bitter cold outside. */
  cold: boolean;
}
