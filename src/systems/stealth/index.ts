import { z } from 'zod';
import type { Patch, PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import { PLAYER } from '../people/schema';
import type { TrackerModule } from '../tracker/framework';
import { playerRef } from '../time';
import { attentionOf, ATTENTION_WORDS, theftCrime } from './engine';
import type { Later, Suspicion } from './schema';
import { LaterSchema, SuspicionSchema } from './schema';

export * from './schema';
export * from './engine';
export * from './games';

const Id = z.string().min(1).max(80);

export const stealthSuspicion: PatchDefinition<{ npcId: string; suspicion: Suspicion }> = {
  type: 'stealth.suspicion',
  payload: z.object({ npcId: Id, suspicion: SuspicionSchema }),
  validate: (w, p) => (w.npcs[p.npcId] ? null : `Unknown person ${p.npcId}`),
  apply: (d, p) => {
    if (p.suspicion.level <= 0) delete d.stealth.suspicion[p.npcId];
    else d.stealth.suspicion[p.npcId] = p.suspicion;
  },
};

/** Suspicion fades while nothing new is noticed (a step every ten minutes). */
export const stealthCalm: PatchDefinition<{ at: number }> = {
  type: 'stealth.calm',
  payload: z.object({ at: z.number().int().nonnegative() }),
  apply: (d, p) => {
    for (const [id, s] of Object.entries(d.stealth.suspicion)) {
      const minutes = Math.max(0, (p.at - s.at) / 60);
      if (minutes < 10) continue;
      const level = Math.max(0, s.level - minutes * 0.8);
      if (level <= 0) delete d.stealth.suspicion[id];
      else d.stealth.suspicion[id] = { ...s, level: Math.round(level), state: attentionOf(level), at: p.at };
    }
  },
};

export const stealthLater: PatchDefinition<Omit<Later, 'id'>> = {
  type: 'stealth.later',
  payload: LaterSchema.omit({ id: true }),
  apply: (d, p) => {
    d.stealth.seq++;
    d.stealth.later.push({ ...p, id: `l${d.stealth.seq}` });
    if (d.stealth.later.length > 20) d.stealth.later.shift();
  },
};

export const stealthFound: PatchDefinition<{ id: string; text: string }> = {
  type: 'stealth.found',
  payload: z.object({ id: Id, text: z.string().max(300) }),
  apply: (d, p) => {
    d.stealth.later = d.stealth.later.filter((l) => l.id !== p.id);
    d.stealth.found.push(p.text);
    if (d.stealth.found.length > 6) d.stealth.found.shift();
  },
};

export const stealthTold: PatchDefinition<Record<string, never>> = {
  type: 'stealth.told',
  payload: z.object({}),
  apply: (d) => {
    d.stealth.found = [];
  },
};

export const STEALTH_PATCHES = [stealthSuspicion, stealthCalm, stealthLater, stealthFound, stealthTold];

/** Every ten minutes: suspicion calms; a victim whose time has come finds their purse gone (and maybe the face). */
export function stealthTick(world: Readonly<World>, at: number): Patch[] {
  const out: Patch[] = [];
  if (Object.values(world.stealth.suspicion).some((s) => at - s.at >= 600)) out.push({ type: 'stealth.calm', payload: { at } });
  for (const l of world.stealth.later.filter((x) => x.at <= at)) {
    const n = world.npcs[l.npcId];
    if (!n) {
      out.push({ type: 'stealth.found', payload: { id: l.id, text: '' } });
      continue;
    }
    out.push({ type: 'people.remember', payload: { npcId: l.npcId, placeId: l.placeId, who: l.face ? [PLAYER] : [], about: l.face ? PLAYER : null, text: `Found that ${l.what}${l.face ? '; I remember the face of the one who brushed past me' : '; I never saw who'}.`.slice(0, 400), emotion: 'angry', importance: 6, source: 'saw', confidence: l.face ? 0.7 : 0.5, core: false, at } });
    if (l.face) out.push({ type: 'people.bond', payload: { from: l.npcId, to: PLAYER, changes: { trust: -25, affection: -10 }, why: 'thinks they robbed them', cause: null } });
    const away = { ...world, scene: { ...world.scene, present: [] } } as World;
    out.push(...theftCrime(away, { npcId: l.npcId, name: n.name }, `${l.what} (found out later)`, true, l.face ? ['the victim remembers a face'] : []));
    out.push({ type: 'stealth.found', payload: { id: l.id, text: `${n.name} has found out that ${l.what}${l.face ? ' and remembers a face' : ''}.` } });
  }
  return out;
}

export function stealthLines(world: Readonly<World>): string[] {
  const out: string[] = [];
  const who = playerRef(world);
  for (const [id, s] of Object.entries(world.stealth.suspicion)) {
    const n = world.npcs[id];
    if (!n || !world.scene.present.includes(id) || s.level < 25) continue;
    out.push(`${n.name} is ${ATTENTION_WORDS[s.state]} (${s.why}).`);
  }
  if (world.stealth.found.length) out.push(...world.stealth.found.map((f) => `[Off-screen: ${f} ${who} does not know this yet unless told.]`));
  return out;
}

/** Stealth (W6): suspicion, attention, thefts noticed later. */
export const stealthModule: TrackerModule = {
  id: 'stealth',
  label: 'Stealth',
  fields: [{ id: 'stealth.attention', label: 'Who is suspicious of you', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] }],
  patches: STEALTH_PATCHES,
  tickers: [{ id: 'stealth.tick', lod: 'local', interval: 600, run: (w, at) => stealthTick(w, at) }],
  delta: {
    shape: {},
    instructions: [],
    before: (w) => (w.stealth.found.length > 0 ? [{ type: 'stealth.told', payload: {} }] : []),
  },
  prompt: (world) => stealthLines(world),
};
