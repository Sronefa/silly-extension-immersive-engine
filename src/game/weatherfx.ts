import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { Renderer } from 'pixi.js';

/**
 * Weather you see on the map (Play core, look round 1, item 4): rain streaks slanted by the wind and rings where
 * the drops land, snow drifting down, banks of fog rolling through, and lightning. Drawn in screen space over the
 * map, colored by the light (rain at night is barely seen), and only outdoors. Fewer particles in the lighter mode.
 */
export interface WeatherNow {
  rain: number;
  snow: number;
  wind: number;
  fog: number;
  thunder: boolean;
  outdoors: boolean;
  /** The ambient light (rain and fog take its color). */
  ambient: number;
}

interface Drop {
  s: Sprite;
  vx: number;
  vy: number;
  ph: number;
}

function softDot(size: number): Texture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  return Texture.from(c);
}

export class WeatherFx {
  readonly layer = new Container();
  private readonly rainTex: Texture;
  private readonly ringTex: Texture;
  private readonly flakeTex: Texture;
  private readonly fogTex: Texture;
  private readonly drops: Drop[] = [];
  private readonly flakes: Drop[] = [];
  private readonly rings: { s: Sprite; life: number }[] = [];
  private readonly fogs: Drop[] = [];
  private ringAcc = 0;
  private time = 0;
  private nextBolt = 6;
  /** Lightning now, 0..1, for the finishing pass. */
  flash = 0;
  /** Called when lightning strikes (thunder follows after the distance). */
  onBolt: ((distanceS: number) => void) | null = null;
  lighter = false;

  constructor(renderer: Renderer) {
    this.rainTex = renderer.generateTexture(new Graphics().moveTo(0, 0).lineTo(0, 18).stroke({ width: 1.4, color: 0xffffff, alpha: 0.9 }));
    this.ringTex = renderer.generateTexture(new Graphics().ellipse(0, 0, 7, 3.2).stroke({ width: 1, color: 0xffffff, alpha: 0.8 }));
    this.flakeTex = softDot(8);
    this.fogTex = softDot(128);
    this.layer.eventMode = 'none';
  }

  private fill<T extends Drop>(list: T[], want: number, make: () => T): void {
    while (list.length < want) {
      const d = make();
      this.layer.addChild(d.s);
      list.push(d);
    }
    while (list.length > want) list.pop()!.s.destroy();
  }

  update(dt: number, w: number, h: number, now: WeatherNow): void {
    this.time += dt;
    const out = now.outdoors;
    const k = this.lighter ? 0.4 : 1;
    const rain = out ? now.rain : 0;
    const snow = out ? now.snow : 0;
    const fog = out ? now.fog : 0;
    const wind = now.wind;
    // Rain and snow take the color of the light, lifted a little so they still read.
    const a = now.ambient;
    const lift = (sh: number) => Math.min(255, Math.round(((a >> sh) & 255) * 0.75 + 70)) << sh;
    const tint = lift(16) | lift(8) | lift(0);
    const lum = (((a >> 16) & 255) + ((a >> 8) & 255) + (a & 255)) / 765;

    this.fill(this.drops, Math.round(rain * 240 * k), () => {
      const s = new Sprite(this.rainTex);
      s.anchor.set(0.5);
      s.position.set(Math.random() * w, Math.random() * h);
      return { s, vx: 0, vy: 0, ph: Math.random() };
    });
    for (const d of this.drops) {
      d.vy = 900 + d.ph * 400;
      d.vx = (wind * 380 + 40) * (0.8 + d.ph * 0.4);
      d.s.x += d.vx * dt;
      d.s.y += d.vy * dt;
      d.s.rotation = -Math.atan2(d.vx, d.vy);
      d.s.tint = tint;
      d.s.alpha = 0.18 + 0.25 * Math.min(1, rain * 1.5);
      d.s.scale.set(1, 0.8 + d.ph * 0.6);
      if (d.s.y > h + 20 || d.s.x > w + 40) {
        d.s.y = -20 - Math.random() * 60;
        d.s.x = Math.random() * (w + 120) - 120;
      }
    }
    // Rings where drops land.
    if (rain > 0.05) {
      this.ringAcc += dt * rain * 60 * k;
      while (this.ringAcc >= 1) {
        this.ringAcc -= 1;
        const s = new Sprite(this.ringTex);
        s.anchor.set(0.5);
        s.position.set(Math.random() * w, h * 0.1 + Math.random() * h * 0.9);
        s.tint = tint;
        this.layer.addChildAt(s, 0);
        this.rings.push({ s, life: 0 });
      }
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]!;
      r.life += dt;
      const t = r.life / 0.45;
      r.s.scale.set(0.4 + t * 1.1);
      r.s.alpha = 0.45 * (1 - t);
      if (t >= 1) {
        r.s.destroy();
        this.rings.splice(i, 1);
      }
    }

    this.fill(this.flakes, Math.round(snow * 200 * k), () => {
      const s = new Sprite(this.flakeTex);
      s.anchor.set(0.5);
      s.position.set(Math.random() * w, Math.random() * h);
      return { s, vx: 0, vy: 0, ph: Math.random() };
    });
    for (const f of this.flakes) {
      f.vy = 45 + f.ph * 55;
      f.vx = wind * 120 + Math.sin(this.time * (0.8 + f.ph) + f.ph * 9) * 22;
      f.s.x += f.vx * dt;
      f.s.y += f.vy * dt;
      f.s.scale.set(0.5 + f.ph * 0.7);
      f.s.alpha = 0.55 + 0.35 * f.ph;
      f.s.tint = tint;
      if (f.s.y > h + 10) {
        f.s.y = -10;
        f.s.x = Math.random() * w;
      }
      if (f.s.x > w + 10) f.s.x = -10;
      if (f.s.x < -10) f.s.x = w + 10;
    }

    // Fog banks: a few huge soft puffs drifting with the wind, in the color of the light.
    this.fill(this.fogs, fog > 0.05 ? (this.lighter ? 4 : 8) : 0, () => {
      const s = new Sprite(this.fogTex);
      s.anchor.set(0.5);
      s.position.set(Math.random() * w, Math.random() * h);
      return { s, vx: 0, vy: 0, ph: Math.random() };
    });
    for (const f of this.fogs) {
      f.s.x += (wind * 18 + 6) * (0.6 + f.ph) * dt;
      f.s.y += Math.sin(this.time * 0.1 + f.ph * 6) * 3 * dt;
      f.s.scale.set((w / 128) * (1.1 + f.ph * 0.8), (h / 128) * (0.45 + f.ph * 0.3));
      f.s.alpha = Math.min(0.75, fog * 0.6) * (0.6 + 0.4 * lum);
      f.s.tint = tint;
      if (f.s.x - f.s.width / 2 > w) f.s.x = -f.s.width / 2;
    }

    // Lightning in a thunderstorm: a flash, and thunder after the distance.
    this.flash = Math.max(0, this.flash - dt * 4);
    if (out && now.thunder) {
      this.nextBolt -= dt;
      if (this.nextBolt <= 0) {
        this.nextBolt = 7 + Math.random() * 20;
        this.flash = 0.35 + Math.random() * 0.35;
        this.onBolt?.(0.5 + Math.random() * 5);
      }
    }
  }

  destroy(): void {
    this.layer.removeFromParent();
    this.layer.destroy({ children: true });
    for (const t of [this.rainTex, this.ringTex, this.flakeTex, this.fogTex]) t.destroy(true);
  }
}
