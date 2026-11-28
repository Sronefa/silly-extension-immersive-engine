import type { Patch, PatchRegistry } from '../../core/patch';
import { applyPatches } from '../../core/patch';
import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import { playerRef } from '../time';
import { beatMinutes, beatPatches, journeyView, PACE_WORDS, walkBeat, beatText } from './engine';
import { believed, bearingTo, bearingWord, kmWords, siteName, siteOf } from './geo';
import { ensureHereSite, TRAVEL_INSTRUCTIONS, TravelDeltaShape, travelAfter } from './delta';
import { TRAVEL_PATCHES } from './patches';

export * from './schema';
export * from './geo';
export * from './engine';
export * from './patches';
export * from './delta';

const STOP = /\b(stop|halt|rest|camp|make camp|sit down|wait|turn back|go back|lie down|sleep)\b/i;
const RESUME = /\b(press on|walk on|keep (going|walking|moving)|go on|continue|carry on|set off|move on|onward|break camp|get going|head out|resume|march on|ride on)\b/i;

export interface TravelTurn {
  text: string;
  patches: Patch[];
}

/**
 * Before the narrator writes: if the player is on the way (or presses on after a stop), walk the beat now, so the
 * reply narrates exactly the stretch the engine walked and the stop it hit.
 */
export function planTravelTurn(world: Readonly<World>, message: string, registry: PatchRegistry): TravelTurn | null {
  const j = world.travel.journey;
  if (!j) return null;
  const patches: Patch[] = [];
  let w = world as World;
  if (j.state !== 'moving') {
    if (!RESUME.test(message)) return null;
    patches.push({ type: 'travel.state', payload: { state: 'moving' } });
    const r = applyPatches(w, patches, registry);
    if (!r.ok) return null;
    w = r.world;
  } else if (STOP.test(message) && !RESUME.test(message)) return null;
  const minutes = beatMinutes(w, message);
  const beat = walkBeat(w, minutes);
  if (beat.minutes === 0 && !beat.halt) return null;
  patches.push({ type: 'travel.walk', payload: { minutes } });
  const text = `[Travel, already decided by the engine; narrate exactly this stretch and nothing beyond it: ${beatText(w, beat)}]`;
  return { text, patches };
}

/** The travel module (W2): the map, what the player knows of it, journeys walked beat by beat. */
export const travelModule: TrackerModule = {
  id: 'travel',
  label: 'Travel',
  fields: [
    { id: 'travel.map', label: 'Your map and journeys', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'travel.lost', label: 'Getting lost (hidden until you notice)', owner: 'engine', visibility: 'hidden', allowed: ['hidden'] },
  ],
  patches: TRAVEL_PATCHES,
  expand: {
    'travel.walk': (world, payload) => beatPatches(world, Math.max(1, Math.min(720, Math.round(Number((payload as { minutes?: unknown }).minutes) || 15)))),
  },
  delta: {
    shape: TravelDeltaShape,
    instructions: TRAVEL_INSTRUCTIONS,
    minutes(world, raw) {
      if (world.travel.beatPending) return 0;
      const j = world.travel.journey;
      const act = String(raw.activity ?? '').toLowerCase();
      if (j && j.state === 'moving' && (act === 'travel' || act === 'walk') && Number(raw.minutes) > 0) return 0;
      return null;
    },
    before(world, raw) {
      const out: Patch[] = [];
      const j = world.travel.journey;
      const act = String(raw.activity ?? '').toLowerCase();
      // A reply that walked without a beat first (the beat was off): walk its minutes through the engine.
      if (!world.travel.beatPending && j && j.state === 'moving' && (act === 'travel' || act === 'walk') && Number(raw.minutes) > 0) {
        out.push({ type: 'travel.walk', payload: { minutes: Math.min(720, Math.round(Number(raw.minutes))) } });
      }
      if (world.travel.beatPending || out.length > 0) out.push({ type: 'travel.beatDone', payload: {} });
      return out;
    },
    after: (w, d, _ctx, notes) => travelAfter(w, d, notes),
  },
  settle: (w) => ensureHereSite(w),
  prompt(world, ctx) {
    const who = playerRef(world);
    const lines: string[] = [];
    const j = world.travel.journey;
    const v = journeyView(world);
    if (j && v) {
      const state = j.state === 'camp' ? 'camped' : j.state === 'halted' ? 'stopped' : `on the move ${PACE_WORDS[world.travel.pace]}`;
      lines.push(`Journey: from ${v.from} to ${v.to}, ${v.done} done, ${v.left} to go (${v.eta} at this pace); ${state}.`);
      if (j.halt && j.state !== 'moving') lines.push(`Stopped because: ${j.halt.text}`);
      if (j.lost && !j.lost.noticed) lines.push(`[Hidden from ${who}: they have strayed ${kmWords(Math.hypot(j.lost.dx, j.lost.dy))} off the way and do not know it yet. Let the land look slowly wrong.]`);
      else if (j.lost) lines.push(`${who} is lost, about ${kmWords(Math.hypot(j.lost.dx, j.lost.dy))} off the way.`);
    }
    if (ctx.visibility('travel.map') !== 'off') {
      const here = siteOf(world, world.player.placeId);
      const known = Object.values(world.geo.sites).filter((s) => s.known.level !== 'none' && s.placeId !== here?.placeId && !s.placeId.startsWith('p-road-') && !s.placeId.startsWith('p-spot-'));
      const b = world.geo.belief;
      const near = known
        .map((s) => ({ s, at: believed(s), d: Math.hypot(believed(s).x - b.x, believed(s).y - b.y) }))
        .sort((x, y) => x.d - y.d)
        .slice(0, 4);
      if (near.length > 0)
        lines.push(`${who} knows of: ${near.map((n) => `${siteName(world, n.s)} (${kmWords(n.d)} ${bearingWord(bearingTo(b.x, b.y, n.at.x, n.at.y))}${n.s.known.level === 'seen' ? '' : `, ${n.s.known.level === 'mapped' ? 'from a map' : 'by hearsay'}`})`).join('; ')}.`);
    }
    return lines;
  },
  hudWords(world) {
    const j = world.travel.journey;
    if (!j) return [];
    if (j.lost?.noticed) return [{ word: 'Lost', urgency: 65 }];
    if (j.state === 'halted' && j.halt) return [{ word: 'Stopped', urgency: 30 }];
    return [];
  },
};
