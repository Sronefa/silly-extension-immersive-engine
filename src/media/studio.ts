import { signal } from '@preact/signals';
import type { EngineApp } from '../app';
import { npcLookJob } from '../ai/creator';
import type { ImageKind, ImagePrompt } from '../systems/creator/look';
import { removeBackground, shrinkImage } from './image';
import { itemIconPrompt, npcImagePrompt, playerImagePrompt, playerLookHash } from './prompts';
import type { Asset, MediaKind, Subject } from './store';

/**
 * The image studio: makes portraits, emotion sets, the A-pose and item icons through SillyTavern's image
 * generation, or hands out the prompt to copy into another tool and takes the image back. Images land in the
 * world's album (MediaStore); the chat view, the People card and the Self sheet read the current ones.
 */

const LOG = '[Immersive Engine]';

export function isNpc(subject: Subject): boolean {
  return subject.startsWith('n-') || (!subject.includes(':') && subject !== 'player' && subject !== 'scene');
}

export class ImageStudio {
  /** What the studio is making right now ("Painting Mira"), or null. */
  readonly busy = signal<string | null>(null);
  readonly lastError = signal<string | null>(null);
  private autoRunning = false;

  constructor(private readonly app: EngineApp) {}

  private get media() {
    return this.app.media;
  }

  /** Styles of the world (from the player's look), used for every image so the album looks like one set. */
  styles(): string[] {
    return this.app.world.value?.character.draft?.look.styles ?? ['anime'];
  }

  /** The prompt for an image of a subject (null when the subject is unknown or has no look yet). */
  promptFor(subject: Subject, kind: ImageKind | 'icon', emotion = ''): ImagePrompt | null {
    const world = this.app.world.value;
    if (!world) return null;
    if (kind === 'icon' || subject.startsWith('item:')) return itemIconPrompt(subject.replace(/^item:/, ''), this.styles());
    if (subject === 'player') return playerImagePrompt(world, kind, emotion);
    const npc = world.npcs[subject];
    return npc ? npcImagePrompt(npc, this.media.npcLook(npc.id), kind, emotion, this.styles()) : null;
  }

  /** Make (once) and save an NPC's visual profile before their first image, so every retry gives the same design. */
  async ensureNpcLook(npcId: string): Promise<void> {
    const world = this.app.world.value;
    const npc = world?.npcs[npcId];
    if (!npc || this.media.npcLook(npcId) || !this.app.settings.value.tracker.extraction) return;
    const ref = this.app.lore.linkOf('npc', npcId);
    const entry = ref ? this.app.lore.entry(ref) : undefined;
    const appearance = entry?.content.split('## Appearance')[1]?.split('\n## ')[0]?.trim() ?? '';
    try {
      const look = await this.app.gateway.run(npcLookJob(npc, appearance));
      if (look.tags.length > 0) await this.media.setNpcLook(npcId, { tags: look.tags, natural: look.natural, at: Date.now() });
    } catch (error) {
      console.warn(LOG, 'Could not make a visual profile', error instanceof Error ? error.message : error);
    }
  }

  /** Generate one image with the host's image generation and keep it as current. */
  async generate(subject: Subject, kind: MediaKind, emotion = ''): Promise<Asset> {
    const label = subject === 'player' ? 'you' : (this.app.world.value?.npcs[subject]?.name ?? subject.replace(/^item:/, ''));
    this.busy.value = `Painting ${label}${emotion ? ` (${emotion})` : kind === 'apose' ? ' (A-pose)' : ''}`;
    this.lastError.value = null;
    try {
      if (isNpc(subject)) await this.ensureNpcLook(subject);
      const p = this.promptFor(subject, kind === 'scene' ? 'full' : kind === 'icon' ? 'icon' : kind, emotion);
      if (!p) throw new Error('Nothing to paint yet: make the character first.');
      let url = await this.app.host.images.generate({ prompt: p.prompt, negative: p.negative, width: p.width, height: p.height });
      if (kind === 'apose' && this.app.settings.value.images.removeBackground) url = await this.cutOut(url);
      return await this.media.add({ kind, subject, emotion, prompt: p.prompt, lookHash: this.hashFor(subject), source: 'generated', gameAt: this.app.world.value?.clock.seconds ?? null, title: label }, url);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.lastError.value = msg;
      throw error;
    } finally {
      this.busy.value = null;
    }
  }

  /** Keep an image the player made elsewhere (the copy-prompt route). Shrunk so the album stays small. */
  async upload(subject: Subject, kind: MediaKind, dataUrl: string, emotion = ''): Promise<Asset> {
    let url = dataUrl;
    try {
      url = await shrinkImage(dataUrl, kind === 'apose' ? 1024 : 768);
      if (kind === 'apose' && this.app.settings.value.images.removeBackground) url = await this.cutOut(url);
    } catch {
      // No canvas (tests) or an unreadable image: keep it as it came.
    }
    const p = this.promptFor(subject, kind === 'scene' ? 'full' : kind === 'icon' ? 'icon' : kind, emotion);
    const title = subject === 'player' ? 'you' : (this.app.world.value?.npcs[subject]?.name ?? subject);
    return this.media.add({ kind, subject, emotion, prompt: p?.prompt ?? '', lookHash: this.hashFor(subject), source: 'uploaded', gameAt: this.app.world.value?.clock.seconds ?? null, title }, url);
  }

  private async cutOut(url: string): Promise<string> {
    try {
      return await removeBackground(url);
    } catch (error) {
      console.warn(LOG, 'Background removal failed; keeping the image as it is', error instanceof Error ? error.message : error);
      return url;
    }
  }

  private hashFor(subject: Subject): string {
    const world = this.app.world.value;
    return subject === 'player' && world ? playerLookHash(world) : '';
  }

  /** True when the player's current portrait was made from an older look (a scar, a curse since). */
  portraitOutdated(): boolean {
    const world = this.app.world.value;
    const id = this.media.current('player').portrait;
    const a = id ? this.media.state.assets[id] : undefined;
    return !!world && !!a && !!a.lookHash && a.lookHash !== playerLookHash(world);
  }

  /** People in the scene who matter and have no portrait yet (the red dots). */
  missing(): string[] {
    const world = this.app.world.value;
    if (!world) return [];
    return world.scene.present.filter((id) => world.npcs[id] && world.npcs[id]!.importance !== 'background' && !this.media.current(id).portrait);
  }

  /** In automatic mode: paint the next missing portrait, one at a time. */
  async auto(): Promise<void> {
    const s = this.app.settings.value.images;
    if (s.mode !== 'auto' || this.autoRunning || this.busy.value || !this.app.host.images.available()) return;
    const next = this.missing()[0];
    if (!next) return;
    this.autoRunning = true;
    try {
      await this.generate(next, 'portrait');
    } catch (error) {
      console.warn(LOG, 'Automatic portrait failed', error instanceof Error ? error.message : error);
    } finally {
      this.autoRunning = false;
    }
  }
}
