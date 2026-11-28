import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import { needViews } from '../../systems/body/views';
import { BEATS, journeyView, PACES } from '../../systems/travel';
import type { Pace } from '../../systems/travel';
import { show } from '../state';

const PACE_LABEL: Record<Pace, string> = { careful: 'Careful', normal: 'Steady', hurried: 'Hurried', forced: 'Forced march', sneak: 'Sneak' };

/**
 * The travel strip: a slim line under the HUD while on a journey (where to, how far in words, a progress bar).
 * Tap it for the stop card (press on, camp, turn back), the walk-on button, and the travel options drawer: pace,
 * beat length, bearings and the body's words (meters behind the toggle).
 */
export function TravelStrip({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  if (!world || !app.settings.value.enabled) return null;
  const v = journeyView(world);
  if (!v) return null;
  const j = world.travel.journey!;
  const stopped = j.state !== 'moving';
  const run = (r: string | null) => setError(r);
  const walk = async () => {
    setSending(true);
    try {
      await app.walkOn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };
  const meters = app.settings.value.tracker.meters;
  const body = needViews(world).filter((n) => ['hunger', 'thirst', 'sleep', 'fatigue', 'warmth', 'wet'].includes(n.id));
  return (
    <details class={`iee-talk iee-travel${stopped ? ' is-stopped' : ''}`} data-testid="iee-travel">
      <summary>
        <span class="iee-talk__who" data-testid="iee-travel-to">
          → {v.to}
        </span>
        <span class="iee-talk__words" data-testid="iee-travel-words">
          {v.lostNoticed ? 'lost' : `${v.left} to go`} · {stopped ? (j.state === 'camp' ? 'camped' : 'stopped') : PACE_LABEL[v.pace].toLowerCase()}
        </span>
        <span class="iee-travel__bar" aria-hidden="true">
          <span style={{ width: `${Math.round(v.progress * 100)}%` }} />
        </span>
      </summary>
      <div class="iee-talk__body">
        {stopped && v.halt && (
          <div class="iee-card iee-travel__stop" data-testid="iee-travel-stop">
            <p>{v.halt}</p>
            <div class="iee-talk__chips">
              <button type="button" class="iee-btn" disabled={sending} onClick={() => void walk()} data-testid="iee-travel-press">
                Press on
              </button>
              {j.state !== 'camp' && (
                <button type="button" class="iee-btn" onClick={() => run(app.travelCommand('camp'))} data-testid="iee-travel-camp">
                  Make camp
                </button>
              )}
              <button type="button" class="iee-btn" onClick={() => run(app.travelCommand('turn'))} data-testid="iee-travel-turn">
                Turn back
              </button>
            </div>
          </div>
        )}
        {!stopped && (
          <div class="iee-talk__chips">
            <button type="button" class="iee-btn" disabled={sending} onClick={() => void walk()} data-testid="iee-travel-walk">
              Walk on
            </button>
            <button type="button" class="iee-btn" onClick={() => run(app.travelCommand('halt'))} data-testid="iee-travel-halt">
              Stop
            </button>
          </div>
        )}
        <p class="iee-muted" data-testid="iee-travel-eta">
          {v.done} done, {v.left} to go: {v.eta}{v.heading && !v.lostNoticed ? `, heading ${v.heading}` : ''}.
        </p>
        <details class="iee-travel__options">
          <summary>Travel options</summary>
          <div class="iee-talk__chips" role="group" aria-label="Pace">
            {PACES.map((p) => (
              <button type="button" key={p} class={`iee-chip${world.travel.pace === p ? ' is-on' : ''}`} aria-pressed={world.travel.pace === p} onClick={() => run(app.act([{ type: 'travel.set', payload: { pace: p } }]))} data-testid={`iee-pace-${p}`}>
                {PACE_LABEL[p]}
              </button>
            ))}
          </div>
          <div class="iee-talk__chips" role="group" aria-label="Beat length">
            {BEATS.map((b) => (
              <button type="button" key={b} class={`iee-chip${world.travel.beat === b ? ' is-on' : ''}`} aria-pressed={world.travel.beat === b} onClick={() => run(app.act([{ type: 'travel.set', payload: { beat: b } }]))} data-testid={`iee-beat-${b}`}>
                {b === 0 ? 'Auto beat' : b < 60 ? `${b} min` : `${b / 60} h`}
              </button>
            ))}
          </div>
          <ul class="iee-talk__meters">
            {body.map((n) => (
              <li key={n.label}>
                <span>{n.label}</span>
                {meters ? <meter min={0} max={100} value={n.level} /> : <span class="iee-muted">{n.word}</span>}
              </li>
            ))}
          </ul>
          <div class="iee-talk__chips">
            <button type="button" class="iee-btn" onClick={() => show('map')} data-testid="iee-travel-map">
              Map
            </button>
            <button type="button" class="iee-btn" onClick={() => run(app.travelCommand('end'))}>
              Give up the journey
            </button>
          </div>
        </details>
        {error && <p class="iee-hud__warning">{error}</p>}
      </div>
    </details>
  );
}
