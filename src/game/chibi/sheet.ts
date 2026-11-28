import { Rectangle, Texture } from 'pixi.js';
import { S } from '../paint/util';
import { FRAME, chibiFrames, paintChibiFrame } from './paint';
import type { ChibiSpec } from './spec';
import { specKey } from './spec';

const COLS = 4;

/**
 * Every frame of one chibi on its own small sheet (16 frames, about 1 MB of GPU memory). A chibi gets a
 * sheet of its own rather than a place in the scene atlas, so it can be painted again on its own when
 * the tracker changes it (new clothes, a wound, a mood) without touching the rest of the place.
 */
export class ChibiSheet {
  private canvas: HTMLCanvasElement;
  private texture: Texture;
  readonly frames: Texture[] = [];
  key = '';

  constructor(spec: ChibiSpec) {
    const n = chibiFrames().length;
    const fw = Math.ceil(FRAME.w * S);
    const fh = Math.ceil(FRAME.h * S);
    this.canvas = document.createElement('canvas');
    this.canvas.width = fw * COLS;
    this.canvas.height = fh * Math.ceil(n / COLS);
    this.texture = Texture.from(this.canvas);
    for (let i = 0; i < n; i++) {
      this.frames.push(new Texture({ source: this.texture.source, frame: new Rectangle((i % COLS) * fw, Math.floor(i / COLS) * fh, fw, fh) }));
    }
    this.paint(spec);
  }

  /** Paint the sheet for a spec. Returns false when nothing changed. */
  paint(spec: ChibiSpec): boolean {
    const key = specKey(spec);
    if (key === this.key) return false;
    this.key = key;
    const ctx = this.canvas.getContext('2d')!;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const fw = Math.ceil(FRAME.w * S);
    const fh = Math.ceil(FRAME.h * S);
    chibiFrames().forEach((f, i) => {
      const painted = paintChibiFrame(spec, f);
      ctx.drawImage(painted.canvas, (i % COLS) * fw, Math.floor(i / COLS) * fh);
      painted.canvas.width = painted.canvas.height = 0;
    });
    this.texture.source.update();
    return true;
  }

  destroy(): void {
    for (const f of this.frames) f.destroy(false);
    this.texture.destroy(true);
    this.canvas.width = this.canvas.height = 0;
  }
}
