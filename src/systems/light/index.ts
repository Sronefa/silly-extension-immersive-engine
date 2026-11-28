import { z } from 'zod';
import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import { findItem } from '../inventory/delta';
import { playerRef } from '../time';
import { calendarFor } from '../time';
import { adaptEyes, lightKind, lightView, lightWords, rawLight } from './model';
import { burnTick, LIGHT_PATCHES } from './patches';
import { FIXTURES, OPENINGS } from './schema';

export * from './schema';
export * from './model';
export * from './patches';

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

const LightDeltaShape = {
  lights: z
    .array(z.object({ item: Str(80).describe('The lamp, lantern, torch or candle, by name'), lit: z.boolean().describe('true = lit now, false = put out') }))
    .max(6)
    .nullable()
    .default(null)
    .describe('Lights the player lit or put out in this exchange; else null'),
  lighting: z
    .object({
      fixtures: z.string().nullable().default(null).describe(`What lights the place now: ${FIXTURES.join(', ')}`),
      openings: z.string().nullable().default(null).describe(`Windows or openings letting daylight in: ${OPENINGS.join(', ')}`),
    })
    .nullable()
    .default(null)
    .describe('How the place the player is in is lit, only when the text shows it (a candlelit room, a dark cellar); else null'),
};

function lightAfter(world: Readonly<World>, raw: Record<string, unknown>, notes: string[]): Patch[] {
  const out: Patch[] = [];
  const lights = raw.lights as { item: string; lit: boolean }[] | null | undefined;
  for (const l of lights ?? []) {
    const item = findItem(world, l.item, (i) => lightKind(i) !== null);
    if (!item) {
      notes.push(`No light called "${l.item}" to ${l.lit ? 'light' : 'put out'}`);
      continue;
    }
    const s = world.light.sources[item.id];
    if ((s?.lit ?? false) === l.lit) continue;
    if (l.lit && s && s.fuelMin <= 0) {
      notes.push(`${item.name} has no fuel left; not lit`);
      continue;
    }
    out.push({ type: 'light.set', payload: { itemId: item.id, lit: l.lit } });
  }
  const lighting = raw.lighting as { fixtures: string | null; openings: string | null } | null | undefined;
  const here = world.player.placeId;
  if (lighting && here) {
    const fixtures = (FIXTURES as readonly string[]).includes(String(lighting.fixtures)) ? lighting.fixtures : null;
    const openings = (OPENINGS as readonly string[]).includes(String(lighting.openings)) ? lighting.openings : null;
    if (fixtures || openings) out.push({ type: 'light.place', payload: { placeId: here, ...(fixtures ? { fixtures } : {}), ...(openings ? { openings } : {}) } });
  }
  return out;
}

/** The lighting module (W2): light levels, burning lights and their fuel, eyes adapting to the dark. */
export const lightModule: TrackerModule = {
  id: 'light',
  label: 'Light',
  fields: [{ id: 'light.level', label: 'How light or dark it is', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  patches: LIGHT_PATCHES,
  tickers: [{ id: 'light.burn', lod: 'local', interval: 600, run: burnTick }],
  settle(world) {
    const cal = calendarFor(world);
    const target = Math.log10(Math.max(1e-6, rawLight(world, cal).lux));
    const dt = Math.max(0, world.clock.seconds - world.light.eyes.at);
    const next = Math.round(adaptEyes(world.light.eyes.log, target, dt) * 100) / 100;
    const burn = Object.values(world.light.sources).some((s) => s.lit && s.last < world.clock.seconds) ? [{ type: 'light.burn', payload: { until: world.clock.seconds } }] : [];
    return Math.abs(next - world.light.eyes.log) > 0.05 || dt > 6 * 3600 ? [...burn, { type: 'light.eyes', payload: { log: Math.max(-7, Math.min(7, next)) } }] : burn;
  },
  delta: {
    shape: LightDeltaShape,
    instructions: ['- lights: lamps, torches or candles the player lit or put out; lighting: how their place is lit, only when the text shows it.'],
    after: (w, d, _ctx, notes) => lightAfter(w, d, notes),
  },
  prompt(world, ctx) {
    const v = lightView(world, ctx.calendar);
    const who = playerRef(world);
    const lines = [`Light: ${lightWords(v)}.`];
    if (v.adjusting) lines.push(`${who}'s eyes are still adjusting to the dark.`);
    const burning = Object.entries(world.light.sources).filter(([, s]) => s.lit);
    for (const [id, s] of burning) {
      const item = world.items[id];
      if (!item) continue;
      const left = s.fuelMin < 8 ? 'guttering, nearly out' : s.fuelMin < 60 ? `about ${Math.round(s.fuelMin / 5) * 5} minutes of burn left` : `about ${Math.round(s.fuelMin / 30) / 2} hours of burn left`;
      lines.push(`A lit ${item.name} (${left}).`);
    }
    return lines;
  },
  hudWords(world, ctx) {
    if (ctx.visibility('light.level') !== 'shown') return [];
    const v = lightView(world, ctx.calendar);
    const out = [];
    if (v.level === 'pitch black') out.push({ word: 'Pitch black', urgency: 70 });
    else if (v.level === 'dark') out.push({ word: 'Dark', urgency: 40 });
    else if (v.level === 'blinding') out.push({ word: 'Glare', urgency: 35 });
    for (const [id, s] of Object.entries(world.light.sources)) if (s.lit && s.fuelMin < 10 && world.items[id]) out.push({ word: `${world.items[id]!.name} guttering`.replace(/^./, (c) => c.toUpperCase()), urgency: 55 });
    return out;
  },
};
