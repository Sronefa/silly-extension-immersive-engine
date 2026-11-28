import { z } from 'zod';
import type { PatchDefinition } from '../../core/patch';
import type { World } from '../../core/world';
import { JsonSchema } from '../../core/json';
import { NpcSchema, PlaceSchema, PlayerSchema, SceneSchema, WorldSettingsSchema } from '../../core/world';

/** Patch types for the base schema areas: player, places, scene and the NPC roster. */

export const playerSet: PatchDefinition<Partial<z.infer<typeof PlayerSchema>>> = {
  type: 'player.set',
  payload: PlayerSchema.omit({ placeId: true }).partial(),
  apply: (d, p) => {
    Object.assign(d.player, p);
  },
};

export const playerMove: PatchDefinition<{ placeId: string | null }> = {
  type: 'player.move',
  payload: z.object({ placeId: z.string().min(1).nullable() }),
  validate: (w, p) => (p.placeId !== null && !w.places[p.placeId] ? `Unknown place ${p.placeId}` : null),
  apply: (d, p) => {
    d.player.placeId = p.placeId;
    const place = p.placeId ? d.places[p.placeId] : undefined;
    if (place && place.firstVisited === null) place.firstVisited = d.clock.seconds;
  },
};

function wouldCycle(w: Readonly<World>, id: string, parentId: string | null): boolean {
  for (let cur = parentId, n = 0; cur; cur = w.places[cur]?.parentId ?? null, n++) {
    if (cur === id || n > 50) return true;
  }
  return false;
}

export const placeUpsert: PatchDefinition<z.infer<typeof PlaceSchema>> = {
  type: 'place.upsert',
  payload: PlaceSchema,
  validate: (w, p) => {
    if (p.parentId !== null && !w.places[p.parentId]) return `Unknown parent place ${p.parentId}`;
    if (wouldCycle(w, p.id, p.parentId)) return `Place ${p.id} cannot be inside itself`;
    return null;
  },
  apply: (d, p) => {
    d.places[p.id] = p;
  },
};

export const placeUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof PlaceSchema>> }> = {
  type: 'place.update',
  payload: z.object({ id: z.string().min(1), changes: PlaceSchema.omit({ id: true }).partial() }),
  validate: (w, p) => {
    if (!w.places[p.id]) return `Unknown place ${p.id}`;
    const parent = p.changes.parentId;
    if (parent !== undefined && parent !== null && !w.places[parent]) return `Unknown parent place ${parent}`;
    if (parent !== undefined && wouldCycle(w, p.id, parent)) return `Place ${p.id} cannot be inside itself`;
    return null;
  },
  apply: (d, p) => {
    Object.assign(d.places[p.id]!, p.changes);
  },
};

/** Remove a place; its children move up to its parent and anyone inside ends up there too. */
export const placeRemove: PatchDefinition<{ id: string }> = {
  type: 'place.remove',
  payload: z.object({ id: z.string().min(1) }),
  validate: (w, p) => (w.places[p.id] ? null : `Unknown place ${p.id}`),
  apply: (d, p) => {
    const parent = d.places[p.id]!.parentId;
    for (const pl of Object.values(d.places)) if (pl.parentId === p.id) pl.parentId = parent;
    if (d.player.placeId === p.id) d.player.placeId = parent;
    for (const n of Object.values(d.npcs)) if (n.placeId === p.id) n.placeId = parent;
    delete d.places[p.id];
  },
};

export const npcUpsert: PatchDefinition<z.infer<typeof NpcSchema>> = {
  type: 'npc.upsert',
  payload: NpcSchema,
  validate: (w, p) => (p.placeId !== null && !w.places[p.placeId] ? `Unknown place ${p.placeId}` : null),
  apply: (d, p) => {
    d.npcs[p.id] = p;
  },
};

export const npcUpdate: PatchDefinition<{ id: string; changes: Partial<z.infer<typeof NpcSchema>> }> = {
  type: 'npc.update',
  payload: z.object({ id: z.string().min(1), changes: NpcSchema.omit({ id: true }).partial() }),
  validate: (w, p) => {
    if (!w.npcs[p.id]) return `Unknown person ${p.id}`;
    const place = p.changes.placeId;
    return place !== undefined && place !== null && !w.places[place] ? `Unknown place ${place}` : null;
  },
  apply: (d, p) => {
    Object.assign(d.npcs[p.id]!, p.changes);
  },
};

export const npcRemove: PatchDefinition<{ id: string }> = {
  type: 'npc.remove',
  payload: z.object({ id: z.string().min(1) }),
  validate: (w, p) => (w.npcs[p.id] ? null : `Unknown person ${p.id}`),
  apply: (d, p) => {
    delete d.npcs[p.id];
    d.scene.present = d.scene.present.filter((id) => id !== p.id);
  },
};

/** Who is with the player now. Everyone present is marked as seen at the player's place and time. */
export const scenePresent: PatchDefinition<{ ids: string[] }> = {
  type: 'scene.present',
  payload: z.object({ ids: z.array(z.string().min(1)).max(40) }),
  validate: (w, p) => {
    const missing = p.ids.find((id) => !w.npcs[id]);
    if (missing) return `Unknown person ${missing}`;
    const dead = p.ids.find((id) => w.npcs[id]!.status === 'dead');
    return dead ? `${w.npcs[dead]!.name} is dead and cannot be present (only their body could be)` : null;
  },
  apply: (d, p) => {
    d.scene.present = [...new Set(p.ids)];
    for (const id of d.scene.present) {
      const n = d.npcs[id]!;
      n.lastSeen = d.clock.seconds;
      n.placeId = d.player.placeId;
      if (n.status === 'missing' || n.status === 'unknown') n.status = 'alive';
    }
  },
};

export const sceneSet: PatchDefinition<{ mood?: string; tension?: number }> = {
  type: 'scene.set',
  payload: SceneSchema.pick({ mood: true, tension: true }).partial(),
  apply: (d, p) => {
    Object.assign(d.scene, p);
  },
};

export const worldConfigure: PatchDefinition<Partial<z.infer<typeof WorldSettingsSchema>>> = {
  type: 'world.configure',
  payload: WorldSettingsSchema.partial(),
  apply: (d, p) => {
    Object.assign(d.settings, p);
  },
};

export const trackingFrom: PatchDefinition<{ messageId: number }> = {
  type: 'tracker.trackingFrom',
  payload: z.object({ messageId: z.number().int().nonnegative() }),
  apply: (d, p) => {
    d.tracker.trackingFrom = p.messageId;
  },
};

/** Set an optional module's own state (its initial state when switched on). */
export const moduleState: PatchDefinition<{ id: string; state: z.infer<typeof JsonSchema> }> = {
  type: 'tracker.moduleState',
  payload: z.object({ id: z.string().min(1), state: JsonSchema }),
  apply: (d, p) => {
    const m = (d.tracker.modules[p.id] ??= { enabled: false, state: null });
    m.state = p.state;
  },
};

export const moduleToggle: PatchDefinition<{ id: string; enabled: boolean }> = {
  type: 'tracker.module',
  payload: z.object({ id: z.string().min(1), enabled: z.boolean() }),
  apply: (d, p) => {
    const m = d.tracker.modules[p.id];
    if (m) m.enabled = p.enabled;
    else d.tracker.modules[p.id] = { enabled: p.enabled, state: null };
  },
};
