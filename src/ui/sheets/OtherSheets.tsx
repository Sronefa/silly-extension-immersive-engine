import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { Visibility } from '../../systems/tracker';
import {
  calendarFor,
  DAY,
  daysInMonth,
  festivalsOn,
  formatDate,
  fromSeconds,
  monthName,
  moonState,
  seasonState,
  sunState,
  toSeconds,
  upcomingFestivals,
  weekdayIndex,
} from '../../systems/time';
import { capitalize } from '../../systems/tracker';
import { PROSE, SPICY, spicyState } from '../../systems/modules/spicy';
import { Sheet } from '../Drawer';
import { BackstageMinds } from './BackstageMinds';
import { BackstageDirector } from './BackstageDirector';
import { describePatch } from './FixPanel';

function hours(h: number | null): string {
  if (h === null) return '-';
  const m = Math.round(h * 60);
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Calendar: today, the moon, the season and the month with its festivals. Respects what you know. */
export function CalendarSheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  if (!world) return <Sheet title="Calendar">No world loaded.</Sheet>;
  const cal = calendarFor(world);
  const s = world.clock.seconds;
  const p = fromSeconds(s);
  const moon = moonState(s, cal);
  const season = seasonState(p, world.settings.latitude);
  const sun = sunState(p, world.settings.latitude);
  if (!world.player.knowsDate) {
    return (
      <Sheet title="Calendar">
        <p>You have lost track of the date.</p>
        <p class="iee-muted">
          {capitalize(season.part)} {season.season}, {moon.phase} moon.
        </p>
      </Sheet>
    );
  }
  const first = toSeconds({ year: p.year, month: p.month, day: 1 });
  const offset = weekdayIndex(first);
  const days = daysInMonth(p.year, p.month);
  const cells: (number | null)[] = [...Array.from({ length: offset }, () => null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const upcoming = upcomingFestivals(cal, s, 60);
  return (
    <Sheet title="Calendar">
      <section class="iee-card">
        <p class="iee-big" data-testid="iee-cal-date">
          {formatDate(s, cal)}
        </p>
        <p class="iee-muted">
          {capitalize(season.part)} {season.season} · {moon.phase} moon ({Math.round(moon.illumination * 100)}% lit) · full in {Math.round(moon.daysToFull)} days
        </p>
        {world.player.knowsTime && (
          <p class="iee-muted">
            Sunrise {hours(sun.sunrise)}, sunset {hours(sun.sunset)}
          </p>
        )}
      </section>
      <section class="iee-card">
        <h3>
          {monthName(cal, p.month)} {p.year}
        </h3>
        <div class="iee-cal">
          {cal.weekdays.map((w) => (
            <span key={w} class="iee-cal__wd">
              {w.slice(0, 2)}
            </span>
          ))}
          {cells.map((d, i) => {
            const fest = d ? festivalsOn(cal, { month: p.month, day: d }) : [];
            return (
              <span key={i} class={`iee-cal__d${d === p.day ? ' iee-cal__d--today' : ''}${fest.length ? ' iee-cal__d--fest' : ''}`} title={fest.map((f) => f.name).join(', ')}>
                {d ?? ''}
              </span>
            );
          })}
        </div>
      </section>
      <section class="iee-card">
        <h3>Coming festivals</h3>
        {upcoming.length === 0 ? (
          <p class="iee-muted">None in the next two months.</p>
        ) : (
          <ul class="iee-list">
            {upcoming.map((f) => (
              <li key={f.name + f.seconds}>
                <strong>{f.name}</strong> · {f.inDays === 0 ? 'today' : `in ${f.inDays} day${f.inDays === 1 ? '' : 's'}`}
                <div class="iee-muted">{f.about}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Sheet>
  );
}

const VIS_LABEL: Record<Visibility, string> = { shown: 'Shown', hidden: 'Hidden', off: 'Off' };

/** Field visibility: shown, hidden (tracked and told to the narrator, not displayed) or off. */
function SpicySettings({ app }: { app: EngineApp }) {
  const world = app.world.value!;
  const s = spicyState(world);
  const [limits, setLimits] = useState(s.hardLimits.join(', '));
  return (
    <section class="iee-card" data-testid="iee-spicy-settings">
      <h3>Intimacy settings</h3>
      <p class="iee-muted">Adults only, willing only. Your hard limits are never crossed.</p>
      <label class="iee-field">
        <span>Hard limits (comma separated)</span>
        <input type="text" maxLength={600} value={limits} onInput={(e) => setLimits(e.currentTarget.value)} onBlur={() => app.setSpicy({ hardLimits: limits.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20) })} data-testid="iee-spicy-limits" />
      </label>
      <div class="iee-seg" role="radiogroup" aria-label="Scene length">
        {PROSE.map((p) => (
          <button key={p} type="button" role="radio" aria-checked={s.prose === p} class={s.prose === p ? 'is-on' : ''} onClick={() => app.setSpicy({ prose: p })} data-testid={`iee-spicy-prose-${p}`}>
            {p === 'short' ? 'Short' : p === 'medium' ? 'Medium' : 'Long'}
          </button>
        ))}
      </div>
      <label class="iee-check">
        <input type="checkbox" checked={s.fertility} onChange={(e) => app.setSpicy({ fertility: e.currentTarget.checked })} data-testid="iee-spicy-fertility" /> Track fertility and pregnancy
      </label>
    </section>
  );
}

export function FieldsSheet({ app }: { app: EngineApp }) {
  const ctx = app.context();
  return (
    <Sheet title="Fields">
      <p class="iee-muted">Shown: tracked and displayed. Hidden: tracked and told to the narrator, never displayed. Off: not tracked.</p>
      {app.tracker.list().map((m) =>
        (m.fields ?? []).length === 0 ? null : (
          <section key={m.id} class="iee-card">
            <h3>{m.label}</h3>
            {(m.fields ?? []).map((f) => (
              <div key={f.id} class="iee-fieldrow">
                <span>
                  {f.label}
                  {f.help && <span class="iee-muted"> · {f.help}</span>}
                </span>
                <div class="iee-seg" role="radiogroup" aria-label={f.label}>
                  {f.allowed.map((v) => (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={ctx.visibility(f.id) === v}
                      class={ctx.visibility(f.id) === v ? 'is-on' : ''}
                      onClick={() => app.setVisibility(f.id, v)}
                      data-testid={`iee-vis-${f.id}-${v}`}
                    >
                      {VIS_LABEL[v]}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>
        ),
      )}
      <section class="iee-card" data-testid="iee-modules">
        <h3>Optional modules</h3>
        {app.tracker
          .list()
          .filter((m) => m.optional)
          .map((m) => (
            <label key={m.id} class="iee-check">
              <input
                type="checkbox"
                checked={app.world.value?.tracker.modules[m.id]?.enabled === true}
                onChange={(e) => app.setModule(m.id, e.currentTarget.checked)}
                data-testid={`iee-module-${m.id}`}
              />{' '}
              {m.label}
              {m.about && <span class="iee-muted"> · {m.about}</span>}
            </label>
          ))}
        <p class="iee-muted">Optional modules keep ticking when on, but the narrator only hears about them when they matter.</p>
      </section>
      {app.world.value?.tracker.modules[SPICY]?.enabled === true && <SpicySettings app={app} />}
      <section class="iee-card">
        <h3>Tracking</h3>
        <label class="iee-check">
          <input
            type="checkbox"
            checked={app.settings.value.tracker.extraction}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              app.updateSettings((s) => ({ ...s, tracker: { ...s.tracker, extraction: on } }));
            }}
          />{' '}
          Read every reply with a hidden AI call
        </label>
        <label class="iee-check">
          <input
            type="checkbox"
            checked={app.settings.value.tracker.inject}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              app.updateSettings((s) => ({ ...s, tracker: { ...s.tracker, inject: on } }));
            }}
          />{' '}
          Tell the narrator the state
        </label>
        <label class="iee-check">
          <input
            type="checkbox"
            checked={app.settings.value.mechanics.decider}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              app.updateSettings((s) => ({ ...s, mechanics: { ...s.mechanics, decider: on } }));
            }}
            data-testid="iee-set-decider"
          />{' '}
          Let the rules decide attempts, talks and fights (one small hidden call per message)
        </label>
        <label class="iee-check">
          <input
            type="checkbox"
            checked={app.settings.value.travel.engine}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              app.updateSettings((s) => ({ ...s, travel: { ...s.travel, engine: on } }));
            }}
            data-testid="iee-set-travel"
          />{' '}
          Walk journeys in engine beats (the narrator tells each stretch of road)
        </label>
        <label class="iee-check">
          <input
            type="checkbox"
            checked={app.settings.value.light.screen}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              app.updateSettings((s) => ({ ...s, light: { ...s.light, screen: on } }));
            }}
            data-testid="iee-set-light-screen"
          />{' '}
          Darken the screen with the light where your character is
        </label>
        <label class="iee-check">
          <input
            type="checkbox"
            checked={app.settings.value.director.enabled}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              app.updateSettings((s) => ({ ...s, director: { ...s.director, enabled: on } }));
            }}
            data-testid="iee-set-director"
          />{' '}
          Let the director push the story through the world (settings in Threads)
        </label>
        <label class="iee-check">
          <input
            type="checkbox"
            checked={app.settings.value.director.ai}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              app.updateSettings((s) => ({ ...s, director: { ...s.director, ai: on } }));
            }}
            data-testid="iee-set-director-ai"
          />{' '}
          Let a small hidden call suggest what could happen (else the engine's own rules only)
        </label>
      </section>
    </Sheet>
  );
}

/** Backstage: the patch log, AI gateway calls and the prompt the narrator gets. Debug only. */
export function BackstageSheet({ app }: { app: EngineApp }) {
  void app.logVersion.value;
  const world = app.world.value;
  const log = [...app.log()].slice(-80).reverse();
  const jobs = [...app.gateway.history].slice(-20).reverse();
  return (
    <Sheet
      title="Backstage"
      actions={
        <button type="button" class="iee-btn" onClick={() => void app.rereadLast()} data-testid="iee-reread">
          Re-read last reply
        </button>
      }
    >
      <details class="iee-card">
        <summary>What the narrator is told</summary>
        <pre class="iee-pre" data-testid="iee-prompt">
          {world ? app.promptText() : ''}
        </pre>
      </details>
      <details class="iee-card" open>
        <summary>Patch log ({app.log().length})</summary>
        <ul class="iee-log">
          {log.map((e) => (
            <li key={e.seq}>
              <span class="iee-muted">
                #{e.seq} · {e.source}
                {e.messageId !== null ? ` · msg ${e.messageId}` : ''} ·{' '}
              </span>
              {world ? describePatch(world, e.patch) : e.patch.type}
            </li>
          ))}
        </ul>
      </details>
      <details class="iee-card">
        <summary>AI calls ({app.gateway.history.length})</summary>
        <ul class="iee-log">
          {jobs.map((j) => (
            <li key={j.id}>
              {j.type} · {j.status} · {j.modeUsed ?? '-'} · ~{j.estTokensIn + j.estTokensOut} tokens{j.ms !== undefined ? ` · ${(j.ms / 1000).toFixed(1)}s` : ''}
              {j.error && <div class="iee-error">{j.error}</div>}
            </li>
          ))}
        </ul>
      </details>
      <BackstageMinds app={app} />
      <BackstageDirector app={app} />
      <details class="iee-card">
        <summary>Rolls and outcomes ({world?.mechanics.outcomes.length ?? 0})</summary>
        <ul class="iee-log" data-testid="iee-outcomes">
          {[...(world?.mechanics.outcomes ?? [])].reverse().map((o, i) => (
            <li key={i}>
              <strong>{o.grade}</strong> · {o.kind} · {o.what}
              {o.chance !== null ? ` · ${Math.round(o.chance * 100)}%` : ''}
              {o.factors.length > 0 && <div class="iee-muted">{o.factors.join('; ')}</div>}
            </li>
          ))}
        </ul>
      </details>
      <details class="iee-card">
        <summary>Engine notes ({app.notes.value.length})</summary>
        <ul class="iee-log">
          {[...app.notes.value].reverse().map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      </details>
      <p class="iee-muted">
        World {world?.id ?? '-'} · day {world ? Math.floor(world.clock.seconds / DAY) : '-'} · {app.hostKind}
      </p>
    </Sheet>
  );
}
