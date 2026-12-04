import { Filter, GlProgram, UniformGroup, defaultFilterVert } from 'pixi.js';

/**
 * The one finishing pass over the map (Play core, look round 1, item 5): color grading by place and hour, a soft
 * vignette, a slight tilt-shift blur at the top and bottom so the world reads as a painted diorama, the lightning
 * flash, and the body's states (pain or fear drains the color, drink makes the world sway, cold frosts the edges).
 * One full-screen pass with a handful of taps; the Light tier skips it.
 */
const fragment = /* glsl */ `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform highp vec4 uInputSize;
uniform highp vec4 uOutputFrame;
uniform highp vec4 uInputClamp;

uniform vec3 uGrade;
uniform float uSat;
uniform float uContrast;
uniform float uVignette;
uniform float uTilt;
uniform float uDrain;
uniform float uSway;
uniform float uFrost;
uniform float uFlash;
uniform float uTime;
uniform float uWet;

vec4 tap(vec2 uv) {
  return texture(uTexture, clamp(uv, uInputClamp.xy, uInputClamp.zw));
}

void main() {
  vec2 px = uInputSize.zw;
  // Where on screen this is, 0..1.
  vec2 s = vTextureCoord * uInputSize.xy / uOutputFrame.zw;
  vec2 uv = vTextureCoord;
  if (uSway > 0.0) {
    uv.x += sin(uTime * 1.3 + s.y * 5.0) * 0.006 * uSway;
    uv.y += cos(uTime * 1.1 + s.x * 4.0) * 0.004 * uSway;
  }
  vec4 c = tap(uv);
  // Tilt-shift: away from the middle band, a small vertical and horizontal blur (8 taps).
  float band = smoothstep(0.24, 0.5, abs(s.y - 0.52));
  float r = band * uTilt;
  if (r > 0.05) {
    vec2 d = px * r * 2.2;
    vec4 b = tap(uv + vec2(d.x, 0.0)) + tap(uv - vec2(d.x, 0.0)) + tap(uv + vec2(0.0, d.y)) + tap(uv - vec2(0.0, d.y));
    b += tap(uv + d) + tap(uv - d) + tap(uv + vec2(d.x, -d.y)) + tap(uv + vec2(-d.x, d.y));
    c = mix(c, b / 8.0, min(1.0, r));
  }
  if (uSway > 0.0) {
    // Double vision when drunk: a faint copy, drifting.
    vec4 g = tap(uv + vec2(sin(uTime * 0.7), cos(uTime * 0.9)) * px * 6.0 * uSway);
    c = mix(c, g, 0.25 * min(1.0, uSway));
  }
  vec3 col = c.a > 0.0 ? c.rgb / c.a : c.rgb;
  col *= uGrade;
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(l), col, uSat * (1.0 - 0.8 * uDrain));
  col = (col - 0.5) * uContrast + 0.5;
  // Rain darkens and cools the world a little.
  col *= 1.0 - 0.12 * uWet;
  // Vignette: soft, oval to the phone screen.
  vec2 v = (s - 0.5) * vec2(1.0, 1.25);
  float vig = smoothstep(0.35, 0.85, length(v));
  col *= 1.0 - uVignette * vig;
  // Frost creeps in from the edges.
  if (uFrost > 0.0) {
    // Only the corners and edges, with a crystal grain, so the middle stays clear.
    float grain = fract(sin(dot(floor(s * 140.0), vec2(12.9898, 78.233))) * 43758.5453);
    float f = smoothstep(0.62 - 0.12 * uFrost, 1.0, length(v * vec2(1.15, 0.95))) * uFrost * (0.7 + 0.3 * grain);
    col = mix(col, vec3(0.78, 0.88, 1.0), f * 0.45);
  }
  col += uFlash * vec3(0.75, 0.8, 0.95);
  finalColor = vec4(clamp(col, 0.0, 1.0) * c.a, c.a);
}
`;

export interface PostState {
  grade: [number, number, number];
  sat: number;
  contrast: number;
  vignette: number;
  tilt: number;
  drain: number;
  sway: number;
  frost: number;
  flash: number;
  wet: number;
}

export const NEUTRAL: PostState = { grade: [1, 1, 1], sat: 1, contrast: 1, vignette: 0, tilt: 0, drain: 0, sway: 0, frost: 0, flash: 0, wet: 0 };

export class PostFilter extends Filter {
  private readonly u: UniformGroup;

  constructor() {
    const u = new UniformGroup({
      uGrade: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
      uSat: { value: 1, type: 'f32' },
      uContrast: { value: 1, type: 'f32' },
      uVignette: { value: 0, type: 'f32' },
      uTilt: { value: 0, type: 'f32' },
      uDrain: { value: 0, type: 'f32' },
      uSway: { value: 0, type: 'f32' },
      uFrost: { value: 0, type: 'f32' },
      uFlash: { value: 0, type: 'f32' },
      uTime: { value: 0, type: 'f32' },
      uWet: { value: 0, type: 'f32' },
    });
    super({ glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment, name: 'iee-post' }), resources: { post: u } });
    this.u = u;
  }

  set(p: PostState, time: number): void {
    const v = this.u.uniforms as Record<string, unknown>;
    const g = v.uGrade as Float32Array;
    g[0] = p.grade[0];
    g[1] = p.grade[1];
    g[2] = p.grade[2];
    v.uSat = p.sat;
    v.uContrast = p.contrast;
    v.uVignette = p.vignette;
    v.uTilt = p.tilt;
    v.uDrain = p.drain;
    v.uSway = p.sway;
    v.uFrost = p.frost;
    v.uFlash = p.flash;
    v.uTime = time;
    v.uWet = p.wet;
    this.u.update();
  }
}

/**
 * The look for the hour and the body, pure: dusk a little warmer and richer, night cooler and flatter, the
 * body's states from the tracker (pain, fear, drink, cold, all 0..1).
 */
export function postFor(o: { sunAlt: number; outdoors: boolean; rain: number; pain: number; fear: number; drunk: number; cold: number; calm: boolean }): PostState {
  const golden = o.outdoors && o.sunAlt > -4 && o.sunAlt < 14 ? 1 - Math.abs(o.sunAlt - 4) / 10 : 0;
  const night = o.outdoors ? Math.max(0, Math.min(1, -o.sunAlt / 10)) : 0;
  const grade: [number, number, number] = [1 + 0.06 * golden - 0.04 * night, 1 + 0.01 * golden - 0.01 * night, 1 - 0.06 * golden + 0.06 * night];
  return {
    grade,
    sat: 1.06 + 0.08 * golden - 0.2 * night,
    contrast: 1.04 + 0.03 * golden,
    vignette: 0.32 + 0.15 * night + 0.25 * o.pain,
    tilt: 1,
    drain: Math.max(o.pain, o.fear) * 0.9,
    sway: o.calm ? 0 : o.drunk,
    frost: o.cold,
    flash: 0,
    wet: o.outdoors ? o.rain : 0,
  };
}
