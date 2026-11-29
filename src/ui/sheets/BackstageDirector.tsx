import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import { beatsDue, pressurePoints } from '../../systems/director';
import { calendarFor } from '../../systems/time';
import { formatClockTime, formatDate } from '../../systems/time/calendar';

/**
 * Backstage: the director's log with its cause chains, the pressure points it sees, what is scheduled and the
 * coincidence budget. These are spoilers, so they stay behind a second tap.
 */
export function BackstageDirector({ app }: { app: EngineApp }) {
  void app.logVersion.value;
  const world = app.world.value;
  const [shown, setShown] = useState(false);
  if (!world) return null;
  const d = world.director;
  const cal = calendarFor(world);
  const when = (at: number) => `${formatDate(at, cal)} ${formatClockTime(at)}`;
  return (
    <details class="iee-card" data-testid="iee-backstage-director">
      <summary>Director log (spoilers)</summary>
      {!shown ? (
        <button type="button" class="iee-btn" onClick={() => setShown(true)} data-testid="iee-director-spoilers">
          Show what the director knows
        </button>
      ) : (
        <>
          <p class="iee-muted">
            {d.config.preset} · coincidence budget {d.budget}/{d.config.budgetMax} · next look {when(d.nextRun)}
          </p>
          <h4>Scheduled</h4>
          <ul class="iee-log" data-testid="iee-director-beats">
            {d.beats.filter((b) => !b.told).map((b) => (
              <li key={b.id}>
                <strong>{b.kind}</strong> · {when(b.at)}
                {beatsDue(world).some((x) => x.id === b.id) ? ' · due now' : ''} · {b.text}
                <div class="iee-muted">because: {b.cause.join(' → ')}</div>
              </li>
            ))}
            {d.beats.every((b) => b.told) && <li class="iee-muted">Nothing scheduled.</li>}
          </ul>
          <h4>Pressure points</h4>
          <ul class="iee-log" data-testid="iee-director-pressures">
            {pressurePoints(world).map((p) => (
              <li key={p.id}>
                {p.kind} · heat {Math.round(p.heat)} · {p.text}
              </li>
            ))}
          </ul>
          <h4>Log</h4>
          <ul class="iee-log" data-testid="iee-director-log">
            {[...d.log].reverse().map((l, i) => (
              <li key={i}>
                <span class="iee-muted">{when(l.at)} · </span>
                <strong>{l.kind}</strong> · {l.text}
                {l.score !== null ? ` · score ${l.score} of ${l.from}` : ''}
                {l.cause.length > 0 && <div class="iee-muted">because: {l.cause.join(' → ')}</div>}
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
