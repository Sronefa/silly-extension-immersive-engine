/**
 * Keyboard controls for PC: WASD and the arrows by default, every action remappable. Keys are stored by
 * physical position (KeyboardEvent.code), so WASD is ZQSD on a French keyboard without any change.
 */

export type GameAction = 'up' | 'down' | 'left' | 'right' | 'slow' | 'jump' | 'crouch' | 'interact' | 'pause' | 'zoomIn' | 'zoomOut' | 'menu';

export const ACTIONS: { id: GameAction; label: string }[] = [
  { id: 'up', label: 'Walk up' },
  { id: 'down', label: 'Walk down' },
  { id: 'left', label: 'Walk left' },
  { id: 'right', label: 'Walk right' },
  { id: 'slow', label: 'Walk slowly (hold)' },
  { id: 'jump', label: 'Jump' },
  { id: 'crouch', label: 'Crawl or get up' },
  { id: 'interact', label: 'Act on what is in front' },
  { id: 'pause', label: 'Pause' },
  { id: 'zoomIn', label: 'Zoom in' },
  { id: 'zoomOut', label: 'Zoom out' },
  { id: 'menu', label: 'Menu' },
];

export type KeyMap = Record<GameAction, string[]>;

export const DEFAULT_KEYS: KeyMap = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  slow: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  crouch: ['KeyC'],
  interact: ['KeyE'],
  pause: ['KeyP'],
  zoomIn: ['Equal', 'NumpadAdd'],
  zoomOut: ['Minus', 'NumpadSubtract'],
  menu: ['KeyM'],
};

export function parseKeyMap(raw: unknown): KeyMap {
  const out = structuredClone(DEFAULT_KEYS);
  if (!raw || typeof raw !== 'object') return out;
  for (const { id } of ACTIONS) {
    const v = (raw as Record<string, unknown>)[id];
    if (Array.isArray(v) && v.every((k) => typeof k === 'string')) out[id] = v.slice(0, 3) as string[];
  }
  return out;
}

/** Bind a key to an action as its main key, taking it away from any other action that had it. */
export function rebind(map: KeyMap, action: GameAction, code: string): KeyMap {
  const next = structuredClone(map);
  for (const { id } of ACTIONS) next[id] = next[id].filter((k) => k !== code);
  next[action] = [code, ...next[action].filter((k) => k !== code)].slice(0, 2);
  return next;
}

export function actionFor(map: KeyMap, code: string): GameAction | null {
  for (const { id } of ACTIONS) if (map[id].includes(code)) return id;
  return null;
}

/** Screen direction from the held keys, length 1 (or 0). */
export function keyDirection(map: KeyMap, held: ReadonlySet<string>): { dx: number; dy: number; slow: boolean } {
  const on = (a: GameAction) => map[a].some((k) => held.has(k));
  let dx = (on('right') ? 1 : 0) - (on('left') ? 1 : 0);
  let dy = (on('down') ? 1 : 0) - (on('up') ? 1 : 0);
  const len = Math.hypot(dx, dy);
  if (len > 0) {
    dx /= len;
    dy /= len;
  }
  return { dx, dy, slow: on('slow') };
}

/** A readable name for a key code ("KeyW" -> "W", "ArrowUp" -> "↑"). */
export function keyLabel(code: string, layout?: Map<string, string>): string {
  const fromLayout = layout?.get(code);
  if (fromLayout) return fromLayout.toUpperCase();
  const arrows: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  if (arrows[code]) return arrows[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code.replace(/(Left|Right)$/, ' $1').trim();
}

/** Device-local game preferences (quality depends on the device, so they are not synced). */
export interface GamePrefs {
  quality: 'auto' | 'full' | 'balanced' | 'light';
  fps: boolean;
  keys: KeyMap;
  /** One thumb: which side the stick sits on (the buttons take the other side). */
  stick: 'left' | 'right';
  /** Less shake, squash and flying dust (game juice). */
  calm: boolean;
  /** Sound off on this device (the Extensions panel holds the rest). */
  muted: boolean;
}

const PREFS_KEY = 'iee.game.prefs';

export function loadPrefs(): GamePrefs {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(globalThis.localStorage?.getItem(PREFS_KEY) ?? '{}') ?? {};
  } catch {
    raw = {};
  }
  const q = raw.quality;
  return { quality: q === 'full' || q === 'balanced' || q === 'light' ? q : 'auto', fps: raw.fps === true, keys: parseKeyMap(raw.keys), stick: raw.stick === 'right' ? 'right' : 'left', calm: raw.calm === true, muted: raw.muted === true };
}

export function savePrefs(p: GamePrefs): void {
  try {
    globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* private mode or blocked storage: keep the prefs for this session only */
  }
}
