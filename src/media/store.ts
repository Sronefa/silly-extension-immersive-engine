import { signal } from '@preact/signals';
import { z } from 'zod';
import type { BulkPort } from '../core/ports';

/**
 * The image studio's album: every image made or added for a world (portraits, emotion sets, the A-pose, item
 * icons, scenes), and which one is current for each subject. It lives next to the world in IndexedDB, keyed by
 * world id, not in the patch log: images are not story state, so a swipe or a deleted reply never loses them.
 *
 * Image data (data URLs from uploads and processed A-poses) is stored under its own key per image, so the index
 * stays small; images SillyTavern saved on its server are kept as their URL.
 */

export const MEDIA_KINDS = ['portrait', 'emotion', 'apose', 'icon', 'scene'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** Who or what an image shows: "player", an NPC id, "item:<template>", or "scene". */
export type Subject = string;

export const AssetSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(MEDIA_KINDS),
  subject: z.string().min(1),
  /** For emotion images: the emotion ("happy"). */
  emotion: z.string().default(''),
  title: z.string().default(''),
  prompt: z.string().default(''),
  /** Hash of the look words the image was made from (to tell when a portrait no longer matches). */
  lookHash: z.string().default(''),
  source: z.enum(['generated', 'uploaded']),
  /** External URL (SillyTavern's own images folder) or '' when the data is stored under its own key. */
  url: z.string().default(''),
  createdAt: z.number(),
  /** In-world time it was made, for the album. */
  gameAt: z.number().nullable().default(null),
});
export type Asset = z.infer<typeof AssetSchema>;

const CurrentSchema = z.object({
  portrait: z.string().optional(),
  apose: z.string().optional(),
  icon: z.string().optional(),
  emotions: z.record(z.string(), z.string()).default({}),
});
export type Current = z.infer<typeof CurrentSchema>;

/** An NPC's visual profile, saved before their first image so every retry gives the same design. */
export const NpcLookSchema = z.object({ tags: z.array(z.string()), natural: z.string(), at: z.number() });
export type NpcLook = z.infer<typeof NpcLookSchema>;

const IndexSchema = z.object({
  version: z.literal(1).default(1),
  seq: z.number().int().default(0),
  assets: z.record(z.string(), AssetSchema).default({}),
  current: z.record(z.string(), CurrentSchema).default({}),
  npcLooks: z.record(z.string(), NpcLookSchema).default({}),
});
export type MediaIndex = z.infer<typeof IndexSchema>;

export interface NewAsset {
  kind: MediaKind;
  subject: Subject;
  emotion?: string;
  title?: string;
  prompt?: string;
  lookHash?: string;
  source: 'generated' | 'uploaded';
  gameAt?: number | null;
}

export function indexKey(worldId: string): string {
  return `iee:media:${worldId}`;
}

function dataKey(worldId: string, assetId: string): string {
  return `iee:img:${worldId}:${assetId}`;
}

export class MediaStore {
  /** Bumped on every change, so views re-render. */
  readonly version = signal(0);
  private worldId: string | null = null;
  private index: MediaIndex = IndexSchema.parse({});
  /** asset id -> displayable URL (external URL or data URL), loaded for current images. */
  private readonly cache = new Map<string, string>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly bulk: BulkPort) {}

  get openWorld(): string | null {
    return this.worldId;
  }

  get state(): Readonly<MediaIndex> {
    return this.index;
  }

  /** Load the album of a world (and the data of every current image, so portraits show at once). */
  open(worldId: string | null): Promise<void> {
    return this.serial(async () => {
      if (worldId === this.worldId) return;
      this.worldId = worldId;
      this.index = IndexSchema.parse({});
      this.cache.clear();
      if (worldId) {
        const parsed = IndexSchema.safeParse((await this.bulk.get(indexKey(worldId))) ?? {});
        if (this.worldId !== worldId) return;
        this.index = parsed.success ? parsed.data : IndexSchema.parse({});
        const wanted = new Set<string>();
        for (const c of Object.values(this.index.current)) for (const id of [c.portrait, c.apose, c.icon, ...Object.values(c.emotions)]) if (id) wanted.add(id);
        for (const id of wanted) await this.load(id);
      }
      this.version.value++;
    });
  }

  private async load(id: string): Promise<string | null> {
    const a = this.index.assets[id];
    if (!a || !this.worldId) return null;
    if (this.cache.has(id)) return this.cache.get(id)!;
    const url = a.url || String((await this.bulk.get(dataKey(this.worldId, id))) ?? '');
    if (url) this.cache.set(id, url);
    return url || null;
  }

  /** The URL of an asset, if loaded (current images always are). */
  urlOf(id: string | undefined): string | null {
    return id ? (this.cache.get(id) ?? null) : null;
  }

  /** Load an asset's image (for the album). */
  fetch(id: string): Promise<string | null> {
    return this.serial(() => this.load(id));
  }

  current(subject: Subject): Current {
    return this.index.current[subject] ?? { emotions: {} };
  }

  /** The face to show for a subject: the emotion's image when there is one, else the portrait. */
  faceOf(subject: Subject, emotion = ''): string | null {
    const c = this.index.current[subject];
    if (!c) return null;
    const e = emotion.trim().toLowerCase();
    return this.urlOf((e && c.emotions[e]) || c.portrait);
  }

  /** Every asset, newest first (optionally one subject's). */
  list(subject?: Subject): Asset[] {
    return Object.values(this.index.assets)
      .filter((a) => !subject || a.subject === subject)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Store an image (an external URL or a data URL) and make it current for its subject. */
  add(meta: NewAsset, url: string, { makeCurrent = true } = {}): Promise<Asset> {
    return this.serial(async () => {
      const worldId = this.worldId;
      if (!worldId) throw new Error('No world open');
      const id = `img-${++this.index.seq}`;
      const external = !url.startsWith('data:');
      const asset: Asset = AssetSchema.parse({ ...meta, id, url: external ? url : '', createdAt: Date.now(), gameAt: meta.gameAt ?? null });
      if (!external) await this.bulk.set(dataKey(worldId, id), url);
      if (this.worldId !== worldId) throw new Error('The world changed while saving the image');
      this.index.assets[id] = asset;
      this.cache.set(id, url);
      if (makeCurrent) this.setCurrentNow(asset);
      await this.persist();
      return asset;
    });
  }

  private setCurrentNow(asset: Asset): void {
    const c = (this.index.current[asset.subject] ??= { emotions: {} });
    if (asset.kind === 'emotion') c.emotions[asset.emotion.toLowerCase()] = asset.id;
    else if (asset.kind === 'portrait' || asset.kind === 'apose' || asset.kind === 'icon') c[asset.kind] = asset.id;
  }

  /** Make an existing album image current again (pick an older portrait). */
  makeCurrent(id: string): Promise<void> {
    return this.serial(async () => {
      const a = this.index.assets[id];
      if (!a) return;
      await this.load(id);
      this.setCurrentNow(a);
      await this.persist();
    });
  }

  remove(id: string): Promise<void> {
    return this.serial(async () => {
      const worldId = this.worldId;
      const a = this.index.assets[id];
      if (!worldId || !a) return;
      delete this.index.assets[id];
      this.cache.delete(id);
      for (const c of Object.values(this.index.current)) {
        if (c.portrait === id) delete c.portrait;
        if (c.apose === id) delete c.apose;
        if (c.icon === id) delete c.icon;
        for (const [e, x] of Object.entries(c.emotions)) if (x === id) delete c.emotions[e];
      }
      if (!a.url) await this.bulk.remove(dataKey(worldId, id));
      await this.persist();
    });
  }

  npcLook(npcId: string): NpcLook | null {
    return this.index.npcLooks[npcId] ?? null;
  }

  setNpcLook(npcId: string, look: NpcLook): Promise<void> {
    return this.serial(async () => {
      if (!this.worldId) return;
      this.index.npcLooks[npcId] = look;
      await this.persist();
    });
  }

  private async persist(): Promise<void> {
    if (this.worldId) await this.bulk.set(indexKey(this.worldId), structuredClone(this.index));
    this.version.value++;
  }

  private serial<T>(job: () => Promise<T>): Promise<T> {
    const next = this.chain.then(job, job);
    this.chain = next.catch(() => {});
    return next;
  }
}
