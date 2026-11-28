import { z } from 'zod';
import type { JobSpec } from '../../ai/gateway';
import type { BulkPort } from '../../core/ports';
import type { Place, World } from '../../core/world';
import type { PlaceRecord } from '../lorebook/records';
import type { Built, PlaceInput } from './build';
import { buildPlace, hashSeed } from './build';
import type { Plan } from './plan';
import { PlanSchema, sketchPlan } from './plan';

/**
 * The map agent: owns the geography of buildings. Fully automatic and in the background.
 *
 * - Never a loading screen: the first time a building is needed it is sketched at once from what is known
 *   (its name, the lorebook's place record, the rooms the story named) and built by code.
 * - The model then plans it properly (rooms, purposes, users, storage, secrets that fit the owner) and the
 *   plan replaces the sketch, but only while nobody has seen it: once the player looks, the building is locked.
 * - The place record is shared with the lorebook agent: it reads Identity, Layout, Atmosphere, People and
 *   Secrets, and writes back what it built (Built) and the secrets it placed (Secrets, narrator only).
 */

export const MAP_MARKER = '[Immersive Engine · map agent]';

type RunJob = <T>(spec: JobSpec<T>) => Promise<T>;

/** What the map agent needs from the lorebook agent. */
export interface PlaceLore {
  placeRecord(placeId: string): PlaceRecord | null;
  writeBuilt(placeId: string, text: string, stamp: string, secrets?: string): Promise<boolean>;
}

const StoredSchema = z.object({
  version: z.literal(1),
  buildingId: z.string(),
  source: z.enum(['sketch', 'agent']),
  /** Seen by the player: never rebuilt again. */
  locked: z.boolean(),
  seed: z.number(),
  plan: z.unknown(),
  built: z.object({ storeys: z.array(z.unknown()), rooms: z.array(z.unknown()), summary: z.string(), secrets: z.array(z.string()) }),
});
type Stored = Omit<z.infer<typeof StoredSchema>, 'built' | 'plan'> & { plan: Plan; built: Built };

/** A building ready for the game view: its storeys and where the player starts. */
export interface GamePlace {
  /** Storage key base for this building (layouts are saved per storey under it). */
  key: string;
  buildingId: string;
  name: string;
  storeys: PlaceInput[];
  /** Which storey and spot to start on: the room the tracker says the player is in, or the street door. */
  start: { storey: number; at: [number, number] | null };
  source: 'sketch' | 'agent';
}

export class MapService {
  private readonly planning = new Map<string, Promise<void>>();
  /** Called when a building's plan changes (the model's plan replaced a sketch). */
  onChange: (buildingId: string) => void = () => {};

  constructor(
    private readonly bulk: BulkPort,
    private readonly runJob: RunJob,
    private readonly lore: PlaceLore,
  ) {}

  private key(worldId: string, buildingId: string): string {
    return `iee:map:${worldId}:${buildingId}`;
  }

  /** The building a place is in: itself, or the nearest building above a room. A room with no building is its own. */
  static buildingOf(world: Readonly<World>, placeId: string | null): Place | null {
    let cur = placeId ? world.places[placeId] : undefined;
    const start = cur;
    for (let n = 0; cur && n < 20; n++) {
      if (cur.kind === 'building') return cur;
      if (cur.kind !== 'room') break;
      cur = cur.parentId ? world.places[cur.parentId] : undefined;
    }
    return start?.kind === 'room' ? start : null;
  }

  /** Rooms the story already knows in a building (tracker places inside it). */
  static roomsOf(world: Readonly<World>, building: Place): { id: string; name: string }[] {
    if (building.kind === 'room') return [{ id: building.id, name: building.name }];
    return Object.values(world.places)
      .filter((p) => p.parentId === building.id && p.kind === 'room')
      .map((p) => ({ id: p.id, name: p.name }));
  }

  private async load(worldId: string, buildingId: string): Promise<Stored | null> {
    const raw = await this.bulk.get(this.key(worldId, buildingId));
    const parsed = StoredSchema.safeParse(raw);
    if (!parsed.success) return null;
    const plan = PlanSchema.safeParse(parsed.data.plan);
    if (!plan.success) return null;
    return { ...parsed.data, plan: plan.data, built: parsed.data.built as Built };
  }

  private async save(worldId: string, s: Stored, stamp: string): Promise<void> {
    await this.bulk.set(this.key(worldId, s.buildingId), s);
    await this.lore.writeBuilt(s.buildingId, s.built.summary, stamp, s.built.secrets.join('\n')).catch(() => false);
  }

  /** Sketch and build a building now (from what is known), unless it is built already. */
  private async sketch(world: Readonly<World>, building: Place): Promise<Stored> {
    const have = await this.load(world.id, building.id);
    if (have) return have;
    const rec = this.lore.placeRecord(building.id);
    const rooms = MapService.roomsOf(world, building);
    const text = [building.name, building.knownAs, building.description, rec?.identity, rec?.layout].filter(Boolean).join(' ');
    const plan = building.kind === 'room' ? singleRoom(building) : sketchPlan(text, rooms.map((r) => r.name));
    const seed = hashSeed(`${world.id}:${building.id}`);
    const built = buildPlace(plan, { id: building.id, name: building.name, seed, places: rooms });
    const s: Stored = { version: 1, buildingId: building.id, source: 'sketch', locked: false, seed, plan, built };
    await this.save(world.id, s, stampOf(world));
    return s;
  }

  /**
   * Make sure the player's building exists, and ask the model to plan it if it has not yet (background work,
   * for after each story turn). Resolves when the model's plan is in, or at once when nothing is needed.
   */
  async ensure(world: Readonly<World>, placeId: string | null = world.player.placeId): Promise<void> {
    const building = MapService.buildingOf(world, placeId);
    if (!building) return;
    const s = await this.sketch(world, building);
    if (s.source === 'agent' || s.locked || building.kind === 'room') return;
    const k = this.key(world.id, building.id);
    let job = this.planning.get(k);
    if (!job) {
      job = this.refine(world, building).finally(() => this.planning.delete(k));
      this.planning.set(k, job);
    }
    await job;
  }

  private async refine(world: Readonly<World>, building: Place): Promise<void> {
    const rooms = MapService.roomsOf(world, building);
    const plan = await this.runJob({
      type: 'map-plan',
      schema: PlanSchema,
      system: SYSTEM,
      prompt: planPrompt(world, building, this.lore.placeRecord(building.id), rooms),
      maxTokens: 1400,
      priority: -1,
    });
    // Rooms the story named must be there, by their names.
    const all = [...plan.storeys.flatMap((s) => s.rooms), ...plan.cellar];
    for (const r of rooms) {
      if (all.some((x) => x.name.toLowerCase() === r.name.toLowerCase())) continue;
      const ground = plan.storeys[0]!;
      if (ground.rooms.length < 8) ground.rooms.push({ name: r.name, purpose: r.name, size: 'medium', light: 'dim', users: '', storage: '' });
    }
    const cur = await this.load(world.id, building.id);
    // Seen while the model was thinking: what the player saw stays.
    if (cur?.locked) return;
    const seed = cur?.seed ?? hashSeed(`${world.id}:${building.id}`);
    const built = buildPlace(plan, { id: building.id, name: building.name, seed, places: rooms });
    await this.save(world.id, { version: 1, buildingId: building.id, source: 'agent', locked: false, seed, plan, built }, stampOf(world));
    this.onChange(building.id);
  }

  /** The building the player is in, ready to play (sketched now if needed). Null outdoors. */
  async place(world: Readonly<World>): Promise<GamePlace | null> {
    const building = MapService.buildingOf(world, world.player.placeId);
    if (!building) return null;
    const s = await this.sketch(world, building);
    const here = world.player.placeId;
    let start: GamePlace['start'] = { storey: 0, at: null };
    s.built.storeys.forEach((st, i) => {
      const room = (st.rooms ?? []).find((r) => r.placeId && r.placeId === here && here !== building.id);
      if (room) {
        const [r0, c0, r1, c1] = room.rects[Math.floor(room.rects.length / 2)]!;
        start = { storey: i, at: [(c0 + c1) / 2 + 0.5, (r0 + r1) / 2 + 0.5] };
      }
    });
    return { key: this.key(world.id, building.id), buildingId: building.id, name: building.name, storeys: s.built.storeys, start, source: s.source };
  }

  /** The player has seen the building: lock it, so it never changes again. */
  async lock(world: Readonly<World>, buildingId: string): Promise<void> {
    const s = await this.load(world.id, buildingId);
    if (!s || s.locked) return;
    await this.bulk.set(this.key(world.id, buildingId), { ...s, locked: true });
  }

  /** Is a model plan being made for a building now (for tests). */
  busy(): boolean {
    return this.planning.size > 0;
  }
}

function stampOf(world: Readonly<World>): string {
  return `day ${Math.floor(world.clock.seconds / 86400) + 1}`;
}

function singleRoom(p: Place): Plan {
  return PlanSchema.parse({ kind: 'room', storeys: [{ name: 'Ground floor', rooms: [{ name: p.name, purpose: `${p.name} ${p.description}`, size: 'large' }] }], entrance: p.name });
}

const SYSTEM = `${MAP_MARKER}
You are the map agent of a roleplay game. You plan realistic floor plans for buildings from what the story says:
rooms, what each is for, who uses it, what is kept there, which rooms have doors between them, and secrets that fit
the owner (a smuggler's trapdoor, a miser's stash, a spy's peephole). Plan what such a building would really have
for its purpose, wealth and culture. Code builds the walls, furniture and light from your plan. Reply with JSON only.`;

function planPrompt(world: Readonly<World>, b: Place, rec: PlaceRecord | null, rooms: { name: string }[]): string {
  const people = Object.values(world.npcs ?? {})
    .filter((n) => n.placeId && (n.placeId === b.id || world.places[n.placeId]?.parentId === b.id))
    .map((n) => n.name)
    .slice(0, 12);
  const parent = b.parentId ? world.places[b.parentId] : undefined;
  const lines = [
    `Building: ${b.name}${b.knownAs && b.knownAs !== b.name ? ` (${b.knownAs})` : ''}`,
    parent ? `Where: in ${parent.name}` : '',
    b.description ? `Description: ${b.description}` : '',
    rec?.identity ? `Lorebook, identity: ${rec.identity}` : '',
    rec?.layout ? `Lorebook, layout (honor this): ${rec.layout}` : '',
    rec?.atmosphere ? `Lorebook, atmosphere: ${rec.atmosphere}` : '',
    rec?.people ? `Lorebook, people: ${rec.people}` : '',
    rec?.secrets ? `Lorebook, secrets (narrator only; place them): ${rec.secrets}` : '',
    people.length ? `People who are here: ${people.join(', ')}` : '',
    rooms.length ? `Rooms the story already named (include each, with this exact name): ${rooms.map((r) => r.name).join('; ')}` : '',
    '',
    'Plan the building: the ground floor first (its first room is where the street door opens), then any floors above, and a cellar if it would have one. At most 8 rooms per floor.',
  ];
  return lines.filter((l, i) => l || i === lines.length - 2).join('\n');
}
