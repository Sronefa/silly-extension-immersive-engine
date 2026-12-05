import type { Ctx, Painted } from '../paint/util';
import { INK, groundEllipse, rgba, shade, surface } from '../paint/util';
import type { ChibiSpec, GarmentLayer, Pose, Region } from './spec';

/**
 * Layered chibi painter. A chibi is drawn layer by layer from its spec: rig (legs or a lower body),
 * skin, clothes from the inside out, arms and what the hands hold, restraints, head, face for the
 * emotion, hair and headwear, ears, horns, tail and wings, then the visible condition (wet, mud,
 * blood, bandages, bruises). Front art looks down and right; back art looks up and left; the renderer
 * mirrors them for the other two directions. Painted for a 1.7 m person: the renderer scales it.
 */

/** Frame size in world pixels and the ground point inside it. */
export const FRAME = { w: 116, h: 112, ox: 58, oy: 104 };

export const WALK_FRAMES = 4;

export interface FramePose {
  pose: Pose;
  /** 0 = still, 1..4 = walk cycle (or the rig's own motion). */
  step: number;
  back: boolean;
}

interface Geo {
  /** Body lowered by the pose (sitting, kneeling). */
  drop: number;
  swing: number;
  lift: number;
  bob: number;
  sh: number;
  waist: number;
  hip: number;
  /** Arms: hand x offsets (far, near) and whether they are behind the back or bound in front. */
  armSwing: number;
  bound: 'none' | 'behind' | 'front';
}

const H = 68;

function outline(ctx: Ctx, lw = 1) {
  ctx.strokeStyle = rgba(INK, 0.85);
  ctx.lineWidth = lw;
  ctx.stroke();
}

function fill(ctx: Ctx, c: string | CanvasGradient) {
  ctx.fillStyle = c;
  ctx.fill();
}

function quad(ctx: Ctx, pts: [number, number][]) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function wetten(color: string, g: GarmentLayer | null, wet: number): string {
  const w = Math.max(g?.wet ? 0.6 : 0, wet);
  return w > 0.2 ? shade(color, -0.25 * w) : color;
}

function byShape(spec: ChibiSpec, ...shapes: string[]): GarmentLayer[] {
  return spec.garments.filter((g) => shapes.includes(g.shape)).sort((a, b) => a.layer - b.layer);
}

function outer(spec: ChibiSpec, shapes: string[]): GarmentLayer | null {
  const list = byShape(spec, ...shapes);
  return list[list.length - 1] ?? null;
}

const TORSO_SHAPES = ['band', 'undershirt', 'shirt', 'tunic', 'gambeson', 'leather', 'mail', 'coat', 'dress'];
const SLEEVE_SHAPES = ['shirt', 'gambeson', 'mail', 'coat', 'dress'];
const LEG_SHAPES = ['briefs', 'trousers'];

function geometry(spec: ChibiSpec, f: FramePose): Geo {
  const walking = f.step > 0 && f.pose === 'stand';
  const ph = ((f.step - 1) / WALK_FRAMES) * Math.PI * 2;
  const chained = spec.restraints.includes('ankles');
  const amp = chained ? 2 : 4.2;
  const bound = spec.restraints.includes('wrists-behind') ? 'behind' : spec.restraints.includes('wrists-front') ? 'front' : 'none';
  return {
    drop: f.pose === 'sit' ? 17 : f.pose === 'kneel' ? 10 : 0,
    swing: walking ? Math.sin(ph) * amp : 0,
    lift: walking ? Math.max(0, Math.cos(ph)) * 1.6 : 0,
    bob: walking ? Math.abs(Math.sin(ph)) * 1.2 : 0,
    sh: 6 + spec.shoulders * 3 + spec.muscle * 1.2,
    waist: 4.4 + spec.bulk * 3.2,
    hip: 5 + spec.hips * 2.6 + spec.bulk * 2,
    armSwing: walking && bound === 'none' ? Math.sin(ph) * 2.6 : 0,
    bound,
  };
}

/* ---------------- lower bodies (rigs) ---------------- */

function legs(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo) {
  const toward = f.back ? -1 : 1;
  const hipY = oy - 25 + g.drop - g.bob;
  const trousers = outer(spec, LEG_SHAPES);
  const legColor = trousers && trousers.shape === 'trousers' ? wetten(trousers.color, trousers, spec.condition.wet) : spec.skin;
  const boots = outer(spec, ['boots', 'shoes', 'socks']);
  const sides: [number, number][] = f.back ? [[3.2, -1], [-3.2, 1]] : [[-3.2, -1], [3.2, 1]];
  for (const [hx, dir] of sides) {
    const region: Region = hx < 0 !== f.back ? 'rightLeg' : 'leftLeg';
    if (spec.changes[region] === 'missing') continue;
    const prosthetic = spec.changes[region];
    const swing = g.swing * dir;
    let knee: [number, number];
    let foot: [number, number];
    if (f.pose === 'sit') {
      knee = [ox + hx * 0.8 + toward * 8, oy - 12];
      foot = [ox + hx * 0.8 + toward * 11, oy - 1];
    } else if (f.pose === 'kneel') {
      knee = [ox + hx + toward * 3, oy - 3];
      foot = [ox + hx - toward * 7, oy - 2];
    } else {
      knee = [ox + hx * 1.02 + swing * 0.55, oy - 12 - (dir > 0 ? g.lift : 0)];
      foot = [ox + hx * 1.05 + swing, oy - 1 - (dir > 0 ? g.lift : 0)];
    }
    const hip: [number, number] = [ox + hx, hipY];
    const w = 2.8 + spec.bulk * 0.8;
    const color = prosthetic && prosthetic !== 'missing' ? prosthetic : legColor;
    quad(ctx, [
      [hip[0] - w, hip[1]],
      [hip[0] + w, hip[1]],
      [knee[0] + 2.3, knee[1]],
      [foot[0] + 2, foot[1] - 5],
      [foot[0] - 2, foot[1] - 5],
      [knee[0] - 2.3, knee[1]],
    ]);
    fill(ctx, color);
    outline(ctx, 0.9);
    if (spec.condition.dirt > 0.35) {
      ctx.fillStyle = rgba('#4a3420', Math.min(0.55, spec.condition.dirt * 0.6));
      ctx.fillRect(foot[0] - 2.4, foot[1] - 9, 4.8, 4);
    }
    // Foot or boot.
    const bc = boots ? wetten(boots.color, boots, 0) : shade(spec.skin, -0.1);
    const top = boots?.shape === 'boots' ? 8 : boots ? 3.5 : 2.5;
    quad(ctx, [
      [foot[0] - 2.5, foot[1] - top],
      [foot[0] + 2.5, foot[1] - top],
      [foot[0] + 2.7 + toward * 1.8, foot[1] + 0.6],
      [foot[0] - 2.7 + toward * 0.4, foot[1] + 0.6],
    ]);
    fill(ctx, bc);
    outline(ctx, 0.9);
    if (spec.condition.dirt > 0.2) {
      ctx.fillStyle = rgba('#3a2a18', Math.min(0.7, spec.condition.dirt));
      ctx.fillRect(foot[0] - 2.6, foot[1] - 2, 5.4 + toward, 2.4);
    }
    if (spec.condition.bandages.includes(region)) bandage(ctx, knee[0], knee[1] - 2, 5.5);
    if (spec.condition.blood.includes(region)) stain(ctx, knee[0] + 0.5, knee[1] - 4, 2.4);
    if (spec.condition.bruises.includes(region)) bruise(ctx, knee[0], knee[1] + 2);
  }
  if (spec.restraints.includes('ankles')) chain(ctx, ox - 3.4, oy - 3, ox + 3.4, oy - 3);
}

function serpent(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo, fish: boolean) {
  const t = (f.step / WALK_FRAMES) * Math.PI * 2;
  const dir = f.back ? 1 : -1;
  const color = spec.cover === 'skin' ? shade(spec.skin, -0.1) : spec.skin;
  const scale = fish ? '#3a8a9a' : shade(color, -0.25);
  const body = fish ? '#4aa0b0' : color;
  const y0 = oy - 25 + g.drop;
  ctx.beginPath();
  ctx.moveTo(ox - g.hip, y0);
  ctx.bezierCurveTo(ox - g.hip - 2, oy - 8, ox + dir * 4, oy - 2 + Math.sin(t) * 1.5, ox + dir * 18, oy - 4);
  ctx.bezierCurveTo(ox + dir * 30, oy - 6 + Math.sin(t + 1) * 2, ox + dir * 34, oy + 2, ox + dir * 24, oy + 3);
  ctx.bezierCurveTo(ox + dir * 10, oy + 4, ox + g.hip + 2, oy - 4, ox + g.hip, y0);
  ctx.closePath();
  const gr = ctx.createLinearGradient(0, y0, 0, oy + 4);
  gr.addColorStop(0, body);
  gr.addColorStop(1, scale);
  fill(ctx, gr);
  outline(ctx);
  ctx.strokeStyle = rgba(INK, 0.25);
  ctx.lineWidth = 0.6;
  for (let k = 0; k < 6; k++) {
    ctx.beginPath();
    ctx.arc(ox + dir * (k * 4 - 2), oy - 10 + k * 1.6, 2.5, 0, Math.PI);
    ctx.stroke();
  }
  if (fish) {
    const tx = ox + dir * 26;
    quad(ctx, [
      [tx, oy + 2],
      [tx + dir * 8, oy - 6 + Math.sin(t) * 2],
      [tx + dir * 6, oy + 2],
      [tx + dir * 9, oy + 8],
    ]);
    fill(ctx, '#7ad0d8');
    outline(ctx, 0.8);
  }
}

function slime(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo) {
  const squash = f.step ? Math.sin((f.step / WALK_FRAMES) * Math.PI * 2) * 1.5 : 0;
  ctx.beginPath();
  ctx.moveTo(ox - g.hip, oy - 25 + g.drop);
  ctx.bezierCurveTo(ox - g.hip - 6, oy - 14, ox - 15 - squash, oy - 2, ox - 12, oy + 1);
  ctx.lineTo(ox + 12, oy + 1);
  ctx.bezierCurveTo(ox + 15 + squash, oy - 2, ox + g.hip + 6, oy - 14, ox + g.hip, oy - 25 + g.drop);
  ctx.closePath();
  const gr = ctx.createLinearGradient(0, oy - 25, 0, oy);
  gr.addColorStop(0, rgba(spec.skin, 0.85));
  gr.addColorStop(1, rgba(shade(spec.skin, -0.2), 0.95));
  fill(ctx, gr);
  outline(ctx);
  ctx.fillStyle = rgba('#ffffff', 0.35);
  ctx.beginPath();
  ctx.ellipse(ox - 5, oy - 14, 2, 4, 0.3, 0, Math.PI * 2);
  ctx.fill();
}

function quadruped(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, spider: boolean) {
  const dir = f.back ? 1 : -1;
  const ph = (f.step / WALK_FRAMES) * Math.PI * 2;
  const coat = spec.cover === 'skin' ? (spider ? '#2a2430' : '#7a5030') : spec.skin;
  const legsN = spider ? 8 : 4;
  for (let i = 0; i < legsN; i++) {
    const along = spider ? -2 + (i % 4) * 5 : i % 2 ? 4 : -20;
    const sideOff = i < legsN / 2 ? -2 : 2;
    const step = f.step ? Math.sin(ph + i * 1.7) * 3 : 0;
    const x0 = ox + dir * (spider ? 6 + along : 10 - along * -1) * (spider ? 1 : 0.6) + sideOff;
    const kneeX = x0 + dir * (spider ? 8 : 0) + step * 0.5;
    ctx.beginPath();
    ctx.moveTo(x0, oy - (spider ? 18 : 22));
    ctx.lineTo(kneeX, oy - (spider ? 24 : 11));
    ctx.lineTo(kneeX + step + (spider ? dir * 5 : 0), oy - 1);
    ctx.strokeStyle = rgba(INK, 0.9);
    ctx.lineWidth = spider ? 2.4 : 4.4;
    ctx.stroke();
    ctx.strokeStyle = shade(coat, i < legsN / 2 ? -0.2 : 0);
    ctx.lineWidth = spider ? 1.4 : 3.2;
    ctx.stroke();
  }
  if (spider) {
    ctx.beginPath();
    ctx.ellipse(ox + dir * 14, oy - 22, 12, 9, dir * 0.2, 0, Math.PI * 2);
    fill(ctx, coat);
    outline(ctx);
    ctx.fillStyle = rgba('#c04040', 0.7);
    ctx.beginPath();
    ctx.ellipse(ox + dir * 16, oy - 25, 3, 4, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.ellipse(ox + dir * 12, oy - 26, 18, 8.5, 0, 0, Math.PI * 2);
    const gr = ctx.createLinearGradient(0, oy - 34, 0, oy - 17);
    gr.addColorStop(0, shade(coat, 0.15));
    gr.addColorStop(1, shade(coat, -0.2));
    fill(ctx, gr);
    outline(ctx);
    // Horse tail.
    ctx.beginPath();
    ctx.moveTo(ox + dir * 29, oy - 29);
    ctx.quadraticCurveTo(ox + dir * 36, oy - 20, ox + dir * 32, oy - 10);
    ctx.lineTo(ox + dir * 29, oy - 18);
    ctx.closePath();
    fill(ctx, spec.hair.color);
    outline(ctx, 0.8);
  }
}

function tentacles(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo) {
  const ph = (f.step / WALK_FRAMES) * Math.PI * 2;
  for (let i = 0; i < 6; i++) {
    const a = (i / 5) * 2 - 1;
    ctx.beginPath();
    ctx.moveTo(ox + a * g.hip * 0.8, oy - 24 + g.drop);
    ctx.quadraticCurveTo(ox + a * 10 + Math.sin(ph + i) * 3, oy - 8, ox + a * 14, oy);
    ctx.strokeStyle = rgba(INK, 0.85);
    ctx.lineWidth = 4.6;
    ctx.stroke();
    ctx.strokeStyle = shade(spec.skin, i % 2 ? -0.1 : 0.05);
    ctx.lineWidth = 3.2;
    ctx.stroke();
  }
}

function lowerBody(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo) {
  switch (spec.rig) {
    case 'lamia':
      return serpent(ctx, ox, oy, spec, f, g, false);
    case 'merfolk':
      return serpent(ctx, ox, oy, spec, f, g, true);
    case 'slime':
      return slime(ctx, ox, oy, spec, f, g);
    case 'centaur':
      return quadruped(ctx, ox, oy, spec, f, false);
    case 'arachne':
      return quadruped(ctx, ox, oy, spec, f, true);
    case 'tentacles':
      return tentacles(ctx, ox, oy, spec, f, g);
    default:
      return legs(ctx, ox, oy, spec, f, g);
  }
}

/** Where the torso sits: humanoids on their legs, centaurs and arachnes on the front of their body. */
function torsoLift(spec: ChibiSpec): number {
  return spec.rig === 'centaur' ? 12 : spec.rig === 'arachne' ? 8 : 0;
}

/* ---------------- overlays ---------------- */

function stain(ctx: Ctx, x: number, y: number, r: number) {
  ctx.fillStyle = rgba('#8a0e10', 0.8);
  ctx.beginPath();
  ctx.ellipse(x, y, r, r * 0.8, 0.4, 0, Math.PI * 2);
  ctx.ellipse(x + r * 0.7, y + r * 0.9, r * 0.45, r * 0.6, 0, 0, Math.PI * 2);
  ctx.fill();
}

function bandage(ctx: Ctx, x: number, y: number, w: number) {
  ctx.fillStyle = '#f1ece0';
  ctx.strokeStyle = rgba(INK, 0.6);
  ctx.lineWidth = 0.6;
  for (const dy of [0, 2.2]) {
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y + dy, w, 2, 0.8);
    ctx.fill();
    ctx.stroke();
  }
}

function bruise(ctx: Ctx, x: number, y: number) {
  ctx.fillStyle = rgba('#5a3a8a', 0.45);
  ctx.beginPath();
  ctx.ellipse(x, y, 2.4, 1.8, 0, 0, Math.PI * 2);
  ctx.fill();
}

function chain(ctx: Ctx, x0: number, y0: number, x1: number, y1: number) {
  ctx.strokeStyle = '#5a5c60';
  ctx.lineWidth = 1;
  const n = 4;
  for (let i = 0; i < n; i++) {
    const x = x0 + ((x1 - x0) * (i + 0.5)) / n;
    const y = y0 + ((y1 - y0) * (i + 0.5)) / n + Math.sin((i / (n - 1)) * Math.PI) * 1.5;
    ctx.beginPath();
    ctx.ellipse(x, y, 1.1, 0.8, i % 2 ? 0 : 1.2, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#6a6c70';
  ctx.fillRect(x0 - 1.8, y0 - 1.5, 3.6, 2.6);
  ctx.fillRect(x1 - 1.8, y1 - 1.5, 3.6, 2.6);
}

/* ---------------- torso, arms, held things ---------------- */

function torso(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo) {
  const lift = torsoLift(spec);
  const top = oy - 43 + g.drop - g.bob - lift;
  const waist = oy - 31 + g.drop - g.bob - lift;
  const hip = oy - 23 + g.drop - g.bob - lift;
  const shape = () =>
    quad(ctx, [
      [ox - g.sh, top + 2],
      [ox + g.sh, top + 2],
      [ox + g.waist + 0.6, waist],
      [ox + g.hip + 0.6, hip],
      [ox - g.hip - 0.6, hip],
      [ox - g.waist - 0.6, waist],
    ]);
  const skinShade = (c: string) => {
    const gr = ctx.createLinearGradient(ox - g.sh, 0, ox + g.sh, 0);
    gr.addColorStop(0, shade(c, 0.12));
    gr.addColorStop(1, shade(c, -0.25));
    return gr;
  };
  shape();
  fill(ctx, skinShade(spec.skin));
  outline(ctx);
  const torsoClothes = byShape(spec, ...TORSO_SHAPES);
  for (const gmt of torsoClothes) {
    const c = wetten(gmt.color, gmt, spec.condition.wet);
    const cover = gmt.shape === 'band' ? [top + 6, top + 10] : gmt.shape === 'undershirt' ? [top + 3, hip] : [top + 1, gmt.shape === 'dress' || gmt.shape === 'coat' ? hip + 10 : gmt.shape === 'tunic' || gmt.shape === 'gambeson' || gmt.shape === 'mail' ? hip + 3 : hip];
    ctx.save();
    if (gmt.shape === 'dress' || gmt.shape === 'coat') {
      quad(ctx, [
        [ox - g.sh, top + 2],
        [ox + g.sh, top + 2],
        [ox + g.waist + 0.8, waist],
        [ox + g.hip + 4, cover[1]!],
        [ox - g.hip - 4, cover[1]!],
        [ox - g.waist - 0.8, waist],
      ]);
    } else {
      shape();
      if (cover[1]! > hip) {
        quad(ctx, [
          [ox - g.sh - 0.3, top + 2],
          [ox + g.sh + 0.3, top + 2],
          [ox + g.hip + 1.6, cover[1]!],
          [ox - g.hip - 1.6, cover[1]!],
        ]);
      }
    }
    ctx.save();
    ctx.clip();
    ctx.fillStyle = skinShade(c);
    ctx.fillRect(ox - 20, cover[0]!, 40, cover[1]! - cover[0]!);
    if (gmt.shape === 'mail') {
      ctx.strokeStyle = rgba('#40444a', 0.5);
      ctx.lineWidth = 0.5;
      for (let y = cover[0]!; y < cover[1]!; y += 1.6)
        for (let x = ox - 12; x < ox + 12; x += 1.8) {
          ctx.beginPath();
          ctx.arc(x + ((y * 3) % 2), y, 0.7, 0, Math.PI);
          ctx.stroke();
        }
    } else if (gmt.shape === 'gambeson') {
      ctx.strokeStyle = rgba(INK, 0.3);
      ctx.lineWidth = 0.6;
      for (let x = ox - 10; x < ox + 10; x += 3) {
        ctx.beginPath();
        ctx.moveTo(x, cover[0]!);
        ctx.lineTo(x, cover[1]!);
        ctx.stroke();
      }
    } else if (gmt.shape === 'leather') {
      ctx.strokeStyle = rgba(INK, 0.45);
      ctx.lineWidth = 0.7;
      ctx.strokeRect(ox - g.sh + 2, top + 5, g.sh * 2 - 4, 9);
    } else if (gmt.shape === 'shirt' && !f.back) {
      ctx.strokeStyle = rgba(INK, 0.4);
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(ox - 2, top + 1.5);
      ctx.lineTo(ox + 0.5, top + 6);
      ctx.lineTo(ox + 3, top + 1.5);
      ctx.stroke();
    }
    if (gmt.torn) {
      ctx.fillStyle = shade(spec.skin, -0.1);
      quad(ctx, [
        [ox - 4, waist - 2],
        [ox - 1, waist + 3],
        [ox - 5, waist + 5],
      ]);
      ctx.fill();
    }
    if (gmt.bloody) stain(ctx, ox + 2, waist - 4, 3);
    ctx.restore();
    outline(ctx, 0.9);
    ctx.restore();
  }
  if (spec.bust > 0.05 && !f.back) {
    const r = 1.6 + spec.bust * 2.8;
    const c = torsoClothes.length ? torsoClothes[torsoClothes.length - 1]!.color : spec.skin;
    ctx.strokeStyle = rgba(INK, 0.35);
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.arc(ox - 2.8, top + 9, r, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.arc(ox + 3.2, top + 9, r, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();
    void c;
  }
  // Apron, belt, things on the belt and hip.
  for (const gmt of byShape(spec, 'apron')) {
    if (f.back) {
      ctx.strokeStyle = gmt.color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(ox - g.waist, waist + 1);
      ctx.lineTo(ox + g.waist, waist + 1);
      ctx.stroke();
      continue;
    }
    quad(ctx, [
      [ox - 4.5, top + 6],
      [ox + 5.5, top + 6],
      [ox + 6.5, oy - 10 + g.drop],
      [ox - 5, oy - 10 + g.drop],
    ]);
    fill(ctx, wetten(gmt.color, gmt, spec.condition.wet));
    outline(ctx, 0.8);
  }
  const belt = outer(spec, ['belt']);
  ctx.fillStyle = belt ? belt.color : shade(spec.garments.length ? '#3a2618' : spec.skin, -0.1);
  if (belt || spec.garments.some((x) => x.shape === 'trousers')) {
    ctx.fillRect(ox - g.hip, hip - 4, g.hip * 2 + 0.4, 2.2);
    if (!f.back) {
      ctx.fillStyle = '#c9a24a';
      ctx.fillRect(ox + 0.4, hip - 4.2, 2.2, 2.6);
    }
  }
  for (const p of byShape(spec, 'pouch', 'satchel')) {
    const x = ox + (p.shape === 'satchel' ? -g.hip - 1 : g.hip - 2.5);
    ctx.beginPath();
    ctx.roundRect(x, hip - 3, p.shape === 'satchel' ? 6 : 4, p.shape === 'satchel' ? 6 : 4, 1);
    fill(ctx, p.color);
    outline(ctx, 0.7);
    if (p.shape === 'satchel' && !f.back) {
      ctx.strokeStyle = shade(p.color, -0.2);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x + 3, hip - 3);
      ctx.lineTo(ox + g.sh - 1, top + 2);
      ctx.stroke();
    }
  }
  for (const s of byShape(spec, 'scabbard')) {
    ctx.save();
    ctx.translate(ox - g.hip + 1, hip - 3);
    ctx.rotate(0.45);
    ctx.beginPath();
    ctx.roundRect(-1.3, 0, 2.6, 17, 1);
    fill(ctx, s.color);
    outline(ctx, 0.7);
    ctx.restore();
  }
  // Skirt and dress hem over the legs.
  for (const s of byShape(spec, 'skirt')) {
    quad(ctx, [
      [ox - g.hip - 0.5, hip - 3],
      [ox + g.hip + 0.5, hip - 3],
      [ox + g.hip + 4.5, oy - 9 + g.drop * 0.7],
      [ox - g.hip - 4.5, oy - 9 + g.drop * 0.7],
    ]);
    fill(ctx, wetten(s.color, s, spec.condition.wet));
    outline(ctx, 0.9);
  }
  // Blood, bruises, bandages on the torso.
  if (spec.condition.blood.includes('torso')) stain(ctx, ox - 2, waist - 3, 2.6);
  if (spec.condition.bruises.includes('torso')) bruise(ctx, ox + 3, waist - 2);
  if (spec.condition.bandages.includes('torso')) bandage(ctx, ox, waist - 3, g.waist * 2 + 1);
  // Collar restraint.
  if (spec.restraints.includes('collar')) {
    ctx.fillStyle = '#4a4c52';
    ctx.beginPath();
    ctx.roundRect(ox - 3.4, top - 1.5, 6.8, 2.6, 1);
    ctx.fill();
    ctx.fillStyle = '#9a9ca2';
    ctx.beginPath();
    ctx.arc(ox, top + 1.6, 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
  // Scarf.
  for (const s of byShape(spec, 'scarf')) {
    ctx.beginPath();
    ctx.roundRect(ox - 4.5, top - 1.5, 9, 3.4, 1.5);
    fill(ctx, s.color);
    outline(ctx, 0.7);
  }
}

function heldItem(ctx: Ctx, x: number, y: number, shape: string, dir: number) {
  ctx.save();
  ctx.translate(x, y);
  const metal = '#c8ccd4';
  const wood = '#7a5030';
  const draw = (pts: [number, number][], c: string) => {
    quad(ctx, pts.map(([a, b]) => [a * dir, b]));
    fill(ctx, c);
    outline(ctx, 0.7);
  };
  switch (shape) {
    case 'dagger':
      draw([[-0.8, 0], [0.8, 0], [0.4, -8], [0, -10], [-0.4, -8]], metal);
      break;
    case 'sword':
      draw([[-1, 0], [1, 0], [0.6, -17], [0, -19], [-0.6, -17]], metal);
      draw([[-3, 0.4], [3, 0.4], [3, 1.6], [-3, 1.6]], '#8a6a2a');
      break;
    case 'greatsword':
      draw([[-1.4, 0], [1.4, 0], [0.9, -26], [0, -29], [-0.9, -26]], metal);
      draw([[-4, 0.4], [4, 0.4], [4, 1.8], [-4, 1.8]], '#8a6a2a');
      break;
    case 'axe':
      draw([[-0.7, 4], [0.7, 4], [0.7, -14], [-0.7, -14]], wood);
      draw([[0.7, -14], [6, -16], [6, -8], [0.7, -10]], metal);
      break;
    case 'spear':
      draw([[-0.6, 8], [0.6, 8], [0.6, -30], [-0.6, -30]], wood);
      draw([[-1.4, -30], [1.4, -30], [0, -36]], metal);
      break;
    case 'staff':
      draw([[-0.8, 8], [0.8, 8], [0.8, -30], [-0.8, -30]], wood);
      ctx.fillStyle = '#9ad0f0';
      ctx.beginPath();
      ctx.arc(0, -31, 2, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'bow':
      ctx.strokeStyle = wood;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(-6 * dir, -4, 12, -1.1, 1.1);
      ctx.stroke();
      ctx.strokeStyle = '#e8e0cc';
      ctx.lineWidth = 0.4;
      ctx.beginPath();
      ctx.moveTo(-6 * dir + 12 * Math.cos(-1.1), -4 + 12 * Math.sin(-1.1));
      ctx.lineTo(-6 * dir + 12 * Math.cos(1.1), -4 + 12 * Math.sin(1.1));
      ctx.stroke();
      break;
    case 'shield':
      ctx.beginPath();
      ctx.ellipse(0, -2, 6, 7.5, 0, 0, Math.PI * 2);
      fill(ctx, '#6a3a2a');
      outline(ctx);
      ctx.fillStyle = metal;
      ctx.beginPath();
      ctx.arc(0, -2, 1.6, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'torch':
      draw([[-0.8, 3], [0.8, 3], [1, -9], [-1, -9]], wood);
      ctx.fillStyle = '#ffb040';
      ctx.beginPath();
      ctx.ellipse(0, -12, 2.2, 3.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff0a0';
      ctx.beginPath();
      ctx.ellipse(0, -11, 1, 2, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'lantern':
      ctx.fillStyle = rgba('#ffe0a0', 0.9);
      ctx.beginPath();
      ctx.roundRect(-2.5, 1, 5, 6, 1);
      ctx.fill();
      ctx.strokeStyle = '#4a4030';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      break;
    case 'book':
      draw([[-3, -3], [3, -3], [3, 2], [-3, 2]], '#6a2a2a');
      break;
    case 'mug':
      draw([[-1.8, -3], [1.8, -3], [1.8, 1.5], [-1.8, 1.5]], '#8b6b4a');
      break;
    case 'bottle':
      draw([[-1.4, -2], [1.4, -2], [1.4, 3], [-1.4, 3]], '#3f6b3a');
      draw([[-0.5, -5], [0.5, -5], [0.5, -2], [-0.5, -2]], '#3f6b3a');
      break;
    case 'lute':
      // A round-backed lute held across the body: the bowl, the neck, the pegbox.
      ctx.fillStyle = '#a8703a';
      ctx.beginPath();
      ctx.ellipse(0, 1.5, 3, 2.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#3a2412';
      ctx.beginPath();
      ctx.arc(0, 1.2, 0.8, 0, Math.PI * 2);
      ctx.fill();
      draw([[-0.6, -6.5], [0.6, -6.5], [0.6, -1], [-0.6, -1]], '#6a4424');
      draw([[-1, -8], [1, -8], [0.6, -6.5], [-0.6, -6.5]], '#4a2c14');
      break;
    case 'apple':
      ctx.fillStyle = '#c0302a';
      ctx.beginPath();
      ctx.arc(0, -1, 2, 0, Math.PI * 2);
      ctx.fill();
      break;
    default:
      draw([[-2.2, -2], [2.2, -2], [2.2, 2], [-2.2, 2]], '#9a7a50');
  }
  ctx.restore();
}

function arm(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, g: Geo, side: number, near: boolean, f: FramePose, region: Region) {
  if (spec.changes[region] === 'missing') return;
  const lift = torsoLift(spec);
  const sy = oy - 41 + g.drop - g.bob - lift;
  let hx: number;
  let hy: number;
  if (g.bound === 'behind') {
    hx = ox + side * (g.sh - 2.5);
    hy = oy - 26 + g.drop - g.bob - lift;
  } else if (g.bound === 'front') {
    hx = ox + side * 1.6;
    hy = oy - 25 + g.drop - g.bob - lift;
  } else {
    hx = ox + side * (g.sh + 0.8) + (near ? g.armSwing : -g.armSwing) * (f.back ? -1 : 1);
    hy = oy - 24 + g.drop - g.bob - lift;
  }
  const sx = ox + side * (g.sh - 1.2);
  const sleeve = outer(spec, SLEEVE_SHAPES);
  const prosthetic = spec.changes[region];
  const color = prosthetic && prosthetic !== 'missing' ? prosthetic : sleeve ? wetten(sleeve.color, sleeve, spec.condition.wet) : spec.skin;
  const w = 2 + spec.muscle * 0.6 + spec.bulk * 0.5;
  quad(ctx, [
    [sx - w, sy],
    [sx + w, sy],
    [hx + 1.7, hy],
    [hx - 1.7, hy],
  ]);
  fill(ctx, shade(color, near ? 0 : -0.1));
  outline(ctx, 0.9);
  const hidden = g.bound === 'behind' && !f.back;
  if (!hidden) {
    const gloves = outer(spec, ['gloves']);
    ctx.beginPath();
    ctx.arc(hx, hy + 1, 2.1, 0, Math.PI * 2);
    fill(ctx, gloves ? gloves.color : spec.skin);
    outline(ctx, 0.8);
    if (spec.condition.dirt > 0.5) {
      ctx.fillStyle = rgba('#4a3420', 0.4);
      ctx.beginPath();
      ctx.arc(hx, hy + 1.5, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const mx = (sx + hx) / 2;
  const my = (sy + hy) / 2;
  if (spec.condition.bandages.includes(region)) bandage(ctx, mx, my - 1, 5);
  if (spec.condition.blood.includes(region)) stain(ctx, mx, my, 1.8);
  if (spec.condition.bruises.includes(region)) bruise(ctx, mx, my);
  // Cuffs or rope at the wrists.
  if (g.bound !== 'none' && (f.back || g.bound === 'front')) {
    ctx.fillStyle = spec.restraints.length ? '#5a5c60' : '#a08a5a';
    ctx.fillRect(hx - 2, hy - 2.6, 4, 2);
  }
  // What the hand holds.
  if (!hidden && g.bound === 'none') {
    const hand = near ? spec.held.right : spec.held.left;
    if (hand) heldItem(ctx, hx, hy + 1, hand, f.back ? -1 : 1);
  }
}

/* ---------------- head ---------------- */

function eye(ctx: Ctx, x: number, y: number, w: number, color: string, shape: string, small: boolean) {
  const ry = shape === 'narrow' || shape === 'hooded' ? 2.4 : shape === 'large' || shape === 'round' ? 3.6 : 3.2;
  ctx.beginPath();
  ctx.ellipse(x, y, 2.3 * w, ry, 0, 0, Math.PI * 2);
  fill(ctx, '#ffffff');
  const g = ctx.createLinearGradient(0, y - 3, 0, y + 3);
  g.addColorStop(0, shade(color, -0.45));
  g.addColorStop(1, shade(color, 0.25));
  ctx.beginPath();
  ctx.ellipse(x + 0.3 * w, y + 0.3, (small ? 1.2 : 1.9) * w, small ? 1.8 : ry - 0.4, 0, 0, Math.PI * 2);
  fill(ctx, g);
  ctx.beginPath();
  if (shape === 'slit-pupiled') ctx.ellipse(x + 0.4 * w, y + 0.5, 0.35, 1.8, 0, 0, Math.PI * 2);
  else ctx.ellipse(x + 0.4 * w, y + 0.5, (small ? 0.5 : 0.9) * w, small ? 0.8 : 1.4, 0, 0, Math.PI * 2);
  fill(ctx, '#140c10');
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x - 0.5 * w, y - 1.2, 0.9, 0, Math.PI * 2);
  ctx.arc(x + 1 * w, y + 1.4, 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#1a1014';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.ellipse(x, y + 0.2, 2.5 * w, ry + 0.1, 0, Math.PI * 1.1, Math.PI * 1.9);
  ctx.stroke();
}

function closedEye(ctx: Ctx, x: number, y: number, up: boolean) {
  ctx.strokeStyle = '#1a1014';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  if (up) ctx.arc(x, y + 1.5, 2.4, Math.PI * 1.15, Math.PI * 1.85);
  else ctx.arc(x, y - 1, 2.4, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();
}

function face(ctx: Ctx, cx: number, cy: number, spec: ChibiSpec) {
  const e = spec.emotion;
  const skinDark = shade(spec.skin, -0.5);
  const lx = cx - 2.6;
  const rx = cx + 5.4;
  const ey = cy + 1;
  const left = spec.changes.leftEye;
  const right = spec.changes.rightEye;
  const drawEye = (x: number, w: number, color: string, change: string | undefined) => {
    if (change === 'missing') {
      ctx.strokeStyle = skinDark;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(x - 2, ey - 2.5);
      ctx.lineTo(x + 2, ey + 2.5);
      ctx.stroke();
      return;
    }
    if (e === 'happy' || e === 'asleep') return closedEye(ctx, x, ey, e === 'happy');
    if (e === 'hurt' && x === lx) return closedEye(ctx, x, ey, false);
    eye(ctx, x, ey, w, color, spec.eyes.shape, e === 'afraid' || e === 'surprised');
    if (e === 'tired') {
      ctx.fillStyle = spec.skin;
      ctx.fillRect(x - 2.6 * w, ey - 3.8, 5.2 * w, 3);
      ctx.strokeStyle = '#1a1014';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - 2.4 * w, ey - 0.8);
      ctx.lineTo(x + 2.4 * w, ey - 0.8);
      ctx.stroke();
    }
    if (e === 'angry') {
      ctx.fillStyle = spec.skin;
      quad(ctx, [
        [x - 2.8 * w, ey - 4],
        [x + 2.8 * w, ey - 4],
        [x + (x === lx ? 2.8 : -2.8) * w, ey - 1],
      ]);
      ctx.fill();
    }
  };
  drawEye(lx, 1, spec.eyes.color, left);
  drawEye(rx, 0.85, spec.eyes.color2 ?? spec.eyes.color, right);
  // Brows for some feelings.
  ctx.strokeStyle = shade(spec.hair.color, -0.2);
  ctx.lineWidth = 1;
  const brow = (x: number, inner: number, outer: number, sign: number) => {
    ctx.beginPath();
    ctx.moveTo(x - 2 * sign, ey - 4.6 + outer);
    ctx.lineTo(x + 2 * sign, ey - 4.6 + inner);
    ctx.stroke();
  };
  if (e === 'angry') {
    brow(lx, 1.4, -0.4, 1);
    brow(rx, 1.4, -0.4, -1);
  } else if (e === 'sad' || e === 'afraid' || e === 'hurt') {
    brow(lx, -1.2, 0.4, 1);
    brow(rx, -1.2, 0.4, -1);
  }
  // Cheeks.
  const blush = e === 'flustered' ? 0.6 : 0.22;
  ctx.fillStyle = rgba('#ff6a6a', blush);
  ctx.beginPath();
  ctx.ellipse(cx - 5.5, cy + 4.5, 2.4, 1.3, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 8, cy + 4.5, 2, 1.2, 0, 0, Math.PI * 2);
  ctx.fill();
  if (spec.freckles) {
    ctx.fillStyle = rgba('#8a4a2a', 0.55);
    for (const [fx, fy] of [[-6, 3.4], [-4.6, 4.2], [-5.4, 5.2], [7, 3.6], [8.2, 4.6]] as const) {
      ctx.beginPath();
      ctx.arc(cx + fx, cy + fy, 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Mouth.
  ctx.strokeStyle = skinDark;
  ctx.lineWidth = 0.8;
  const mx = cx + 2.4;
  const my = cy + 7.8;
  ctx.beginPath();
  switch (e) {
    case 'happy':
    case 'flustered':
      ctx.moveTo(mx - 2, my - 0.6);
      ctx.quadraticCurveTo(mx, my + 2.2, mx + 2, my - 0.6);
      ctx.closePath();
      ctx.fillStyle = '#a03a3a';
      ctx.fill();
      break;
    case 'sad':
    case 'angry':
      ctx.moveTo(mx - 1.6, my + 0.8);
      ctx.quadraticCurveTo(mx, my - 0.6, mx + 1.6, my + 0.8);
      break;
    case 'surprised':
    case 'afraid':
      ctx.ellipse(mx, my + 0.4, 1.1, 1.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#5a1a1a';
      ctx.fill();
      break;
    case 'hurt':
      ctx.moveTo(mx - 2, my);
      ctx.lineTo(mx - 0.7, my - 0.6);
      ctx.lineTo(mx + 0.7, my + 0.6);
      ctx.lineTo(mx + 2, my);
      break;
    default:
      ctx.moveTo(mx - 1.2, my);
      ctx.quadraticCurveTo(mx, my + 0.8, mx + 1.2, my);
  }
  ctx.stroke();
  if (e === 'sad') {
    ctx.fillStyle = rgba('#9ad0ff', 0.9);
    ctx.beginPath();
    ctx.ellipse(lx - 1.5, ey + 4.5, 0.7, 1.2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (e === 'afraid' || e === 'tired') {
    ctx.fillStyle = rgba('#bfe4ff', 0.85);
    ctx.beginPath();
    ctx.ellipse(cx + 10, cy - 4, 0.9, 1.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (e === 'asleep') {
    ctx.fillStyle = rgba('#ffffff', 0.85);
    ctx.font = 'bold 5px sans-serif';
    ctx.fillText('z', cx + 10, cy - 10);
    ctx.font = 'bold 4px sans-serif';
    ctx.fillText('z', cx + 13, cy - 14);
  }
}

function hairBack(ctx: Ctx, cx: number, cy: number, spec: ChibiSpec, back: boolean) {
  const h = spec.hair;
  if (h.length < 4) return;
  const reach = h.length < 30 ? 2 : h.length < 50 ? 10 : h.length < 72 ? 16 : h.length < 90 ? 24 : 32;
  const color = shade(spec.condition.wet > 0.4 ? shade(h.color, -0.25) : h.color, -0.12);
  ctx.beginPath();
  ctx.moveTo(cx - 12.5, cy - 2);
  ctx.quadraticCurveTo(cx - 14 - reach * 0.1, cy + reach * 0.8, cx - 8, cy + reach + 4);
  ctx.lineTo(cx + 8, cy + reach + 4);
  ctx.quadraticCurveTo(cx + 14 + reach * 0.1, cy + reach * 0.8, cx + 12.5, cy - 2);
  ctx.closePath();
  fill(ctx, color);
  outline(ctx);
  const style = h.style;
  if (/ponytail|braid|tails/.test(style)) {
    const twin = /twin/.test(style);
    for (const s of twin ? [-1, 1] : [back ? 0 : -1]) {
      const x = cx + s * 11;
      ctx.beginPath();
      ctx.moveTo(x - 2.5, cy - (/high/.test(style) ? 10 : 2));
      ctx.quadraticCurveTo(x + s * 5, cy + 10, x + s * 2, cy + 22);
      ctx.lineTo(x - s * 1, cy + 20);
      ctx.quadraticCurveTo(x + s * 1, cy + 8, x + 2.5, cy - 2);
      ctx.closePath();
      fill(ctx, h.color2 ?? color);
      outline(ctx, 0.8);
    }
  }
  if (/bun/.test(style)) {
    ctx.beginPath();
    ctx.arc(cx - 3, cy - 12.5, 5.2, 0, Math.PI * 2);
    fill(ctx, shade(h.color, -0.05));
    outline(ctx);
  }
}

function hairFront(ctx: Ctx, cx: number, cy: number, spec: ChibiSpec) {
  const h = spec.hair;
  if (h.length < 4) {
    ctx.fillStyle = rgba('#ffffff', 0.3);
    ctx.beginPath();
    ctx.ellipse(cx - 3, cy - 8, 4, 2, -0.4, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const base = spec.condition.wet > 0.4 ? shade(h.color, -0.25) : h.color;
  const hg = ctx.createLinearGradient(0, cy - 13, 0, cy - 2);
  hg.addColorStop(0, shade(base, 0.22));
  hg.addColorStop(1, shade(base, -0.1));
  ctx.beginPath();
  ctx.moveTo(cx - 12.6, cy + 1);
  ctx.bezierCurveTo(cx - 13.5, cy - 15, cx + 13.5, cy - 15, cx + 12.6, cy + 1);
  if (/mohawk|shaved|undercut/.test(h.style)) {
    ctx.lineTo(cx + 8, cy - 9);
    ctx.lineTo(cx - 8, cy - 9);
  } else if (/hime|bob/.test(h.style)) {
    ctx.lineTo(cx + 11, cy - 3);
    ctx.lineTo(cx - 11, cy - 3);
  } else {
    ctx.lineTo(cx + 10, cy - 3.5);
    ctx.lineTo(cx + 7.5, cy - 1.5);
    ctx.lineTo(cx + 5, cy - 5);
    ctx.lineTo(cx + 1.5, cy - 2.5);
    ctx.lineTo(cx - 1.5, cy - 5.5);
    ctx.lineTo(cx - 5, cy - 2);
    ctx.lineTo(cx - 8, cy - 5);
    ctx.lineTo(cx - 10.5, cy - 1.5);
  }
  ctx.closePath();
  fill(ctx, hg);
  outline(ctx);
  if (h.color2) {
    ctx.save();
    ctx.clip();
    ctx.fillStyle = h.color2;
    ctx.fillRect(cx, cy - 20, 16, 24);
    ctx.restore();
  }
  ctx.strokeStyle = rgba('#ffffff', spec.condition.wet > 0.4 ? 0.6 : 0.35);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(cx - 2, cy - 4, 8, Math.PI * 1.2, Math.PI * 1.55);
  ctx.stroke();
}

function sideEars(ctx: Ctx, cx: number, cy: number, spec: ChibiSpec) {
  const e = spec.ears;
  if (/pointed|fins/.test(e)) {
    const long = /long/.test(e) ? 9 : 5;
    for (const s of [-1, 1]) {
      quad(ctx, [
        [cx + s * 11, cy - 1],
        [cx + s * (12 + long), cy - 4 - long * 0.4],
        [cx + s * 11.5, cy + 4],
      ]);
      fill(ctx, /fins/.test(e) ? '#5ab0c0' : spec.skin);
      outline(ctx, 0.8);
    }
  }
}

function topEars(ctx: Ctx, cx: number, cy: number, spec: ChibiSpec) {
  const e = spec.ears;
  if (!/cat|wolf|fox|rabbit|cow/.test(e)) return;
  const c = /fox/.test(e) ? '#d8702a' : spec.hair.color;
  for (const s of [-1, 1]) {
    if (/rabbit/.test(e)) {
      ctx.beginPath();
      ctx.ellipse(cx + s * 5, cy - 18, 2.6, 8, s * 0.15, 0, Math.PI * 2);
    } else if (/cow/.test(e)) {
      ctx.beginPath();
      ctx.ellipse(cx + s * 13, cy - 6, 4.5, 2.2, s * 0.4, 0, Math.PI * 2);
    } else {
      quad(ctx, [
        [cx + s * 3, cy - 11],
        [cx + s * 9, cy - (/wolf|fox/.test(e) ? 22 : 19)],
        [cx + s * 11, cy - 8],
      ]);
    }
    fill(ctx, c);
    outline(ctx, 0.8);
    ctx.fillStyle = rgba('#ffb0b0', 0.6);
    ctx.beginPath();
    ctx.arc(cx + s * 8, cy - 13, 1.3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function horns(ctx: Ctx, cx: number, cy: number, spec: ChibiSpec) {
  const h = spec.horns;
  if (!h) return;
  const c = /dragon/.test(h) ? '#3a3440' : '#e8dcc0';
  ctx.lineCap = 'round';
  const horn = (s: number) => {
    ctx.beginPath();
    if (/single|unicorn/.test(h)) {
      if (s > 0) return;
      quad(ctx, [
        [cx - 1.5, cy - 11],
        [cx + 1.5, cy - 11],
        [cx + 1, cy - 22],
      ]);
    } else if (/ram/.test(h)) {
      ctx.arc(cx + s * 9, cy - 7, 4, Math.PI, Math.PI * 2.6, s < 0);
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = rgba(INK, 0.9);
      ctx.stroke();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = c;
      ctx.stroke();
      return;
    } else if (/antler/.test(h)) {
      ctx.moveTo(cx + s * 5, cy - 11);
      ctx.lineTo(cx + s * 9, cy - 22);
      ctx.moveTo(cx + s * 7, cy - 16);
      ctx.lineTo(cx + s * 12, cy - 18);
      ctx.moveTo(cx + s * 8.4, cy - 19.5);
      ctx.lineTo(cx + s * 6, cy - 24);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = rgba(INK, 0.9);
      ctx.stroke();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = '#8a6a4a';
      ctx.stroke();
      return;
    } else {
      const len = /small|stump/.test(h) ? 4 : /bull/.test(h) ? 9 : 8;
      const sweep = /swept|dragon/.test(h) ? 4 : /bull/.test(h) ? 6 : 1;
      quad(ctx, [
        [cx + s * 4, cy - 11],
        [cx + s * 8, cy - 10],
        [cx + s * (6 + sweep), cy - 11 - len],
      ]);
    }
    fill(ctx, c);
    outline(ctx, 0.8);
  };
  horn(-1);
  horn(1);
}

function headwear(ctx: Ctx, cx: number, cy: number, spec: ChibiSpec, back: boolean) {
  for (const w of byShape(spec, 'hood', 'hat', 'helmet')) {
    const c = wetten(w.color, w, spec.condition.wet);
    if (w.shape === 'hood') {
      ctx.beginPath();
      ctx.ellipse(cx, cy - 1, 14.2, 14.5, 0, Math.PI * 1.02, Math.PI * 1.98);
      if (!back) {
        ctx.lineTo(cx + 10, cy - 3);
        ctx.quadraticCurveTo(cx, cy - 10, cx - 10, cy - 3);
      } else {
        ctx.lineTo(cx + 13, cy + 10);
        ctx.lineTo(cx - 13, cy + 10);
      }
      ctx.closePath();
      fill(ctx, c);
      outline(ctx);
    } else if (w.shape === 'hat') {
      ctx.beginPath();
      ctx.ellipse(cx, cy - 8, 16, 4.5, 0, 0, Math.PI * 2);
      fill(ctx, shade(c, -0.1));
      outline(ctx, 0.9);
      quad(ctx, [
        [cx - 8, cy - 9],
        [cx + 8, cy - 9],
        [cx + 6, cy - 19],
        [cx - 6, cy - 19],
      ]);
      fill(ctx, c);
      outline(ctx, 0.9);
      ctx.fillStyle = shade(c, -0.35);
      ctx.fillRect(cx - 8, cy - 12, 16, 2.5);
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy - 2, 13.2, Math.PI, Math.PI * 2);
      ctx.lineTo(cx + 13.2, cy + 1);
      ctx.lineTo(cx - 13.2, cy + 1);
      ctx.closePath();
      const g = ctx.createLinearGradient(cx - 12, 0, cx + 12, 0);
      g.addColorStop(0, shade(c, 0.3));
      g.addColorStop(1, shade(c, -0.3));
      fill(ctx, g);
      outline(ctx);
      if (!back) {
        ctx.fillStyle = shade(c, -0.4);
        ctx.fillRect(cx - 0.8, cy - 3, 1.6, 9);
      }
    }
  }
}

function headCenter(ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo): { cx: number; cy: number } {
  return { cx: ox + (f.back ? -0.5 : 0.8), cy: oy - H + 13.5 + g.drop - g.bob - torsoLift(spec) };
}

function head(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo) {
  const { cx, cy } = headCenter(ox, oy, spec, f, g);
  ctx.fillStyle = shade(spec.skin, -0.15);
  ctx.fillRect(cx - 2, cy + 10, 4, 4);
  sideEars(ctx, cx, cy, spec);
  // Head shape: face in front, hair from behind.
  ctx.beginPath();
  ctx.ellipse(cx, cy, 12, 12.5, 0, 0, Math.PI * 2);
  if (f.back) {
    const hairy = spec.hair.length >= 4;
    const gr = ctx.createRadialGradient(cx - 4, cy - 6, 1, cx, cy, 13);
    gr.addColorStop(0, shade(hairy ? spec.hair.color : spec.skin, 0.25));
    gr.addColorStop(1, shade(hairy ? spec.hair.color : spec.skin, -0.15));
    fill(ctx, gr);
    outline(ctx);
    hairBack(ctx, cx, cy, spec, true);
  } else {
    const gr = ctx.createRadialGradient(cx - 3, cy - 3, 2, cx, cy, 13);
    gr.addColorStop(0, shade(spec.skin, 0.1));
    gr.addColorStop(1, shade(spec.skin, -0.12));
    fill(ctx, gr);
    outline(ctx);
    if (spec.cover === 'scales' || spec.cover === 'fur' || spec.cover === 'feathers') {
      ctx.strokeStyle = rgba(INK, 0.25);
      ctx.lineWidth = 0.5;
      for (let k = 0; k < 5; k++) {
        ctx.beginPath();
        ctx.arc(cx - 9 + k * 1.6, cy + 2 + (k % 2), 1.2, 0, Math.PI);
        ctx.stroke();
      }
    }
    face(ctx, cx, cy, spec);
    if (spec.beard) {
      ctx.beginPath();
      const full = /full|braided/.test(spec.beard);
      ctx.moveTo(cx - 9, cy + 3);
      ctx.quadraticCurveTo(cx - 6, cy + (full ? 15 : 11), cx + 2, cy + (full ? 15 : 11));
      ctx.quadraticCurveTo(cx + 10, cy + (full ? 14 : 10), cx + 10.5, cy + 3);
      ctx.quadraticCurveTo(cx + 3, cy + 9, cx - 9, cy + 3);
      fill(ctx, /stubble/.test(spec.beard) ? rgba(spec.hair.color, 0.35) : spec.hair.color);
      if (!/stubble/.test(spec.beard)) outline(ctx, 0.8);
    }
    if (spec.condition.dirt > 0.5) {
      ctx.fillStyle = rgba('#4a3420', 0.3);
      ctx.beginPath();
      ctx.ellipse(cx - 6, cy + 6, 2, 1.2, 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (spec.condition.blood.includes('head')) stain(ctx, cx + 8, cy - 4, 1.6);
    if (spec.condition.bruises.includes('head')) bruise(ctx, cx - 6, cy - 1);
    hairFront(ctx, cx, cy, spec);
    if (spec.restraints.includes('blindfold')) {
      ctx.fillStyle = '#2a2a30';
      ctx.fillRect(cx - 12, cy - 2, 24, 5);
    }
    if (spec.restraints.includes('gag')) {
      ctx.fillStyle = '#d8d0c0';
      ctx.fillRect(cx - 11.5, cy + 6, 23, 3.2);
      ctx.strokeStyle = rgba(INK, 0.6);
      ctx.lineWidth = 0.6;
      ctx.strokeRect(cx - 11.5, cy + 6, 23, 3.2);
    }
  }
  if (spec.condition.bandages.includes('head')) {
    ctx.fillStyle = '#f1ece0';
    ctx.fillRect(cx - 12, cy - 7, 24, 3);
  }
  headwear(ctx, cx, cy, spec, f.back);
  topEars(ctx, cx, cy, spec);
  horns(ctx, cx, cy, spec);
  if (spec.condition.wet > 0.5) {
    ctx.fillStyle = rgba('#bfe4ff', 0.8);
    for (const [dx, dy] of [[-11, 6], [12, 4], [-3, 14]] as const) {
      ctx.beginPath();
      ctx.ellipse(cx + dx, cy + dy, 0.7, 1.3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/* ---------------- tail, wings, cloak, pack ---------------- */

function tail(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo) {
  const t = spec.tail;
  if (!t || spec.changes.torso === 'missing') return;
  const dir = f.back ? 1 : -1;
  const lift = torsoLift(spec);
  const y = oy - 24 + g.drop - lift;
  const wag = f.step ? Math.sin((f.step / WALK_FRAMES) * Math.PI * 2) * 2 : 0;
  const count = /nine/.test(t) ? 5 : /three/.test(t) ? 3 : 1;
  const fluffy = /fox|wolf|rabbit|fluffy/.test(t);
  const c = /fox/.test(t) ? '#d8702a' : /demon/.test(t) ? '#3a1a2a' : /dragon|lizard/.test(t) ? spec.skin : spec.hair.color;
  for (let i = 0; i < count; i++) {
    // Several tails fan out from the base, so each one reads on its own.
    const fan = count > 1 ? (i - (count - 1) / 2) * 0.32 : 0;
    ctx.save();
    ctx.translate(ox + dir * 4, y);
    ctx.rotate(-dir * fan);
    ctx.beginPath();
    if (/rabbit/.test(t)) {
      ctx.arc(dir * 2, 2, 3.2, 0, Math.PI * 2);
    } else {
      const len = /dragon|lizard/.test(t) ? 16 : 12;
      ctx.moveTo(0, -2);
      ctx.quadraticCurveTo(dir * (len * 0.8), -4 + wag, dir * len, -(fluffy ? 14 : 8) + wag);
      ctx.lineTo(dir * (len - (fluffy ? 6 : 2)), -(fluffy ? 13 : 7) + wag);
      ctx.quadraticCurveTo(dir * (len * 0.5), 2 + wag, 0, 2);
      ctx.closePath();
    }
    fill(ctx, c);
    outline(ctx, 0.8);
    if (/spade/.test(t)) {
      quad(ctx, [
        [dir * 12, -10 + wag],
        [dir * 15, -6 + wag],
        [dir * 9, -5 + wag],
      ]);
      fill(ctx, c);
      outline(ctx, 0.7);
    }
    if (fluffy && !/rabbit/.test(t)) {
      ctx.fillStyle = '#f4efe6';
      ctx.beginPath();
      ctx.arc(dir * 11.5, -13 + wag, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function wings(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo) {
  const w = spec.wings;
  if (!w || /wing-arms/.test(w)) return;
  const lift = torsoLift(spec);
  const y = oy - 40 + g.drop - lift;
  const flap = f.step ? Math.sin((f.step / WALK_FRAMES) * Math.PI * 2) * 1.5 : 0;
  const size = /small/.test(w) ? 0.6 : /dragon/.test(w) ? 1.3 : 1;
  const membrane = /bat|dragon/.test(w);
  const insect = /dragonfly|butterfly/.test(w);
  const color = /white/.test(w) ? '#f4f0e8' : /black/.test(w) ? '#24202a' : /butterfly/.test(w) ? '#e08ad0' : /dragonfly/.test(w) ? 'rgba(200,230,255,0.55)' : membrane ? '#4a2a3a' : spec.hair.color;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    if (insect) {
      ctx.ellipse(ox + s * 10 * size, y - 4 + flap, 9 * size, 5 * size, s * -0.6, 0, Math.PI * 2);
      ctx.ellipse(ox + s * 8 * size, y + 6 + flap, 6 * size, 3.5 * size, s * 0.5, 0, Math.PI * 2);
    } else {
      ctx.moveTo(ox + s * 3, y);
      ctx.lineTo(ox + s * 20 * size, y - 16 * size + flap);
      if (membrane) {
        ctx.lineTo(ox + s * 18 * size, y + 2);
        ctx.lineTo(ox + s * 13 * size, y - 2);
        ctx.lineTo(ox + s * 10 * size, y + 6);
      } else {
        ctx.quadraticCurveTo(ox + s * 22 * size, y + 4, ox + s * 12 * size, y + 14 * size);
        ctx.lineTo(ox + s * 6, y + 8);
      }
      ctx.closePath();
    }
    fill(ctx, color);
    outline(ctx, 0.8);
    if (!membrane && !insect) {
      ctx.strokeStyle = rgba(INK, 0.25);
      ctx.lineWidth = 0.6;
      for (let k = 1; k < 4; k++) {
        ctx.beginPath();
        ctx.moveTo(ox + s * (6 + k * 3) * size, y + k * 3);
        ctx.lineTo(ox + s * (12 + k * 2) * size, y - 6 + k * 4);
        ctx.stroke();
      }
    }
  }
}

function cloak(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose, g: Geo, over: boolean) {
  const c = outer(spec, ['cloak']);
  if (!c) return;
  const lift = torsoLift(spec);
  const top = oy - 41 + g.drop - g.bob - lift;
  const color = wetten(c.color, c, spec.condition.wet);
  ctx.beginPath();
  ctx.moveTo(ox - g.sh - 0.5, top);
  ctx.lineTo(ox + g.sh + 0.5, top);
  ctx.quadraticCurveTo(ox + g.sh + 4, oy - 20, ox + g.sh + 3, oy - 8 + g.drop * 0.5);
  ctx.lineTo(ox - g.sh - 3, oy - 8 + g.drop * 0.5);
  ctx.quadraticCurveTo(ox - g.sh - 4, oy - 20, ox - g.sh - 0.5, top);
  ctx.closePath();
  const gr = ctx.createLinearGradient(ox - 10, 0, ox + 10, 0);
  gr.addColorStop(0, shade(color, over ? 0.08 : -0.15));
  gr.addColorStop(1, shade(color, -0.35));
  fill(ctx, gr);
  outline(ctx);
  if (c.torn) {
    ctx.fillStyle = rgba('#000000', 0.35);
    quad(ctx, [
      [ox + 3, oy - 8],
      [ox + 5, oy - 14],
      [ox + 7, oy - 8],
    ]);
    ctx.fill();
  }
}

function backpack(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, g: Geo, back: boolean) {
  const p = outer(spec, ['backpack']);
  if (!p) return;
  const lift = torsoLift(spec);
  const top = oy - 41 + g.drop - g.bob - lift;
  if (back) {
    ctx.beginPath();
    ctx.roundRect(ox - 7, top + 2, 14, 16, 3);
    fill(ctx, p.color);
    outline(ctx);
    ctx.fillStyle = shade(p.color, -0.25);
    ctx.fillRect(ox - 7, top + 7, 14, 2);
  } else {
    ctx.strokeStyle = shade(p.color, -0.2);
    ctx.lineWidth = 1.4;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(ox + s * (g.sh - 3), top + 1);
      ctx.lineTo(ox + s * (g.sh - 4), top + 12);
      ctx.stroke();
    }
  }
}

/* ---------------- the whole figure ---------------- */

function figure(ctx: Ctx, ox: number, oy: number, spec: ChibiSpec, f: FramePose) {
  const g = geometry(spec, f);
  const near = f.back ? -1 : 1;
  if (!f.back) {
    wings(ctx, ox, oy, spec, f, g);
    // Long hair falls behind the shoulders, so it goes under the body in front view.
    const hc = headCenter(ox, oy, spec, f, g);
    hairBack(ctx, hc.cx, hc.cy, spec, false);
    tail(ctx, ox, oy, spec, f, g);
    cloak(ctx, ox, oy, spec, f, g, false);
    if (g.bound === 'behind') {
      arm(ctx, ox, oy, spec, g, -1, false, f, 'rightArm');
      arm(ctx, ox, oy, spec, g, 1, true, f, 'leftArm');
    } else arm(ctx, ox, oy, spec, g, -near, false, f, 'rightArm');
    lowerBody(ctx, ox, oy, spec, f, g);
    torso(ctx, ox, oy, spec, f, g);
    backpack(ctx, ox, oy, spec, g, false);
    if (g.bound !== 'behind') arm(ctx, ox, oy, spec, g, near, true, f, 'leftArm');
  } else {
    arm(ctx, ox, oy, spec, g, -near, false, f, 'leftArm');
    lowerBody(ctx, ox, oy, spec, f, g);
    torso(ctx, ox, oy, spec, f, g);
    cloak(ctx, ox, oy, spec, f, g, true);
    backpack(ctx, ox, oy, spec, g, true);
    arm(ctx, ox, oy, spec, g, near, true, f, 'rightArm');
    tail(ctx, ox, oy, spec, f, g);
    wings(ctx, ox, oy, spec, f, g);
  }
  head(ctx, ox, oy, spec, f, g);
  if (spec.condition.bleeding) {
    ctx.fillStyle = rgba('#8a0e10', 0.85);
    ctx.beginPath();
    ctx.ellipse(ox + 3, oy - 0.5, 2.4, 1, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Paint one frame of a chibi into a fresh canvas. */
export function paintChibiFrame(spec: ChibiSpec, f: FramePose): Painted {
  const { ctx, out } = surface(FRAME.w, FRAME.h, FRAME.ox, FRAME.oy);
  if (f.pose === 'lie' && (spec.rig === 'centaur' || spec.rig === 'arachne')) {
    // A horse or spider body lies down by folding its legs, like sitting, eyes closed.
    figure(ctx, FRAME.ox, FRAME.oy, { ...spec, emotion: spec.emotion === 'neutral' ? 'asleep' : spec.emotion }, { pose: 'sit', step: 0, back: f.back });
  } else if (f.pose === 'lie') {
    // Lying down: the standing figure turned on its side, head toward the back of the screen.
    ctx.save();
    // Feet to the right of the frame, head to the left, so the whole body fits.
    ctx.translate(FRAME.ox + 40, FRAME.oy - 7);
    ctx.rotate(-Math.PI / 2 + (f.back ? 0.08 : -0.08));
    ctx.translate(-FRAME.ox, -FRAME.oy);
    figure(ctx, FRAME.ox, FRAME.oy, { ...spec, emotion: spec.emotion === 'neutral' ? 'asleep' : spec.emotion }, { pose: 'stand', step: 0, back: f.back });
    ctx.restore();
  } else {
    figure(ctx, FRAME.ox, FRAME.oy, spec, f);
  }
  return out;
}

/** Every frame a chibi needs, in a fixed order (front then back; still, walk 1-4, sit, kneel, lie). */
export function chibiFrames(): FramePose[] {
  const out: FramePose[] = [];
  for (const back of [false, true]) {
    out.push({ pose: 'stand', step: 0, back });
    for (let s = 1; s <= WALK_FRAMES; s++) out.push({ pose: 'stand', step: s, back });
    out.push({ pose: 'sit', step: 0, back }, { pose: 'kneel', step: 0, back }, { pose: 'lie', step: 0, back });
  }
  return out;
}

export function frameIndex(pose: Pose, step: number, back: boolean): number {
  const per = 1 + WALK_FRAMES + 3;
  const base = back ? per : 0;
  if (pose === 'stand') return base + Math.min(step, WALK_FRAMES);
  return base + 1 + WALK_FRAMES + (pose === 'sit' ? 0 : pose === 'kneel' ? 1 : 2);
}

/** Soft round shadow under a chibi's feet. */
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
