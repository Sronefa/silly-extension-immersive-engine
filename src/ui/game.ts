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
import { OPENING_SHARE, SOURCE_RADIUS_M, lightView, nightGain, placeLight, skyLux, sunAltitude, sunAzimuth } from '../systems/light/model';
import { isOutdoors } from '../systems/weather';
import { calendarFor } from '../systems/time';
import { isSuccess } from '../systems/mechanics/grades';
import { rating, resolveCheck } from '../systems/mechanics/resolve';
import { parseMessage, stripTags } from './chatview/parse';
import { consumeAction } from '../systems/inventory/actions';
import { BarkService, pickBark } from '../ai/barks';
import type { BarkKind } from '../ai/barks';
import { chipsJob, cleanChips } from '../ai/chips';
import { BeatLog, beatPrompt, engineLine } from '../game/beats';
import { lookWords } from '../game/tavern';
import { TOWN_EPOCH, TownLife } from './townlife';
import { fromSeconds } from '../systems/time/calendar';
import { placeChain } from '../systems/tracker/views';
import { bakePrompt, bakedKey } from '../game/artbake';
import type { BakedArt } from '../game/artbake';
import { removeBackground, shrinkImage } from '../media/image';
import { buildReport, saveReport } from './report';
import { SLICE, isSliceInn } from '../content/slice';
import { needViews } from '../systems/body/views';
import { environment } from '../systems/body/physiology';
import { profile } from '../systems/body/profile';
import { PLAYER } from '../systems/people/schema';
import { isCarried, items } from '../systems/inventory/rules';
import type { SheetId } from './state';
import { inGame, openCard, openPerson, openSheet, show } from './state';

/** When the fire in each inn last had a log (game seconds), kept per world. */
const fires = new Map<string, number>();

const LOG = '[Immersive Engine]';

/* ---------- never a broken screen ---------- */

/** A mark in Backstage (the engine notes) saying what went wrong and what filled in. */
/** The land around the player for the game view, then the land around that made ready in quiet moments. */
async function landWindow(outdoor: OutdoorService, world: Readonly<World>, at?: [number, number]) {
  const o = await outdoor.window(world, at);
  outdoor.warm(world, at);
  return o;
}

export function backstageMark(app: EngineApp, text: string): void {
  console.warn(LOG, text);
  app.notes.value = [...app.notes.value.slice(-49), text];
}

/** Ask the narrator, with one quiet retry. Null when it cannot answer: the caller fills the gap with an engine line. */
export async function safeNarrate(app: EngineApp, prompt: string, what: string, wait = 1500): Promise<string | null> {
  let last: unknown = null;
  for (let i = 0; i < 2; i++) {
    try {
      const text = (await app.host.narrate(prompt)).trim();
      if (text) return text;
      last = 'an empty answer';
    } catch (error) {
      last = error instanceof Error ? error.message : error;
    }
    if (i === 0) await new Promise((r) => setTimeout(r, wait));
  }
  backstageMark(app, `The narrator could not ${what} (${String(last)}); an engine line filled in.`);
  return null;
}

/** Captions pushed by the engine itself (beats, engine lines), next to the chat's own. */
let pushCaption: ((c: Game.GameCaption) => void) | null = null;
/** Show a reply the engine added to the chat (a beat) as the chat's own: caption, then reply chips. */
let pushReply: ((text: string) => void) | null = null;
let captionKey = 1_000_000;
function engineCaption(text: string): void {
  pushCaption?.({ key: ++captionKey, lines: [{ speaker: null, text }], streaming: false });
}

/** Tell something to the story as a short narrated beat, or an engine line when the narrator cannot. */
async function tellBeat(app: EngineApp, prompt: string, what: string, fallback: string): Promise<void> {
  const text = await safeNarrate(app, prompt, what);
  if (text) {
    await app.host.appendMessage(text);
    pushReply?.(text);
    return;
  }
  engineCaption(fallback);
}

/* ---------- beats ---------- */

const beatLogs = new WeakMap<EngineApp, BeatLog>();
const beatBusy = new WeakSet<EngineApp>();
let replying = false;

function beatsOf(app: EngineApp): BeatLog {
  let log = beatLogs.get(app);
  if (!log) beatLogs.set(app, (log = new BeatLog()));
  return log;
}

/** Write a beat when one is due (a big moment, or a pause after a run of small things). */
function checkBeat(app: EngineApp): void {
  const log = beatsOf(app);
  if (!app.settings.value.game.beats || replying || beatBusy.has(app) || app.status.value !== 'ready') return;
  const now = Date.now();
  if (!log.due(now)) return;
  const entries = log.take(now);
  beatBusy.add(app);
  const name = app.world.value?.player.name ?? '';
  void tellBeat(app, beatPrompt(entries, name), 'write a beat', engineLine(entries))
    .catch((error: unknown) => console.warn(LOG, 'beat failed', error))
    .finally(() => beatBusy.delete(app));
}

/* ---------- bark banks ---------- */

const townLives = new WeakMap<EngineApp, TownLife>();
function townOf(app: EngineApp): TownLife {
  let t = townLives.get(app);
  if (!t) townLives.set(app, (t = new TownLife()));
  return t;
}

/** On market day the sellers' stalls stand around the square of the land on screen. */
async function withStalls(app: EngineApp, w: NonNullable<EngineApp['world']['value']>, win: Promise<GameOutdoorWin>): Promise<GameOutdoorWin> {
  const out = await win;
  // The year the townsfolk were first drawn: from then on they age with the calendar.
  if (typeof w.flags[TOWN_EPOCH] !== 'number') app.act([{ type: 'flag.set', payload: { key: TOWN_EPOCH, value: fromSeconds(w.clock.seconds).year } }] as never);
  try {
    const place = out.place as { floor: string[]; legend: Record<string, string>; props: { id: string; at: [number, number]; params?: Record<string, unknown> }[] };
    const size = place.floor.length;
    const taken = new Set(place.props.map((p) => `${p.at[0]},${p.at[1]}`));
    const list = townOf(app).stalls(w, out.origin, size);
    for (const s of list) {
      const r = s.at[0] - out.origin[0];
      const c = s.at[1] - out.origin[1];
      const ground = place.legend[place.floor[r]?.[c] ?? ''] ?? '';
      if (!ground || /roof|water|house|bridge|rock/.test(ground) || taken.has(`${r},${c}`)) continue;
      if (Math.abs(out.start[1] - (r + 0.5)) < 1 && Math.abs(out.start[0] - (c + 0.5)) < 1) continue;
      taken.add(`${r},${c}`);
      place.props.push({ id: 'market-stall', at: [r, c], params: { goods: s.goods, cloth: s.cloth, label: s.label, ...(s.bare ? { bare: true } : {}) } });
      // A crate or a barrel of stock beside some stalls.
      const k = (s.at[0] * 31 + s.at[1] * 17) >>> 0;
      if (k % 3 === 2) continue;
      for (const [dr, dc] of [[0, 1], [1, 0], [0, -1], [-1, 0]] as const) {
        const rr = r + dr;
        const cc = c + dc;
        const g = place.legend[place.floor[rr]?.[cc] ?? ''] ?? '';
        if (!g || /roof|water|house|bridge|rock/.test(g) || taken.has(`${rr},${cc}`)) continue;
        if (Math.abs(out.start[1] - (rr + 0.5)) < 1.5 && Math.abs(out.start[0] - (cc + 0.5)) < 1.5) continue;
        taken.add(`${rr},${cc}`);
        place.props.push({ id: k % 3 === 0 ? 'crate' : 'barrel', at: [rr, cc] });
        break;
      }
    }
  } catch (e) {
    console.warn('[Immersive Engine] market stalls skipped:', e);
  }
  return out;
}
type GameOutdoorWin = Awaited<ReturnType<EngineApp['outdoor']['window']>>;

/** Tell the narrator who is about in the street where the player stands (the living town). */
const townPrompted = new WeakSet<EngineApp>();
export function startTownPrompt(app: EngineApp): void {
  if (townPrompted.has(app)) return;
  townPrompted.add(app);
  // The living town, for the console and the browser tests.
  const g = globalThis as { ImmersiveEngine?: Record<string, unknown> };
  if (g.ImmersiveEngine) g.ImmersiveEngine.town = townOf(app);
  app.promptExtras.push((w) => (OutdoorService.outdoors(w) ? townOf(app).streetBeat(w, OutdoorService.here(w)) : null));
}

/** How the player looks to people in the street (for their reactions). */
function playerLooks(w: NonNullable<EngineApp['world']['value']>): string[] {
  const worn = Object.values(w.items).filter((i) => i.loc.at === 'worn');
  const held = Object.values(w.items).filter((i) => i.loc.at === 'hand');
  const weapon = held.find((i) => i.kind === 'weapon');
  const p = profile(w.body, w.clock.seconds);
  return lookWords({
    wet: w.body.needs.wet,
    bloody: w.body.wounds.some((x) => x.bleeding > 5) || worn.some((i) => i.state.bloody),
    armed: weapon ? weapon.name : null,
    undressed: !worn.some((i) => i.garment?.slots.includes('torso')),
    heightM: p.heightCm / 100,
  });
}

const barkServices = new WeakMap<EngineApp, BarkService>();
function barksOf(app: EngineApp): BarkService {
  let b = barkServices.get(app);
  if (!b) barkServices.set(app, (b = new BarkService(app.host.bulk, (spec) => app.gateway.run(spec))));
  return b;
}

type GameModule = typeof Game;
/** Open one of the engine's screens over the game view; resolves once it is closed again. */
function overGame(open: () => void, closed: () => boolean): Promise<void> {
  open();
  return new Promise((done) => {
    let stop: (() => void) | null = null;
    stop = effect(() => {
      void openSheet.value;
      void openCard.value;
      if (!closed()) return;
      done();
      // Stopped after the first run has returned (effect runs once at once).
      queueMicrotask(() => stop?.());
    });
  });
}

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
  const run = (result: { ok: true; patches: unknown[] } | { ok: false; reason: string }) => {
    if (!result.ok) return result.reason;
    const why = app.act(result.patches as never);
    // The action's own words (picked up the mug) go on the beat log.
    const said = (result.patches as { type: string; payload?: { text?: string } }[]).find((p) => p.type === 'player.action')?.payload?.text;
    if (!why && said) beatsOf(app).push(said, false, Date.now());
    return why;
  };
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
        .map((i) => ({ id: i.id, name: i.name, use: i.food && i.uses !== 0 ? (i.kind === 'drink' ? ('drink' as const) : ('eat' as const)) : undefined }));
    },
    use(id) {
      const w = world();
      const it = item(id);
      if (!w || !it) return { ok: false, text: 'You are not holding that.' };
      const r = consumeAction(w, it);
      if (!r.ok) return { ok: false, text: r.reason.charAt(0).toUpperCase() + r.reason.slice(1) + '.' };
      const why = app.act(r.patches as never);
      if (why) return { ok: false, text: why };
      const done = it.kind === 'drink' ? `drank from the ${it.name}` : `ate some of the ${it.name}`;
      beatsOf(app).push(done, false, Date.now());
      return { ok: true, text: done };
    },
    heard(text) {
      beatsOf(app).hear(text, Date.now());
    },
    did(text, big) {
      beatsOf(app).push(text, !!big, Date.now());
      const why = app.act([{ type: 'player.action', payload: { text } } as never]);
      if (why) console.warn(LOG, 'action not tracked:', why);
      checkBeat(app);
    },
    people() {
      const w = world();
      if (!w) return [];
      return w.scene.present
        .map((id) => w.npcs[id])
        .filter((n): n is NonNullable<typeof n> => !!n && n.status !== 'dead')
        .map((n) => ({ id: n.id, name: n.nameKnown ? n.name : n.knownAs || n.name, description: n.description, mood: w.people.minds[n.id]?.emotion ?? '', heightM: 1.7 }));
    },
    bark(id, kind, look = '') {
      const w = world();
      if (!w || !app.settings.value.game.barks) return null;
      const b = barksOf(app);
      const others = w.scene.present.filter((x) => x !== id).map((x) => w.npcs[x]?.name ?? '').filter(Boolean);
      // Fresh or stale, whatever is there plays now; a new bank is written in the background when needed.
      void b.get(w, id, look, others);
      return pickBark(b.peek(w.id, id), kind as BarkKind, null);
    },
    chat(id) {
      const w = world();
      if (!w || !app.settings.value.game.barks) return null;
      const lines = barksOf(app).peek(w.id, id)?.chat ?? [];
      const c = lines[Math.floor(Math.random() * lines.length)];
      return c ? { to: c.to, line: c.line, lead: c.lead } : null;
    },
    clock() {
      const s = world()?.clock.seconds ?? 0;
      return { seconds: s, hour: Math.floor((s % 86400) / 3600) };
    },
    passTime(seconds) {
      const why = app.act([{ type: 'clock.advance', payload: { seconds: Math.round(seconds) } } as never]);
      if (why) console.warn(LOG, 'time on the map not kept:', why);
    },
    tavern() {
      const w = world();
      const here = w?.player.placeId ? w.places[w.player.placeId] : undefined;
      if (!w || !here) return null;
      const chain = [here, here.parentId ? w.places[here.parentId] : undefined].filter(Boolean);
      const inn = isSliceInn(w, here.id) || chain.some((p) => /\b(inn|tavern|alehouse|taproom|common room)\b/i.test(`${p!.name} ${p!.description} ${p!.knownAs}`));
      if (!inn) return null;
      const keeper = w.scene.present.find((id) => {
        const n = w.npcs[id];
        return n && (n.name === SLICE.keeper || /\b(inn ?keeper|tavern ?keeper|landlord|landlady|keeper)\b/i.test(n.description));
      });
      const key = `${w.id}:${chain[chain.length - 1]!.id}`;
      return { keeperId: keeper ?? null, lastLog: fires.get(key) ?? null };
    },
    addLog() {
      const w = world();
      const here = w?.player.placeId ? w.places[w.player.placeId] : undefined;
      if (!w || !here) return;
      const top = here.parentId && w.places[here.parentId] ? here.parentId : here.id;
      fires.set(`${w.id}:${top}`, w.clock.seconds);
      beatsOf(app).push('put a log on the fire', false, Date.now());
    },
    looks() {
      const w = world();
      return w ? playerLooks(w) : [];
    },
    town: {
      shut() {
        const w = world();
        return w ? townOf(app).shut(w, OutdoorService.here(w)) : [];
      },
      knock(building) {
        const w = world();
        return w ? townOf(app).knock(w, OutdoorService.here(w), building) : null;
      },
      cry() {
        const w = world();
        return w ? townOf(app).cry(w, OutdoorService.here(w)) : null;
      },
      watch() {
        const w = world();
        if (!w) return null;
        const m = townOf(app).watchOn(w, OutdoorService.here(w));
        if (!m) return null;
        const weapon = Object.values(w.items).find((i) => i.loc.at === 'hand' && i.kind === 'weapon');
        return { ...m, armed: weapon ? weapon.name : null };
      },
      spotted(kind, guard) {
        const text =
          kind === 'wanted'
            ? `${guard} recognized you from the wanted notice and shouted for you to halt`
            : kind === 'armed'
              ? `${guard} came over and told you to put your weapon away in town`
              : `${guard} of the night watch challenged you, a stranger out late`;
        beatsOf(app).push(text, kind === 'wanted', Date.now());
        if (kind === 'wanted') setTimeout(() => checkBeat(app), 800);
      },
      caught(why, guard) {
        const w = world();
        if (!w) return;
        beatsOf(app).push(`${guard} of the watch ran you down and took hold of you`, true, Date.now());
        // The law's own "the watch moves to arrest you" moment: the story lets the player surrender, struggle, bribe or talk.
        const notice = Object.values(w.law.notices).find((n) => n.active && n.culprit === 'player' && (w.law.jurisdictions[n.jurisdiction] || w.places[n.jurisdiction]));
        const crime = Object.values(w.law.crimes)
          .filter((c) => c.culprit === 'player' && c.state !== 'judged' && c.state !== 'dropped' && (w.law.jurisdictions[c.jurisdiction] || w.places[c.jurisdiction]))
          .sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }))[0];
        const j = (why === 'crime' ? (crime?.jurisdiction ?? notice?.jurisdiction) : (notice?.jurisdiction ?? crime?.jurisdiction)) ?? null;
        if (j && !w.law.arrest && !w.law.custody) {
          const what = why === 'crime' && crime ? `for ${crime.what}` : 'from the wanted notice';
          const err = app.act([{ type: 'law.arrest', payload: { at: Math.floor(w.clock.seconds), jurisdiction: j, text: `${guard} of the watch has caught the player in the street ${what} and holds them by the arm. Let the player choose: go quietly, struggle free, bribe or talk.`.slice(0, 400) } }] as never);
          if (err) console.warn(LOG, 'arrest not recorded:', err);
        }
        setTimeout(() => checkBeat(app), 600);
      },
      found(itemId, residentId, honest, seen) {
        const w = world();
        const it = w?.items[itemId];
        if (!w || !it || it.loc.at !== 'place') return;
        if (honest) {
          // Handed back: into your hands or pack if there is room, else it stays where they set it down by you.
          const back = pickUpAction(w, it);
          if (back.ok) app.act(back.patches as never);
          beatsOf(app).push(`a passer-by picked up the ${it.name} you left in the street and gave it back`, false, Date.now());
          return;
        }
        // Pocketed: the one who took it becomes someone the story knows (and can be found, accused or robbed back).
        const m = townOf(app).meet(w, residentId, [NaN, NaN]);
        if (!m) return;
        const why = app.act([...m.patches, { type: 'item.move', payload: { id: it.id, loc: { at: 'npc', npcId: m.npcId } } }] as never);
        if (why) return console.warn(LOG, 'pocketing not tracked:', why);
        const n = world()?.npcs[m.npcId];
        if (seen && n) beatsOf(app).push(`saw ${n.nameKnown ? n.name : n.knownAs} pick up the ${it.name} you left in the street and pocket it`, true, Date.now());
      },
      lost(guard) {
        beatsOf(app).push(`gave ${guard} of the watch the slip`, false, Date.now());
      },
      folk(origin, size, near, cap) {
        const w = world();
        return w ? townOf(app).folk(w, origin, size, near, cap) : [];
      },
      greet(id) {
        const w = world();
        if (!w) return null;
        const t = townOf(app);
        t.look = playerLooks(w);
        return t.greet(w, id, OutdoorService.here(w));
      },
      chat(a, b) {
        const w = world();
        return w ? townOf(app).chat(w, a, b, OutdoorService.here(w)) : [];
      },
      heard(text) {
        beatsOf(app).hear(text, Date.now());
      },
      crime(handled) {
        const w = world();
        return w ? townOf(app).recentCrime(w, OutdoorService.here(w), handled) : null;
      },
      witness(crimeId, ids) {
        const w = world();
        if (!w) return;
        const ps = townOf(app).witness(w, crimeId, ids);
        if (!ps.length) return;
        const why = app.act(ps as never);
        if (why) console.warn(LOG, 'witnesses not recorded:', why);
        else beatsOf(app).push(`was seen by ${ids.length} ${ids.length === 1 ? 'person' : 'people'} in the street, who raised the alarm`, true, Date.now());
      },
      homes(origin, size) {
        const w = world();
        return w ? townOf(app).homesIn(w, origin, size) : [];
      },
      mood() {
        const w = world();
        return w ? townOf(app).mood(w, OutdoorService.here(w)) : null;
      },
      inside() {
        const w = world();
        if (!w?.player.placeId) return null;
        // The building the player is in (a room's building, or the building itself).
        const chain = placeChain(w, w.player.placeId);
        const b = chain.find((p) => p.kind === 'building');
        return b ? townOf(app).inside(w, b.id) : null;
      },
      meet(id, near) {
        const w = world();
        if (!w) return null;
        const r = townOf(app).meet(w, id, near);
        if (!r) return null;
        if (r.patches.length) {
          const why = app.act(r.patches as never);
          if (why) {
            console.warn(LOG, 'meeting not tracked:', why);
            return null;
          }
        }
        const n = world()?.npcs[r.npcId];
        if (n) beatsOf(app).push(`stopped ${n.nameKnown ? n.name : n.knownAs} in the street to talk`, false, Date.now());
        return r.npcId;
      },
    },
    noticed(id, look) {
      const w = world();
      if (!w?.npcs[id]) return;
      const why = app.act([
        {
          type: 'people.remember',
          payload: { npcId: id, placeId: w.player.placeId, who: [PLAYER], about: PLAYER, text: `Saw the stranger come in ${look}.`, emotion: '', importance: 3, source: 'saw', confidence: 1, core: false },
        } as never,
      ]);
      if (why) console.warn(LOG, 'noticing not remembered:', why);
    },
    body() {
      const w = world();
      if (!w) return { hunger: 0, cold: 0, limp: false, breath: false, serious: null };
      const views = needViews(w);
      const hunger = views.find((v) => v.id === 'hunger');
      const warm = views.find((v) => v.id === 'warmth');
      const cold = !warm ? 0 : /freezing|hypothermic/.test(warm.word) ? 1 : /cold to the bone/.test(warm.word) ? 0.7 : warm.word === 'chilly' ? 0.3 : 0;
      const limp = w.body.wounds.some((x) => x.healed < 0.8 && x.severity >= 2 && /leg|foot|knee|thigh|ankle|shin|hip/i.test(x.part));
      let air: number;
      try {
        air = environment(w, w.clock.seconds).airC;
      } catch {
        air = 15;
      }
      const serious = views.filter((v) => v.urgency >= 70).sort((a, b) => b.urgency - a.urgency)[0];
      // Badly hurt: a grave fresh wound, heavy bleeding, or a lot of blood lost (the heartbeat).
      const hurt = w.body.wounds.some((x) => x.healed < 0.5 && (x.severity >= 4 || x.bleeding >= 200)) || w.body.needs.bloodLossMl >= 1000;
      const painV = views.find((v) => v.id === 'pain')?.level ?? 0;
      const drink = w.body.conditions.find((c) => /drunk|tipsy|intoxicated/i.test(c.name));
      return {
        hunger: hunger && hunger.urgency > 0 ? Math.min(1, hunger.level / 80) : 0,
        cold,
        limp,
        breath: air < 6 || cold >= 0.7,
        serious: serious ? serious.word : null,
        hurt,
        pain: Math.max(0, Math.min(1, (painV - 25) / 60)),
        fear: Math.max(0, Math.min(1, (w.body.needs.stress - 50) / 50)),
        drunk: drink ? (/tipsy/i.test(drink.name) ? 0.4 : 1) : 0,
      };
    },
    jobDone(keeper) {
      const why = app.act([
        { type: 'body.intake', payload: { kcal: 750, waterL: 0.4, alcohol: false } },
        { type: 'player.action', payload: { text: `carried plates for ${keeper} and earned a hot meal and a bed for the night` } },
      ] as never);
      if (why) console.warn(LOG, 'job reward not kept:', why);
      beatsOf(app).push(`finished carrying plates for ${keeper}; got a hot meal and a bed for the night`, true, Date.now());
      checkBeat(app);
    },
    closing(choice, keeper) {
      if (choice === 'room') {
        beatsOf(app).clear();
        void app.host.sendAsPlayer(`At closing time I ask ${keeper} for a room for the night.`);
      } else {
        beatsOf(app).push(`left the inn at closing time`, true, Date.now());
        checkBeat(app);
      }
    },
    async feltOff(note, game, screenshot) {
      return saveReport(app, buildReport(app, note, game, screenshot));
    },
    menus() {
      const w = world();
      if (!w) return { spells: false, map: false };
      const carried = items(w).filter((i) => isCarried(w, i));
      return {
        spells: Object.keys(w.magic.grimoire).length > 0,
        map: carried.some((i) => !!w.geo.maps[i.id] || i.template === 'map' || i.tags.includes('map')),
      };
    },
    openSheet(id) {
      return overGame(() => show(id as SheetId), () => openSheet.value === null);
    },
    openPerson(npcId) {
      return overGame(() => openPerson(npcId), () => openCard.value === null);
    },
    sky() {
      const w = world();
      if (!w) return null;
      const cal = calendarFor(w);
      const t = w.clock.seconds;
      const lat = w.settings.latitude;
      const here = hereWeather(w);
      const pl = placeLight(w, w.player.placeId);
      const view = lightView(w, cal);
      const src = view.source?.carried ? view.source : null;
      const snowy = /snow|sleet|hail/.test(here.kind);
      return {
        outdoors: isOutdoors(w) && !pl,
        skyLog: Math.log10(Math.max(1e-6, skyLux(w, cal, t))),
        sunAlt: sunAltitude(t, lat),
        sunAz: sunAzimuth(t, lat),
        cloud: here.cloud,
        fog: here.fog,
        rain: snowy ? 0 : here.precip,
        snow: snowy ? here.precip : 0,
        wind: here.wind / 3,
        nightGain: nightGain(w),
        share: pl ? OPENING_SHARE[pl.openings] : 0.05,
        thunder: here.thunder,
        carried: src ? { kind: src.kind, radiusM: SOURCE_RADIUS_M[src.kind] } : null,
      };
    },
    weather() {
      const w = world();
      if (!w) return { rain: 0, wind: 0 };
      const here = hereWeather(w);
      return { rain: /drizzle|rain|downpour/.test(here.kind) ? Math.max(0.2, here.precip) : 0, wind: here.wind / 3 };
    },
    speak(name, text) {
      if (!app.settings.value.game.voices || !app.host.speak) return;
      void app.host.speak(name, text).catch((error: unknown) => console.warn(LOG, 'could not read the line aloud', error));
    },
    async bakedArt(pack) {
      const out: Record<string, BakedArt> = {};
      const list = ((await app.host.bulk.get(`game-art:${pack}`)) as string[] | null) ?? [];
      for (const id of list) {
        const a = (await app.host.bulk.get(bakedKey(pack, id))) as BakedArt | null;
        if (a?.src) out[id] = a;
      }
      return out;
    },
    canBake: () => app.host.images.available(),
    async bakeArt(pack, id, def) {
      const p = bakePrompt(id, def, app.studio.styles());
      let src = await app.host.images.generate({ prompt: p.prompt, negative: p.negative, width: p.width, height: p.height });
      try {
        src = await removeBackground(src);
        src = await shrinkImage(src, 512);
      } catch (error) {
        console.warn(LOG, 'art clean-up failed; keeping the image as it came', error);
      }
      const art: BakedArt = { src, prompt: p.prompt, at: Date.now(), kept: null };
      await app.host.bulk.set(bakedKey(pack, id), art);
      const list = ((await app.host.bulk.get(`game-art:${pack}`)) as string[] | null) ?? [];
      if (!list.includes(id)) await app.host.bulk.set(`game-art:${pack}`, [...list, id]);
      return art;
    },
    async judgeArt(pack, id, kept) {
      const a = (await app.host.bulk.get(bakedKey(pack, id))) as BakedArt | null;
      if (a) await app.host.bulk.set(bakedKey(pack, id), { ...a, kept });
    },
    diced(who, result) {
      const words = result === 'win' ? 'won' : result === 'lose' ? 'lost' : 'drew';
      const why = app.act([{ type: 'player.action', payload: { text: `threw dice with ${who} and ${words}` } } as never]);
      if (why) console.warn(LOG, 'dice not tracked:', why);
      beatsOf(app).push(`threw dice with ${who} and ${words}`, false, Date.now());
    },
    prefetch(buildingId) {
      const w = world();
      if (!w || !app.settings.value.map.enabled || !w.places[buildingId]) return;
      void app.map.ensure(w, buildingId).catch((error: unknown) => console.warn(LOG, 'look-ahead plan failed', error));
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
    say: (text) => {
      // What was done on the map is told with this reply: no separate beat.
      beatsOf(app).clear();
      return app.host.sendAsPlayer(text);
    },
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
      if (OutdoorService.outdoors(w)) return withStalls(app, w, landWindow(app.outdoor, w));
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
      beatsOf(app).push(`went into ${w.places[buildingId]?.nameKnown ? w.places[buildingId]!.name : 'the building'}`, true, Date.now());
      setTimeout(() => checkBeat(app), 1200);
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
      return now ? withStalls(app, now, landWindow(app.outdoor, now, door)) : null;
    },
    async walked(at) {
      const w = world();
      if (!w) return null;
      const why = app.act([{ type: 'geo.pos', payload: { x: at[1] / 1000, y: -at[0] / 1000 } }] as never);
      if (why) console.warn('[Immersive Engine] walking not tracked:', why);
      return withStalls(app, world() ?? w, landWindow(app.outdoor, world() ?? w, at));
    },
    seen(buildingId) {
      const w = world();
      if (w) void app.map.lock(w, buildingId);
    },
    enterRoom(placeId) {
      const w = world();
      if (!w || w.player.placeId === placeId || !w.places[placeId]) return;
      const first = w.places[placeId]!.firstVisited === null;
      const why = app.act([{ type: 'player.move', payload: { placeId } } as never]);
      if (why) console.warn('[Immersive Engine] room change not tracked:', why);
      beatsOf(app).push(`went into ${w.places[placeId]!.name}`, first, Date.now());
      checkBeat(app);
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
      return now && OutdoorService.outdoors(now) ? withStalls(app, now, landWindow(app.outdoor, now)) : null;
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
        beatsOf(app).clear();
        void tellBeat(
          app,
          `[The fight was played out on the map.] ${summary} Narrate how it went and how it ends, in a few sentences, true to these results; do not add blows or change who stands.`,
          'tell the fight',
          summary,
        ).catch((err: unknown) => console.warn('[Immersive Engine] the fight could not be told', err));
      },
    },
    trampled: (name) => {
      void tellBeat(
        app,
        `[On the map, the player is a giant and just stepped on ${name}, who did not get clear in time.] Narrate in a few sentences what that foot did to ${name}, realistically for their sizes, and how people around react.`,
        'tell the step',
        `Your foot comes down on ${name}.`,
      ).catch((err: unknown) => console.warn('[Immersive Engine] the step could not be told', err));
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

/** Someone other than the player speaks in these lines. */
function speakerOf(lines: readonly Game.CaptionLine[], player: string): string | null {
  const p = player.toLowerCase();
  return [...lines].reverse().find((l) => l.speaker && l.speaker.toLowerCase() !== p && !['you', 'player'].includes(l.speaker.toLowerCase()))?.speaker ?? null;
}

/**
 * The narrator's words for the game's captions: a placeholder when a reply starts, growing while it streams, then the
 * reply chips (look ahead). A reply that never comes leaves an engine line and a Backstage mark, never a broken screen.
 */
function storyFor(app: EngineApp): Game.GameStory {
  return {
    watch(onChange) {
      const host = app.host;
      let key = 0;
      let live = false;
      let before = -1;
      let shown = '';
      pushCaption = onChange;
      const lastReply = () => {
        const chat = host.getChat();
        const last = chat[chat.length - 1];
        return last && !last.isUser && !last.isSystem ? last : null;
      };
      const chipsFor = (k: number, lines: Game.CaptionLine[], text: string) => {
        const s = app.settings.value;
        const player = app.world.value?.player.name ?? host.getNames().user;
        const speaker = speakerOf(lines, player);
        if (!s.game.chips || !speaker) return;
        void app.gateway
          .run(chipsJob(text, speaker, player))
          .then((r) => {
            const chips = cleanChips(r.replies);
            if (chips.length && k === key) onChange({ key: k, lines, streaming: false, chips });
          })
          .catch((error: unknown) => console.warn(LOG, 'reply chips not written', error instanceof Error ? error.message : error));
      };
      const show = (text: string) => {
        shown = text;
        const lines = captionLines(text);
        onChange({ key, lines, streaming: false });
        chipsFor(key, lines, text);
      };
      const finish = () => {
        const last = lastReply();
        if (last) show(last.text);
      };
      const reply = (text: string) => {
        if (text === shown) return;
        key++;
        show(text);
      };
      pushReply = reply;
      const offs = [
        host.on('generation-started', (type, _options, dryRun) => {
          if (dryRun || !SHOWN_TYPES.has(String(type))) return;
          live = true;
          replying = true;
          before = host.getChat().length;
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
          replying = false;
          if (!live) return reply(last.text);
          live = false;
          finish();
        }),
        host.on('generation-ended', () => {
          replying = false;
          if (!live) return;
          live = false;
          const last = lastReply();
          if (last && host.getChat().length > before) return finish();
          // Nothing came back (an error, a refusal, a stop): the world keeps running.
          onChange({ key, lines: [{ speaker: null, text: 'The moment hangs, and nothing more is said. (Tap 💬 to try again.)' }], streaming: false });
          backstageMark(app, 'The narrator gave no reply; the game showed an engine line.');
        }),
      ];
      // A beat is written after a pause, so look now and then.
      const timer = setInterval(() => checkBeat(app), 2000);
      return () => {
        offs.forEach((off) => off());
        clearInterval(timer);
        if (pushCaption === onChange) pushCaption = null;
        if (pushReply === reply) pushReply = null;
      };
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

/** The phone's Back button while the game view is open (closes its topmost panel or toggles its menu). */
export async function gameBack(): Promise<boolean> {
  if (!close || !loading) return false;
  (await loading).gameBack();
  return true;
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
  document.documentElement.classList.add('iee-in-game');
  inGame.value = true;
  const name = app.world.value?.player.name || app.host.getNames().user || 'You';
  const world = app.world.value;
  const last = [...app.host.getChat()].reverse().find((m) => !m.isUser && !m.isSystem);
  close = mod.mountGame({
    story: app.settings.value.game.captions ? storyFor(app) : undefined,
    sound: (({ sound, music, volume, haptics, voices }) => ({ sound, music, volume, haptics, voices }))(app.settings.value.game),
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
    onClose: () => {
      close = null;
      inGame.value = false;
      document.documentElement.classList.remove('iee-in-game');
    },
  });
}
