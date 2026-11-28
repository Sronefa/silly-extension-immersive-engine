import type { Look } from '../pack';
import type { Ctx, Painted } from './util';
import { INK, groundEllipse, rgba, shade, surface } from './util';

/**
 * Placeholder painted chibis for G1: anime proportions, about 2.6 heads tall with long legs and big
 * glossy eyes, outlined like the approved mockup. G2 replaces this with layered chibis (worn clothes per
 * slot, emotions, rigs) driven by the look builder. Painted for a 1.7 m person; the renderer scales it.
 */

export const CHIBI_FRAMES = 5; // 0 = standing, 1-4 = walk cycle
const H = 68;

interface Pose {
  swing: number;
  lift: number;
  bob: number;
}

function pose(frame: number): Pose {
  if (frame === 0) return { swing: 0, lift: 0, bob: 0 };
  const ph = ((frame - 1) / 4) * Math.PI * 2;
  return { swing: Math.sin(ph) * 4.2, lift: Math.max(0, Math.cos(ph)) * 1.6, bob: Math.abs(Math.sin(ph)) * 1.3 };
}

function outline(ctx: Ctx, lw = 1) {
  ctx.strokeStyle = rgba(INK, 0.85);
  ctx.lineWidth = lw;
  ctx.stroke();
}

function fill(ctx: Ctx, color: string | CanvasGradient) {
  ctx.fillStyle = color;
  ctx.fill();
}

function leg(ctx: Ctx, ox: number, oy: number, hipX: number, footX: number, lift: number, look: Look, toward: number) {
  const hipY = oy - 25;
  const ankleY = oy - 6 - lift;
  ctx.beginPath();
  ctx.moveTo(ox + hipX - 2.8, hipY);
  ctx.lineTo(ox + hipX + 2.8, hipY);
  ctx.lineTo(ox + footX + 2.1, ankleY);
  ctx.lineTo(ox + footX - 2.1, ankleY);
  ctx.closePath();
  fill(ctx, look.bottom);
  outline(ctx, 0.9);
  // Boot.
  ctx.beginPath();
  ctx.moveTo(ox + footX - 2.4, ankleY - 3);
  ctx.lineTo(ox + footX + 2.4, ankleY - 3);
  ctx.lineTo(ox + footX + 2.6 + toward * 1.8, ankleY + 4.4);
  ctx.lineTo(ox + footX - 2.6 + toward * 0.4, ankleY + 4.4);
  ctx.closePath();
  fill(ctx, look.boots);
  outline(ctx, 0.9);
}

function arm(ctx: Ctx, ox: number, oy: number, shoulderX: number, handX: number, look: Look, bob: number) {
  const sy = oy - 41 - bob;
  const hy = oy - 24 - bob;
  ctx.beginPath();
  ctx.moveTo(ox + shoulderX - 2.2, sy);
  ctx.lineTo(ox + shoulderX + 2.2, sy);
  ctx.lineTo(ox + handX + 1.8, hy);
  ctx.lineTo(ox + handX - 1.8, hy);
  ctx.closePath();
  fill(ctx, shade(look.top, -0.08));
  outline(ctx, 0.9);
  ctx.beginPath();
  ctx.arc(ox + handX, hy + 1, 2.1, 0, Math.PI * 2);
  fill(ctx, look.skin);
  outline(ctx, 0.8);
}

function torso(ctx: Ctx, ox: number, oy: number, look: Look, bob: number, back: boolean) {
  const top = oy - 43 - bob;
  const waist = oy - 30 - bob;
  const hip = oy - 22 - bob;
  ctx.beginPath();
  ctx.moveTo(ox - 7.5, top + 2);
  ctx.quadraticCurveTo(ox, top - 1.5, ox + 7.5, top + 2);
  ctx.lineTo(ox + 5.6, waist);
  ctx.lineTo(ox + 6.6, hip);
  ctx.lineTo(ox - 6.6, hip);
  ctx.lineTo(ox - 5.6, waist);
  ctx.closePath();
  const g = ctx.createLinearGradient(ox - 7, 0, ox + 7, 0);
  g.addColorStop(0, shade(look.top, 0.12));
  g.addColorStop(1, shade(look.top, -0.25));
  fill(ctx, g);
  outline(ctx);
  // Belt.
  ctx.fillStyle = shade(look.bottom, -0.35);
  ctx.fillRect(ox - 6, hip - 4, 12.4, 2.2);
  if (!back) {
    ctx.fillStyle = '#c9a24a';
    ctx.fillRect(ox + 0.4, hip - 4.2, 2.2, 2.6);
  }
  if (look.apron && !back) {
    ctx.beginPath();
    ctx.moveTo(ox - 4.5, top + 7);
    ctx.lineTo(ox + 5.5, top + 7);
    ctx.lineTo(ox + 6.5, oy - 10);
    ctx.lineTo(ox - 5, oy - 10);
    ctx.closePath();
    fill(ctx, '#e9e2cf');
    outline(ctx, 0.8);
  }
}

function eye(ctx: Ctx, x: number, y: number, w: number, color: string) {
  ctx.beginPath();
  ctx.ellipse(x, y, 2.3 * w, 3.2, 0, 0, Math.PI * 2);
  fill(ctx, '#ffffff');
  const g = ctx.createLinearGradient(0, y - 3, 0, y + 3);
  g.addColorStop(0, shade(color, -0.45));
  g.addColorStop(1, shade(color, 0.25));
  ctx.beginPath();
  ctx.ellipse(x + 0.3 * w, y + 0.3, 1.9 * w, 2.8, 0, 0, Math.PI * 2);
  fill(ctx, g);
  ctx.beginPath();
  ctx.ellipse(x + 0.4 * w, y + 0.5, 0.9 * w, 1.4, 0, 0, Math.PI * 2);
  fill(ctx, '#140c10');
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x - 0.5 * w, y - 1.2, 0.9, 0, Math.PI * 2);
  ctx.arc(x + 1 * w, y + 1.4, 0.45, 0, Math.PI * 2);
  ctx.fill();
  // Upper lash line.
  ctx.strokeStyle = '#1a1014';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.ellipse(x, y + 0.2, 2.5 * w, 3.3, 0, Math.PI * 1.1, Math.PI * 1.9);
  ctx.stroke();
}

function head(ctx: Ctx, ox: number, oy: number, look: Look, bob: number, back: boolean) {
  const cx = ox + (back ? -0.5 : 0.8);
  const cy = oy - H + 13.5 - bob;
  const hair = look.hair;
  const hood = look.hairStyle === 'hood';
  const hoodColor = look.cloak ?? '#2c2c34';
  // Neck.
  ctx.fillStyle = shade(look.skin, -0.15);
  ctx.fillRect(cx - 2, cy + 10, 4, 4);
  // Hair (or hood) behind the head.
  if (hood) {
    ctx.beginPath();
    ctx.ellipse(cx, cy + 1, 14.2, 14.5, 0, 0, Math.PI * 2);
    ctx.moveTo(cx - 12, cy + 8);
    ctx.lineTo(cx - 9, cy + 16);
    ctx.lineTo(cx + 9, cy + 16);
    ctx.lineTo(cx + 12, cy + 8);
    fill(ctx, hoodColor);
    outline(ctx);
  } else if (look.hairStyle === 'long') {
    ctx.beginPath();
    ctx.moveTo(cx - 12.5, cy - 2);
    ctx.quadraticCurveTo(cx - 14, cy + 18, cx - 8, cy + 22);
    ctx.lineTo(cx + 8, cy + 22);
    ctx.quadraticCurveTo(cx + 14, cy + 18, cx + 12.5, cy - 2);
    ctx.closePath();
    fill(ctx, shade(hair, -0.15));
    outline(ctx);
  } else if (look.hairStyle === 'bun') {
    ctx.beginPath();
    ctx.arc(cx - 3, cy - 12.5, 5.2, 0, Math.PI * 2);
    fill(ctx, shade(hair, -0.05));
    outline(ctx);
  }
  if (back) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, 12, 12.5, 0, 0, Math.PI * 2);
    if (hood) fill(ctx, hoodColor);
    else if (look.hairStyle === 'bald') fill(ctx, look.skin);
    else {
      const g = ctx.createRadialGradient(cx - 4, cy - 6, 1, cx, cy, 13);
      g.addColorStop(0, shade(hair, 0.25));
      g.addColorStop(1, shade(hair, -0.15));
      fill(ctx, g);
    }
    outline(ctx);
    if (look.hairStyle === 'long' && !hood) {
      ctx.beginPath();
      ctx.moveTo(cx - 11, cy + 4);
      ctx.quadraticCurveTo(cx, cy + 26, cx + 11, cy + 4);
      fill(ctx, hair);
      outline(ctx, 0.8);
    }
    return;
  }
  // Face.
  const g = ctx.createRadialGradient(cx - 3, cy - 3, 2, cx, cy, 13);
  g.addColorStop(0, shade(look.skin, 0.1));
  g.addColorStop(1, shade(look.skin, -0.12));
  ctx.beginPath();
  ctx.ellipse(cx, cy, 12, 12.5, 0, 0, Math.PI * 2);
  fill(ctx, g);
  outline(ctx);
  if (hood) {
    // Shadow inside the hood.
    ctx.beginPath();
    ctx.ellipse(cx, cy - 2, 12, 9, 0, Math.PI, 0);
    fill(ctx, rgba('#000000', 0.45));
  }
  // Cheeks.
  ctx.fillStyle = rgba('#ff7a7a', 0.25);
  ctx.beginPath();
  ctx.ellipse(cx - 5.5, cy + 4.5, 2.4, 1.3, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 8, cy + 4.5, 2, 1.2, 0, 0, Math.PI * 2);
  ctx.fill();
  eye(ctx, cx - 2.6, cy + 1, 1, look.eyes);
  eye(ctx, cx + 5.4, cy + 1, 0.85, look.eyes);
  // Mouth and nose.
  ctx.strokeStyle = shade(look.skin, -0.5);
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(cx + 1.2, cy + 7.6);
  ctx.quadraticCurveTo(cx + 2.4, cy + 8.4, cx + 3.6, cy + 7.6);
  ctx.stroke();
  if (look.beard) {
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy + 3);
    ctx.quadraticCurveTo(cx - 6, cy + 15, cx + 2, cy + 15);
    ctx.quadraticCurveTo(cx + 10, cy + 14, cx + 10.5, cy + 3);
    ctx.quadraticCurveTo(cx + 3, cy + 9, cx - 9, cy + 3);
    fill(ctx, hair);
    outline(ctx, 0.8);
  }
  if (hood) {
    ctx.beginPath();
    ctx.ellipse(cx, cy - 1, 14.2, 14.5, 0, Math.PI * 1.05, Math.PI * 1.95);
    ctx.lineTo(cx + 10, cy - 3);
    ctx.quadraticCurveTo(cx, cy - 10, cx - 10, cy - 3);
    ctx.closePath();
    fill(ctx, hoodColor);
    outline(ctx);
    return;
  }
  if (look.hairStyle === 'bald') {
    ctx.fillStyle = rgba('#ffffff', 0.35);
    ctx.beginPath();
    ctx.ellipse(cx - 3, cy - 8, 4, 2, -0.4, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  // Fringe over the forehead.
  const hg = ctx.createLinearGradient(0, cy - 13, 0, cy - 2);
  hg.addColorStop(0, shade(hair, 0.22));
  hg.addColorStop(1, shade(hair, -0.1));
  ctx.beginPath();
  ctx.moveTo(cx - 12.6, cy + 1);
  ctx.bezierCurveTo(cx - 13.5, cy - 15, cx + 13.5, cy - 15, cx + 12.6, cy + 1);
  ctx.lineTo(cx + 10, cy - 3.5);
  ctx.lineTo(cx + 7.5, cy - 1.5);
  ctx.lineTo(cx + 5, cy - 5);
  ctx.lineTo(cx + 1.5, cy - 2.5);
  ctx.lineTo(cx - 1.5, cy - 5.5);
  ctx.lineTo(cx - 5, cy - 2);
  ctx.lineTo(cx - 8, cy - 5);
  ctx.lineTo(cx - 10.5, cy - 1.5);
  ctx.closePath();
  fill(ctx, hg);
  outline(ctx);
  ctx.strokeStyle = rgba('#ffffff', 0.35);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(cx - 2, cy - 4, 8, Math.PI * 1.2, Math.PI * 1.55);
  ctx.stroke();
}

function cloakBack(ctx: Ctx, ox: number, oy: number, color: string, bob: number, over: boolean) {
  ctx.beginPath();
  ctx.moveTo(ox - 8, oy - 41 - bob);
  ctx.lineTo(ox + 8, oy - 41 - bob);
  ctx.quadraticCurveTo(ox + 12, oy - 20, ox + 10.5, oy - 9);
  ctx.lineTo(ox - 10.5, oy - 9);
  ctx.quadraticCurveTo(ox - 12, oy - 20, ox - 8, oy - 41 - bob);
  ctx.closePath();
  const g = ctx.createLinearGradient(ox - 10, 0, ox + 10, 0);
  g.addColorStop(0, shade(color, over ? 0.08 : -0.15));
  g.addColorStop(1, shade(color, -0.35));
  fill(ctx, g);
  outline(ctx);
}

/** One frame of a chibi, front (looking down and right) or back (looking up and left). */
export function paintChibi(look: Look, frame: number, back: boolean): Painted {
  const { ctx, out } = surface(48, 86, 24, 82);
  const { ox, oy } = out;
  const { swing, lift, bob } = pose(frame);
  const toward = back ? -1 : 1;
  if (look.cloak && !back) cloakBack(ctx, ox, oy, look.cloak, bob, false);
  if (back) {
    arm(ctx, ox, oy, 6.5, 7.5 + swing * 0.6, look, bob);
    leg(ctx, ox, oy, 3.2, 3.4 - swing, frame ? lift : 0, look, toward);
    leg(ctx, ox, oy, -3.2, -3.4 + swing, 0, look, toward);
    torso(ctx, ox, oy, look, bob, true);
    if (look.cloak) cloakBack(ctx, ox, oy, look.cloak, bob, true);
    arm(ctx, ox, oy, -6.5, -7.5 - swing * 0.6, look, bob);
  } else {
    arm(ctx, ox, oy, -6.5, -7.5 - swing * 0.6, look, bob);
    leg(ctx, ox, oy, -3.2, -3.4 - swing, 0, look, toward);
    leg(ctx, ox, oy, 3.2, 3.4 + swing, frame ? lift : 0, look, toward);
    torso(ctx, ox, oy, look, bob, false);
    arm(ctx, ox, oy, 6.5, 7.5 + swing * 0.6, look, bob);
  }
  head(ctx, ox, oy, look, bob, back);
  return out;
}

/** The soft contact shadow under a person. */
export function paintShadow(): Painted {
  const { ctx, out } = surface(40, 20, 20, 10);
  groundEllipse(ctx, 20, 10, 0, 0, 0, 0.3);
  const g = ctx.createRadialGradient(20, 10, 0, 20, 10, 14);
  g.addColorStop(0, 'rgba(0,0,0,0.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fill();
  return out;
}
