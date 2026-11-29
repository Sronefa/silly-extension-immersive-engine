import type { Painted } from './util';
import { INK, rgba, shade, surface } from './util';

/**
 * Small paintings of items lying on the floor, one per look (a sword, a mug, a folded shirt...). The shape
 * comes from the chibi item shapes (packs/fantasy/iso/chibi.json) or the item kind; the color from the item.
 */

const W = 40;
const H = 26;
const OX = 20;
const OY = 18;

function outline(ctx: CanvasRenderingContext2D, w = 0.9) {
  ctx.strokeStyle = INK;
  ctx.lineWidth = w;
  ctx.stroke();
}

export function paintFloorItem(shape: string, color: string): Painted {
  const { ctx, out } = surface(W, H, OX, OY);
  // Contact shadow.
  ctx.fillStyle = rgba('#000000', 0.28);
  ctx.beginPath();
  ctx.ellipse(OX, OY, 11, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  const metal = '#b8bcc4';
  const wood = '#7a5030';
  switch (shape) {
    case 'sword':
    case 'greatsword':
    case 'dagger': {
      const len = shape === 'greatsword' ? 30 : shape === 'dagger' ? 13 : 22;
      ctx.save();
      ctx.translate(OX, OY - 2);
      ctx.rotate(-0.35);
      ctx.beginPath();
      ctx.moveTo(-len / 2, -1.4);
      ctx.lineTo(len / 2 - 2, -1.4);
      ctx.lineTo(len / 2 + 1, 0);
      ctx.lineTo(len / 2 - 2, 1.4);
      ctx.lineTo(-len / 2, 1.4);
      ctx.closePath();
      ctx.fillStyle = metal;
      ctx.fill();
      outline(ctx, 0.7);
      ctx.fillStyle = '#5a3a22';
      ctx.fillRect(-len / 2 - 6, -1.2, 6, 2.4);
      ctx.fillStyle = '#c8a040';
      ctx.fillRect(-len / 2 - 0.5, -3.5, 1.8, 7);
      ctx.restore();
      break;
    }
    case 'axe':
    case 'spear':
    case 'staff':
    case 'torch': {
      ctx.save();
      ctx.translate(OX, OY - 2);
      ctx.rotate(-0.35);
      ctx.fillStyle = wood;
      ctx.fillRect(-15, -1.2, 30, 2.4);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.6;
      ctx.strokeRect(-15, -1.2, 30, 2.4);
      if (shape === 'axe') {
        ctx.beginPath();
        ctx.moveTo(10, -1);
        ctx.quadraticCurveTo(16, -8, 13, -9);
        ctx.lineTo(9, -1);
        ctx.closePath();
        ctx.fillStyle = metal;
        ctx.fill();
        outline(ctx, 0.6);
      } else if (shape === 'spear') {
        ctx.beginPath();
        ctx.moveTo(15, -2.5);
        ctx.lineTo(22, 0);
        ctx.lineTo(15, 2.5);
        ctx.closePath();
        ctx.fillStyle = metal;
        ctx.fill();
        outline(ctx, 0.6);
      } else if (shape === 'torch') {
        ctx.fillStyle = '#3a2a1a';
        ctx.fillRect(12, -2.2, 5, 4.4);
      }
      ctx.restore();
      break;
    }
    case 'mug':
    case 'bottle':
    case 'waterskin':
    case 'drink': {
      if (shape === 'bottle') {
        ctx.beginPath();
        ctx.roundRect(OX - 3.5, OY - 14, 7, 13, 2);
        ctx.fillStyle = '#3a6a3a';
        ctx.fill();
        outline(ctx);
        ctx.fillStyle = '#3a6a3a';
        ctx.fillRect(OX - 1.2, OY - 18, 2.4, 5);
      } else {
        ctx.beginPath();
        ctx.roundRect(OX - 5, OY - 10, 10, 10, 1.5);
        ctx.fillStyle = shape === 'waterskin' ? '#8a6038' : '#9a6a3a';
        ctx.fill();
        outline(ctx);
        ctx.fillStyle = rgba('#f0e0b0', 0.8);
        ctx.beginPath();
        ctx.ellipse(OX, OY - 10, 5, 1.6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'apple':
    case 'bread':
    case 'food': {
      ctx.beginPath();
      if (shape === 'apple') ctx.arc(OX, OY - 4, 4, 0, Math.PI * 2);
      else ctx.ellipse(OX, OY - 3.5, 9, 4.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = shape === 'apple' ? '#b8302a' : '#c8904a';
      ctx.fill();
      outline(ctx);
      break;
    }
    case 'book': {
      ctx.beginPath();
      ctx.moveTo(OX - 9, OY - 3);
      ctx.lineTo(OX, OY - 7);
      ctx.lineTo(OX + 9, OY - 3);
      ctx.lineTo(OX, OY + 1);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      outline(ctx);
      break;
    }
    case 'garment': {
      // A folded heap of cloth.
      ctx.beginPath();
      ctx.moveTo(OX - 11, OY - 1);
      ctx.quadraticCurveTo(OX - 8, OY - 8, OX, OY - 8);
      ctx.quadraticCurveTo(OX + 9, OY - 8, OX + 11, OY - 1);
      ctx.quadraticCurveTo(OX, OY + 3, OX - 11, OY - 1);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      outline(ctx);
      ctx.strokeStyle = rgba(shade(color, -0.35), 0.9);
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(OX - 6, OY - 4);
      ctx.quadraticCurveTo(OX, OY - 6, OX + 6, OY - 3);
      ctx.stroke();
      break;
    }
    case 'chain': {
      ctx.strokeStyle = '#6a6a70';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.ellipse(OX - 10 + i * 4, OY - 2 + (i % 2), 2.2, 1.4, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
    case 'coins': {
      for (const [dx, dy] of [
        [-3, 0],
        [2, -1],
        [0, -3],
      ]) {
        ctx.beginPath();
        ctx.ellipse(OX + dx!, OY - 2 + dy!, 3.2, 1.6, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#d8b040';
        ctx.fill();
        outline(ctx, 0.6);
      }
      break;
    }
    default: {
      // A tied bundle or a sack.
      ctx.beginPath();
      ctx.moveTo(OX - 7, OY);
      ctx.quadraticCurveTo(OX - 10, OY - 10, OX - 2, OY - 12);
      ctx.lineTo(OX + 2, OY - 12);
      ctx.quadraticCurveTo(OX + 10, OY - 10, OX + 7, OY);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      outline(ctx);
      ctx.fillStyle = shade(color, -0.3);
      ctx.fillRect(OX - 3, OY - 12, 6, 2);
    }
  }
  return out;
}

/** The painted look of an item from its template and kind. */
export function floorShape(template: string, kind: string, held: Record<string, string>): string {
  if (held[template]) return held[template]!;
  if (kind === 'weapon') return 'sword';
  if (kind === 'drink') return 'drink';
  if (kind === 'food') return 'food';
  if (kind === 'garment') return 'garment';
  if (kind === 'restraint') return 'chain';
  if (kind === 'valuable' && /coin/.test(template)) return 'coins';
  return 'bundle';
}
