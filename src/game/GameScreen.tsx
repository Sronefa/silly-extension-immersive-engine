import { signal } from '@preact/signals';
import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import packJson from '../../packs/fantasy/iso/pack.json';
import tavernJson from '../../packs/fantasy/iso/places/tavern.json';
import type { ChibiSpec, Pose } from './chibi/spec';
import type { GameAction, GamePrefs } from './input';
import { ACTIONS, DEFAULT_KEYS, actionFor, keyDirection, keyLabel, loadPrefs, rebind, savePrefs } from './input';
import type { Pack, PlaceDef, PropDef } from './pack';
import { BAKE_LIST } from './artbake';
import { ambienceFor, closeAudio, gameAudio } from './audio';
import type { GameAudio, SoundPrefs } from './audio';
import type { BakedArt } from './artbake';
import { PROPS } from './paint/props';
import { parsePack, parsePlace } from './pack';
import type { FrameStats, Quality } from './renderer';
import { IsoRenderer } from './renderer';
import type { FloorItem, GameEvent, MoveInput, PlaceLayout, Target, Verb } from './session';
import { PlaceSession } from './session';
import type { Card } from '../systems/combat';
import type { FightPort } from './fight';
import { MapFight } from './fight';
import { HelmPanel, helm, shipSpeed } from './ShipUi';
import { microPack, microPlaces, microUnit } from './micro';
import type { MicroParent } from './micro';
import { VEHICLE_DEFS, headingStep, sailSpeed, vehicleDef } from './vehicles';
import { fighterLook } from './fight';
import { ITEM_TEMPLATES } from '../systems/inventory/packs';
import { actorLookSchema, specFromActorLook } from './chibi/spec';
import { PATRONS, PlatesJob, candleLevel, closingTime, diceRound, fireLevel, nightOf, overheard, patronsAt } from './tavern';
import type { CaptionLine, GameStory } from './Captions';
import { Captions, caption, showCaption } from './Captions';
import type { Hint, HintId } from './hints';
import { loadShown, nextHint, saveShown } from './hints';
import type { SkyState } from './sky';
import { CARRIED_LIGHT, ambientFor, sunShare, timeWords } from './sky';
import { postFor } from './post';
import { CROWD_CAP, Crowd } from './crowd';
import { Herd, crittersFor } from './critters';
import type { CritterHome } from './critters';
import type { CrowdPort } from './crowd';
import { FightPanel, FightPopover, Floaters, fightPop, fightSig, fightVer, floatText, floatWord } from './FightUi';

export interface GameOptions {
  playerName: string;
  /** The player's chibi from the tracker, when a character exists. */
  player?: ChibiSpec | null;
  /** Called with a new spec whenever the tracker changes the player; returns a function that stops it. */
  watchPlayer?: (onChange: (spec: ChibiSpec) => void) => () => void;
  /** The tracker side of the game: items, falls, the story. Without it the map works on its own. */
  bridge?: GameBridge;
  /** The narrator's words, shown as captions over the game. */
  story?: GameStory;
  /** Sound and touch (phase E); people's lines read aloud when `voices` is on. */
  sound?: SoundPrefs & { voices: boolean };
  /** The first time this world is played: the camera eases in on this line of narration. */
  opening?: CaptionLine[] | null;
  onClose?: () => void;
}

/** Someone inside a building by their day (the inn's guests and staff). */
export interface InsidePerson {
  id: string;
  actorId: string;
  name: string;
  heightM: number;
  look: Record<string, unknown>;
  kind: string;
}

/** What the game needs from the tracker and the chat. */
export interface GameBridge {
  /** Items lying where the player is now, and what the player holds. */
  floorItems(): Omit<FloorItem, 'x' | 'y'>[];
  heldItems(): { id: string; name: string; use?: 'eat' | 'drink' }[];
  /** Eat or drink a held item (engine only). Returns what happened in words, or why not. */
  use?(id: string): { ok: boolean; text: string };
  /** Something done on the map, for the beat log (`big`: a new place, a discovery, a risk). */
  did?(text: string, big?: boolean): void;
  /** Something the player overheard (a rumour): told in the next beat, without counting as a thing done. */
  heard?(text: string): void;
  /** The people the story has here with the player, to stand on the map. */
  people?(): GamePerson[];
  /** A line from this person's bark bank (null while none is written yet); `look`: how the player looks now. */
  bark?(id: string, kind: 'greet' | 'idle' | 'work' | 'complain' | 'react', look?: string): string | null;
  /** A line this person says aloud to someone else here (overheard talk), with whether it is a lead. */
  chat?(id: string): { to: string; line: string; lead: boolean } | null;
  /** The world's clock: seconds and the hour of the day. */
  clock?(): { seconds: number; hour: number };
  /** Let time pass on the map (game seconds). */
  passTime?(seconds: number): void;
  /** The inn or tavern the player is in: its keeper on the map, and when the fire last had a log. */
  tavern?(): { keeperId: string | null; lastLog: number | null } | null;
  addLog?(): void;
  /** How the player looks now, in the words people react to. */
  looks?(): string[];
  /** Someone noticed how the player looks: they remember it. */
  noticed?(id: string, look: string): void;
  /** Body cues before words: hunger and cold 0..1, a limp, breath fog, and a word only when it is serious. */
  body?(): { hunger: number; cold: number; limp: boolean; breath: boolean; serious: string | null; hurt?: boolean; pain?: number; fear?: number; drunk?: number };
  /** The help-out job is done: a meal and a bed. */
  jobDone?(keeper: string): void;
  /** Closing time: take a room, or leave. */
  closing?(choice: 'room' | 'leave', keeper: string): void;
  /** A friendly game of dice was played. */
  diced?(who: string, result: 'win' | 'lose' | 'draw'): void;
  /** "This felt off": keep the last turn, the engine's state, what the game saw and a screenshot. Returns the file name. */
  feltOff?(note: string, game: Record<string, unknown>, screenshot: string | null): Promise<string>;
  /**
   * Menus inside Play (diegetic): what the player can reach in the world now. `spells`: they know a spell;
   * `map`: they carry a map; `coins`: they carry money.
   */
  menus?(): { spells: boolean; map: boolean };
  /** Open one of the engine's screens over the game; resolves when it is closed. */
  openSheet?(id: string): Promise<void>;
  /** What the player knows of a person (their card), over the game; resolves when it is closed. */
  openPerson?(npcId: string): Promise<void>;
  /** The sky over the player now (sun, moon, stars, weather, night eyes, a carried light), for living light. */
  sky?(): SkyState | null;
  /** The weather where the player is, for the ambience: rain 0..1 (not snow), wind 0..1. */
  weather?(): { rain: number; wind: number };
  /** Read a person's line aloud through the host's text to speech. */
  speak?(name: string, text: string): void;
  /** Real art for a pack's props (next steps, phase D), by prop id; null when this host cannot keep it. */
  bakedArt?(pack: string): Promise<Record<string, BakedArt>>;
  /** True when an image model is set up in the host. */
  canBake?(): boolean;
  /** Paint one prop with the host's image model (kept for judging). */
  bakeArt?(pack: string, id: string, def: PropDef): Promise<BakedArt>;
  /** The player's verdict on a painted prop: keep it, or go back to the drawn look (false). */
  judgeArt?(pack: string, id: string, kept: boolean): Promise<void>;
  /** Look ahead: the player is walking toward this building's door; plan it now. */
  prefetch?(buildingId: string): void;
  /** Pick an item up (to a free hand or the pack) or put a held one down here. Returns why it failed, or null. */
  pickUp(id: string): string | null;
  putDown(id: string): string | null;
  /** A fall that hurt: add the wound to the body. */
  hurt(wound: { type: string; part: string; severity: number; cause: string }): void;
  /** Send a line to the story as the player (describe, talk). */
  say(text: string): Promise<void>;
  /** Where things were left in a place (a storey) last time (per world). */
  loadLayout(placeId: string): Promise<Partial<PlaceLayout> | null>;
  saveLayout(placeId: string, layout: PlaceLayout): void;
  /**
   * Where the player is: the building from the map agent, or the land outdoors around them. Null when the
   * world map does not know the place yet (the hand-made tavern stands in).
   */
  place(): Promise<GameBuilding | GameOutdoor | GameShip | null>;
  /** Go in through a house door outdoors: the tracker moves the player into the building. */
  enter(buildingId: string): Promise<GameBuilding | null>;
  /** Step out of a building's street door onto the street (null when it has no street on the map). */
  leave(buildingId: string): Promise<GameOutdoor | null>;
  /** Outdoors: the player walked on to a new spot (global [row, col] in tiles); the land around it. */
  walked(at: [number, number]): Promise<GameOutdoor | null>;
  /** The player has seen the building: the map agent locks it so it never changes. */
  seen(buildingId: string): void;
  /** The player walked into a room that is a tracker place. */
  enterRoom(placeId: string): void;
  /** Searching for a hidden thing: a Perception check. True when found. */
  search(difficulty: string): boolean;
  /** Jump and push strength from attributes and skills (1 is average). */
  strength(): { athletic: number; strength: number };
  /** Called when the tracker changes; returns a function that stops it. */
  watch(onChange: () => void): () => void;
  /** G7: mounts, carts and boats standing in the land around `origin` (global [row, col]), plus the one ridden. */
  vehicles?(origin: [number, number]): GameVehicle[];
  /** Get on or off (where it is left: global [row, col]); a ship takes the player aboard: its deck loads. */
  board?(id: string): Promise<GameShip | null>;
  unboard?(id: string, at: [number, number], fatigue: number): void;
  /** Aboard a ship: its state and the wind, a change at the helm, the sea passing by, going ashore. */
  ship?(): ShipState | null;
  sail?(set: { heading?: number; sail?: number; anchored?: boolean }): string | null;
  sailed?(dxM: number, dyM: number): void;
  ashore?(): Promise<GameOutdoor | null>;
  /** Fights on the map (G6): the rules' state and patches, the player's saved moves, and the story told at the end. */
  fight?: FightPort & { cards(): Card[]; told(summary: string): void };
  /** A giant stepped on someone who did not get clear (G8): the story tells what it did to them. */
  trampled?(name: string): void;
  /** The living town outdoors: who is out near the land on screen, their words, and meeting one (returns the story id). */
  town?: CrowdPort & {
    meet(id: string, near: [number, number]): string | null;
    /** Townsfolk inside the building the player is in (by their schedules), or null outside a town's houses. */
    inside?(): InsidePerson[] | null;
    /** The households' doors on the land on screen (window coordinates), for their animals. */
    homes?(origin: [number, number], size: number): CritterHome[];
    /** The newest crime the player did in this town that the street has not reacted to yet. */
    crime?(handled: ReadonlySet<string>): { id: string; offense: string; cry: string; severe: boolean } | null;
    /** Night in the town and whether the player is a stranger there. */
    mood?(): { night: boolean; stranger: boolean; hour: number } | null;
    /** The story's buildings on the land whose doors are shut now (out of hours). */
    shut?(): string[];
    /** Knocking at a shut door: the answer from inside (a word through the door), or null if nobody is in. */
    knock?(buildingId: string): string | null;
  };
}

/** A person the story has here: their look in the creator's words, for a chibi on the map. */
export interface GamePerson {
  id: string;
  name: string;
  /** What the story says they look like (drives clothes and hair until art comes from the studio). */
  description: string;
  /** How they feel, a word or two from the tracker. */
  mood: string;
  heightM: number;
}

/** The land outdoors around the player: one place for a window of chunks, and where it lies on the map. */
export interface GameOutdoor {
  kind: 'outdoor';
  place: unknown;
  /** Global [row, col] of the window's first tile. */
  origin: [number, number];
  start: [number, number];
}

/** A mount, cart or boat on the map, where it stands (global [row, col] in tiles). */
export interface GameVehicle {
  id: string;
  name: string;
  type: string;
  at: [number, number];
  fatigue: number;
  nerves: number;
  riding: boolean;
}

/** A ship or barge the player is aboard: its deck and hold as storeys. */
export interface GameShip {
  kind: 'ship';
  vehicleId: string;
  name: string;
  storeys: unknown[];
  crew: { name: string; mood: string }[];
}

export interface ShipState {
  id: string;
  type: string;
  name: string;
  heading: number;
  sail: number;
  anchored: boolean;
  /** Does the player have the helm (their own ship, or nobody else's to steer)? */
  captain: boolean;
  wind: { strength: number; fromDeg: number };
}

/** A building as the map agent built it: one place per storey, and where to start. */
export interface GameBuilding {
  kind?: 'building';
  buildingId: string;
  name: string;
  storeys: unknown[];
  start: { storey: number; at: [number, number] | null };
}

/** The storey on screen now, the others of the building, and where the player arrives. */
interface Scene {
  pack: Pack;
  storeys: PlaceDef[];
  def: PlaceDef;
  arrive: [number, number] | null;
  buildingId: string | null;
  /** Outdoors: where the window lies on the map (global [row, col] of its first tile). */
  origin: [number, number] | null;
  /** Bumped on every change of storey, so the view is built again even for the same storey. */
  n: number;
  /** Aboard a ship: its deck and hold are the storeys, and its crew walks them. */
  ship: GameShip | null;
  /** Real meters per tile: below 1 on a micro map, where the player is drawn at their own scale (G8). */
  unitM: number;
  /** On a micro map: the ordinary scene it was entered from, to go back to. */
  back: Scene | null;
}

/** What tests and the console can reach while the game is open. */
export interface GameHandle {
  session: PlaceSession;
  renderer: IsoRenderer;
  fight: MapFight | null;
  close: () => void;
  audio: GameAudio;
  /** The sky last applied to the map (living light), for tests. */
  sky?: () => SkyState | null;
  /** Townsfolk out on the land (outdoors in a settlement), for tests. */
  crowd?: Crowd | null;
}

const g = globalThis as { ImmersiveEngine?: { game?: GameHandle | null } };

const ALMS = ['Bless you, bless you!', 'The gods see your kindness.', 'Thank you, thank you kindly.', 'May your road be dry and your purse full.'];
const paused = signal(false);
const menuOpen = signal(false);
const keysOpen = signal(false);
/** The art sheet (next steps, phase D): paint the room's props with the player's image model, and judge them. */
const artOpen = signal(false);
const artBusy = signal<string | null>(null);
const bakedNow = signal<Record<string, BakedArt>>({});
/** The "this felt off" form (phase F): open, and what the player wrote. */
const feltOff = signal<{ text: string; saving: boolean } | null>(null);
const rebinding = signal<GameAction | null>(null);
const prefs = signal<GamePrefs>(loadPrefs());
const stats = signal<FrameStats | null>(null);
const actualQuality = signal<Quality>('full');
/** Animals on the land at each quality tier. */
const CRITTER_CAP = { full: 36, balanced: 22, light: 10 } as const;
const toast = signal<string | null>(null);
const status = signal<'loading' | 'ready' | 'error'>('loading');
const error = signal<string | null>(null);
const touchUi = signal(false);
const pose = signal<Pose>('stand');
const POSE_NEXT: Record<Pose, Pose> = { stand: 'sit', sit: 'kneel', kneel: 'lie', lie: 'stand' };
const POSE_LABEL: Record<Pose, string> = { stand: 'Standing', sit: 'Sitting', kneel: 'Kneeling', lie: 'Lying down' };
const knob = signal({ x: 0, y: 0 });
/** Menus inside Play: set while the game view is open. */
let menuAction: ((verb: string, t: Target) => void) | null = null;
/** Rummaging through your things (a moment before the screen opens). */
const rummaging = signal(false);
/** Taking stock of yourself: the world dims behind the Self screen. */
const selfOpen = signal(false);
/** The time of day in words, from the sky (no hour unless a clock says so). */
const timeWord = signal<string | null>(null);
const ring = signal<{ target: Target; name: string; verbs: Verb[]; x: number; y: number; at: number } | null>(null);
const describe = signal<{ text: string; placeholder: string } | null>(null);
/** The first-time hint on screen and where its glow sits (screen pixels; null = no glow, words only). */
const hint = signal<{ hint: Hint; x: number; y: number } | null>(null);
/** Speech bubbles over people's heads (barks), placed in screen pixels every frame. */
const bubbles = signal<{ key: number; actor: string; text: string; until: number; x: number; y: number }[]>([]);
let bubbleKey = 0;
/** A body need only shows in words when it is serious (body cues come first). */
const need = signal<string | null>(null);
/** Closing time: the keeper asks you to take a room or leave. */
const closingAsk = signal<{ keeper: string } | null>(null);
/** The help-out job, kept while the game is open. */
const plates = signal<PlatesJob | null>(null);
/** Nights the keeper already called closing time. */
const closingAsked = new Set<number>();
let layoutMap: Map<string, string> | undefined;

function setPrefs(change: Partial<GamePrefs>) {
  prefs.value = { ...prefs.value, ...change };
  savePrefs(prefs.value);
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
function showToast(text: string) {
  toast.value = text;
  // One timer for the toast on screen: an earlier toast's timer must not cut a repeat of the same words short.
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastTimer = null;
    toast.value = null;
  }, 3500);
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

/** Analog joystick at the bottom of the screen (agreed in the iso brainstorm; tap-to-walk stays). */
function Joystick({ stick }: { stick: { current: { dx: number; dy: number } } }) {
  const base = useRef<HTMLDivElement>(null);
  const R = 46;
  const move = (e: PointerEvent) => {
    const el = base.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    let dx = e.clientX - (b.left + b.width / 2);
    let dy = e.clientY - (b.top + b.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > R) {
      dx = (dx / len) * R;
      dy = (dy / len) * R;
    }
    knob.value = { x: dx, y: dy };
    stick.current = { dx: dx / R, dy: dy / R };
  };
  const end = () => {
    knob.value = { x: 0, y: 0 };
    stick.current = { dx: 0, dy: 0 };
  };
  return (
    <div
      ref={base}
      class="iee-game__stick"
      data-testid="iee-game-stick"
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => {
        if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) move(e);
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div class="iee-game__knob" style={{ transform: `translate(${knob.value.x}px, ${knob.value.y}px)` }} />
    </div>
  );
}

function KeysPanel() {
  const map = prefs.value.keys;
  return (
    <div class="iee-game__panel" role="dialog" aria-label="Controls" data-testid="iee-game-keys">
      <header>
        <b>Controls</b>
        <button type="button" class="iee-game__btn" onClick={() => ((keysOpen.value = false), (rebinding.value = null))} aria-label="Close">
          ✕
        </button>
      </header>
      <p class="iee-game__hint">Tap an action, then press the key you want for it. Touch: joystick or tap the floor. Pinch or scroll to zoom.</p>
      <ul>
        {ACTIONS.map((a) => (
          <li key={a.id}>
            <span>{a.label}</span>
            <button type="button" class={`iee-game__key ${rebinding.value === a.id ? 'is-waiting' : ''}`} onClick={() => (rebinding.value = a.id)} data-testid={`iee-key-${a.id}`}>
              {rebinding.value === a.id ? 'Press a key…' : map[a.id].map((k) => keyLabel(k, layoutMap)).join(' / ') || '—'}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" class="iee-game__btn iee-game__btn--wide" onClick={() => setPrefs({ keys: structuredClone(DEFAULT_KEYS) })}>
        Reset to defaults
      </button>
    </div>
  );
}

const QUALITY_LABEL: Record<GamePrefs['quality'], string> = { auto: 'Auto', full: 'Full', balanced: 'Balanced', light: 'Lighter' };
const TIER_WORD: Record<Quality, string> = { full: 'full', balanced: 'balanced', light: 'lighter' };

/** Screens outside the world (no diegetic form): in the game menu, under Backstage. */
const BACKSTAGE: [string, string][] = [
  ['studio', 'Pictures'],
  ['creator', 'New character'],
  ['calendar', 'Calendar'],
  ['state', 'State'],
  ['fix', 'Fix state'],
  ['fields', 'Fields'],
  ['backstage', 'Backstage log'],
];

function Menu({ handle, backstage }: { handle: { current: GameHandle | null }; backstage?: (id: string) => Promise<void> }) {
  if (!menuOpen.value) return null;
  const q = prefs.value.quality;
  const tile = (label: string, sub: string | null, onClick: () => void, id: string) => (
    <button type="button" class="iee-game__tile" onClick={onClick} data-testid={`iee-game-${id}`}>
      <span>{label}</span>
      {sub && <small>{sub}</small>}
    </button>
  );
  return (
    <div class="iee-game__scrim" onClick={() => (menuOpen.value = false)}>
      <nav class="iee-game__drawer" onClick={(e) => e.stopPropagation()} aria-label="Game menu" data-testid="iee-game-menu">
        {tile(paused.value ? 'Resume' : 'Pause', null, () => togglePause(handle.current), 'pause-tile')}
        {tile(
          'Quality',
          q === 'auto' ? `Auto (${TIER_WORD[actualQuality.value]})` : QUALITY_LABEL[q],
          () => {
            const next = q === 'auto' ? 'full' : q === 'full' ? 'balanced' : q === 'balanced' ? 'light' : 'auto';
            setPrefs({ quality: next });
            const real: Quality = next === 'auto' ? 'full' : next;
            handle.current?.renderer.setQuality(real);
            actualQuality.value = real;
          },
          'quality',
        )}
        {tile(
          'Pose',
          POSE_LABEL[pose.value && (handle.current?.session.player.pose ?? 'stand')],
          () => {
            // Walking stands the player up, so read the pose from the session rather than the last tap.
            const next = POSE_NEXT[handle.current?.session.player.pose ?? 'stand'];
            handle.current?.session.setPose(next);
            pose.value = next;
          },
          'pose',
        )}
        {tile('FPS meter', prefs.value.fps ? 'On' : 'Off', () => setPrefs({ fps: !prefs.value.fps }), 'fps')}
        {tile('Stick', prefs.value.stick === 'right' ? 'Right thumb' : 'Left thumb', () => setPrefs({ stick: prefs.value.stick === 'right' ? 'left' : 'right' }), 'stick-side')}
        {tile('Art', null, () => ((artOpen.value = true), (menuOpen.value = false)), 'art')}
        {tile('This felt off', null, () => ((feltOff.value = { text: '', saving: false }), (menuOpen.value = false)), 'felt-off')}
        {tile('Sound', prefs.value.muted ? 'Off' : 'On', () => setPrefs({ muted: !prefs.value.muted }), 'sound')}
        {tile('Motion', prefs.value.calm ? 'Calm' : 'Lively', () => setPrefs({ calm: !prefs.value.calm }), 'motion')}
        {tile('Controls', null, () => ((keysOpen.value = true), (menuOpen.value = false)), 'controls')}
        {tile('Recenter', null, () => handle.current?.renderer.setZoom(handle.current.renderer.defaultZoom()), 'recenter')}
        {tile('Leave', null, () => handle.current?.close(), 'leave-tile')}
        {backstage && (
          <>
            <div class="iee-game__menuhead">Backstage</div>
            {BACKSTAGE.map(([id, label]) =>
              tile(
                label,
                null,
                () => {
                  menuOpen.value = false;
                  void backstage(id);
                },
                `bs-${id}`,
              ),
            )}
          </>
        )}
      </nav>
    </div>
  );
}

function togglePause(h: GameHandle | null) {
  paused.value = !paused.value;
  if (h) h.session.paused = paused.value;
}

/** Loads the building or the land outdoors (or the hand-made tavern), then shows one storey or window at a time. */
function GameScreen({ opts, close }: { opts: GameOptions; close: () => void }) {
  const [scene, setScene] = useState<Scene | null>(null);
  const pack = useMemo(() => parsePack(packJson), []);
  const bridge = opts.bridge;
  const building = (b: GameBuilding, n: number): Scene => {
    const storeys = b.storeys.map((d) => parsePlace(d, pack));
    const def = storeys[b.start.storey] ?? storeys[0]!;
    bridge?.seen(b.buildingId);
    return { pack, storeys, def, arrive: b.start.at, buildingId: b.buildingId, origin: null, n, ship: null, unitM: 1, back: null };
  };
  const outdoor = (o: GameOutdoor, n: number): Scene => {
    const def = parsePlace(o.place, pack);
    return { pack, storeys: [def], def, arrive: o.start, buildingId: null, origin: o.origin, n, ship: null, unitM: 1, back: null };
  };
  const shipScene = (sh: GameShip, n: number): Scene => {
    const storeys = sh.storeys.map((d) => parsePlace(d, pack));
    return { pack, storeys, def: storeys[0]!, arrive: null, buildingId: null, origin: null, n, ship: sh, unitM: 1, back: null };
  };
  useEffect(() => {
    let gone = false;
    const tavern = (): Scene => {
      const def = parsePlace(tavernJson, pack);
      return { pack, storeys: [def], def, arrive: null, buildingId: null, origin: null, n: 0, ship: null, unitM: 1, back: null };
    };
    void (async () => {
      let next: Scene;
      try {
        const b = bridge ? await bridge.place() : null;
        if (b && b.kind === 'outdoor') next = outdoor(b, 0);
        else if (b && b.kind === 'ship') next = shipScene(b, 0);
        else if (b && b.storeys.length) next = building(b, 0);
        else next = tavern();
      } catch (err) {
        console.warn('[Immersive Engine] the place could not be built; showing the tavern', err);
        next = tavern();
      }
      if (!gone) setScene(next);
    })();
    return () => {
      gone = true;
    };
  }, []);
  if (!scene) {
    return (
      <div class="iee-game" data-testid="iee-game" data-status="loading">
        <div class="iee-game__center">Setting the scene…</div>
      </div>
    );
  }
  /** Swap the scene for one that loads later (a building, the street, the next stretch of land). */
  const swap = (load: () => Promise<Scene | null>, fail: string) => {
    status.value = 'loading';
    void load()
      .then((next) => {
        if (next) setScene(next);
        else {
          status.value = 'ready';
          showToast(fail);
        }
      })
      .catch((err) => {
        console.warn('[Immersive Engine] could not change place', err);
        status.value = 'ready';
        showToast(fail);
      });
  };
  const exit = (to: string | null, arrive: [number, number] | null, label: string) => {
    if (to?.startsWith('building:') && bridge) {
      const id = to.slice('building:'.length);
      return swap(async () => {
        const b = await bridge.enter(id);
        return b && b.storeys.length ? building({ ...b, start: { storey: 0, at: null } }, scene.n + 1) : null;
      }, 'The door will not open.');
    }
    if (to === null) {
      if (!bridge || !scene.buildingId) return showToast('The street outside is not on the map yet.');
      const id = scene.buildingId;
      return swap(async () => {
        const o = await bridge.leave(id);
        return o ? outdoor(o, scene.n + 1) : null;
      }, 'The street outside is not on the map yet.');
    }
    // Out of the small world: back to the room (or the land) it was entered from, beside the furniture.
    if (scene.back && to === scene.back.def.id) {
      status.value = 'loading';
      setScene({ ...scene.back, arrive, n: scene.n + 1 });
      return;
    }
    const def = scene.storeys.find((d) => d.id === to);
    if (!def) return showToast(`The way ${label} leads nowhere yet.`);
    status.value = 'loading';
    setScene({ ...scene, def, arrive, n: scene.n + 1 });
  };
  const moved = (x: number, y: number) => {
    if (!bridge || !scene.origin) return;
    const at: [number, number] = [scene.origin[0] + y, scene.origin[1] + x];
    swap(async () => {
      const o = await bridge.walked(at);
      return o ? outdoor(o, scene.n + 1) : null;
    }, 'The land ahead is not on the map yet.');
  };
  const micro = (kind: string, parent: MicroParent, heightM: number) => {
    const unitM = microUnit(heightM);
    const mp = microPack(pack, unitM);
    const storeys = microPlaces(kind, parent, unitM).map((d) => parsePlace(d, mp));
    status.value = 'loading';
    setScene({ pack: mp, storeys, def: storeys[0]!, arrive: null, buildingId: null, origin: null, n: scene.n + 1, ship: null, unitM, back: scene.back ?? scene });
  };
  const aboard = (id: string) =>
    swap(async () => {
      const sh = bridge?.board ? await bridge.board(id) : null;
      return sh ? shipScene(sh, scene.n + 1) : null;
    }, 'You cannot get aboard.');
  const ashore = () =>
    swap(async () => {
      const o = bridge?.ashore ? await bridge.ashore() : null;
      return o ? outdoor(o, scene.n + 1) : null;
    }, 'There is no shore to go to here.');
  return <PlaceView key={`${scene.def.id}:${scene.n}`} opts={opts} close={close} scene={scene} onExit={exit} onEdge={moved} onAboard={aboard} onAshore={ashore} onMicro={micro} />;
}

function PlaceView({
  opts,
  close,
  scene,
  onExit,
  onEdge,
  onAboard,
  onAshore,
  onMicro,
}: {
  onMicro: (kind: string, parent: MicroParent, heightM: number) => void;
  onAboard: (id: string) => void;
  onAshore: () => void;
  opts: GameOptions;
  close: () => void;
  scene: Scene;
  onExit: (to: string | null, arrive: [number, number] | null, label: string) => void;
  onEdge: (x: number, y: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<GameHandle | null>(null);
  const stick = useRef({ dx: 0, dy: 0 });

  useEffect(() => {
    let disposed = false;
    const held = new Set<string>();
    const pack = scene.pack;
    const place = scene.def;
    const session = new PlaceSession(place, pack, { name: opts.playerName, spec: opts.player ?? undefined, unitM: scene.unitM });
    if (scene.arrive) {
      // Arriving beside furniture (back from a table top) may land on a chair: take the nearest free spot.
      const [ax, ay] = scene.arrive;
      const spot = session.standable(session.player, ax, ay) ? { x: ax, y: ay } : (session.nearestFree(session.player, ax, ay, 3) ?? { x: ax, y: ay });
      session.placePlayer(spot.x, spot.y);
    }
    // Outdoors the land on screen moves on before the player reaches its edge.
    const outside = scene.origin !== null;
    /** Townsfolk the building's crowd put on the map (indoors). */
    const insideOwned = new Set<string>();
    // Townsfolk out on the land: the living town walks them through their day.
    const crowd =
      outside && opts.bridge?.town && scene.origin
        ? new Crowd(session, { ...opts.bridge.town, alarm: () => !!fight?.active || !!opts.bridge?.town?.alarm?.() }, scene.origin, place.floor.length, (look, h) => specFromActorLook(actorLookSchema.parse(look), h, ITEM_TEMPLATES))
        : null;
    // Their animals: dogs, cats, hens, a pig at a farm.
    const herd = crowd && opts.bridge?.town?.homes ? new Herd(session, { sound: (kind, d) => d < 30 && audio.play(kind, Math.max(0.12, 1 - d / 28)) }) : null;
    if (herd && scene.origin) herd.set(crittersFor(opts.bridge!.town!.homes!(scene.origin, place.floor.length), CRITTER_CAP[actualQuality.value]));
    let lastSky: SkyState | null = null;
    if (outside) session.edgeMargin = 12;
    const unwatch = opts.watchPlayer?.((spec) => session.setPlayer(spec));
    const bridge = opts.bridge;
    let layoutSpots: Record<string, [number, number]> = {};
    const syncVehicles = () => {
      if (!bridge?.vehicles || !scene.origin) return;
      const o = scene.origin;
      const list = bridge.vehicles(o);
      session.setVehicles(
        list
          .filter((v) => VEHICLE_DEFS[v.type] || v.type)
          .map((v) => {
            const def = vehicleDef(v.type);
            const ridden = v.riding;
            return {
              id: v.id,
              name: v.name,
              type: VEHICLE_DEFS[v.type] ? v.type : 'horse',
              def,
              x: ridden ? session.player.x : v.at[1] - o[1],
              y: ridden ? session.player.y : v.at[0] - o[0],
              fatigue: v.fatigue,
              nerves: v.nerves,
              gait: 'still',
            };
          }),
      );
      // Riding on from the last stretch of land: back in the saddle without a word.
      const ridden = list.find((v) => v.riding);
      if (ridden && !session.riding) {
        quietBoard = true;
        session.mount(ridden.id);
        quietBoard = false;
      }
    };
    let quietBoard = false;
    /** The story's people here stand on the map, near the player at first and where they were left after. */
    const syncPeople = () => {
      if (!bridge?.people) return;
      const list = bridge.people();
      const want = new Set(list.map((p) => `npc:${p.id}`));
      for (const a of [...session.actors]) if (a.id.startsWith('npc:') && !want.has(a.id) && !crowd?.owns(a.id) && !insideOwned.has(a.id)) session.removeActor(a.id);
      list.forEach((p, i) => {
        const id = `npc:${p.id}`;
        if (session.actors.some((a) => a.id === id)) return;
        const pl = session.player;
        const ang = (([...p.id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 360) * Math.PI) / 180 + i;
        const spot = session.nearestFree(pl, pl.x + Math.cos(ang) * 2.6, pl.y + Math.sin(ang) * 2.6, 4) ?? null;
        if (!spot) return;
        const spec = specFromActorLook({ ...fighterLook(`${p.name} ${p.description}`, '', 'npc'), mood: p.mood || 'calm' }, p.heightM, ITEM_TEMPLATES);
        const a = session.addActor({ id, name: p.name, spec, at: [spot.x, spot.y], heightM: p.heightM, pose: 'stand', behavior: 'stand', route: [], wait: 4 });
        session.lookAt(a, pl);
      });
    };
    const syncWorld = () => {
      if (!bridge) return;
      syncPeople();
      syncVehicles();
      session.setFloorItems(bridge.floorItems(), layoutSpots);
      const st = bridge.strength();
      session.athletic = st.athletic;
      session.strength = st.strength;
    };
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    const saveLayout = () => {
      if (!bridge) return;
      if (saveTimer) clearTimeout(saveTimer);
      if (outside) return;
      saveTimer = setTimeout(() => bridge.saveLayout(place.id, session.layout()), 400);
    };
    session.onEvent = (e: GameEvent) => {
      if (e.type === 'exit') {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = null;
        if (!outside) bridge?.saveLayout(place.id, session.layout());
        return onExit(e.to, e.arrive, e.label);
      }
      if (e.type === 'edge') return onEdge(e.x, e.y);
      if (e.type === 'board') {
        const v = session.vehicles.find((x) => x.id === e.id);
        if (quietBoard || !bridge?.board) return;
        if (v?.def.cls === 'ship') {
          session.dismount(false);
          return onAboard(e.id);
        }
        void bridge.board(e.id);
        showToast(v?.def.cls === 'mount' ? `You swing up onto ${v.name}. Push the stick to ride; hold Jump to gallop.` : `You are on the ${v?.def.name ?? 'cart'}.`);
        return;
      }
      if (e.type === 'unboard') {
        const v = session.vehicles.find((x) => x.id === e.id);
        if (scene.origin && bridge?.unboard) bridge.unboard(e.id, [scene.origin[0] + e.y, scene.origin[1] + e.x], v?.fatigue ?? 0);
        if (e.thrown) showToast(`Thrown from ${v?.name ?? 'the saddle'}!`);
        return;
      }
      if (e.type === 'ship') {
        const st = bridge?.ship?.() ?? null;
        if (!st) return showToast('This ship is not on the water.');
        if (e.verb === 'ashore') {
          if (shipSpeed.value > 0.3) return showToast('Drop anchor first: she is still moving.');
          return onAshore();
        }
        if (!st.captain) return showToast('The crew answers to the captain, not to you.');
        if (e.verb === 'helm') {
          helm.value = true;
          return;
        }
        const set = e.verb === 'sail:set' ? { sail: 1 } : e.verb === 'sail:furl' ? { sail: 0 } : e.verb === 'anchor:drop' ? { anchored: true } : { anchored: false };
        const why = bridge?.sail?.(set);
        showToast(
          why ??
            (e.verb === 'sail:set'
              ? st.anchored
                ? 'The sail fills, but the anchor still holds her.'
                : 'The sail fills and she gathers way.'
              : e.verb === 'sail:furl'
                ? 'The sail comes down.'
                : e.verb === 'anchor:drop'
                  ? 'The anchor splashes down and bites.'
                  : 'The anchor comes up, dripping.'),
        );
        return;
      }
      if (e.type === 'micro') {
        const pr = session.grid.props[e.index];
        if (!pr) return;
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = null;
        if (!outside) bridge?.saveLayout(place.id, session.layout());
        return onMicro(e.kind, { placeId: place.id, index: e.index, at: [pr.r, pr.c] }, session.player.heightM * session.unitM);
      }
      if (e.type === 'crush') {
        showToast(`Crunch: the ${e.name} breaks under your foot.`);
        return;
      }
      if (e.type === 'stomp') {
        if (e.dodged) return showToast(`${e.name} throws themselves clear of your foot!`);
        showToast(`Your foot comes down on ${e.name}!`);
        bridge?.trampled?.(e.name);
        return;
      }
      if (e.type === 'fight') {
        if (!fight) return showToast('Fights need a tracked chat.');
        const why = fight.start(e.id);
        if (why) showToast(why);
        return;
      }
      if (e.type === 'fall') {
        // Game feel: dust where you land, and a squash.
        renderer.squash(session.player);
        renderer.puff(session.player.x, session.player.y, session.player.z, 'dust', e.harm ? 10 : 6);
        audio.play('fall', e.harm ? 1.3 : 0.8);
        if (e.harm) audio.buzz('fall');
      }
      if (e.type === 'did' && /^(opened|closed) /.test(e.text)) audio.play('door');
      if (e.type === 'extra') return onExtra(e.verb, e.target);
      if (e.type === 'talk' && (crowd?.owns(e.id) || e.id.startsWith('town:'))) meetInStreet(e.id, e.name);
      onGameEvent(e, session, bridge, saveLayout);
    };
    /** Talking to someone in the street: they stop, turn to you, and become someone the story knows. */
    const meetInStreet = (actorId: string, name: string) => {
      const rid = crowd?.personOf(actorId)?.id ?? (actorId.startsWith('town:') ? actorId.slice(5) : null);
      const a = session.actors.find((x) => x.id === actorId);
      if (!rid || !a || !bridge?.town) return;
      const p = session.player;
      const near: [number, number] = scene.origin ? [p.y + scene.origin[0], p.x + scene.origin[1]] : [NaN, NaN];
      const npcId = bridge.town.meet(rid, near);
      crowd?.release(actorId);
      insideOwned.delete(actorId);
      if (npcId && actorId !== `npc:${npcId}`) {
        // The same person, now under their story id (the person card and their bark bank follow it).
        session.removeActor(actorId);
        const b = session.addActor({ id: `npc:${npcId}`, name, spec: a.spec, at: [a.x, a.y], heightM: a.heightM, pose: 'stand', behavior: 'stand', route: [], wait: 4 });
        session.lookAt(b, p);
      } else session.lookAt(a, p);
    };
    /** The tavern's keeper on the map (an `npc:` actor), when there is one. */
    const keeperActor = () => {
      const t = bridge?.tavern?.();
      return t?.keeperId ? (session.actors.find((a) => a.id === `npc:${t.keeperId}`) ?? null) : null;
    };
    const isHearth = (pr: { def: { art: unknown } }) => !!pr.def.art && typeof pr.def.art === 'object' && (pr.def.art as { paint?: string }).paint === 'hearth';
    session.extraVerbs = (t) => [...tavernVerbs(t), ...menuVerbs(t), ...streetVerbs(t)];
    /** In the street: a coin for a beggar. */
    const streetVerbs = (t: Target): Verb[] => {
      if (t.kind === 'actor' && crowd?.personOf(t.id)?.kind === 'beg') return [{ id: 'x:alms', label: 'Give a coin' }];
      // A shut door of the town: knock, and someone inside may answer.
      if (t.kind === 'prop' && bridge?.town?.knock) {
        const pr = session.grid.props[t.index];
        if (pr?.id === 'house-door' && pr.locked && typeof pr.params.building === 'string') return [{ id: 'x:knock', label: 'Knock' }];
      }
      return [];
    };
    /** Menus inside Play: a person's card from tapping them, crafts and cooking at the place itself. */
    const menuVerbs = (t: Target): Verb[] => {
      if (!bridge?.openSheet) return [];
      if (t.kind === 'actor' && t.id.startsWith('npc:') && bridge.openPerson) return [{ id: 'm:person', label: 'What you know' }];
      if (t.kind === 'prop') {
        const pr = session.grid.props[t.index];
        const word = pr?.def.verbs.find((v) => STATION.test(v));
        if (word) return [{ id: `x:craft:${word}`, label: word.charAt(0).toUpperCase() + word.slice(1) }];
      }
      return [];
    };
    const tavernVerbs = (t: Target): Verb[] => {
      if (!bridge?.tavern?.()) return [];
      const out: Verb[] = [];
      if (t.kind === 'actor') {
        const k = keeperActor();
        if (k && t.id === k.id) {
          const job = plates.value;
          if (!job) out.push({ id: 'x:work', label: 'Ask for work' });
          else if (job.done) out.push({ id: 'x:paid', label: 'Job done' });
        }
        if (t.id.startsWith('patron:') || t.id.startsWith('town:') || (t.id.startsWith('npc:') && (!k || t.id !== k.id))) out.push({ id: 'x:dice', label: 'Dice' });
        if (plates.value?.carrying && (t.id.startsWith('patron:') || t.id.startsWith('town:'))) out.push({ id: 'x:serve', label: 'Serve a plate' });
      } else if (t.kind === 'prop') {
        const pr = session.grid.props[t.index];
        if (!pr) return out;
        if (isHearth(pr)) out.push({ id: 'x:log', label: 'Add wood' });
        const job = plates.value;
        if (job && !job.done && !job.carrying && /counter|bar/.test(pr.id)) out.push({ id: 'x:plate', label: 'Take a plate' });
        if (job?.carrying && /table/.test(pr.id)) out.push({ id: 'x:serve', label: 'Serve the plate' });
      }
      return out;
    };
    const onExtra = (verb: string, t: Target) => {
      const name = t.kind === 'actor' ? (session.actors.find((a) => a.id === t.id)?.name ?? 'them') : '';
      if (verb.startsWith('x:craft:')) {
        // At the hearth or the bench itself: the crafts screen opens over the place.
        bridge?.did?.(`set to work at the ${t.kind === 'prop' ? session.nameOf(t) : 'bench'}`);
        void bridge?.openSheet?.('crafts');
        return;
      }
      switch (verb) {
        case 'x:alms': {
          bridge?.did?.(`gave a coin to ${name}, a beggar in the street`);
          audio.play('coin');
          say(t.kind === 'actor' ? t.id : 'player', ALMS[Math.floor(Math.random() * ALMS.length)]!, performance.now());
          return;
        }
        case 'x:knock': {
          const pr = t.kind === 'prop' ? session.grid.props[t.index] : undefined;
          const b = pr && typeof pr.params.building === 'string' ? pr.params.building : null;
          if (!b) return;
          audio.play('knock');
          const answer = bridge?.town?.knock?.(b) ?? null;
          bridge?.did?.(`knocked at a shut door${answer ? ', and someone answered from inside' : ''}`);
          setTimeout(() => !disposed && showToast(answer ? `From inside: "${answer}"` : 'You knock. Nobody answers.'), 900);
          return;
        }
        case 'x:log':
          bridge?.addLog?.();
          audio.play('log');
          renderer.puff(session.player.x, session.player.y, session.player.z, 'dust', 4);
          return showToast('You set a log on the fire. It catches with a crackle.');
        case 'x:work':
          plates.value = new PlatesJob();
          bridge?.did?.(`asked ${name} for work`);
          return showToast(`${name}: "Plates, then. Three tables waiting. Do it and there's a hot meal and a bed in it."`);
        case 'x:plate':
          if (plates.value) {
            audio.play('plate');
            showToast(plates.value.take());
            plates.value = Object.assign(Object.create(PlatesJob.prototype) as PlatesJob, plates.value);
          }
          return;
        case 'x:serve':
          if (plates.value) {
            audio.play('plate');
            showToast(plates.value.serve());
            plates.value = Object.assign(Object.create(PlatesJob.prototype) as PlatesJob, plates.value);
          }
          return;
        case 'x:paid':
          plates.value = null;
          audio.play('coin');
          bridge?.jobDone?.(name);
          return showToast(`${name} sets down a bowl of stew and a key on a string. "Fair work. Room at the top of the stairs."`);
        case 'x:dice': {
          const r = diceRound();
          audio.play('dice');
          const sum = (d: [number, number]) => d[0] + d[1];
          bridge?.diced?.(name, r.result);
          return showToast(`You throw ${r.mine.join(' and ')} (${sum(r.mine)}), ${name} throws ${r.theirs.join(' and ')} (${sum(r.theirs)}). ${r.result === 'win' ? 'You win!' : r.result === 'lose' ? 'You lose.' : 'A draw.'}`);
        }
      }
    };
    /** The menus from the tap-yourself ring and a person's ring (no walking: they are in your head or hands). */
    menuAction = (verb: string, t: Target) => {
      const p = session.player;
      if (verb === 'm:person' && t.kind === 'actor') {
        void bridge?.openPerson?.(t.id.slice(4));
        return;
      }
      if (verb === 'm:things') {
        // Rummaging takes a moment: down on one knee, a little time passes, the world keeps going.
        const was = p.pose;
        session.act({ kind: 'self' }, 'pose:kneel');
        audio.play('step', 0.6);
        bridge?.passTime?.(20);
        rummaging.value = true;
        showToast('You go through your things…');
        const id = setTimeout(() => {
          rummaging.value = false;
          void bridge?.openSheet?.('inventory').then(() => {
            if (session.player.pose === 'kneel' && was !== 'kneel') session.act({ kind: 'self' }, was === 'stand' ? 'stand' : `pose:${was}`);
          });
        }, 900);
        thunders.push(id);
        return;
      }
      if (verb === 'm:self') {
        // Stopping to feel your body: the world dims around you while you take stock.
        selfOpen.value = true;
        void bridge?.openSheet?.('self').then(() => (selfOpen.value = false));
        return;
      }
      if (verb === 'm:map') {
        audio.play('door', 0.3);
        void bridge?.openSheet?.('map');
        return;
      }
      if (verb === 'm:magic') void bridge?.openSheet?.('magic');
    };
    const unwatchWorld = bridge?.watch(syncWorld);
    void (outside ? Promise.resolve(null) : (bridge?.loadLayout(place.id) ?? Promise.resolve(null)))
      .then((l) => {
        if (disposed || !l) return;
        session.applyLayout(l);
        layoutSpots = l.items ?? {};
      })
      .catch(() => undefined)
      .finally(syncWorld);
    const input = (): MoveInput => {
      const k = keyDirection(prefs.value.keys, held);
      if (k.dx || k.dy) return k;
      return { dx: stick.current.dx, dy: stick.current.dy };
    };
    const renderer = new IsoRenderer(session, pack, input);
    // Sound and touch (phase E): one sound engine for the whole game view; browsers start it on the first tap.
    const audio = gameAudio();
    const soundPrefs = () => {
      const base = opts.sound ?? { sound: true, music: true, volume: 0.6, haptics: true };
      return { ...base, sound: base.sound && !prefs.value.muted };
    };
    audio.setPrefs(soundPrefs());
    const wake = () => audio.wake();
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('keydown', wake, true);
    renderer.calm = prefs.value.calm || (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    const unprefs = prefs.subscribe((pr) => {
      renderer.calm = pr.calm || (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
      audio.setPrefs(soundPrefs());
    });
    // G7: aboard a ship the deck is a moving place: the crew walks its stations and the sea goes by.
    let voyage: ((dt: number) => void) | null = null;
    if (scene.ship && bridge?.ship) {
      const ship = scene.ship;
      const stationAt = (id: string) => {
        const pr = session.grid.props.find((x) => x.id === id);
        // Beside it on the far side, so a sailor at work never stands between the player and the station.
        return pr ? ([pr.c - 0.4, pr.r + 0.5] as [number, number]) : null;
      };
      // The wheel is the captain's: the crew works the mast, the anchor, the hatch and the gangplank.
      const route = ['mast', 'anchor', 'trapdoor', 'gangplank'].map(stationAt).filter((x): x is [number, number] => !!x);
      if (place.id === scene.storeys[0]!.id)
        ship.crew.forEach((cm, i) => {
          const look = fighterLook(cm.name, '', 'player');
          const start = route[i % Math.max(1, route.length)] ?? place.spawn;
          const spot = session.nearestFree(session.player, start[0] + 0.6, start[1], 3) ?? { x: place.spawn[0], y: place.spawn[1] };
          session.addActor({
            id: `crew-${i}`,
            name: cm.name,
            spec: specFromActorLook({ ...look, mood: cm.mood === 'steady' ? 'calm' : 'sullen' }, 1.7, ITEM_TEMPLATES),
            at: [spot.x, spot.y],
            heightM: 1.7,
            pose: 'stand',
            behavior: route.length > 1 ? 'routine' : 'stand',
            route: [...route.slice(i % route.length), ...route.slice(0, i % route.length)],
            wait: 6 + i * 2,
          });
        });
      const def = VEHICLE_DEFS[bridge.ship()?.type ?? 'cog'] ?? VEHICLE_DEFS.cog!;
      let st = bridge.ship();
      let poll = 0;
      let speed = 0;
      let foam = 0;
      const moved = { dx: 0, dy: 0 };
      // Time at sea runs like time in the wild: faster than in town (1 real second = 10 game seconds).
      const SEA_TIME = 10;
      voyage = (dt) => {
        poll -= dt;
        if (poll <= 0) {
          st = bridge.ship?.() ?? st;
          poll = 0.5;
        }
        if (!st) return;
        const want = sailSpeed(def, st, st.wind);
        speed += (want - speed) * Math.min(1, dt * 0.4);
        if (st.anchored) speed *= Math.max(0, 1 - dt * 2);
        shipSpeed.value = Math.round(speed * 100) / 100;
        session.drift = speed > 0.05 ? headingStep(st.heading, speed) : null;
        const step = headingStep(st.heading, speed * dt * SEA_TIME);
        moved.dx += step.dx;
        moved.dy += step.dy;
        if (Math.hypot(moved.dx, moved.dy) >= 50) {
          bridge.sailed?.(moved.dx, moved.dy);
          moved.dx = 0;
          moved.dy = 0;
        }
        // Foam slides past the hull the other way: the sea moves, the deck stays under your feet.
        foam -= dt;
        if (speed > 0.15 && foam <= 0) {
          foam = Math.max(0.05, 0.4 - speed * 0.1);
          const g = session.grid;
          const x = Math.random() * g.cols;
          const y = Math.random() * g.rows;
          const [r, c] = [Math.floor(y), Math.floor(x)];
          if (g.floor[r * g.cols + c]?.startsWith('water')) {
            const back = headingStep(st.heading, -Math.min(2.5, speed));
            // Screen space: x east is the map's +x (columns), y south is +y (rows).
            session.streak({ x, y, z: 0 }, { x: x + back.dx, y: y + back.dy, z: 0 }, 0.9, { lift: 0, color: 0xe8f4ff });
          }
        }
      };
    }
    // G6: fights play on this map. Without a tracked chat there are no rules to fight by.
    const fight = bridge?.fight ? new MapFight(session, bridge.fight) : null;
    if (!fight && voyage) renderer.onTick = voyage;
    fightSig.value = fight;
    fightPop.value = null;
    if (fight) {
      fight.onEvent = (e) => {
        if (e.type === 'start') {
          showToast(e.text);
          // A fight breaking out can spook the horse under you.
          session.spook(1);
        } else if (e.type === 'line' && e.at) {
          const w = floatWord(e.kind, e.text);
          if (w) {
            const sp = renderer.screenOf(e.at.x, e.at.y);
            floatText(w.word, sp.x, sp.y - 70 * renderer.zoom, w.tone);
            // Game juice: a hit lands with a short freeze and a shake.
            if (w.tone === 'hit') {
              const hard = e.kind === 'fall' || e.kind === 'shove';
              renderer.hit(hard ? 1.4 : 1);
              audio.play(hard ? 'fall' : 'hit');
              // The phone jolts when someone else lands a blow (most often on you).
              if (e.actor !== 'player') audio.buzz(hard ? 'hard' : 'hit');
            }
          }
        } else if (e.type === 'over') {
          fightPop.value = null;
          showToast(e.player === 'dead' ? 'You fall, and do not get up.' : e.summary);
          bridge?.fight?.told(e.summary);
        }
      };
      renderer.onTick = (dt) => {
        voyage?.(dt);
        fight.update(dt);
        if (fightVer.value !== fight.version) fightVer.value = fight.version;
      };
    }
    const initial: Quality = prefs.value.quality === 'auto' ? 'full' : prefs.value.quality;
    actualQuality.value = initial;
    let started = 0;
    let lowSeconds = 0;
    renderer.onStats = (s) => {
      stats.value = { ...s };
      if (prefs.value.quality !== 'auto' || renderer.getQuality() === 'light' || document.visibilityState !== 'visible') return;
      if (performance.now() - started < 3000) return;
      lowSeconds = s.fps < 48 ? lowSeconds + 1 : 0;
      if (lowSeconds >= 3) {
        // Step down one tier at a time: full, then balanced, then lighter.
        const next: Quality = renderer.getQuality() === 'full' ? 'balanced' : 'light';
        renderer.setQuality(next);
        actualQuality.value = next;
        lowSeconds = 0;
        started = performance.now();
        if (next === 'light') showToast('Switched to the lighter mode for smoother play. Change it in the menu.');
      }
    };

    const onKey = (e: KeyboardEvent, down: boolean) => {
      if (isTyping(e)) return;
      if (down && rebinding.value) {
        e.preventDefault();
        e.stopPropagation();
        if (e.code !== 'Escape') setPrefs({ keys: rebind(prefs.value.keys, rebinding.value, e.code) });
        rebinding.value = null;
        return;
      }
      const action = actionFor(prefs.value.keys, e.code);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      if (['up', 'down', 'left', 'right', 'slow'].includes(action)) {
        if (down) held.add(e.code);
        else held.delete(e.code);
        return;
      }
      if (action === 'jump' && session.riding) {
        // Held while riding: the fastest gait.
        session.sprint = down;
        return;
      }
      if (!down || e.repeat) return;
      if (action === 'jump') session.jump();
      else if (action === 'crouch') session.toggleCrouch();
      else if (action === 'interact') {
        const t = session.nearestTarget();
        if (t) {
          const at = renderer.screenOfTarget(t);
          openRing(session, t, at.x, at.y, bridge);
        } else showToast('Nothing within reach.');
      } else if (action === 'pause') togglePause(handle.current);
      else if (action === 'zoomIn') renderer.setZoom(renderer.zoom * 1.15);
      else if (action === 'zoomOut') renderer.setZoom(renderer.zoom / 1.15);
      else if (action === 'menu') menuOpen.value = !menuOpen.value;
    };
    const kd = (e: KeyboardEvent) => onKey(e, true);
    const ku = (e: KeyboardEvent) => onKey(e, false);
    const blur = () => held.clear();
    window.addEventListener('keydown', kd, true);
    window.addEventListener('keyup', ku, true);
    window.addEventListener('blur', blur);

    // Taps walk, two fingers pinch to zoom, the wheel zooms.
    const pointers = new Map<number, { x: number; y: number; t: number; sx: number; sy: number; long: boolean }>();
    let longTimer: ReturnType<typeof setTimeout> | null = null;
    let pinch: { d: number; zoom: number } | null = null;
    const el = host.current!;
    const local = (e: PointerEvent) => {
      const b = el.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'touch') touchUi.value = true;
      const p = local(e);
      const rec = { ...p, sx: p.x, sy: p.y, t: performance.now(), long: false };
      pointers.set(e.pointerId, rec);
      // Long press: describe what you do to it, in your own words.
      if (longTimer) clearTimeout(longTimer);
      longTimer = setTimeout(() => {
        if (pointers.size !== 1 || Math.hypot(rec.x - rec.sx, rec.y - rec.sy) > 12) return;
        rec.long = true;
        const t = renderer.hitTest(rec.sx, rec.sy);
        const name = t && t.kind !== 'floor' ? (t.kind === 'self' ? 'yourself' : `the ${session.nameOf(t)}`) : 'here';
        ring.value = null;
        describe.value = { text: '', placeholder: `What do you do with ${name}?` };
      }, 550);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), zoom: renderer.zoom };
      }
    };
    const moveP = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      Object.assign(p, local(e));
      if (pinch && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        renderer.setZoom((pinch.zoom * Math.hypot(a!.x - b!.x, a!.y - b!.y)) / Math.max(1, pinch.d));
      }
    };
    const up = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (!p) return;
      if (pinch) {
        if (pointers.size < 2) pinch = null;
        return;
      }
      if (longTimer) clearTimeout(longTimer);
      longTimer = null;
      if (p.long) return;
      const moved = Math.hypot(p.x - p.sx, p.y - p.sy);
      if (moved < 12 && performance.now() - p.t < 400 && fight?.active) {
        // In a fight: tap yourself, a fighter or the ground for the fight's popovers.
        if (fightPop.value) {
          fightPop.value = null;
          return;
        }
        const t = renderer.hitTest(p.x, p.y);
        if (!t) return;
        if (t.kind === 'self') fightPop.value = { kind: 'self', id: 'player', x: p.x, y: p.y };
        else if (t.kind === 'actor') {
          const cb = fight.combatantOf(t.id);
          const me = fight.combat?.combatants.player;
          if (!cb) return showToast(`${session.nameOf(t)} is not in the fight.`);
          fightPop.value = { kind: me && cb.side === me.side ? 'ally' : 'foe', id: cb.id, x: p.x, y: p.y };
        } else {
          const g = t.kind === 'floor' ? t : renderer.pick(p.x, p.y);
          if (g) fightPop.value = { kind: 'floor', id: '', x: p.x, y: p.y, to: { x: g.x, y: g.y } };
        }
        return;
      }
      if (moved < 12 && performance.now() - p.t < 400 && !session.paused) {
        // Tap: the floor walks there; a thing, a person or yourself opens the verb ring.
        if (ring.value) {
          ring.value = null;
          return;
        }
        const t = renderer.hitTest(p.x, p.y);
        if (!t) return;
        if (t.kind === 'floor') session.walkTo(t.x, t.y);
        else openRing(session, t, p.x, p.y, bridge);
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      renderer.setZoom(renderer.zoom * Math.exp(-e.deltaY * 0.0015));
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', moveP);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', (e) => pointers.delete(e.pointerId));
    el.addEventListener('wheel', wheel, { passive: false });

    const nav = navigator as Navigator & { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } };
    nav.keyboard
      ?.getLayoutMap()
      .then((m) => (layoutMap = m))
      .catch(() => undefined);

    // Real art the player painted and has not turned down stands in for the drawn props (phase D).
    const loadBaked = async () => {
      if (!bridge?.bakedArt) return;
      const all = await bridge.bakedArt(pack.id).catch(() => ({}) as Record<string, BakedArt>);
      bakedNow.value = all;
      const m = new Map<string, HTMLImageElement>();
      await Promise.all(
        Object.entries(all)
          .filter(([, a]) => a.kept !== false)
          .map(([id, a]) =>
            new Promise<void>((res) => {
              const img = new Image();
              img.onload = () => (m.set(id, img), res());
              img.onerror = () => res();
              img.src = a.src;
            }),
          ),
      );
      renderer.baked = m;
    };
    loadBaked()
      .then(() => renderer.init(el, initial))
      .then(() => {
        if (disposed) return renderer.destroy();
        started = performance.now();
        status.value = 'ready';
        if (opts.opening && scene.n === 0) {
          // The opening shot: the camera eases in from afar, one line of narration, and you have control.
          const to = renderer.zoom;
          renderer.easeZoom(to * 0.45, to, 2.6);
          showCaption(opts.opening);
        }
        skyTick(true);
        handle.current = { session, renderer, fight, close, audio, sky: () => lastSky, crowd };
        const ie = (g.ImmersiveEngine ??= {} as never);
        ie.game = handle.current;
      })
      .catch((err) => {
        console.error('[Immersive Engine] game failed to start', err);
        error.value = err instanceof Error ? err.message : String(err);
        status.value = 'error';
      });

    // First-time hints in the world: a soft glow on the thing and a few words, once per device.
    const shown = loadShown();
    let hintSince = 0;
    let hintScan = 0;
    let startAt: { x: number; y: number } | null = null;
    let raf = 0;
    const markShown = (id: HintId) => {
      shown.add(id);
      saveShown(shown);
      hint.value = null;
    };
    const hintFrame = (now: number) => {
      raf = requestAnimationFrame(hintFrame);
      if (!handle.current || session.paused || fight?.active) {
        if (hint.value) hint.value = null;
        return;
      }
      const p = session.player;
      startAt ??= { x: p.x, y: p.y };
      const cur = hint.value;
      if (cur) {
        // Walking a few steps answers the walk hint; the others fade after a while.
        if (cur.hint.id === 'walk' ? Math.hypot(p.x - startAt.x, p.y - startAt.y) > 1.2 : now - hintSince > 7000) return markShown(cur.hint.id);
        const at = cur.hint.target ? session.pointOf(cur.hint.target) : null;
        const sp = at ? renderer.screenOf(at.x, at.y) : null;
        if (sp && (Math.abs(sp.x - cur.x) > 0.5 || Math.abs(sp.y - cur.y) > 0.5)) hint.value = { ...cur, x: sp.x, y: sp.y };
        return;
      }
      if (now - hintScan < 400) return;
      hintScan = now;
      const h = nextHint(session, shown);
      if (!h) return;
      const at = h.target ? session.pointOf(h.target) : null;
      const sp = at ? renderer.screenOf(at.x, at.y) : { x: -1, y: -1 };
      hintSince = now;
      hint.value = { hint: h, x: sp.x, y: sp.y };
    };
    raf = requestAnimationFrame(hintFrame);

    // People talk (bark banks, played at once): a greeting when you walk up, chatter now and then.
    // Look ahead: walking toward a house door outdoors plans the building before you reach it.
    const greeted = new Set<string>();
    const lastLine = new Map<string, string>();
    const prefetched = new Set<string>();
    let nextChatter = performance.now() + 9000 + Math.random() * 8000;
    let lifeScan = 0;
    let crowdAt = 0;
    /** How many lanterns carried by others light the street, by quality. */
    const HELD_LIGHTS = { full: 6, balanced: 4, light: 2 } as const;
    let moodAt = 0;
    const crimesSeen = new Set<string>();
    let lastBell = -1;
    let townMood: { night: boolean; stranger: boolean; hour: number } | null = null;
    let raf2 = 0;
    const say = (actor: string, text: string, now: number) => {
      lastLine.set(actor, text);
      if (opts.sound?.voices && actor.startsWith('npc:') && !text.startsWith('…') && text !== '(murmuring)') {
        const who = session.actors.find((a) => a.id === actor);
        if (who) bridge?.speak?.(who.name, text);
      }
      const until = now + Math.max(2600, Math.min(6000, text.length * 70));
      bubbles.value = [...bubbles.value.filter((b) => b.actor !== actor).slice(-2), { key: ++bubbleKey, actor, text, until, x: -999, y: -999 }];
    };
    if (crowd) crowd.onSay = (id, text) => say(id, text, performance.now());
    const noticed = new Set<string>();
    const greetedAt = new Map<string, number>();
    let nextOverheard = performance.now() + 25000;
    let nextTime = performance.now() + 30000;
    let nextTavern = 0;
    let nextSky = 0;
    const thunders: ReturnType<typeof setTimeout>[] = [];
    // Lightning: thunder follows after the distance, quieter when far.
    renderer.onBolt = (d) => {
      thunders.push(setTimeout(() => audio.play('thunder', Math.max(0.3, 1 - d / 6)), d * 1000));
    };
    /** Living light: the ambient follows the sky and the hour; a carried torch lights the way. */
    const skyTick = (instant: boolean) => {
      const sky = scene.back ? null : bridge?.sky?.();
      if (!sky) return;
      const deck = !!scene.ship && !place.id.endsWith('~hold');
      // A test or a curious player can force the weather on screen: localStorage iee:game:weather = {"rain":1,...}.
      let forced: Partial<SkyState>;
      try {
        forced = JSON.parse(localStorage.getItem('iee:game:weather') ?? '{}') as Partial<SkyState>;
      } catch {
        forced = {};
      }
      const s = { ...sky, ...forced, outdoors: outside || deck };
      renderer.setAmbient(ambientFor(s, place.vibe.ambient), instant);
      const share = sunShare(s);
      renderer.setSun(share > 0 ? { az: s.sunAz, alt: s.sunAlt, share } : null);
      const c = s.carried ? CARRIED_LIGHT[s.carried.kind] : null;
      renderer.setCarriedLight(s.carried && c ? { radius: s.carried.radiusM, color: c.color, intensity: c.intensity, flicker: c.flicker, heightM: 1.1 } : null);
      renderer.setWeather({ rain: s.rain, snow: s.snow, wind: s.wind, fog: s.fog, thunder: !!s.thunder, outdoors: s.outdoors });
      const b = bridge?.body?.();
      const look = postFor({ sunAlt: s.sunAlt, outdoors: s.outdoors, rain: s.rain, pain: b?.pain ?? 0, fear: b?.fear ?? 0, drunk: b?.drunk ?? 0, cold: b?.cold ?? 0, calm: renderer.calm });
      // Taking stock of yourself: the world fades back while you feel your body.
      if (selfOpen.value) renderer.setPost({ ...look, drain: Math.max(look.drain, 0.7), vignette: look.vignette + 0.35 });
      else renderer.setPost(look);
      const clock = bridge?.clock?.();
      timeWord.value = clock ? timeWords(clock.seconds, s) : null;
      lastSky = s;
    };
    let nextBreath = 0;
    let nextGrowl = performance.now() + 25000;
    let bodyAt = 0;
    let nextHeart = 0;
    let stepFrom: { x: number; y: number } | null = null;
    let lastPatrons = -1;
    /** Actors inside who are playing music (a minstrel at the inn). */
    const performers = new Set<string>();
    let turned = false;
    /** The tavern's hours: patrons come and go, candles burn down, the fire dies without logs, closing time. */
    const tavernTick = (now: number) => {
      // A minstrel playing near: their tune, louder the closer you stand.
      {
        const p = session.player;
        let near = Infinity;
        if (crowd) for (const w of crowd.walkers.values()) if (w.person.kind === 'perform') near = Math.min(near, Math.hypot(w.actor.x - p.x, w.actor.y - p.y));
        for (const a of session.actors) if (performers.has(a.id)) near = Math.min(near, Math.hypot(a.x - p.x, a.y - p.y));
        audio.setLute(near === Infinity ? 0 : Math.max(0, 1 - near / 18));
      }
      const t = bridge?.tavern?.();
      const clock = bridge?.clock?.();
      const weather = bridge?.weather?.() ?? { rain: 0, wind: 0 };
      // Shops shut at night and open in the morning: their street doors follow the hours.
      if (outside && bridge?.town?.shut) {
        const shut = new Set(bridge.town.shut());
        for (const pr of session.grid.props) {
          const b = pr.id === 'house-door' ? pr.params.building : undefined;
          if (typeof b === 'string') pr.locked = shut.has(b);
        }
      }
      if (!t || !clock) {
        // Any other building of the town: whoever's day has them in it (the smith at the forge, a customer, the
        // family at home, the faithful at prayers).
        if (!outside && bridge?.town?.inside) {
          const folk = bridge.town.inside() ?? [];
          if (folk.length || insideOwned.size) syncInside(folk);
        }
        renderer.setLightLevels(1, 1);
        audio.setAmbience(ambienceFor({ outside, tavern: false, patrons: 0, fire: 0, ...weather, street: crowd?.walkers.size ?? 0 }));
        return;
      }
      const fire = fireLevel(clock.seconds - (t.lastLog ?? clock.seconds - 3600));
      renderer.setLightLevels(candleLevel(clock.hour), fire);
      // In a town, the room holds the townsfolk whose evening brought them here; elsewhere the stock patrons.
      // Decided on the first look and kept for the visit, so the room never swaps one crowd for the other.
      if (crowdSource === null) crowdSource = !outside && bridge?.town?.inside?.() ? 'town' : 'stock';
      const folk = crowdSource === 'town' ? (bridge?.town?.inside?.() ?? []) : null;
      const want = folk ? folk.length : Math.min(PATRONS.length, patronsAt(clock.hour));
      audio.setAmbience(ambienceFor({ outside, tavern: true, patrons: want, fire, ...weather }));
      if (folk) syncInside(folk);
      else if (want !== lastPatrons) {
        lastPatrons = want;
        for (const a of [...session.actors]) if (a.id.startsWith('patron:') && Number(a.id.slice(7)) >= want) session.removeActor(a.id);
        const seats = session.grid.props.filter((pr) => pr.def.seatM);
        for (let i = 0; i < want; i++) {
          const id = `patron:${i}`;
          if (session.actors.some((a) => a.id === id)) continue;
          const def = PATRONS[i]!;
          const seat = seats[(i * 3 + 1) % Math.max(1, seats.length)];
          const pl = session.player;
          // On the chair itself (it blocks that tile already), so the room's walkways stay clear.
          const spot = seat ? { x: seat.c + 0.5, y: seat.r + 0.5 } : session.nearestFree(pl, pl.x + 3 + i, pl.y + 2, 4);
          if (!spot) continue;
          const spec = specFromActorLook(actorLookSchema.parse(def.look), 1.7, ITEM_TEMPLATES);
          session.addActor({ id, name: def.name, spec, at: [spot.x, spot.y], heightM: 1.7, pose: seat ? 'sit' : 'stand', behavior: 'stand', route: [], wait: 6 });
        }
      }
      // Heads turn when you come in: one after another, the room looks at the stranger.
      if (!turned) {
        turned = true;
        session.actors.forEach((a, i) => setTimeout(() => !disposed && session.lookAt(a, session.player), 250 + i * 320));
      }
      if (closingTime(clock.hour) && !closingAsked.has(nightOf(clock.seconds))) {
        closingAsked.add(nightOf(clock.seconds));
        const k = keeperActor();
        const name = k?.name ?? 'The keeper';
        if (k) {
          session.lookAt(k, session.player);
          say(k.id, 'Closing up! A room for the night, or out the door with you.', now);
        }
        closingAsk.value = { keeper: name };
      }
    };
    /** Townsfolk inside a building (the inn's crowd): guests take the seats, staff stand about; they come and go by their day. */
    let crowdSource: 'town' | 'stock' | null = null;
    const syncInside = (folk: InsidePerson[]) => {
      performers.clear();
      for (const f of folk) if (f.kind === 'perform') performers.add(f.actorId);
      const want = new Set(folk.map((f) => f.actorId));
      for (const a of [...session.actors]) if (insideOwned.has(a.id) && !want.has(a.id)) {
        session.removeActor(a.id);
        insideOwned.delete(a.id);
      }
      const taken = new Set(session.actors.filter((a) => a.pose === 'sit').map((a) => `${Math.floor(a.x)},${Math.floor(a.y)}`));
      const seats = session.grid.props.filter((pr) => pr.def.seatM && !taken.has(`${pr.c},${pr.r}`));
      // Spots to stand about the room, spread out (not crowding the player): open floor in the player's room.
      const g = session.grid;
      const open: { x: number; y: number }[] = [];
      for (let r = 0; r < g.rows; r++)
        for (let c = 0; c < g.cols; c++) {
          const i = r * g.cols + c;
          if (!g.walk[i] || g.level[i] !== 0 || (g.room.length && g.room[i] !== g.room[Math.floor(session.player.y) * g.cols + Math.floor(session.player.x)])) continue;
          if (Math.hypot(c + 0.5 - session.player.x, r + 0.5 - session.player.y) < 1.6) continue;
          open.push({ x: c + 0.5, y: r + 0.5 });
        }
      let standing = session.actors.filter((a) => insideOwned.has(a.id) && a.pose !== 'sit').length;
      folk.forEach((f, i) => {
        if (session.actors.some((a) => a.id === f.actorId)) return;
        // Drinkers and the faithful take a seat (a bench, a pew); a customer stands at the counter.
        const guest = f.kind === 'tavern' || f.kind === 'worship';
        const seat = guest ? seats.shift() : undefined;
        // A full room: a few stand at the bar, the rest are told there is no room (they are not drawn).
        if (!seat && (guest || f.kind === 'errand') && standing >= 4) return;
        const pick = open.length ? open.splice((i * 7919 + f.id.length * 31) % open.length, 1)[0]! : null;
        const spot = seat ? { x: seat.c + 0.5, y: seat.r + 0.5 } : pick && session.nearestFree(session.player, pick.x, pick.y, 2);
        if (!spot) return;
        if (!seat) standing++;
        // Hats and hoods come off indoors.
        const look = { ...f.look, wears: ((f.look.wears as string[] | undefined) ?? []).filter((w) => !/^(hat|hood)\b/.test(w)) };
        const spec = specFromActorLook(actorLookSchema.parse(look), f.heightM, ITEM_TEMPLATES);
        session.addActor({ id: f.actorId, name: f.name, spec, at: [spot.x, spot.y], heightM: f.heightM, pose: seat ? 'sit' : 'stand', behavior: 'stand', route: [], wait: 6 });
        insideOwned.add(f.actorId);
      });
      lastPatrons = folk.length;
    };
    /** Body cues before words: breath fog in the cold, a shiver, a limp, a growling stomach; words only when serious. */
    const bodyTick = (now: number) => {
      if (!bridge?.body) return;
      if (now - bodyAt < 1000) return;
      bodyAt = now;
      const b = bridge.body();
      renderer.cues.shiver = b.cold >= 0.3 ? b.cold : 0;
      renderer.cues.limp = b.limp;
      const p = session.player;
      if (b.breath && now >= nextBreath) {
        nextBreath = now + 1600;
        renderer.puff(p.x, p.y, p.z, 'breath', 2);
      }
      if (b.hunger >= 0.5 && now >= nextGrowl) {
        nextGrowl = now + 40000 + Math.random() * 20000;
        say('player', '*grrrowl*', now);
      }
      need.value = b.serious;
      // Badly hurt: a heartbeat you hear and feel.
      if (b.hurt && now >= nextHeart) {
        nextHeart = now + 1100;
        audio.play('heart');
        audio.buzz('heart');
      }
      audio.setMood(fight?.active ? 'tense' : b.hurt ? 'sad' : 'calm');
    };
    const life = (now: number) => {
      raf2 = requestAnimationFrame(life);
      if (!handle.current) return;
      // Bubbles follow their speakers.
      if (bubbles.value.length) {
        const next = bubbles.value
          .filter((b) => b.until > now)
          .map((b) => {
            const a = b.actor === 'player' ? session.player : session.actors.find((x) => x.id === b.actor);
            if (!a) return null;
            const sp = renderer.screenOf(a.x, a.y);
            return { ...b, x: sp.x, y: sp.y - 62 * renderer.scale * (a.heightM / 1.7) };
          })
          .filter((b): b is NonNullable<typeof b> => !!b);
        const moved = next.length !== bubbles.value.length || next.some((b, i) => Math.abs(b.x - bubbles.value[i]!.x) > 0.5 || Math.abs(b.y - bubbles.value[i]!.y) > 0.5);
        if (moved) bubbles.value = next;
      }
      // Footsteps: one every 0.7 m walked.
      const pl = session.player;
      if (!pl.moving || pl.air) stepFrom = { x: pl.x, y: pl.y };
      else if (!stepFrom) stepFrom = { x: pl.x, y: pl.y };
      else if (Math.hypot(pl.x - stepFrom.x, pl.y - stepFrom.y) > 0.7) {
        stepFrom = { x: pl.x, y: pl.y };
        audio.play('step', outside ? 0.8 : 1);
      }
      if (crowd && !session.paused) {
        const dt = Math.min(0.1, (now - (crowdAt || now)) / 1000);
        crowd.cap = CROWD_CAP[actualQuality.value];
        crowd.update(dt, now);
        crowdAt = now;
        if (herd) {
          if (now >= moodAt) {
            moodAt = now + 1500;
            townMood = bridge?.town?.mood?.() ?? null;
            // A crime done here just now: the street cries out, witnesses are made, guards come.
            const cr = bridge?.town?.crime?.(crimesSeen) ?? null;
            if (cr) {
              crimesSeen.add(cr.id);
              crowd.outcry(cr.id, cr.cry, cr.severe, !!townMood?.night);
            }
            // The bells for the hours of prayer: morning, noon and evening.
            const hr = townMood ? Math.floor(townMood.hour) : -1;
            if (townMood && hr !== lastBell && [6, 12, 18].includes(hr) && townMood.hour - hr < 0.1) {
              lastBell = hr;
              [0, 1600, 3200].forEach((ms) => setTimeout(() => !disposed && audio.play('bell', 0.8), ms));
            }
            // After dark the nearest few lanterns light the street around those who carry them.
            const pl = session.player;
            const lanterns = townMood?.night
              ? [...crowd.walkers.values()]
                  .filter((w) => ((w.person.look as { holds?: string[] }).holds ?? []).includes('lantern'))
                  .map((w) => ({ id: w.actor.id, d: Math.hypot(w.actor.x - pl.x, w.actor.y - pl.y) }))
                  .filter((x) => x.d < 24)
                  .sort((a, b) => a.d - b.d)
                  .slice(0, HELD_LIGHTS[actualQuality.value])
              : [];
            renderer.setHeldLights(lanterns.map((x) => ({ id: x.id, def: { ...CARRIED_LIGHT.lantern!, radius: 4.5, heightM: 1 } })));
          }
          const pl = session.player;
          herd.update(dt, { night: !!townMood?.night, alarm: !!fight?.active, stranger: townMood?.stranger ?? true, playerRunning: pl.moving && Math.hypot(pl.vel.x, pl.vel.y) > 2.2 });
        }
      }
      if (now - lifeScan < 300 || session.paused || fight?.active || !bridge) return;
      lifeScan = now;
      const p = session.player;
      // One bark bank per look: the greeting, chatter and reactions all come from the bank written for how you look now.
      const lookNow = bridge.looks?.().join(', ') ?? '';
      if (bridge.bark) {
        for (const a of session.actors) {
          if (!a.id.startsWith('npc:') || greeted.has(a.id)) continue;
          if (Math.hypot(a.x - p.x, a.y - p.y) > 2.2) continue;
          const line = bridge.bark(a.id.slice(4), 'greet', lookNow);
          if (!line) continue;
          greeted.add(a.id);
          greetedAt.set(a.id, now);
          session.lookAt(a, p);
          say(a.id, line, now);
          break;
        }
        if (now >= nextChatter) {
          nextChatter = now + 14000 + Math.random() * 16000;
          const near = session.actors.filter((a) => a.id.startsWith('npc:') && Math.hypot(a.x - p.x, a.y - p.y) < 9);
          const a = near[Math.floor(Math.random() * near.length)];
          if (a) {
            const kind = (['idle', 'work', 'work', 'complain'] as const)[Math.floor(Math.random() * 4)]!;
            const line = bridge.bark(a.id.slice(4), kind, lookNow);
            if (line && line !== lastLine.get(a.id)) say(a.id, line, now);
          }
        }
      }
      // Felt time: the clock runs while you are on the map (three game minutes for every half minute of play).
      if (bridge.passTime && now >= nextTime) {
        nextTime = now + 30000;
        bridge.passTime(180);
      }
      if (now >= nextSky) {
        nextSky = now + 1000;
        skyTick(false);
      }
      if (now >= nextTavern) {
        nextTavern = now + 2000;
        tavernTick(now);
      }
      bodyTick(now);
      // People notice how you look when you come near: a reaction, and they remember it.
      if (bridge.bark && lookNow) {
        for (const a of session.actors) {
          if (!a.id.startsWith('npc:') || noticed.has(a.id) || now - (greetedAt.get(a.id) ?? Infinity) < 3200) continue;
          if (Math.hypot(a.x - p.x, a.y - p.y) > 3.5) continue;
          const line = bridge.bark(a.id.slice(4), 'react', lookNow);
          if (!line) continue;
          noticed.add(a.id);
          bridge.noticed?.(a.id.slice(4), lookNow);
          say(a.id, line, now);
          break;
        }
      }
      // Overheard talk: two of them speak to each other; near enough you hear it all, further only some.
      if (bridge.chat && now >= nextOverheard) {
        nextOverheard = now + 20000 + Math.random() * 20000;
        const talkers = session.actors.filter((a) => a.id.startsWith('npc:'));
        const a = talkers[Math.floor(Math.random() * talkers.length)];
        const c = a ? bridge.chat(a.id.slice(4)) : null;
        if (a && c) {
          const d = Math.hypot(a.x - p.x, a.y - p.y);
          const heard = overheard(c.line, d);
          const listener = session.actors.find((x) => x !== a && (x.name === c.to || x.id.startsWith('patron:')));
          if (listener) session.lookAt(a, listener);
          say(a.id, heard.text, now);
          if (heard.whole && c.lead) bridge.heard?.(`overheard ${a.name} tell ${c.to}: "${c.line}"`);
        }
      }
      if (outside && bridge.prefetch) {
        for (const pr of session.grid.props) {
          const b = pr.params.building;
          if (typeof b !== 'string' || prefetched.has(b)) continue;
          if (Math.hypot(pr.c + 0.5 - p.x, pr.r + 0.5 - p.y) > 7) continue;
          prefetched.add(b);
          bridge.prefetch(b);
        }
      }
    };
    raf2 = requestAnimationFrame(life);

    return () => {
      // Whatever goes wrong while tearing down, the renderer (and its GPU context) is freed and the handle dropped.
      try {
        teardown();
      } catch (error) {
        console.error('[Immersive Engine] game teardown failed', error);
      } finally {
        if (handle.current) renderer.destroy();
        handle.current = null;
        if (g.ImmersiveEngine) g.ImmersiveEngine.game = null;
      }
    };
    function teardown() {
      cancelAnimationFrame(raf2);
      unprefs();
      window.removeEventListener('pointerdown', wake, true);
      window.removeEventListener('keydown', wake, true);
      bubbles.value = [];
      need.value = null;
      closingAsk.value = null;
      disposed = true;
      cancelAnimationFrame(raf);
      hint.value = null;
      unwatch?.();
      unwatchWorld?.();
      if (saveTimer) {
        clearTimeout(saveTimer);
        bridge?.saveLayout(place.id, session.layout());
      }
      if (longTimer) clearTimeout(longTimer);
      for (const t of thunders) clearTimeout(t);
      menuAction = null;
      rummaging.value = false;
      selfOpen.value = false;
      ring.value = null;
      describe.value = null;
      fightSig.value = null;
      fightPop.value = null;
      helm.value = false;
      window.removeEventListener('keydown', kd, true);
      window.removeEventListener('keyup', ku, true);
      window.removeEventListener('blur', blur);
    }
  }, []);

  const s = stats.value;
  return (
    <div class={`iee-game ${prefs.value.stick === 'right' ? 'is-stick-right' : ''}`} data-testid="iee-game" data-status={status.value}>
      <div ref={host} class="iee-game__view" />
      {status.value === 'loading' && <div class="iee-game__center">Setting the scene…</div>}
      {status.value === 'error' && (
        <div class="iee-game__center">
          The game view could not start on this device.
          <br />
          <small>{error.value}</small>
        </div>
      )}
      <div class="iee-game__top">
        <button type="button" class="iee-game__btn" onClick={close} aria-label="Leave the game view" data-testid="iee-game-leave">
          ‹
        </button>
        <span class="iee-game__place" data-testid="iee-game-place">
          {scene.def.name}
        </span>
        {timeWord.value && (
          <span class="iee-game__time" data-testid="iee-game-time">
            {timeWord.value}
          </span>
        )}
        <button type="button" class={`iee-game__btn ${paused.value ? 'is-on' : ''}`} onClick={() => togglePause(handle.current)} aria-label={paused.value ? 'Resume' : 'Pause'} data-testid="iee-game-pause">
          {paused.value ? '▶' : '❚❚'}
        </button>
        <button type="button" class="iee-game__btn" onClick={() => (menuOpen.value = !menuOpen.value)} aria-label="Menu" data-testid="iee-game-menu-btn">
          ☰
        </button>
      </div>
      {prefs.value.fps && s && (
        <div class="iee-game__fps" data-testid="iee-game-fps">
          {s.fps} fps · {s.workMs} ms · {TIER_WORD[actualQuality.value]}
        </div>
      )}
      {paused.value && <div class="iee-game__paused">Paused</div>}
      {toast.value && <div class="iee-game__toast">{toast.value}</div>}
      {hint.value && <HintView />}
      <Bubbles />
      {need.value && (
        <div class="iee-game__need" data-testid="iee-game-need">
          {need.value}
        </div>
      )}
      {closingAsk.value && (
        <div class="iee-game__closing" data-testid="iee-game-closing">
          <p>{closingAsk.value.keeper} is closing up for the night.</p>
          <div class="iee-game__row">
            <button
              type="button"
              class="iee-game__tile"
              onClick={() => {
                opts.bridge?.closing?.('room', closingAsk.value?.keeper ?? 'the keeper');
                closingAsk.value = null;
              }}
              data-testid="iee-game-closing-room"
            >
              Take a room
            </button>
            <button
              type="button"
              class="iee-game__tile"
              onClick={() => {
                opts.bridge?.closing?.('leave', closingAsk.value?.keeper ?? 'the keeper');
                closingAsk.value = null;
                onExit(null, null, 'out');
              }}
              data-testid="iee-game-closing-leave"
            >
              Leave
            </button>
          </div>
        </div>
      )}
      <Captions hold={!!describe.value} />
      {!describe.value && !inFight() && (caption.value?.chips?.length ?? 0) > 0 && (
        <div class="iee-game__chips iee-game__chips--quick" data-testid="iee-game-quick-chips">
          {caption.value!.chips!.map((c) => (
            <button
              type="button"
              key={c}
              class="iee-game__chip"
              onClick={() => {
                ring.value = null;
                describe.value = { text: c, placeholder: 'Say or do something' };
              }}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      {!inFight() && (
        <button
          type="button"
          class="iee-game__say"
          onClick={() => {
            ring.value = null;
            describe.value = { text: '', placeholder: 'Say or do something' };
          }}
          aria-label="Say or do something"
          data-testid="iee-game-say"
        >
          💬
        </button>
      )}
      {touchUi.value && !inFight() && <Joystick stick={stick} />}
      {touchUi.value && !inFight() && (
        <button
          type="button"
          class="iee-game__jump"
          onClick={() => {
            const ss = handle.current?.session;
            if (!ss) return;
            if (ss.riding) ss.sprint = !ss.sprint;
            else ss.jump();
          }}
          aria-label="Jump"
          data-testid="iee-game-jump"
        >
          ⤒
        </button>
      )}
      <FightPanel />
      {scene.ship && <HelmPanel bridge={opts.bridge} />}
      <Floaters />
      <FightPopover cards={opts.bridge?.fight?.cards() ?? []} />
      <Ring handle={handle} bridge={opts.bridge} />
      <Describe bridge={opts.bridge} />
      <Menu handle={handle} backstage={opts.bridge?.openSheet} />
      {keysOpen.value && <KeysPanel />}
      {feltOff.value && <FeltOff bridge={opts.bridge} handle={handle} place={scene.def} />}
      {artOpen.value && (
        <ArtSheet
          bridge={opts.bridge}
          pack={scene.pack}
          ids={roomArt(handle.current?.session ?? null)}
          reload={() => {
            const ss = handle.current?.session;
            if (!ss) return;
            if (scene.origin === null) opts.bridge?.saveLayout(scene.def.id, ss.layout());
            onExit(scene.def.id, [ss.player.x, ss.player.y], 'here');
          }}
        />
      )}
    </div>
  );
}

/** Props you work at: tapping them opens the crafts screen there (a same-named story verb is replaced). */
const STATION = /^(cook|brew|bake|craft|forge|smith|sew|mend|tan|carve|work)\b/i;

/** Tap yourself: your things, taking stock of yourself, a spell if you know one, your map if you carry one. */
function selfMenus(bridge: GameBridge): Verb[] {
  const m = bridge.menus?.() ?? { spells: false, map: false };
  const out: Verb[] = [
    { id: 'm:things', label: 'Your things' },
    { id: 'm:self', label: 'Take stock' },
  ];
  if (m.spells) out.push({ id: 'm:magic', label: 'Cast' });
  if (m.map) out.push({ id: 'm:map', label: 'Your map' });
  return out;
}

/** In a fight the player moves only by fight actions, so the joystick and jump button step aside. */
function inFight(): boolean {
  void fightVer.value;
  return !!fightSig.value?.active;
}

function openRing(session: PlaceSession, t: Target, x: number, y: number, bridge?: GameBridge) {
  let verbs = session.verbsFor(t, t.kind === 'self' ? (bridge?.heldItems() ?? []) : []);
  if (t.kind === 'self' && bridge?.openSheet && !session.riding) verbs = [...selfMenus(bridge), ...verbs];
  if (!verbs.length) return;
  const name = t.kind === 'self' ? session.player.name : t.kind === 'floor' ? 'Here' : session.nameOf(t);
  ring.value = { target: t, name: name.charAt(0).toUpperCase() + name.slice(1), verbs, x, y, at: performance.now() };
}

function onGameEvent(e: GameEvent, session: PlaceSession, bridge: GameBridge | undefined, saveLayout: () => void) {
  switch (e.type) {
    case 'say':
      return showToast(e.text);
    case 'story':
      describe.value = { text: e.text, placeholder: 'Say what you do' };
      return;
    case 'talk':
      describe.value = { text: `I say to ${e.name}: "`, placeholder: `What do you say to ${e.name}?` };
      return;
    case 'layout':
      return saveLayout();
    case 'did':
      bridge?.did?.(e.text, e.big);
      return;
    case 'use': {
      if (!bridge?.use) return showToast('Eating and drinking need a tracked chat.');
      const r = bridge.use(e.id);
      showToast(r.ok ? `You ${r.text}.` : r.text);
      return;
    }
    case 'room': {
      const id = session.place.rooms[e.index]?.placeId;
      if (id) bridge?.enterRoom(id);
      return;
    }
    case 'search': {
      const found: string[] = [];
      for (const sec of e.secrets) {
        // Without a tracked character, an even chance.
        const ok = bridge ? bridge.search(sec.difficulty) : Math.random() < 0.5;
        if (!ok) continue;
        const text = session.reveal(sec.id);
        if (text) found.push(text);
      }
      showToast(found.length ? found.join(' ') : 'You search carefully and find nothing out of place.');
      bridge?.did?.(found.length ? `searched and found: ${found.join(' ')}` : 'searched and found nothing', found.length > 0);
      return;
    }
    case 'pickUp': {
      if (!bridge) return showToast('Items need a tracked chat.');
      const name = session.items.find((i) => i.id === e.id)?.name ?? 'it';
      const why = bridge.pickUp(e.id);
      showToast(why ?? `You pick up the ${name}.`);
      return;
    }
    case 'putDown': {
      if (!bridge) return;
      const held = bridge.heldItems().find((h) => h.id === e.id);
      const why = bridge.putDown(e.id);
      if (why) return showToast(why);
      session.placeItem({ id: e.id, name: held?.name ?? 'thing', kind: 'misc', template: '', x: e.x, y: e.y });
      saveLayout();
      return;
    }
    case 'fall': {
      const m = e.meters.toFixed(1);
      if (!e.harm) return showToast(`You drop ${m} m and land on your feet.`);
      const word = e.harm.type === 'bruise' ? 'bruised' : e.harm.type === 'fracture' ? 'a broken bone in your' : 'a crushed';
      showToast(`You fall ${m} m and land hard: ${word} ${e.harm.part}.`);
      bridge?.hurt({ type: e.harm.type, part: e.harm.part, severity: e.harm.severity, cause: `fell ${m} m` });
      bridge?.did?.(`fell ${m} m and landed hard (${e.harm.type}, ${e.harm.part})`, true);
      return;
    }
  }
}

function Ring({ handle, bridge }: { handle: { current: GameHandle | null }; bridge?: GameBridge }) {
  const r = ring.value;
  if (!r) return null;
  void bridge;
  const n = r.verbs.length;
  const radius = 62 + Math.max(0, n - 5) * 9;
  const vw = globalThis.innerWidth || 400;
  const vh = globalThis.innerHeight || 800;
  const cx = Math.min(Math.max(r.x, radius + 46), vw - radius - 46);
  const cy = Math.min(Math.max(r.y, radius + 70), vh - radius - 40);
  const pick = (v: Verb) => {
    ring.value = null;
    if (v.id.startsWith('m:')) return menuAction?.(v.id, r.target);
    handle.current?.session.act(r.target, v.id);
  };
  return (
    <div
      class="iee-game__ringscrim"
      onClick={() => {
        // The click that follows the opening tap lands on this scrim: ignore it.
        if (performance.now() - r.at > 350) ring.value = null;
      }}
      data-testid="iee-game-ring"
    >
      <div class="iee-game__ringname" style={{ left: `${cx}px`, top: `${cy}px` }}>
        {r.name}
      </div>
      {r.verbs.map((v, i) => {
        const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
        return (
          <button
            type="button"
            key={v.id}
            class="iee-game__verb"
            style={{ left: `${cx + Math.cos(a) * radius}px`, top: `${cy + Math.sin(a) * radius}px` }}
            onClick={(e) => {
              e.stopPropagation();
              pick(v);
            }}
            data-testid={`iee-verb-${v.id.replace(/[^a-z0-9]+/gi, '-')}`}
          >
            {v.label}
          </button>
        );
      })}
    </div>
  );
}

/** What the game view saw, for a "this felt off" report. */
function gameState(h: GameHandle, place: PlaceDef): Record<string, unknown> {
  const s = h.session;
  const p = s.player;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    place: { id: place.id, name: place.name },
    player: { x: round(p.x), y: round(p.y), z: round(p.z), pose: p.pose, moving: p.moving, seat: !!p.seat },
    actors: s.actors.map((a) => ({ id: a.id, name: a.name, x: round(a.x), y: round(a.y), pose: a.pose })),
    paused: s.paused,
    fight: !!h.fight?.active,
    caption: caption.value?.lines.map((l) => l.text) ?? null,
    toast: toast.value,
    bubbles: bubbles.value.map((b) => ({ actor: b.actor, text: b.text })),
    sounds: h.audio.recent.slice(-12),
    ambience: h.audio.ambience,
    prefs: { ...prefs.value, keys: undefined },
    view: { zoom: round(h.renderer.zoom), quality: actualQuality.value, fps: stats.value?.fps ?? null },
  };
}

function FeltOff({ bridge, handle, place }: { bridge?: GameBridge; handle: { current: GameHandle | null }; place: PlaceDef }) {
  const f = feltOff.value;
  if (!f) return null;
  const save = async () => {
    const h = handle.current;
    if (!bridge?.feltOff || !h) {
      feltOff.value = null;
      return showToast('Reports need a tracked chat.');
    }
    feltOff.value = { ...f, saving: true };
    try {
      const shot = await h.renderer.snapshot();
      const name = await bridge.feltOff(f.text, gameState(h, place), shot);
      showToast(`Saved for later: ${name}. Thank you.`);
    } catch (err) {
      showToast(`Could not save the report: ${err instanceof Error ? err.message : String(err)}`);
    }
    feltOff.value = null;
  };
  return (
    <div class="iee-game__scrim" onClick={() => !f.saving && (feltOff.value = null)}>
      <form
        class="iee-game__describe"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        data-testid="iee-game-felt-off"
      >
        <b>This felt off</b>
        <p class="iee-game__art-note">The last turn, what the game knows and a picture of the map are kept on this device and downloaded as a file. What broke the spell?</p>
        <textarea value={f.text} rows={3} placeholder="Optional: what felt wrong" ref={(el) => el?.focus()} onInput={(e) => (feltOff.value = { ...f, text: (e.target as HTMLTextAreaElement).value })} data-testid="iee-game-felt-off-text" />
        <div class="iee-game__row">
          <button type="button" class="iee-game__tile" disabled={f.saving} onClick={() => (feltOff.value = null)}>
            Cancel
          </button>
          <button type="submit" class="iee-game__tile" disabled={f.saving} data-testid="iee-game-felt-off-save">
            {f.saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** The props in this place that can take real art (drawn props standing on the floor), most important first. */
function roomArt(session: PlaceSession | null): { id: string; def: PropDef }[] {
  if (!session) return [];
  const seen = new Map<string, PropDef>();
  for (const pr of session.grid.props) {
    const art = pr.def.art;
    if (pr.def.onWall || !('paint' in art) || !PROPS[art.paint] || seen.has(pr.id)) continue;
    seen.set(pr.id, pr.def);
  }
  const rank = (id: string) => {
    const i = (BAKE_LIST as readonly string[]).indexOf(id);
    return i < 0 ? 99 : i;
  };
  return [...seen].map(([id, def]) => ({ id, def })).sort((a, b) => rank(a.id) - rank(b.id));
}

function ArtSheet({ bridge, pack, ids, reload }: { bridge?: GameBridge; pack: Pack; ids: { id: string; def: PropDef }[]; reload: () => void }) {
  const all = bakedNow.value;
  const busy = artBusy.value;
  const can = !!bridge?.bakeArt && !!bridge.canBake?.();
  const paint = async (list: { id: string; def: PropDef }[]) => {
    if (!bridge?.bakeArt || artBusy.value) return;
    let done = 0;
    for (const [i, x] of list.entries()) {
      artBusy.value = `Painting the ${x.def.name} (${i + 1} of ${list.length})…`;
      try {
        const a = await bridge.bakeArt(pack.id, x.id, x.def);
        bakedNow.value = { ...bakedNow.value, [x.id]: a };
        done++;
      } catch (err) {
        showToast(`The image model did not answer: ${err instanceof Error ? err.message : String(err)}`);
        break;
      }
    }
    artBusy.value = null;
    if (done) reload();
  };
  const judge = async (id: string, kept: boolean) => {
    if (!bridge?.judgeArt) return;
    await bridge.judgeArt(pack.id, id, kept);
    const a = bakedNow.value[id];
    if (a) bakedNow.value = { ...bakedNow.value, [id]: { ...a, kept } };
    reload();
  };
  const missing = ids.filter((x) => !all[x.id]);
  return (
    <div class="iee-game__art" data-testid="iee-game-art-sheet">
      <div class="iee-game__art-head">
        <b>Real art</b>
        <button type="button" class="iee-game__btn" onClick={() => (artOpen.value = false)} aria-label="Close" data-testid="iee-game-art-close">
          ✕
        </button>
      </div>
      {!can && <p class="iee-game__art-note">Set up image generation in SillyTavern (Extensions › Image Generation) to paint this room with your own image model.</p>}
      {can && (
        <p class="iee-game__art-note">
          {busy ?? (missing.length ? `Paint ${missing.length} thing${missing.length === 1 ? '' : 's'} in this room with your image model, then keep what you like.` : 'Everything here is painted. Keep what you like; the rest goes back to the drawn look.')}
        </p>
      )}
      {can && missing.length > 0 && (
        <button type="button" class="iee-game__tile" disabled={!!busy} onClick={() => void paint(missing)} data-testid="iee-game-art-paint">
          Paint the room
        </button>
      )}
      <ul class="iee-game__art-list">
        {ids.map((x) => {
          const a = all[x.id];
          const state = !a ? 'Drawn' : a.kept === null ? 'New: keep it?' : a.kept ? 'Kept' : 'Drawn (turned down)';
          return (
            <li key={x.id} data-testid={`iee-art-${x.id}`} data-state={!a ? 'none' : a.kept === null ? 'new' : a.kept ? 'kept' : 'drawn'}>
              <span class="iee-game__art-thumb">{a && a.kept !== false ? <img src={a.src} alt="" /> : null}</span>
              <span class="iee-game__art-name">
                {x.def.name}
                <small>{state}</small>
              </span>
              {a && a.kept !== true && (
                <button type="button" class="iee-game__chip" disabled={!!busy} onClick={() => void judge(x.id, true)} data-testid={`iee-art-keep-${x.id}`}>
                  Keep
                </button>
              )}
              {a && a.kept !== false && (
                <button type="button" class="iee-game__chip" disabled={!!busy} onClick={() => void judge(x.id, false)} data-testid={`iee-art-drawn-${x.id}`}>
                  Drawn
                </button>
              )}
              {can && (
                <button type="button" class="iee-game__chip" disabled={!!busy} onClick={() => void paint([x])} data-testid={`iee-art-redo-${x.id}`}>
                  {a ? 'Redo' : 'Paint'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Bubbles() {
  return (
    <>
      {bubbles.value.map((b) => (
        <div key={b.key} class="iee-game__bubble" style={{ left: `${b.x}px`, top: `${b.y}px` }} data-testid="iee-game-bubble">
          {b.text}
        </div>
      ))}
    </>
  );
}

function HintView() {
  const h = hint.value;
  if (!h) return null;
  const glow = h.x >= 0;
  return (
    <>
      {glow && <div class="iee-game__glow" style={{ left: `${h.x}px`, top: `${h.y}px` }} aria-hidden="true" />}
      <div class={`iee-game__tip ${glow ? '' : 'is-plain'}`} style={glow ? { left: `${h.x}px`, top: `${h.y - 46}px` } : undefined} data-testid={`iee-game-hint-${h.hint.id}`}>
        {h.hint.text}
      </div>
    </>
  );
}

function Describe({ bridge }: { bridge?: GameBridge }) {
  const d = describe.value;
  if (!d) return null;
  const send = async () => {
    const text = (describe.value?.text ?? '').trim();
    describe.value = null;
    if (!text) return;
    if (!bridge) return showToast('The story needs a tracked chat.');
    showToast('Sent to the story.');
    await bridge.say(text).catch((err: unknown) => showToast(`Could not send: ${err instanceof Error ? err.message : String(err)}`));
  };
  return (
    <div class="iee-game__scrim">
      <form
        class="iee-game__describe"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        data-testid="iee-game-describe"
      >
        {(caption.value?.chips?.length ?? 0) > 0 && (
          <div class="iee-game__chips" data-testid="iee-game-chips">
            {caption.value!.chips!.map((c) => (
              <button type="button" key={c} class="iee-game__chip" onClick={() => (describe.value = { ...d, text: c })}>
                {c}
              </button>
            ))}
          </div>
        )}
        <textarea value={d.text} placeholder={d.placeholder} rows={3} ref={(el) => el?.focus()} onInput={(e) => (describe.value = { ...d, text: (e.target as HTMLTextAreaElement).value })} data-testid="iee-game-describe-text" />
        <div class="iee-game__row">
          <button type="button" class="iee-game__tile" onClick={() => (describe.value = null)}>
            Cancel
          </button>
          <button type="submit" class="iee-game__tile" data-testid="iee-game-describe-send">
            Send
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * The phone's Back button inside the game view: close the topmost panel, or open the game menu when none is open
 * (its Leave tile goes back to the story), so a stray back swipe never drops the player out of the world.
 */
export function gameBack(): void {
  if (rebinding.value || keysOpen.value) {
    rebinding.value = null;
    keysOpen.value = false;
  } else if (feltOff.value) {
    if (!feltOff.value.saving) feltOff.value = null;
  } else if (artOpen.value) artOpen.value = false;
  else if (describe.value) describe.value = null;
  else if (ring.value) ring.value = null;
  else menuOpen.value = !menuOpen.value;
}

/** Open the game view over SillyTavern. Returns a function that closes it. */
export function mountGame(opts: GameOptions): () => void {
  const root = document.createElement('div');
  root.id = 'iee-game-root';
  document.body.appendChild(root);
  touchUi.value = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;
  paused.value = false;
  status.value = 'loading';
  let closed = false;
  caption.value = null;
  const unstory = opts.story?.watch((c) => (caption.value = c));
  const close = () => {
    if (closed) return;
    closed = true;
    closeAudio();
    unstory?.();
    caption.value = null;
    render(null, root);
    root.remove();
    menuOpen.value = false;
    keysOpen.value = false;
    opts.onClose?.();
  };
  render(<GameScreen opts={opts} close={close} />, root);
  return close;
}
