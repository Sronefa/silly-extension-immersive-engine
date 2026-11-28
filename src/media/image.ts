/**
 * Browser-side image helpers for the image studio: shrink uploads so the album stays small on a phone, and cut
 * the plain background out of an A-pose so the paper doll figure stands on a transparent background.
 */

function loadImage(src: string, timeoutMs = 15000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error('The image took too long to load')), timeoutMs);
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Could not read the image'));
    };
    img.src = src;
  });
}

/** True when this device can draw on a canvas (not in tests, not on some locked-down webviews). */
export function canDraw(): boolean {
  try {
    return typeof document !== 'undefined' && typeof navigator !== 'undefined' && !/jsdom/i.test(navigator.userAgent) && !!document.createElement('canvas').getContext('2d');
  } catch {
    return false;
  }
}

function canvasFor(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas on this device');
  return { canvas, ctx };
}

export function readFile(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

/** An image as a data URL no larger than `max` pixels on its longest side (WebP when the browser can, else PNG). */
export async function shrinkImage(src: string, max = 768): Promise<string> {
  if (!canDraw()) return src;
  const img = await loadImage(src);
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const { canvas, ctx } = canvasFor(w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const webp = canvas.toDataURL('image/webp', 0.88);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
}

/**
 * Make the background transparent: a flood fill from the four edges over pixels close to the corner color (the
 * plain white or green the A-pose prompt asks for), with a soft edge so the outline is not jagged.
 */
export async function removeBackground(src: string, tolerance = 38): Promise<string> {
  if (!canDraw()) return src;
  const img = await loadImage(src);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const { canvas, ctx } = canvasFor(w, h);
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, w, h);
  removeBackgroundPixels(data.data, w, h, tolerance);
  ctx.putImageData(data, 0, 0);
  return canvas.toDataURL('image/png');
}

/** The flood fill itself on raw RGBA pixels (exported for tests). */
export function removeBackgroundPixels(px: Uint8ClampedArray, w: number, h: number, tolerance = 38): void {
  const at = (x: number, y: number) => (y * w + x) * 4;
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const bg = [0, 1, 2].map((c) => corners.reduce((s, i) => s + px[i + c]!, 0) / corners.length);
  const dist = (i: number) => Math.max(Math.abs(px[i]! - bg[0]!), Math.abs(px[i + 1]! - bg[1]!), Math.abs(px[i + 2]! - bg[2]!));
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const p = stack.pop()!;
    if (seen[p]) continue;
    seen[p] = 1;
    const i = p * 4;
    const d = dist(i);
    if (d > tolerance) continue;
    // Fully clear well inside the tolerance, partly clear near its edge (anti-aliased outline).
    px[i + 3] = d < tolerance * 0.6 ? 0 : Math.round(px[i + 3]! * ((d - tolerance * 0.6) / (tolerance * 0.4)));
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) stack.push(p - 1);
    if (x < w - 1) stack.push(p + 1);
    if (y > 0) stack.push(p - w);
    if (y < h - 1) stack.push(p + w);
  }
}
