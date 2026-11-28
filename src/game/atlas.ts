import { Rectangle, Texture } from 'pixi.js';
import type { Painted } from './paint/util';

export interface Frame {
  texture: Texture;
  /** Ground point inside the frame, in world pixels. */
  ox: number;
  oy: number;
  anchors?: Painted['anchors'];
}

const PAGE = 2048;
const PAD = 2;

/**
 * Packs painted canvases into a few big pages (shelf packing), so the whole place draws in one or two
 * batches on the GPU instead of one per sprite. Keys let the scene reuse a painting (four variants of a
 * plank tile, a chair facing one way).
 */
export class Atlas {
  private pages: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; x: number; y: number; row: number; texture: Texture | null }[] = [];
  private pending: { key: string; painted: Painted; page: number; x: number; y: number }[] = [];
  private frames = new Map<string, Frame>();
  private sources = new Map<string, Painted>();

  has(key: string): boolean {
    return this.sources.has(key);
  }

  /** Add a painting under a key (painted once; later calls with the same key are ignored). */
  add(key: string, paint: () => Painted): void {
    if (this.sources.has(key)) return;
    const painted = paint();
    this.sources.set(key, painted);
    const w = painted.canvas.width + PAD * 2;
    const h = painted.canvas.height + PAD * 2;
    let page = this.pages[this.pages.length - 1];
    const fits = (p: NonNullable<typeof page>) => {
      if (p.x + w > PAGE) {
        p.x = 0;
        p.y += p.row;
        p.row = 0;
      }
      return p.y + h <= PAGE;
    };
    if (!page || !fits(page)) {
      const canvas = document.createElement('canvas');
      canvas.width = PAGE;
      canvas.height = PAGE;
      page = { canvas, ctx: canvas.getContext('2d')!, x: 0, y: 0, row: 0, texture: null };
      this.pages.push(page);
    }
    page.ctx.drawImage(painted.canvas, page.x + PAD, page.y + PAD);
    this.pending.push({ key, painted, page: this.pages.length - 1, x: page.x + PAD, y: page.y + PAD });
    page.x += w;
    page.row = Math.max(page.row, h);
  }

  /** Upload the pages and make the frames. Call once after adding everything. */
  build(): void {
    for (const p of this.pages) p.texture ??= Texture.from(p.canvas);
    for (const e of this.pending) {
      const page = this.pages[e.page]!;
      const texture = new Texture({ source: page.texture!.source, frame: new Rectangle(e.x, e.y, e.painted.canvas.width, e.painted.canvas.height) });
      this.frames.set(e.key, { texture, ox: e.painted.ox, oy: e.painted.oy, anchors: e.painted.anchors });
    }
    this.pending = [];
    // The painted canvases are in the pages now; drop them to free memory.
    for (const s of this.sources.values()) s.canvas.width = s.canvas.height = 0;
  }

  get(key: string): Frame {
    const f = this.frames.get(key);
    if (!f) throw new Error(`No painted frame ${key}`);
    return f;
  }

  get pageCount(): number {
    return this.pages.length;
  }

  destroy(): void {
    for (const p of this.pages) {
      p.texture?.destroy(true);
      p.canvas.width = p.canvas.height = 0;
    }
    this.pages = [];
    this.frames.clear();
    this.sources.clear();
  }
}
