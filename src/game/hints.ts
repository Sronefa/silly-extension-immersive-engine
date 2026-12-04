import type { PlaceSession, Target } from './session';

/**
 * First-time hints that live in the world: the first time the player is near a door, a person or something lying
 * on the floor, a soft glow sits on it with a few words. Each hint shows once per device.
 */

export type HintId = 'door' | 'person' | 'item' | 'walk';

export interface Hint {
  id: HintId;
  target: Target | null;
  text: string;
}

const TEXT: Record<HintId, string> = {
  walk: 'Tap the floor to walk, or use the stick.',
  door: 'Tap the door to open it.',
  person: 'Tap someone to talk or act.',
  item: 'Tap it to pick it up.',
};

const KEY = 'iee:hints';

export function loadShown(): Set<HintId> {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    return new Set(raw ? (JSON.parse(raw) as HintId[]) : []);
  } catch {
    return new Set();
  }
}

export function saveShown(shown: Set<HintId>): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify([...shown]));
  } catch {
    // Private mode: the hints just show again next time.
  }
}

/** The hint to show now, or null: the nearest new kind of thing within reach of a few steps. */
export function nextHint(session: PlaceSession, shown: ReadonlySet<HintId>, within = 3): Hint | null {
  if (!shown.has('walk')) return { id: 'walk', target: null, text: TEXT.walk };
  const p = session.player;
  let best: { hint: Hint; d: number } | null = null;
  const consider = (id: HintId, target: Target) => {
    if (shown.has(id)) return;
    const at = session.pointOf(target);
    if (!at) return;
    const d = Math.hypot(at.x - p.x, at.y - p.y);
    if (d > within) return;
    if (!best || d < best.d) best = { hint: { id, target, text: TEXT[id] }, d };
  };
  for (const pr of session.grid.props) {
    if (pr.hidden || pr.open) continue;
    if (pr.def.verbs.some((v) => /^(open|close)$/.test(v))) consider('door', { kind: 'prop', index: pr.index });
  }
  for (const a of session.actors) consider('person', { kind: 'actor', id: a.id });
  for (const it of session.items) consider('item', { kind: 'item', id: it.id });
  return (best as { hint: Hint } | null)?.hint ?? null;
}
