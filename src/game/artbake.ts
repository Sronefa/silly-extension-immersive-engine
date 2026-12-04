import type { PropDef } from './pack';
import { S } from './paint/util';
import type { Painted } from './paint/util';

/**
 * Real art for the slice (next steps, phase D): the tavern's props painted by the player's own image model (the
 * image source set in SillyTavern), judged by the player in the game. Each image stands in for the drawn painter
 * at the same size and ground point, so nothing else in the game changes; anything the player turns down, or that
 * was never painted, keeps the drawn look.
 */

/** The props of the first slice (the Tallow Candle), in the order they are painted: the room's biggest things first. Things on walls (the hearth, shelves, doors) keep the drawn look for now. */
export const BAKE_LIST = ['counter', 'table-long', 'table-round', 'chair', 'stool', 'bench', 'barrel', 'crate', 'shelf-bottles', 'bed', 'chest'] as const;

/** A painted image and what the player thought of it (null: not judged yet, shown in the game until they do). */
export interface BakedArt {
  src: string;
  prompt: string;
  at: number;
  kept: boolean | null;
}

export const bakedKey = (pack: string, propId: string) => `game-art:${pack}:${propId}`;

/** The prompt for one prop: a single object, isometric from the top left, on a plain background to cut out. */
export function bakePrompt(id: string, def: Pick<PropDef, 'name' | 'material' | 'heightM'>, styles: readonly string[]): { prompt: string; negative: string; width: number; height: number } {
  const style = styles.length ? styles.join(', ') : 'painterly';
  const prompt = [
    `isometric game asset, a single ${def.name} made of ${def.material}`,
    id === 'hearth' ? 'a stone fireplace with a burning fire' : '',
    'medieval fantasy tavern furniture, seen from above at a 30 degree isometric angle, lit from the top left',
    'the whole object in view and centred, standing on nothing',
    `${style} style, clean dark outline, flat warm colours`,
    'plain pure white background, no floor, no shadow, no text',
  ]
    .filter(Boolean)
    .join(', ');
  const negative = 'floor, ground, room, wall, people, hands, text, watermark, frame, multiple objects, cropped, cut off, blurry, perspective distortion';
  // Tall things get a tall canvas, wide ones a wide one (sizes most image models like).
  const tall = def.heightM >= 1.6;
  return { prompt, negative, width: tall ? 512 : 640, height: tall ? 768 : 512 };
}

/** The box of solid pixels in an RGBA buffer (alpha over `min`), or null when it is empty. */
export function solidBox(data: ArrayLike<number>, w: number, h: number, min = 24): { x: number; y: number; w: number; h: number } | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if ((data[(y * w + x) * 4 + 3] ?? 0) <= min) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Where the image goes inside the painter's canvas: as tall as the drawn thing (never more than a third wider),
 * its bottom centre on the drawn thing's bottom centre, so it stands on the same spot at the same size.
 */
export function fitInto(painted: { x: number; y: number; w: number; h: number }, image: { w: number; h: number }): { x: number; y: number; w: number; h: number } {
  let scale = painted.h / image.h;
  if (image.w * scale > painted.w * 1.35) scale = (painted.w * 1.35) / image.w;
  const w = image.w * scale;
  const h = image.h * scale;
  return { x: painted.x + painted.w / 2 - w / 2, y: painted.y + painted.h - h, w, h };
}

/** The drawn painting with the image in its place (same ground point and anchors, so fires and lights still sit right). */
export function bakedPainting(painted: Painted, img: HTMLImageElement | HTMLCanvasElement): Painted {
  const pw = painted.canvas.width;
  const ph = painted.canvas.height;
  const pctx = painted.canvas.getContext('2d');
  const box = pctx ? solidBox(pctx.getImageData(0, 0, pw, ph).data, pw, ph) : null;
  // The image, trimmed to its own solid pixels.
  const iw = 'naturalWidth' in img ? img.naturalWidth : img.width;
  const ih = 'naturalHeight' in img ? img.naturalHeight : img.height;
  const probe = document.createElement('canvas');
  probe.width = iw;
  probe.height = ih;
  const ictx = probe.getContext('2d');
  if (!box || !ictx || !iw || !ih) return painted;
  ictx.drawImage(img, 0, 0);
  const ibox = solidBox(ictx.getImageData(0, 0, iw, ih).data, iw, ih) ?? { x: 0, y: 0, w: iw, h: ih };
  const to = fitInto(box, ibox);
  // Room for an image a little wider than the drawing.
  const padX = Math.max(0, Math.ceil(-to.x), Math.ceil(to.x + to.w - pw));
  const canvas = document.createElement('canvas');
  canvas.width = pw + padX * 2;
  canvas.height = ph;
  const ctx = canvas.getContext('2d');
  if (!ctx) return painted;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(probe, ibox.x, ibox.y, ibox.w, ibox.h, to.x + padX, to.y, to.w, to.h);
  // ox/oy are world pixels; painters draw at S canvas pixels per world pixel.
  return { canvas, ox: painted.ox + padX / S, oy: painted.oy, anchors: painted.anchors };
}
