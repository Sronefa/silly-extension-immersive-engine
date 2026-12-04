import { effect } from '@preact/signals';
import type { EngineApp } from '../app';
import type * as Game from '../game';
import { dropAction, pickUpAction } from '../systems/inventory/actions';
import { OutdoorService } from '../agents/map/outdoor';
import { mathRandom } from '../core/rng';
import { siteOf } from '../systems/travel/geo';
import type { World } from '../core/world';
import type { Vehicle } from '../systems/vehicles';
import { hereWeather } from '../systems/weather';
import { deckPlaces, VEHICLE_DEFS } from '../game/vehicles';
import { lightView } from '../systems/light/model';
import { calendarFor } from '../systems/time';
import { isSuccess } from '../systems/mechanics/grades';
import { rating, resolveCheck } from '../systems/mechanics/resolve';
import { parseMessage, stripTags } from './chatview/parse';

type GameModule = typeof Game;
let loading: Promise<GameModule> | null = null;
let close: (() => void) | null = null;

function tavernAsked(): boolean {
  try {
    return globalThis.localStorage?.getItem('iee:game:tavern') === '1';
  } catch {
    return false;
  }
}

/** A rating (about -2 for weak and untrained .. +3 for strong and expert) as a factor around 1. */
const factor = (v: number) => Math.max(0.5, Math.min(1.6, 1 + (v + 0.5) * 0.15));

/** The tracker side of the game: floor items, held items, falls that hurt, the story, saved layouts. */
function bridgeFor(app: EngineApp): Game.GameBridge {
  const world = () => app.world.value;
  const item = (id: string) => world()?.items[id] ?? null;
  const run = (result: { ok: true; patches: unknown[] } | { ok: false; reason: string }) => (result.ok ? app.act(result.patches as never) : result.reason);
  return {
    floorItems() {
      const w = world();
      if (!w) return [];
      return Object.values(w.items)
        .filter((i) => i.loc.at === 'place' && i.loc.placeId === w.player.placeId)
        .map((i) => ({ id: i.id, name: i.name, kind: i.kind, template: i.template }));
    },
    heldItems() {
      const w = world();
      if (!w) return [];
      return Object.values(w.items)
        .filter((i) => i.loc.at === 'hand')
        .map((i) => ({ id: i.id, name: i.name }));
    },
    pickUp(id) {
      const w = world();
      const it = item(id);
      if (!w || !it) return 'That is gone.';
      return run(pickUpAction(w, it));
    },
    putDown(id) {
      const w = world();
      const it = item(id);
      if (!w || !it) return 'You are not holding that.';
      return run(dropAction(w, it));
    },
    hurt(wound) {
      const why = app.act([{ type: 'body.wound.add', payload: wound } as never]);
      if (why) console.warn('[Immersive Engine] fall wound not added:', why);
    },
    say: (text) => app.host.sendAsPlayer(text),
    async loadLayout(placeId) {
      const w = world();
      if (!w) return null;
      return ((await app.host.bulk.get(`game-layout:${w.id}:${placeId}`)) as Partial<Game.PlaceLayout> | null) ?? null;
    },
    saveLayout(placeId, layout) {
      const w = world();
      if (w) void app.host.bulk.set(`game-layout:${w.id}:${placeId}`, layout);
    },
    async place() {
      const w = world();
      if (!w) return null;
      // Aboard a ship: its deck is the place.
      const ship = shipAboard(w);
      if (ship) return shipScene(w, ship);
      // The hand-made tavern on request (tests and demos of the G1-G3 features): localStorage iee:game:tavern = 1.
      if (tavernAsked()) return null;
      if (OutdoorService.outdoors(w)) return app.outdoor.window(w);
      return app.map.place(w);
    },
    async enter(buildingId) {
      const w = world();
      if (!w || !w.places[buildingId]) return null;
      // Where the door is on the map is where the player now is.
      const door = app.outdoor.doorOf(w, buildingId);
      const patches: unknown[] = [{ type: 'player.move', payload: { placeId: buildingId } }];
      if (door) patches.push({ type: 'geo.pos', payload: { x: door[1] / 1000, y: -door[0] / 1000 } });
      const why = app.act(patches as never);
      if (why) console.warn('[Immersive Engine] going in not tracked:', why);
      const now = world();
      return now ? app.map.place(now) : null;
    },
    async leave(buildingId) {
      const w = world();
      if (!w) return null;
      const door = app.outdoor.doorOf(w, buildingId);
      const site = siteOf(w, buildingId);
      if (!door || !site) return null;
      const why = app.act([
        { type: 'player.move', payload: { placeId: site.placeId } },
        { type: 'geo.pos', payload: { x: door[1] / 1000, y: -door[0] / 1000 } },
      ] as never);
      if (why) console.warn('[Immersive Engine] stepping out not tracked:', why);
      const now = world();
      return now ? app.outdoor.window(now, door) : null;
    },
    async walked(at) {
      const w = world();
      if (!w) return null;
      const why = app.act([{ type: 'geo.pos', payload: { x: at[1] / 1000, y: -at[0] / 1000 } }] as never);
      if (why) console.warn('[Immersive Engine] walking not tracked:', why);
      return app.outdoor.window(world() ?? w, at);
    },
    seen(buildingId) {
      const w = world();
      if (w) void app.map.lock(w, buildingId);
    },
    enterRoom(placeId) {
      const w = world();
      if (!w || w.player.placeId === placeId || !w.places[placeId]) return;
      const why = app.act([{ type: 'player.move', payload: { placeId } } as never]);
      if (why) console.warn('[Immersive Engine] room change not tracked:', why);
    },
    search(difficulty) {
      const w = world();
      if (!w) return false;
      const d = (['easy', 'normal', 'hard', 'extreme'].includes(difficulty) ? difficulty : 'normal') as 'easy' | 'normal' | 'hard' | 'extreme';
      const res = resolveCheck(w, { skill: null, attribute: 'perception', difficulty: d, sight: true }, mathRandom);
      return !res.impossible && isSuccess(res.grade);
    },
    strength() {
      const w = world();
      if (!w) return { athletic: 1, strength: 1 };
      return { athletic: factor(rating(w, 'athletics').value), strength: factor(rating(w, null, 'strength').value) };
    },
    vehicles(origin) {
      const w = world();
      if (!w) return [];
      const out: Game.GameVehicle[] = [];
      for (const v of Object.values(w.vehicles.list)) {
        const riding = w.vehicles.riding === v.id;
        const pos = riding ? w.geo.pos : v.pos;
        if (!pos) continue;
        const at: [number, number] = [-pos.y * 1000, pos.x * 1000];
        // In the window of land on screen (72 m), give or take.
        if (Math.abs(at[0] - origin[0] - 36) > 40 || Math.abs(at[1] - origin[1] - 36) > 40) continue;
        out.push({ id: v.id, name: v.name, type: v.type, at, fatigue: v.fatigue, nerves: v.nerves, riding });
      }
      return out;
    },
    async board(id) {
      const w = world();
      const v = w?.vehicles.list[id];
      if (!w || !v) return null;
      if (v.cls !== 'ship') {
        const why = app.act([{ type: 'vehicle.board', payload: { id } } as never]);
        if (why) console.warn('[Immersive Engine] boarding not tracked:', why);
        return null;
      }
      // A ship: its deck is a place of its own (kind vehicle) inside where it lies.
      const placeId = v.placeId ?? `ship-${v.id}`;
      const patches: unknown[] = [];
      if (!w.places[placeId])
        patches.push({ type: 'place.upsert', payload: { id: placeId, name: v.name, knownAs: `the ${v.type.replace(/-/g, ' ')}`, nameKnown: true, kind: 'vehicle', parentId: w.player.placeId, description: '', firstVisited: null } });
      if (!v.placeId) patches.push({ type: 'vehicle.update', payload: { id, set: { placeId } } });
      patches.push({ type: 'vehicle.board', payload: { id } }, { type: 'player.move', payload: { placeId } });
      const why = app.act(patches as never);
      if (why) {
        console.warn('[Immersive Engine] boarding not tracked:', why);
        return null;
      }
      const now = world();
      const ship = now ? shipAboard(now) : null;
      return now && ship ? shipScene(now, ship) : null;
    },
    unboard(id, at, fatigue) {
      const why = app.act([
        { type: 'vehicle.update', payload: { id, set: { fatigue: Math.round(fatigue * 10) / 10 } } },
        { type: 'vehicle.leave', payload: { id, pos: { x: at[1] / 1000, y: -at[0] / 1000 } } },
      ] as never);
      if (why) console.warn('[Immersive Engine] getting off not tracked:', why);
    },
    ship() {
      const w = world();
      const v = w ? shipAboard(w) : null;
      if (!w || !v) return null;
      const here = hereWeather(w);
      const captain = v.owner === 'player' || (v.owner === null && !v.propertyId);
      return { id: v.id, type: v.type, name: v.name, heading: v.heading, sail: v.sail, anchored: v.anchored, captain, wind: { strength: here.wind, fromDeg: here.windDeg } };
    },
    sail(set) {
      const w = world();
      const v = w ? shipAboard(w) : null;
      if (!v) return 'You are not aboard a ship.';
      return app.act([{ type: 'vehicle.update', payload: { id: v.id, set } } as never]);
    },
    sailed(dxM, dyM) {
      const w = world();
      if (!w) return;
      const why = app.act([{ type: 'geo.pos', payload: { x: w.geo.pos.x + dxM / 1000, y: w.geo.pos.y - dyM / 1000 } } as never]);
      if (why) console.warn('[Immersive Engine] sailing not tracked:', why);
    },
    async ashore() {
      const w = world();
      const v = w ? shipAboard(w) : null;
      if (!w || !v) return null;
      const deck = v.placeId ? w.places[v.placeId] : undefined;
      const shore = deck?.parentId && w.places[deck.parentId] ? deck.parentId : null;
      if (!shore) return null;
      const why = app.act([
        { type: 'vehicle.update', payload: { id: v.id, set: { anchored: true, sail: 0 } } },
        { type: 'vehicle.leave', payload: { id: v.id, pos: { x: w.geo.pos.x, y: w.geo.pos.y } } },
        { type: 'player.move', payload: { placeId: shore } },
      ] as never);
      if (why) {
        console.warn('[Immersive Engine] going ashore not tracked:', why);
        return null;
      }
      const now = world();
      return now && OutdoorService.outdoors(now) ? app.outdoor.window(now) : null;
    },
    fight: {
      combat: () => world()?.mechanics.combat ?? null,
      send: (patches) => app.act(patches as never),
      npcFor: (actorId, name) => {
        const w = world();
        if (!w) return null;
        if (w.npcs[actorId]) return actorId;
        const lower = name.toLowerCase();
        return Object.values(w.npcs).find((n) => n.name.toLowerCase() === lower)?.id ?? null;
      },
      light: () => {
        const w = world();
        if (!w) return 1;
        // Seen light (log10 lux, after night vision and the eyes adjusting): about 4 in daylight, 1 by lamplight.
        const seen = lightView(w, calendarFor(w)).seenLog;
        return Math.max(0.05, Math.min(1, (seen + 1) / 4));
      },
      cards: () => world()?.mechanics.techniques ?? [],
      told: (summary) => {
        // One beat for the story: the narrator tells the fight that was played on the map.
        void app.host
          .narrate(`[The fight was played out on the map.] ${summary} Narrate how it went and how it ends, in a few sentences, true to these results; do not add blows or change who stands.`)
          .then((text) => (text.trim() ? app.host.appendMessage(text.trim()) : 0))
          .catch((err: unknown) => console.warn('[Immersive Engine] the fight could not be told', err));
      },
    },
    trampled: (name) => {
      void app.host
        .narrate(`[On the map, the player is a giant and just stepped on ${name}, who did not get clear in time.] Narrate in a few sentences what that foot did to ${name}, realistically for their sizes, and how people around react.`)
        .then((text) => (text.trim() ? app.host.appendMessage(text.trim()) : 0))
        .catch((err: unknown) => console.warn('[Immersive Engine] the step could not be told', err));
    },
    watch: (onChange) =>
      effect(() => {
        void app.logVersion.value;
        void app.world.value;
        onChange();
      }),
  };
}

/** The ship or barge the player is aboard (on its deck or in its hold), if any. */
function shipAboard(w: World): Vehicle | null {
  const id = w.vehicles.riding;
  const v = id ? w.vehicles.list[id] : undefined;
  if (!v || v.cls !== 'ship' || !v.placeId) return null;
  const here = w.player.placeId;
  return here === v.placeId || here?.startsWith(`${v.placeId}~`) ? v : null;
}

/** The deck and hold of a ship as storeys, and its crew (from the business when it is property). */
function shipScene(w: World, v: Vehicle): Game.GameShip {
  const def = VEHICLE_DEFS[v.type] ?? VEHICLE_DEFS.cog!;
  const { deck, hold } = deckPlaces(def, v.placeId!, v.name);
  const prop = v.propertyId ? w.economy.property[v.propertyId] : undefined;
  const crew = prop?.staff.length
    ? prop.staff.map((s) => ({ name: s.name, mood: s.unpaid > 3 ? 'sullen' : s.unpaid > 0 ? 'grumbling' : 'steady' }))
    : Array.from({ length: def.crew }, (_, i) => ({ name: `Sailor ${i + 1}`, mood: 'steady' }));
  return { kind: 'ship', vehicleId: v.id, name: v.name, storeys: [deck, hold], crew };
}

/** A reply as caption lines: narration and spoken lines, tags and markup gone. */
export function captionLines(text: string): Game.CaptionLine[] {
  const out: Game.CaptionLine[] = [];
  for (const seg of parseMessage(text)) {
    const t = stripTags(seg.text).replace(/\*+/g, '').trim();
    if (!t) continue;
    out.push({ speaker: seg.kind === 'speech' ? seg.speaker : null, text: t });
  }
  return out;
}

/** The first sentence or two of a reply's narration: the opening shot's one line. */
export function openingLine(text: string): Game.CaptionLine[] {
  const first = captionLines(text).find((l) => !l.speaker) ?? captionLines(text)[0];
  if (!first) return [];
  const m = /^(.{40,220}?[.!?…])(\s|$)/.exec(first.text);
  return [{ speaker: first.speaker, text: m ? m[1]! : first.text.slice(0, 240) }];
}

const SHOWN_TYPES = new Set(['normal', 'swipe', 'regenerate', 'continue', 'undefined']);

/** The narrator's words for the game's captions: a placeholder when a reply starts, growing while it streams. */
function storyFor(app: EngineApp): Game.GameStory {
  return {
    watch(onChange) {
      const host = app.host;
      let key = 0;
      let live = false;
      const lastReply = () => {
        const chat = host.getChat();
        const last = chat[chat.length - 1];
        return last && !last.isUser && !last.isSystem ? last : null;
      };
      const offs = [
        host.on('generation-started', (type, _options, dryRun) => {
          if (dryRun || !SHOWN_TYPES.has(String(type))) return;
          live = true;
          key++;
          onChange({ key, lines: [], streaming: true });
        }),
        host.on('stream-token', (text) => {
          if (!live || typeof text !== 'string') return;
          onChange({ key, lines: captionLines(text), streaming: true });
        }),
        host.on('message-received', () => {
          const last = lastReply();
          if (!last) return;
          if (!live) key++;
          live = false;
          onChange({ key, lines: captionLines(last.text), streaming: false });
        }),
        host.on('generation-ended', () => {
          if (!live) return;
          live = false;
          const last = lastReply();
          onChange(last ? { key, lines: captionLines(last.text), streaming: false } : null);
        }),
      ];
      return () => offs.forEach((off) => off());
    },
  };
}

export interface OpenGameOptions {
  /** The opening shot: the camera eases in on the first line of the narrator's opening. */
  opening?: boolean;
}

/** True while the game view is open. */
export function gameOpen(): boolean {
  return close !== null;
}

/** Open the isometric game view. The game code is a separate chunk, fetched the first time. */
export async function openGame(app: EngineApp, options: OpenGameOptions = {}): Promise<void> {
  if (close) return;
  loading ??= import('../game');
  let mod: GameModule;
  try {
    mod = await loading;
  } catch (error) {
    loading = null;
    throw error;
  }
  if (close) return;
  const name = app.world.value?.player.name || app.host.getNames().user || 'You';
  const world = app.world.value;
  const last = [...app.host.getChat()].reverse().find((m) => !m.isUser && !m.isSystem);
  close = mod.mountGame({
    story: app.settings.value.game.captions ? storyFor(app) : undefined,
    opening: options.opening && last ? openingLine(last.text) : null,
    playerName: name,
    player: world ? mod.playerSpec(world) : null,
    // The chibi follows the tracker: clothes, held items, wounds, wet and mud, mood and size.
    watchPlayer: (onChange) =>
      effect(() => {
        void app.logVersion.value;
        const w = app.world.value;
        if (w) onChange(mod.playerSpec(w));
      }),
    bridge: app.world.value ? bridgeFor(app) : undefined,
    onClose: () => (close = null),
  });
}
