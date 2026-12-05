/**
 * Sound and touch (next steps, phase E), all made in the browser with Web Audio, so there are no sound files to
 * license or download: a place's ambience (a crowd that swells with the room, a fire that crackles as it burns,
 * wind outdoors, rain), the sounds of what you do (steps, doors, hits, falls, dice, plates), quiet generated music,
 * and the phone's vibration on hits and falls and as a heartbeat when you are badly hurt.
 */

export interface SoundPrefs {
  sound: boolean;
  music: boolean;
  volume: number;
  haptics: boolean;
}

export type Sfx = 'step' | 'door' | 'hit' | 'fall' | 'dice' | 'plate' | 'log' | 'coin' | 'heart' | 'thunder' | 'bark' | 'cluck' | 'hiss' | 'honk' | 'oink' | 'bell' | 'knock';

export interface Ambience {
  /** 0..1: how full the room is. */
  crowd: number;
  /** 0..1: the fire's level (0 = no fire here). */
  fire: number;
  /** 0..1 */
  wind: number;
  /** 0..1 */
  rain: number;
}

export const SILENT: Ambience = { crowd: 0, fire: 0, wind: 0, rain: 0 };

/** What a place sounds like: an inn's crowd and fire, the wind and rain outdoors, a hush elsewhere indoors. */
export function ambienceFor(p: { outside: boolean; tavern: boolean; patrons: number; fire: number; rain: number; wind: number; street?: number }): Ambience {
  // Outdoors in a town, the murmur of the people about (a busy market is loud, a quiet lane nearly silent).
  if (p.outside) return { crowd: Math.min(0.55, (p.street ?? 0) / 40), fire: 0, wind: Math.max(0.25, p.wind), rain: p.rain };
  return { crowd: p.tavern ? Math.min(1, 0.15 + p.patrons / 5) : 0, fire: p.tavern ? p.fire : 0, wind: 0.08, rain: p.rain * 0.4 };
}

/** Vibration patterns (ms on, off, on...). */
export const BUZZ: Record<'hit' | 'hard' | 'fall' | 'heart', number[]> = { hit: [28], hard: [60], fall: [45, 40, 25], heart: [35, 110, 50] };

/** Notes of the quiet music: a few pentatonic notes, lower and slower for a sad or tense mood. */
export function musicNotes(mood: 'calm' | 'tense' | 'sad'): number[] {
  const root = mood === 'sad' ? 196 : mood === 'tense' ? 174.6 : 220;
  const steps = mood === 'tense' ? [0, 1, 5, 6, 7, 12] : [0, 2, 4, 7, 9, 12];
  return steps.map((s) => root * Math.pow(2, s / 12));
}

/** A minstrel's tune in D dorian, one note a step (0 a rest): a jig-like turn, round and round. */
const D = 293.66;
const st = (n: number) => D * Math.pow(2, n / 12);
export const LUTE_TUNE: number[] = [0, 3, 5, 7, 5, 3, 0, 0, 7, 10, 12, 10, 7, 5, 3, 0, 5, 7, 9, 7, 5, 3, 2, 0, 3, 2, 0, -2, 0, 0, 0, 0].map((n, i) => (i % 8 === 7 && n === 0 ? 0 : st(n)));

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private loops: Partial<Record<'crowd' | 'fire' | 'wind' | 'rain', { gain: GainNode; src: AudioBufferSourceNode }>> = {};
  private amb: Ambience = SILENT;
  private timers: ReturnType<typeof setInterval>[] = [];
  private mood: 'calm' | 'tense' | 'sad' = 'calm';
  prefs: SoundPrefs = { sound: true, music: true, volume: 0.6, haptics: true };
  /** The last sounds played and buzzes made (for tests and the "felt off" report). */
  readonly recent: string[] = [];

  get ambience(): Ambience {
    return this.amb;
  }

  private note(what: string): void {
    this.recent.push(what);
    if (this.recent.length > 30) this.recent.shift();
  }

  /** True once the browser let sound start (after a tap). */
  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  /** Start (or resume) on a user gesture; browsers keep sound off until then. */
  wake(): void {
    if (!this.prefs.sound) return;
    if (!this.ctx) {
      const AC = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
      } catch {
        return;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = this.prefs.volume;
      this.master.connect(this.ctx.destination);
      this.noise = this.makeNoise();
      this.startLoops();
      this.timers.push(setInterval(() => this.crackle(), 140));
      this.timers.push(setInterval(() => this.musicNote(), 2300));
      this.timers.push(setInterval(() => this.luteNote(), 280));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
  }

  setPrefs(p: SoundPrefs): void {
    this.prefs = p;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(p.sound ? p.volume : 0, this.ctx.currentTime, 0.2);
  }

  setMood(m: 'calm' | 'tense' | 'sad'): void {
    this.mood = m;
  }

  /** A minstrel playing nearby: 0 none, 1 right beside you. Their tune takes over from the quiet music. */
  private lute = 0;
  private luteAt = 0;
  setLute(level: number): void {
    if (level > 0.05 && this.lute <= 0.05) this.note('lute');
    this.lute = Math.max(0, Math.min(1, level));
  }

  private luteNote(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.prefs.sound || this.lute <= 0.05) return;
    const i = this.luteAt++ % LUTE_TUNE.length;
    const f = LUTE_TUNE[i]!;
    if (!f) return;
    this.ping(ctx.currentTime, f, 0.9, 0.07 * this.lute, 'triangle');
    // A low drone string on the downbeat.
    if (i % 8 === 0) this.ping(ctx.currentTime, LUTE_TUNE[0]! / 2, 2.2, 0.035 * this.lute, 'sine');
  }

  /** The place's ambience; the loops fade toward it. */
  setAmbience(a: Ambience): void {
    this.amb = a;
    const ctx = this.ctx;
    if (!ctx) return;
    const level: Record<'crowd' | 'fire' | 'wind' | 'rain', number> = { crowd: a.crowd * 0.22, fire: a.fire * 0.1, wind: a.wind * 0.12, rain: a.rain * 0.16 };
    for (const k of Object.keys(level) as (keyof typeof level)[]) this.loops[k]?.gain.gain.setTargetAtTime(level[k], ctx.currentTime, 0.8);
  }

  /** A short sound for something done. */
  play(name: Sfx, strength = 1): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.prefs.sound || ctx.state !== 'running') return;
    this.note(name);
    const t = ctx.currentTime;
    switch (name) {
      case 'step':
        return this.burst(t, 0.05, 700 + Math.random() * 300, 1.2, 0.18 * strength);
      case 'door': {
        // A creak: a buzzy tone sliding through a narrow band.
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(95, t);
        o.frequency.linearRampToValueAtTime(140 + Math.random() * 40, t + 0.35);
        o.frequency.linearRampToValueAtTime(110, t + 0.6);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 900;
        bp.Q.value = 6;
        const g = this.env(t, 0.05, 0.6, 0.09);
        o.connect(bp).connect(g).connect(this.master);
        o.start(t);
        o.stop(t + 0.7);
        return this.burst(t + 0.62, 0.06, 250, 1, 0.25);
      }
      case 'hit':
        this.thud(t, 140, 0.35 * strength);
        return this.burst(t, 0.07, 1800, 0.8, 0.22 * strength);
      case 'fall':
        this.thud(t, 70, 0.55 * strength);
        return this.burst(t, 0.18, 400, 0.7, 0.25 * strength);
      case 'dice':
        for (let i = 0; i < 6; i++) this.burst(t + i * 0.06 + Math.random() * 0.03, 0.02, 2600 + Math.random() * 1500, 4, 0.2);
        return;
      case 'knock':
        // Three raps of the knuckles on a wooden door.
        for (let i = 0; i < 3; i++) this.thud(t + i * 0.22, 180, 0.32);
        return;
      case 'plate':
        return this.ping(t, 1800 + Math.random() * 300, 0.5, 0.12);
      case 'coin':
        this.ping(t, 2600, 0.35, 0.1);
        return this.ping(t + 0.08, 3300, 0.3, 0.08);
      case 'log':
        this.thud(t, 90, 0.3);
        for (let i = 0; i < 5; i++) this.burst(t + 0.1 + Math.random() * 0.5, 0.015, 3000, 3, 0.12);
        return;
      case 'heart':
        this.thud(t, 55, 0.4);
        return this.thud(t + 0.16, 50, 0.3);
      case 'bark': {
        // Two or three short rough yelps, falling in pitch.
        const n = 2 + Math.floor(Math.random() * 2);
        for (let i = 0; i < n; i++) {
          const at = t + i * 0.22;
          const o = ctx.createOscillator();
          o.type = 'sawtooth';
          o.frequency.setValueAtTime(520 + Math.random() * 80, at);
          o.frequency.exponentialRampToValueAtTime(240, at + 0.12);
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 900;
          bp.Q.value = 2;
          const g = this.env(at, 0.008, 0.14, 0.22 * strength);
          o.connect(bp).connect(g).connect(this.master);
          o.start(at);
          o.stop(at + 0.16);
          this.burst(at, 0.05, 1400, 1.5, 0.08 * strength);
        }
        return;
      }
      case 'cluck':
        for (let i = 0; i < 3; i++) this.ping(t + i * 0.13 + Math.random() * 0.04, 700 + Math.random() * 200, 0.06, 0.07 * strength, 'square');
        return;
      case 'hiss':
        return this.burst(t, 0.5, 5200, 0.6, 0.12 * strength);
      case 'honk':
        this.ping(t, 330, 0.18, 0.12 * strength, 'sawtooth');
        return this.ping(t + 0.24, 300, 0.2, 0.1 * strength, 'sawtooth');
      case 'oink':
        this.thud(t, 160, 0.15 * strength);
        return this.ping(t, 210, 0.15, 0.08 * strength, 'sawtooth');
      case 'bell':
        // A church bell: a struck partial-rich tone with a long ring.
        for (const [f, a] of [[220, 0.2], [440, 0.12], [528, 0.08], [660, 0.06]] as const) this.ping(t, f, 3.2, a * strength, 'sine');
        return;
      case 'thunder':
        // A rolling rumble: low noise swelling and dying away, louder when near.
        this.thud(t, 45, 0.5 * strength);
        for (let i = 0; i < 6; i++) this.burst(t + i * 0.25 + Math.random() * 0.2, 0.6 + Math.random() * 0.5, 120 + Math.random() * 80, 0.7, 0.3 * strength * (1 - i / 7));
        return;
    }
  }

  /** Vibrate the phone (when it can and the player wants it). */
  buzz(kind: keyof typeof BUZZ): void {
    if (!this.prefs.haptics) return;
    this.note(`buzz:${kind}`);
    try {
      (navigator as Navigator & { vibrate?: (p: number[]) => boolean }).vibrate?.(BUZZ[kind]);
    } catch {
      // Some webviews throw instead of ignoring it.
    }
  }

  destroy(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    for (const l of Object.values(this.loops)) {
      try {
        l?.src.stop();
      } catch {
        // already stopped
      }
    }
    this.loops = {};
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.master = null;
  }

  private makeNoise(): AudioBuffer {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  private startLoops(): void {
    const ctx = this.ctx!;
    const make = (type: BiquadFilterType, freq: number, q: number, lfo: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      // A slow swell, so the loop never sounds like a steady hiss.
      if (lfo > 0) {
        const o = ctx.createOscillator();
        o.frequency.value = lfo;
        const og = ctx.createGain();
        og.gain.value = freq * 0.25;
        o.connect(og).connect(f.frequency);
        o.start();
      }
      src.connect(f).connect(gain).connect(this.master!);
      src.start();
      return { gain, src };
    };
    // A room of voices: the speech band, wandering.
    this.loops.crowd = make('bandpass', 520, 1.4, 0.23);
    // The fire's low roar (its crackle is scheduled).
    this.loops.fire = make('lowpass', 260, 0.7, 0.11);
    this.loops.wind = make('lowpass', 480, 0.9, 0.07);
    this.loops.rain = make('highpass', 2400, 0.5, 0);
    this.setAmbience(this.amb);
  }

  private crackle(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.prefs.sound || this.amb.fire <= 0) return;
    if (Math.random() > 0.25 + this.amb.fire * 0.5) return;
    this.burst(ctx.currentTime + Math.random() * 0.1, 0.01 + Math.random() * 0.02, 1500 + Math.random() * 2500, 2, 0.05 + this.amb.fire * 0.08);
  }

  private musicNote(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.prefs.sound || !this.prefs.music || this.lute > 0.1) return;
    if (Math.random() < (this.mood === 'calm' ? 0.35 : 0.5)) return;
    const notes = musicNotes(this.mood);
    const f = notes[Math.floor(Math.random() * notes.length)]!;
    // A soft pluck, sometimes with its fifth.
    this.ping(ctx.currentTime, f, 2.2, 0.045, 'triangle');
    if (Math.random() < 0.3) this.ping(ctx.currentTime + 0.25, f * 1.5, 1.8, 0.03, 'triangle');
  }

  private env(t: number, attack: number, length: number, peak: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    return g;
  }

  private burst(t: number, length: number, freq: number, q: number, peak: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.env(t, 0.004, length + 0.02, peak);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random());
    src.stop(t + length + 0.05);
  }

  private thud(t: number, freq: number, peak: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(freq * 1.8, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + 0.18);
    const g = this.env(t, 0.005, 0.25, peak);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.3);
  }

  private ping(t: number, freq: number, length: number, peak: number, type: OscillatorType = 'sine'): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.env(t, 0.006, length, peak);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + length + 0.05);
  }
}

/** One sound engine for the whole game view, so the ambience carries on from room to room. */
let shared: GameAudio | null = null;
export function gameAudio(): GameAudio {
  shared ??= new GameAudio();
  return shared;
}
export function closeAudio(): void {
  shared?.destroy();
  shared = null;
}
