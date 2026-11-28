import { signal } from '@preact/signals';
import { render } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import packJson from '../../packs/fantasy/iso/pack.json';
import tavernJson from '../../packs/fantasy/iso/places/tavern.json';
import type { ChibiSpec, Pose } from './chibi/spec';
import type { GameAction, GamePrefs } from './input';
import { ACTIONS, DEFAULT_KEYS, actionFor, keyDirection, keyLabel, loadPrefs, rebind, savePrefs } from './input';
import { parsePack, parsePlace } from './pack';
import type { FrameStats, Quality } from './renderer';
import { IsoRenderer } from './renderer';
import type { MoveInput } from './session';
import { PlaceSession } from './session';

export interface GameOptions {
  playerName: string;
  /** The player's chibi from the tracker, when a character exists. */
  player?: ChibiSpec | null;
  /** Called with a new spec whenever the tracker changes the player; returns a function that stops it. */
  watchPlayer?: (onChange: (spec: ChibiSpec) => void) => () => void;
  onClose?: () => void;
}

/** What tests and the console can reach while the game is open. */
export interface GameHandle {
  session: PlaceSession;
  renderer: IsoRenderer;
  close: () => void;
}

const g = globalThis as { ImmersiveEngine?: { game?: GameHandle | null } };

const paused = signal(false);
const menuOpen = signal(false);
const keysOpen = signal(false);
const rebinding = signal<GameAction | null>(null);
const prefs = signal<GamePrefs>(loadPrefs());
const stats = signal<FrameStats | null>(null);
const actualQuality = signal<Quality>('full');
const toast = signal<string | null>(null);
const status = signal<'loading' | 'ready' | 'error'>('loading');
const error = signal<string | null>(null);
const touchUi = signal(false);
const pose = signal<Pose>('stand');
const POSE_NEXT: Record<Pose, Pose> = { stand: 'sit', sit: 'kneel', kneel: 'lie', lie: 'stand' };
const POSE_LABEL: Record<Pose, string> = { stand: 'Standing', sit: 'Sitting', kneel: 'Kneeling', lie: 'Lying down' };
const knob = signal({ x: 0, y: 0 });
let layoutMap: Map<string, string> | undefined;

function setPrefs(change: Partial<GamePrefs>) {
  prefs.value = { ...prefs.value, ...change };
  savePrefs(prefs.value);
}

function showToast(text: string) {
  toast.value = text;
  setTimeout(() => {
    if (toast.value === text) toast.value = null;
  }, 3500);
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

/** Analog joystick at the bottom of the screen (agreed in the iso brainstorm; tap-to-walk stays). */
function Joystick({ stick }: { stick: { current: { dx: number; dy: number } } }) {
  const base = useRef<HTMLDivElement>(null);
  const R = 46;
  const move = (e: PointerEvent) => {
    const el = base.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    let dx = e.clientX - (b.left + b.width / 2);
    let dy = e.clientY - (b.top + b.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > R) {
      dx = (dx / len) * R;
      dy = (dy / len) * R;
    }
    knob.value = { x: dx, y: dy };
    stick.current = { dx: dx / R, dy: dy / R };
  };
  const end = () => {
    knob.value = { x: 0, y: 0 };
    stick.current = { dx: 0, dy: 0 };
  };
  return (
    <div
      ref={base}
      class="iee-game__stick"
      data-testid="iee-game-stick"
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => {
        if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) move(e);
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div class="iee-game__knob" style={{ transform: `translate(${knob.value.x}px, ${knob.value.y}px)` }} />
    </div>
  );
}

function KeysPanel() {
  const map = prefs.value.keys;
  return (
    <div class="iee-game__panel" role="dialog" aria-label="Controls" data-testid="iee-game-keys">
      <header>
        <b>Controls</b>
        <button type="button" class="iee-game__btn" onClick={() => ((keysOpen.value = false), (rebinding.value = null))} aria-label="Close">
          ✕
        </button>
      </header>
      <p class="iee-game__hint">Tap an action, then press the key you want for it. Touch: joystick or tap the floor. Pinch or scroll to zoom.</p>
      <ul>
        {ACTIONS.map((a) => (
          <li key={a.id}>
            <span>{a.label}</span>
            <button type="button" class={`iee-game__key ${rebinding.value === a.id ? 'is-waiting' : ''}`} onClick={() => (rebinding.value = a.id)} data-testid={`iee-key-${a.id}`}>
              {rebinding.value === a.id ? 'Press a key…' : map[a.id].map((k) => keyLabel(k, layoutMap)).join(' / ') || '—'}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" class="iee-game__btn iee-game__btn--wide" onClick={() => setPrefs({ keys: structuredClone(DEFAULT_KEYS) })}>
        Reset to defaults
      </button>
    </div>
  );
}


const QUALITY_LABEL: Record<GamePrefs['quality'], string> = { auto: 'Auto', full: 'Full', light: 'Lighter' };

function Menu({ handle }: { handle: { current: GameHandle | null } }) {
  if (!menuOpen.value) return null;
  const q = prefs.value.quality;
  const tile = (label: string, sub: string | null, onClick: () => void, id: string) => (
    <button type="button" class="iee-game__tile" onClick={onClick} data-testid={`iee-game-${id}`}>
      <span>{label}</span>
      {sub && <small>{sub}</small>}
    </button>
  );
  return (
    <div class="iee-game__scrim" onClick={() => (menuOpen.value = false)}>
      <nav class="iee-game__drawer" onClick={(e) => e.stopPropagation()} aria-label="Game menu" data-testid="iee-game-menu">
        {tile(paused.value ? 'Resume' : 'Pause', null, () => togglePause(handle.current), 'pause-tile')}
        {tile(
          'Quality',
          q === 'auto' ? `Auto (${actualQuality.value === 'full' ? 'full' : 'lighter'})` : QUALITY_LABEL[q],
          () => {
            const next = q === 'auto' ? 'full' : q === 'full' ? 'light' : 'auto';
            setPrefs({ quality: next });
            const real: Quality = next === 'light' ? 'light' : 'full';
            handle.current?.renderer.setQuality(real);
            actualQuality.value = real;
          },
          'quality',
        )}
        {tile(
          'Pose',
          POSE_LABEL[pose.value && (handle.current?.session.player.pose ?? 'stand')],
          () => {
            // Walking stands the player up, so read the pose from the session rather than the last tap.
            const next = POSE_NEXT[handle.current?.session.player.pose ?? 'stand'];
            handle.current?.session.setPose(next);
            pose.value = next;
          },
          'pose',
        )}
        {tile('FPS meter', prefs.value.fps ? 'On' : 'Off', () => setPrefs({ fps: !prefs.value.fps }), 'fps')}
        {tile('Controls', null, () => ((keysOpen.value = true), (menuOpen.value = false)), 'controls')}
        {tile('Recenter', null, () => handle.current?.renderer.setZoom(handle.current.renderer.defaultZoom()), 'recenter')}
        {tile('Leave', null, () => handle.current?.close(), 'leave-tile')}
      </nav>
    </div>
  );
}

function togglePause(h: GameHandle | null) {
  paused.value = !paused.value;
  if (h) h.session.paused = paused.value;
}

function GameScreen({ opts, close }: { opts: GameOptions; close: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<GameHandle | null>(null);
  const stick = useRef({ dx: 0, dy: 0 });

  useEffect(() => {
    let disposed = false;
    const held = new Set<string>();
    const pack = parsePack(packJson);
    const place = parsePlace(tavernJson, pack);
    const session = new PlaceSession(place, pack, { name: opts.playerName, spec: opts.player ?? undefined });
    const unwatch = opts.watchPlayer?.((spec) => session.setPlayer(spec));
    const input = (): MoveInput => {
      const k = keyDirection(prefs.value.keys, held);
      if (k.dx || k.dy) return k;
      return { dx: stick.current.dx, dy: stick.current.dy };
    };
    const renderer = new IsoRenderer(session, pack, input);
    const initial: Quality = prefs.value.quality === 'light' ? 'light' : 'full';
    actualQuality.value = initial;
    let started = 0;
    let lowSeconds = 0;
    renderer.onStats = (s) => {
      stats.value = { ...s };
      if (prefs.value.quality !== 'auto' || renderer.getQuality() !== 'full' || document.visibilityState !== 'visible') return;
      if (performance.now() - started < 3000) return;
      lowSeconds = s.fps < 48 ? lowSeconds + 1 : 0;
      if (lowSeconds >= 3) {
        renderer.setQuality('light');
        actualQuality.value = 'light';
        showToast('Switched to the lighter mode for smoother play. Change it in the menu.');
      }
    };

    const onKey = (e: KeyboardEvent, down: boolean) => {
      if (isTyping(e)) return;
      if (down && rebinding.value) {
        e.preventDefault();
        e.stopPropagation();
        if (e.code !== 'Escape') setPrefs({ keys: rebind(prefs.value.keys, rebinding.value, e.code) });
        rebinding.value = null;
        return;
      }
      const action = actionFor(prefs.value.keys, e.code);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      if (['up', 'down', 'left', 'right', 'slow'].includes(action)) {
        if (down) held.add(e.code);
        else held.delete(e.code);
        return;
      }
      if (!down || e.repeat) return;
      if (action === 'pause') togglePause(handle.current);
      else if (action === 'zoomIn') renderer.setZoom(renderer.zoom * 1.15);
      else if (action === 'zoomOut') renderer.setZoom(renderer.zoom / 1.15);
      else if (action === 'menu') menuOpen.value = !menuOpen.value;
    };
    const kd = (e: KeyboardEvent) => onKey(e, true);
    const ku = (e: KeyboardEvent) => onKey(e, false);
    const blur = () => held.clear();
    window.addEventListener('keydown', kd, true);
    window.addEventListener('keyup', ku, true);
    window.addEventListener('blur', blur);

    // Taps walk, two fingers pinch to zoom, the wheel zooms.
    const pointers = new Map<number, { x: number; y: number; t: number; sx: number; sy: number }>();
    let pinch: { d: number; zoom: number } | null = null;
    const el = host.current!;
    const local = (e: PointerEvent) => {
      const b = el.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'touch') touchUi.value = true;
      const p = local(e);
      pointers.set(e.pointerId, { ...p, sx: p.x, sy: p.y, t: performance.now() });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), zoom: renderer.zoom };
      }
    };
    const moveP = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      Object.assign(p, local(e));
      if (pinch && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        renderer.setZoom((pinch.zoom * Math.hypot(a!.x - b!.x, a!.y - b!.y)) / Math.max(1, pinch.d));
      }
    };
    const up = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (!p) return;
      if (pinch) {
        if (pointers.size < 2) pinch = null;
        return;
      }
      const moved = Math.hypot(p.x - p.sx, p.y - p.sy);
      if (moved < 12 && performance.now() - p.t < 400 && !session.paused) {
        const at = renderer.pick(p.x, p.y);
        if (at) session.walkTo(at.x, at.y);
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      renderer.setZoom(renderer.zoom * Math.exp(-e.deltaY * 0.0015));
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', moveP);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', (e) => pointers.delete(e.pointerId));
    el.addEventListener('wheel', wheel, { passive: false });

    const nav = navigator as Navigator & { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } };
    nav.keyboard
      ?.getLayoutMap()
      .then((m) => (layoutMap = m))
      .catch(() => undefined);

    renderer
      .init(el, initial)
      .then(() => {
        if (disposed) return renderer.destroy();
        started = performance.now();
        status.value = 'ready';
        handle.current = { session, renderer, close };
        const ie = (g.ImmersiveEngine ??= {} as never);
        ie.game = handle.current;
      })
      .catch((err) => {
        console.error('[Immersive Engine] game failed to start', err);
        error.value = err instanceof Error ? err.message : String(err);
        status.value = 'error';
      });

    return () => {
      disposed = true;
      unwatch?.();
      window.removeEventListener('keydown', kd, true);
      window.removeEventListener('keyup', ku, true);
      window.removeEventListener('blur', blur);
      if (handle.current) renderer.destroy();
      handle.current = null;
      if (g.ImmersiveEngine) g.ImmersiveEngine.game = null;
    };
  }, []);

  const s = stats.value;
  return (
    <div class="iee-game" data-testid="iee-game" data-status={status.value}>
      <div ref={host} class="iee-game__view" />
      {status.value === 'loading' && <div class="iee-game__center">Setting the scene…</div>}
      {status.value === 'error' && (
        <div class="iee-game__center">
          The game view could not start on this device.
          <br />
          <small>{error.value}</small>
        </div>
      )}
      <div class="iee-game__top">
        <button type="button" class="iee-game__btn" onClick={close} aria-label="Leave the game view" data-testid="iee-game-leave">
          ‹
        </button>
        <span class="iee-game__place">{tavernJson.name}</span>
        <button type="button" class={`iee-game__btn ${paused.value ? 'is-on' : ''}`} onClick={() => togglePause(handle.current)} aria-label={paused.value ? 'Resume' : 'Pause'} data-testid="iee-game-pause">
          {paused.value ? '▶' : '❚❚'}
        </button>
        <button type="button" class="iee-game__btn" onClick={() => (menuOpen.value = !menuOpen.value)} aria-label="Menu" data-testid="iee-game-menu-btn">
          ☰
        </button>
      </div>
      {prefs.value.fps && s && (
        <div class="iee-game__fps" data-testid="iee-game-fps">
          {s.fps} fps · {s.workMs} ms · {actualQuality.value === 'full' ? 'full' : 'lighter'}
        </div>
      )}
      {paused.value && <div class="iee-game__paused">Paused</div>}
      {toast.value && <div class="iee-game__toast">{toast.value}</div>}
      {touchUi.value && <Joystick stick={stick} />}
      <Menu handle={handle} />
      {keysOpen.value && <KeysPanel />}
    </div>
  );
}

/** Open the game view over SillyTavern. Returns a function that closes it. */
export function mountGame(opts: GameOptions): () => void {
  const root = document.createElement('div');
  root.id = 'iee-game-root';
  document.body.appendChild(root);
  touchUi.value = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;
  paused.value = false;
  status.value = 'loading';
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    render(null, root);
    root.remove();
    menuOpen.value = false;
    keysOpen.value = false;
    opts.onClose?.();
  };
  render(<GameScreen opts={opts} close={close} />, root);
  return close;
}
