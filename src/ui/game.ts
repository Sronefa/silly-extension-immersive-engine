import { effect } from '@preact/signals';
import type { EngineApp } from '../app';
import type * as Game from '../game';
import { dropAction, pickUpAction } from '../systems/inventory/actions';
import { OutdoorService } from '../agents/map/outdoor';
import { mathRandom } from '../core/rng';
import { siteOf } from '../systems/travel/geo';
import { lightView } from '../systems/light/model';
import { calendarFor } from '../systems/time';
import { isSuccess } from '../systems/mechanics/grades';
import { rating, resolveCheck } from '../systems/mechanics/resolve';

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
    watch: (onChange) =>
      effect(() => {
        void app.logVersion.value;
        void app.world.value;
        onChange();
      }),
  };
}

/** Open the isometric game view. The game code is a separate chunk, fetched the first time. */
export async function openGame(app: EngineApp): Promise<void> {
  if (close) return;
  loading ??= import('../game');
  let mod: GameModule;
  try {
    mod = await loading;
  } catch (error) {
    loading = null;
    throw error;
  }
  const name = app.world.value?.player.name || app.host.getNames().user || 'You';
  const world = app.world.value;
  close = mod.mountGame({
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
