import { signal } from '@preact/signals';
import type { GameBridge } from './GameScreen';
import { HEADINGS, angleBetween, pointOfSail, speedWords } from './vehicles';

/** G7: the helm, opened by tapping the ship's wheel (captains only). Course, sail and anchor, the wind in words. */

export const helm = signal(false);
/** Speed through the water now (m/s), from the voyage loop. */
export const shipSpeed = signal(0);
const tick = signal(0);

const WIND = ['still air', 'a light breeze', 'a good wind', 'a gale'];
const FROM = ['the north', 'the north-east', 'the east', 'the south-east', 'the south', 'the south-west', 'the west', 'the north-west'];

export function HelmPanel({ bridge }: { bridge?: GameBridge }) {
  void tick.value;
  void shipSpeed.value;
  if (!helm.value || !bridge?.ship) return null;
  const st = bridge.ship();
  if (!st) return null;
  const set = (change: { heading?: number; sail?: number; anchored?: boolean }) => {
    bridge.sail?.(change);
    tick.value++;
  };
  const from = FROM[Math.round((((st.wind.fromDeg % 360) + 360) % 360) / 45) % 8];
  return (
    <div class="iee-game__panel iee-helm" role="dialog" aria-label="Helm" data-testid="iee-helm">
      <header>
        <b>{st.name}</b>
        <button type="button" class="iee-game__btn" onClick={() => (helm.value = false)} aria-label="Close">
          ✕
        </button>
      </header>
      <p class="iee-game__hint" data-testid="iee-helm-words">
        {speedWords(shipSpeed.value)}, {st.anchored ? 'at anchor' : pointOfSail(st.heading, st.wind)}. Wind: {WIND[Math.max(0, Math.min(3, st.wind.strength))]} from {from}.
      </p>
      <div class="iee-fight__chips" aria-label="Course">
        {HEADINGS.map((h) => (
          <button type="button" key={h.label} class={`iee-fight__chip ${angleBetween(st.heading, h.deg) < 1 ? 'is-on' : ''}`} onClick={() => set({ heading: h.deg })} data-testid={`iee-helm-${h.label}`}>
            {h.label}
          </button>
        ))}
      </div>
      <div class="iee-fight__chips" aria-label="Sail">
        {[
          [0, 'Furled'],
          [0.5, 'Half sail'],
          [1, 'Full sail'],
        ].map(([v, label]) => (
          <button type="button" key={label} class={`iee-fight__chip ${Math.abs(st.sail - (v as number)) < 0.01 ? 'is-on' : ''}`} onClick={() => set({ sail: v as number })} data-testid={`iee-helm-sail-${v}`}>
            {label}
          </button>
        ))}
        <button type="button" class={`iee-fight__chip ${st.anchored ? 'is-on' : ''}`} onClick={() => set({ anchored: !st.anchored })} data-testid="iee-helm-anchor">
          {st.anchored ? 'Weigh anchor' : 'Drop anchor'}
        </button>
      </div>
    </div>
  );
}
